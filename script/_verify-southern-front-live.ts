/**
 * Southern Front tab — live checks against production.
 *
 *   SF_SUPABASE_URL=… SF_SUPABASE_SERVICE_ROLE_KEY=… npx tsx --env-file=.env script/_verify-southern-front-live.ts
 *
 * 🔴 Signs in as the person this tab is FOR: a `team_member` of the SIU workspace whose ONLY tab is
 * `southern-front` (the shape the group's organiser will get). Not a super admin, not a workspace admin.
 * It seeds one clearly-fake member in the group's own database so "the row is VISIBLE" can be asserted,
 * and deletes that member and the throwaway account on the way out, pass or fail.
 */
import pg from "pg";
import bcrypt from "bcryptjs";
import puppeteer from "puppeteer-core";

const BASE = process.env.SF_CHECK_BASE || "https://app.usg.co.nz";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SIU = "south-island-united";
const SFU = (process.env.SF_SUPABASE_URL || "").replace(/\/+$/, "");
const SFK = process.env.SF_SUPABASE_SERVICE_ROLE_KEY || "";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

let failed = 0;
const is = (good: boolean, m: string, d = "") => { if (!good) failed++; console.log(`  ${good ? "ok  " : "FAIL"} ${m}${d ? ` — ${d}` : ""}`); };
const sf = (path: string, init: RequestInit = {}) =>
  fetch(`${SFU}/rest/v1/${path}`, { ...init, headers: { apikey: SFK, Authorization: `Bearer ${SFK}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers || {}) } });

const users: number[] = [];
const probeEmail = `verify-clubos-${Date.now()}@sf-test.invalid`;
let browser: any = null;

try {
  console.log(`\nSouthern Front tab — live against ${BASE}\n`);
  if (!SFU || !SFK) throw new Error("SF_SUPABASE_URL / SF_SUPABASE_SERVICE_ROLE_KEY not in the environment");

  const seed = await sf("sf_members", { method: "POST", body: JSON.stringify({
    first_name: "Verify", last_name: "Probe", email: probeEmail, phone: "0210000000", region: "Otago",
    consent_at: new Date().toISOString(), source: "clubos-verify", status: "ok" }) });
  is(seed.ok, "a probe member is seeded in the group's database", String(seed.status));

  const anon = await fetch(`${BASE}/api/admin/southern-front/members`);
  is(anon.status === 401, "the list refuses an anonymous caller", String(anon.status));

  const email = `_sf_${Date.now()}@usg.co.nz`;
  const pw = `T${Math.random().toString(36).slice(2)}!aA9`;
  const { rows: u } = await pool.query(
    `INSERT INTO users (email,first_name,last_name,password,role,active) VALUES ($1,'Southern','Probe',$2,'coach',true) RETURNING id`,
    [email, await bcrypt.hash(pw, 10)]);
  users.push(u[0].id);
  const { rows: org } = await pool.query(`SELECT id FROM organizations WHERE slug = $1`, [SIU]);
  await pool.query(`INSERT INTO user_organizations (user_id,organization_id,role,tabs) VALUES ($1,$2,'team_member',$3::jsonb)`,
    [u[0].id, org[0].id, JSON.stringify(["southern-front"])]);

  const login = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  is(login.ok, "an organiser-shaped account (SIU, this one tab) can sign in", String(login.status));
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  const WS = { cookie, "X-Workspace-Slug": SIU };

  const noWs = await fetch(`${BASE}/api/admin/southern-front/members`, { headers: { cookie } });
  is(noWs.status === 400, "no workspace header is refused, not guessed", String(noWs.status));

  const list = await fetch(`${BASE}/api/admin/southern-front/members`, { headers: WS });
  const body: any = await list.json().catch(() => ({}));
  is(list.status === 200 && body?.configured === true, "the list reads, and the server has its keys", `${list.status} configured=${body?.configured}`);
  is(Array.isArray(body?.members) && body.members.some((m: any) => m.email === probeEmail), "the probe member is in the list");
  is(body?.counts?.total === body?.members?.length, "the total is derived from the rows returned", `${body?.counts?.total} vs ${body?.members?.length}`);
  is(!JSON.stringify(body).includes("ip_hash") && !JSON.stringify(body).includes("user_agent"), "no ip hash or user agent leaves the server");

  for (const other of ["christchurch-united", "united-sports-group", "mini-football-leagues"]) {
    const r = await fetch(`${BASE}/api/admin/southern-front/members`, { headers: { cookie, "X-Workspace-Slug": other } });
    is(r.status !== 200, `asking from ${other} gets nothing`, String(r.status));
  }

  const csv = await fetch(`${BASE}/api/admin/southern-front/members.csv`, { headers: WS });
  const csvText = await csv.text();
  is(csv.status === 200 && csvText.includes(probeEmail), "the CSV downloads and holds the probe member", String(csv.status));

  // 🔴 The gate that matters for the organiser: this account must reach NOTHING else in SIU.
  for (const p of ["/api/admin/registrations", "/api/admin/performance/players", "/api/admin/camps", "/api/admin/people?limit=1"]) {
    const r = await fetch(`${BASE}${p}`, { headers: WS });
    is(r.status !== 200, `cannot read ${p}`, String(r.status));
  }

  browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" as any, args: ["--no-sandbox"] });
  const [cn, cv] = cookie.split("=");
  for (const size of [{ w: 1440, h: 900, label: "desktop" }, { w: 390, h: 844, label: "phone" }]) {
    const page = await browser.newPage();
    await page.setViewport({ width: size.w, height: size.h, deviceScaleFactor: 1, isMobile: size.w < 500 });
    await page.setCookie({ name: cn, value: cv, domain: new URL(BASE).hostname, path: "/", httpOnly: true, secure: true });
    await page.evaluateOnNewDocument((s: string) => { try { localStorage.setItem("clubos_workspace", s); } catch {} }, SIU);
    const errors: string[] = [];
    page.on("pageerror", (e: any) => errors.push(String(e)));
    await page.goto(`${BASE}/admin/southern-front`, { waitUntil: "networkidle0" });
    await page.waitForFunction((e: string) => (document.body.innerText || "").includes(e), { timeout: 20000 }, probeEmail).catch(() => {});
    const seen = await page.evaluate(() => {
      const de = document.documentElement;
      return { text: (document.body.innerText || "").slice(0, 6000), overflow: de.scrollWidth > de.clientWidth ? `${de.scrollWidth}>${de.clientWidth}` : "",
        links: [...document.querySelectorAll("a[href^='/admin']")].map((a) => a.getAttribute("href")) };
    });
    is(errors.length === 0, `[${size.label}] no runtime errors`, errors.join(" | "));
    is(!seen.overflow, `[${size.label}] no sideways overflow`, seen.overflow);
    is(/southern front/i.test(seen.text), `[${size.label}] the page mounts`);
    is(seen.text.includes(probeEmail), `[${size.label}] the probe member is VISIBLE, not an empty state`);
    is(!/not connected yet/i.test(seen.text), `[${size.label}] no "not connected" notice`);
    if (size.label === "desktop") {
      is(seen.links.includes("/admin/southern-front"), "the sidebar shows a Southern Front link", "");
      const others = seen.links.filter((h) => h && !["/admin/southern-front"].includes(h));
      console.log(`       other /admin links this account is shown: ${[...new Set(others)].join(", ") || "(none)"}`);
    }
    await page.screenshot({ path: `/Users/danielmeyn/Desktop/AIOS/DanielMeynOS/outputs/ui-preflight/southern-front-clubos-${size.label}.png` });
    await page.close();
  }
} catch (e: any) {
  failed++; console.log(`  FAIL threw — ${e?.message || e}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (SFU && SFK) await sf(`sf_members?email=eq.${encodeURIComponent(probeEmail)}`, { method: "DELETE" }).catch(() => {});
  for (const id of users) {
    await pool.query(`DELETE FROM user_organizations WHERE user_id = $1`, [id]).catch(() => {});
    await pool.query(`DELETE FROM users WHERE id = $1`, [id]).catch(() => {});
  }
  await pool.end();
  console.log(`\n${failed ? `${failed} FAILED` : "all checks passed"}\n`);
  process.exit(failed ? 1 : 0);
}
