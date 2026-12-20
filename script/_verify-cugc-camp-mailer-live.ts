/**
 * Gym Mailer → By Programme → Holiday camp families (20 Dec 2026) — live check
 * on production, as an ORDINARY gym admin. Sends NO email: it reads the
 * catalogue, asks for previews and compares them with the bookings, then opens
 * the page in a real browser at 1440 and 390 and picks a camp day.
 * Writes one throwaway user (deleted at the end).
 *   npx tsx --env-file=.env script/_verify-cugc-camp-mailer-live.ts
 */
import puppeteer from "puppeteer-core"; import pg from "pg"; import bcrypt from "bcryptjs";
const BASE = "https://app.usg.co.nz";
const SHOTS = process.env.SHOTS || "/tmp";
const SLUG = "united-gymnastics";
const REAL = "('confirmed','refunded','partially_refunded')";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
let failed = 0; const ok = (m: string) => console.log("  ok   " + m); const bad = (m: string) => { failed++; console.log("  FAIL " + m); };
const users: number[] = []; let browser: any = null;
try {
  const gym = (await pool.query("select id from organizations where slug=$1", [SLUG])).rows[0].id;
  const cufc = (await pool.query("select id from organizations where slug='christchurch-united'")).rows[0].id;
  const email = `_campmailer_${Date.now()}@usg.co.nz`, pw = `T${Math.random().toString(36).slice(2)}!aA9`;
  const { rows } = await pool.query("INSERT INTO users (email,first_name,last_name,password,role,active) VALUES ($1,'Camp','Check',$2,'admin',true) RETURNING id", [email, await bcrypt.hash(pw, 10)]);
  users.push(rows[0].id);
  await pool.query("INSERT INTO user_organizations (user_id,organization_id,role,tabs) VALUES ($1,$2,'admin',NULL)", [rows[0].id, gym]);
  const ck = (await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: pw }) })).headers.get("set-cookie")!.split(";")[0];
  const api = async (path: string, body?: any) => {
    const r = await fetch(BASE + path, { method: body ? "POST" : "GET", headers: { cookie: ck, "Content-Type": "application/json", "X-Workspace-Slug": SLUG }, body: body ? JSON.stringify(body) : undefined });
    let j: any = null; try { j = await r.json(); } catch {}
    return { status: r.status, j };
  };
  const preview = async (choice: Record<string, string>) => (await api("/api/admin/mailer/preview-recipients", { segmentType: "group", segmentConfig: { choice } })).j;
  const sqlFamilies = async (campId: number, where = "true", params: unknown[] = []) => Number((await pool.query(
    `select count(distinct lower(trim(e.email))) n from registrations r join contacts c on c.id=r.contact_id left join contacts g on g.id=r.guardian_id
      cross join lateral (values (c.email),(g.email)) e(email)
      where r.program_id=$1 and r.status in ${REAL} and e.email is not null and position('@' in e.email)>0 and ${where}`, [campId, ...params])).rows[0].n);

  // The catalogue offers the camp rows
  const cat = (await api("/api/admin/mailer/audiences")).j;
  const row = (k: string) => cat?.rows?.find((r: any) => r.key === k);
  row("who")?.options.some((o: any) => o.value === "camp") ? ok("Who offers 'Holiday camp families'") : bad("no camp option under Who");
  ["confirmed", "trial", "newsletter"].every((v) => row("who")?.options.some((o: any) => o.value === v)) ? ok("the three existing choices are still there") : bad("an existing Who choice went missing");
  const camps = row("camp")?.options ?? [];
  camps.length > 0 ? ok(`Camp row: ${camps.map((c: any) => c.label).join(", ")}`) : bad("no Camp row");
  const campId = Number(row("camp")?.initial);
  const dbDays = (await pool.query("select id, date::text from camp_dates where camp_id=$1 order by date", [campId])).rows;
  const days = (row("day")?.options ?? []).filter((o: any) => o.parent === String(campId));
  days.length === dbDays.length && days.length > 0 ? ok(`Day row: ${days.length} days (${days[0].label} → ${days[days.length - 1].label})`) : bad(`Day row has ${days.length} days, the camp has ${dbDays.length}`);
  (row("session")?.options ?? []).length === 4 ? ok("Session row: any · morning · afternoon · full day only") : bad("Session row wrong");

  // Counts against the bookings
  const whole = await preview({ who: "camp", camp: String(campId), day: "", session: "" });
  const wholeSql = await sqlFamilies(campId);
  whole?.count === wholeSql && wholeSql > 0 ? ok(`whole camp = ${whole.count} families = the bookings (will send ${whole.willSend})`) : bad(`whole camp ${whole?.count} vs bookings ${wholeSql}`);
  const busiest = (await pool.query(
    `select d.id, d.date::text, count(*) n from camp_dates d join registration_items i on i.camp_date_id=d.id join registrations r on r.id=i.registration_id
      where d.camp_id=$1 and r.status in ${REAL} group by 1,2 order by n desc, d.date limit 1`, [campId])).rows[0];
  const item = (types?: string[]) => `exists (select 1 from registration_items i where i.registration_id=r.id and i.camp_date_id=$2${types ? ` and i.product_type in (${types.map((t) => `'${t}'`).join(",")})` : ""})`;
  for (const [session, label, types] of [["", "any session", undefined], ["morning", "morning", ["MORNING", "FULL_DAY"]], ["afternoon", "afternoon", ["AFTERNOON", "FULL_DAY"]], ["fullday", "full day only", ["FULL_DAY"]]] as const) {
    const p = await preview({ who: "camp", camp: String(campId), day: String(busiest.id), session });
    const want = await sqlFamilies(campId, item(types as any), [busiest.id]);
    p?.count === want ? ok(`${busiest.date} ${label} = ${p.count} families = the bookings`) : bad(`${busiest.date} ${label}: ${p?.count} vs bookings ${want}`);
    if (session === "" && !(p?.recipients ?? []).some((r: any) => (r.players ?? []).length > 0)) bad("the day's preview names no children");
    else if (session === "") ok("the day's preview names the children booked");
  }
  // Another club's camp through the gym's Mailer reaches nobody
  const other = (await pool.query(`select p.id from programs p where p.organization_id=$1 and p.type='holiday_camp' and exists (select 1 from registrations r where r.program_id=p.id and r.status in ${REAL}) order by p.id desc limit 1`, [cufc])).rows[0];
  if (other) {
    const p = await preview({ who: "camp", camp: String(other.id), day: "", session: "" });
    p?.count === 0 ? ok("a CUFC camp asked for through the gym's Mailer → nobody") : bad(`another club's camp reached ${p?.count}`);
  }
  // The old choices answer as before
  const conf = await preview({ who: "confirmed", term: "", program: "" });
  const confSql = Number((await pool.query("select count(distinct lower(trim(email))) n from cugc_registrations where organization_id=$1 and status='paid' and position('@' in email)>0", [gym])).rows[0].n);
  conf?.count === confSql ? ok(`confirmed families, any term = ${conf.count} = the enrolments`) : bad(`confirmed any term ${conf?.count} vs ${confSql}`);

  // The page, in a real browser
  browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new", args: ["--no-sandbox"] });
  const [cn, cv] = ck.split("=");
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: w < 500, hasTouch: w < 500 });
    await page.setCookie({ name: cn, value: cv, domain: "app.usg.co.nz", path: "/", httpOnly: true, secure: true });
    await page.evaluateOnNewDocument((s: string) => { try { localStorage.setItem("clubos_workspace", s); sessionStorage.setItem("clubos_workspace", s); } catch {} }, SLUG);
    const errs: string[] = []; page.on("pageerror", (e: any) => errs.push(e.message));
    await page.goto(BASE + "/admin/mailer", { waitUntil: "networkidle2", timeout: 60000 });
    const click = async (testid: string) => { await page.waitForSelector(`[data-testid="${testid}"]`, { timeout: 20000 }); await page.evaluate((t: string) => (document.querySelector(`[data-testid="${t}"]`) as HTMLElement).scrollIntoView({ block: "center" }), testid); await page.click(`[data-testid="${testid}"]`); };
    await click("button-segment-group");
    await click("group-who-camp");
    await click(`group-day-${busiest.id}`);
    await click("group-session-morning");
    const wantAm = await sqlFamilies(campId, item(["MORNING", "FULL_DAY"]), [busiest.id]);
    await page.waitForFunction((n: number) => new RegExp(`(^|\\D)${n}\\s+(person|people)`).test(document.querySelector('[data-testid="group-picker-count"]')?.textContent || ""), { timeout: 20000 }, wantAm).catch(() => {});
    const info = await page.evaluate(() => {
      const pk = document.querySelector('[data-testid="group-picker"]') as HTMLElement | null;
      const r = pk?.getBoundingClientRect();
      const small = Array.from(pk?.querySelectorAll("button") ?? []).filter((b) => b.getBoundingClientRect().height < 36).length;
      return { count: document.querySelector('[data-testid="group-picker-count"]')?.textContent?.trim() || "", right: r ? Math.round(r.right) : -1, vw: window.innerWidth, overflow: document.documentElement.scrollWidth > window.innerWidth, small, term: !!document.querySelector('[data-testid^="group-term-"]') };
    });
    const react = errs.find((e) => /Minified React error|is not defined|undefined is not/i.test(e));
    if (react) bad(`${w}px: ${react}`);
    new RegExp(`(^|\\D)${wantAm}\\s+(person|people)`).test(info.count) ? ok(`${w}px: picked ${busiest.date} morning on the page → "${info.count}"`) : bad(`${w}px: page count "${info.count}", bookings say ${wantAm}`);
    !info.overflow && info.right <= info.vw ? ok(`${w}px: nothing runs off the side`) : bad(`${w}px: sideways overflow (picker right ${info.right}, screen ${info.vw})`);
    !info.term ? ok(`${w}px: Term and Programme rows are hidden for camps`) : bad(`${w}px: the Term row still shows for camps`);
    if (info.small) bad(`${w}px: ${info.small} buttons under 36px tall`);
    await page.evaluate(() => (document.querySelector('[data-testid="group-picker"]') as HTMLElement).scrollIntoView({ block: "center" }));
    await new Promise((r) => setTimeout(r, 400));
    await page.screenshot({ path: `${SHOTS}/cugc-camp-mailer-${w}.png` });
    await page.close();
  }
} catch (e: any) { bad("threw: " + e.message); }
finally {
  if (browser) await browser.close();
  for (const id of users) { await pool.query("DELETE FROM user_organizations WHERE user_id=$1", [id]); await pool.query("DELETE FROM users WHERE id=$1", [id]); }
  await pool.end();
}
console.log(failed ? `\n✗ ${failed} failed` : "\n✓ all passed"); process.exit(failed ? 1 : 0);
