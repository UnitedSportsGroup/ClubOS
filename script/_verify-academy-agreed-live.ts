// Live check: a family signs the 2027 Academy Player Agreement, lands on
// "thank you — pay here", and the checkout opens for them alone.
//
//   npx tsx --env-file=.env script/_verify-academy-agreed-live.ts [--shots /tmp/dir]
//
// Makes ONE probe agreement ("ZZ PROBE", a made-up player) directly in the
// database, reads the public pages as a stranger would, and deletes the probe.
// It never submits a registration and never creates a payment.
import pg from "pg";
import crypto from "node:crypto";
import puppeteer from "puppeteer-core";

const BASE = process.env.BASE || "https://join.cufc.co.nz";
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const shotsAt = process.argv.indexOf("--shots");
const SHOTS = shotsAt > -1 ? process.argv[shotsAt + 1] : null;
const TEMPLATE = 22, SLUG = "academy-u13-u17";
let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { cond ? (pass++, console.log("✓", name)) : (fail++, console.log("✗", name, got === undefined ? "" : JSON.stringify(got).slice(0, 300))); };
const tok = () => crypto.randomBytes(24).toString("base64url");
const get = async (path: string) => { const r = await fetch(BASE + path); return { status: r.status, body: await r.json().catch(() => null) as any }; };

(async () => {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  const signed = tok(), unsigned = tok();
  let docId: number | null = null, browser: any = null;
  try {
    const d = await c.query(
      `insert into esign_documents (organization_id, title, status, sent_at, completed_at, sequential, doc_type, template_id, template_data, source_pdf, doc_hash)
       values (1, 'ZZ PROBE — delete me', 'completed', now(), now(), true, 'native', $1, '{}'::jsonb, '', '') returning id`, [TEMPLATE]);
    docId = d.rows[0].id;
    const form = { player_name: "Zzprobe Testplayer", dob: "2013-05-04", team: "U14", school: "Probe High", player_email: "probe@example.invalid", player_phone: "0210000000",
      address: "1 Probe St", emergency_contact: "Pat Probe", emergency_phone: "0210000001", medical: "", guardian_name: "Pat Probe", guardian_relationship: "Parent", guardian_consent: true };
    await c.query(
      `insert into esign_signers (document_id, organization_id, name, email, signing_order, status, token, signature_name, signed_at, consented_at, is_form_signer, form_data)
       values ($1, 1, 'Zzprobe Testplayer', 'probe@example.invalid', 1, 'signed', $2, 'Zzprobe Testplayer', now(), now(), true, $3::jsonb)`, [docId, signed, JSON.stringify(form)]);
    const d2 = await c.query(
      `insert into esign_documents (organization_id, title, status, sequential, doc_type, template_id, template_data, source_pdf, doc_hash)
       values (1, 'ZZ PROBE unsigned — delete me', 'sent', true, 'native', $1, '{}'::jsonb, '', '') returning id`, [TEMPLATE]);
    await c.query(`insert into esign_signers (document_id, organization_id, name, email, signing_order, status, token, is_form_signer) values ($1, 1, 'Zz Unsigned', 'probe2@example.invalid', 1, 'pending', $2, true)`, [d2.rows[0].id, unsigned]);
    const doc2 = d2.rows[0].id;

    // ── the feed ──
    const a = await get(`/api/public/agreed/${signed}`);
    ok("signed agreement → 200", a.status === 200, a);
    const y = a.body?.yearQuote, t = a.body?.termQuote;
    ok("Term 1 only = $830", t?.totalCents === 83000, t);
    const now = Date.now();
    const expectBps = now <= Date.parse("2027-01-17T23:59:59+13:00") ? 1000 : now <= Date.parse("2027-01-31T23:59:59+13:00") ? 500 : 0;
    ok(`full year discount in force = ${expectBps / 100}%`, y?.discountBps === expectBps, y);
    ok("full year: $3,320 less the discount, to the cent", y?.subtotalCents === 332000 && y?.totalCents === 332000 - Math.round(332000 * expectBps / 10000) && y.subtotalCents - y.discountCents === y.totalCents, y);
    if (expectBps === 1000) {
      ok("10% is $2,988 (saves $332)", y.totalCents === 298800 && y.discountCents === 33200, y);
      ok("deadline is Sun 17 Jan 2027 11:59pm NZ", Date.parse(y.discountUntil) === Date.parse("2027-01-17T23:59:59+13:00"), y.discountUntil);
      ok("then 5% to Sun 31 Jan", y.discountNext?.bps === 500 && Date.parse(y.discountNext.until) === Date.parse("2027-01-31T23:59:59+13:00"), y.discountNext);
    }
    ok("born 2013 → the U13–U15 option", /U13/.test(a.body?.option?.name ?? ""), a.body?.option);
    ok("Term 1 2027", a.body?.term?.termNumber === 1 && a.body?.term?.year === 2027, a.body?.term);
    ok("prefill carries what they typed, nothing more", a.body?.prefill?.child?.firstName === "Zzprobe" && a.body.prefill.child.dateOfBirth === "2013-05-04" && a.body.prefill.guardian.firstName === "Pat" && a.body.prefill.emergency.phone === "0210000001" && !("phone" in a.body.prefill.guardian), a.body?.prefill);
    ok("not marked paid", a.body?.paid === false);
    ok("server clock is sent for the countdown", Math.abs(Date.parse(a.body?.serverNow) - Date.now()) < 120000, a.body?.serverNow);
    ok("unsigned agreement → 404", (await get(`/api/public/agreed/${unsigned}`)).status === 404);
    ok("made-up token → 404", (await get(`/api/public/agreed/${tok()}`)).status === 404);
    ok("junk token → 404", (await get(`/api/public/agreed/nope`)).status === 404);

    // ── the invitation ──
    const closed = await get(`/api/public/academy/programmes/${SLUG}`);
    ok("Academy is still CLOSED to the public", closed.status === 200 && closed.body?.programme?.registrationOpen === false, closed.body?.programme?.registrationOpen);
    ok("a made-up token does not open it", (await get(`/api/public/academy/programmes/${SLUG}?agreement=${tok()}`)).body?.programme?.registrationOpen === false);
    ok("an UNSIGNED agreement does not open it", (await get(`/api/public/academy/programmes/${SLUG}?agreement=${unsigned}`)).body?.programme?.registrationOpen === false);
    const open = await get(`/api/public/academy/programmes/${SLUG}?agreement=${signed}`);
    ok("a SIGNED agreement opens it", open.body?.programme?.registrationOpen === true, open.body?.programme);
    ok("full year is offered (Term 1)", open.body?.programme?.allowFullYear === true);
    const yq = (open.body?.quotes ?? []).filter((q: any) => q.plan === "year");
    ok("checkout quotes match the pay page", yq.length === 2 && yq.every((q: any) => q.totalCents === y?.totalCents && q.discountBps === expectBps), yq);
    ok("every term quote is $830", (open.body?.quotes ?? []).filter((q: any) => q.plan === "term").every((q: any) => q.totalCents === 83000));
    const pre = await get(`/api/public/academy/programmes/pre-academy-u9-u12`);
    const preYear = (pre.body?.quotes ?? []).find((q: any) => q.plan === "year");
    // Since 27 Dec 2026 Pre-Academy carries the same early-bird ladder as the Academy.
    ok("Pre-Academy year quote follows the same ladder as the Academy", !!preYear && preYear.discountBps === expectBps && preYear.subtotalCents === 168000, preYear);

    // ── the pages, in a real browser ──
    browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" as any, args: ["--no-sandbox"] });
    for (const [w, h, tag] of [[390, 844, "phone"], [1440, 900, "desktop"]] as const) {
      const page = await browser.newPage();
      const errs: string[] = [];
      page.on("pageerror", (e: any) => errs.push(String(e.message)));
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
      await page.goto(`${BASE}/agreed/${signed}`, { waitUntil: "networkidle2", timeout: 60000 });
      await page.waitForSelector('[data-testid="agreed-thanks"]', { timeout: 30000 });
      const info = await page.evaluate(() => ({
        text: document.body.innerText,
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        year: (document.querySelector('[data-testid="agreed-pay-year"]') as HTMLAnchorElement | null)?.href ?? null,
        term: (document.querySelector('[data-testid="agreed-pay-term"]') as HTMLAnchorElement | null)?.href ?? null,
        timer: !!document.querySelector('[data-testid="agreed-countdown"]'),
        bg: getComputedStyle(document.querySelector('[data-testid="agreed-thanks"]')!.parentElement!.parentElement!).backgroundColor,
      }));
      ok(`${tag}: thanks the player by first name`, /received Zzprobe's agreement/i.test(info.text), info.text.slice(0, 200));
      ok(`${tag}: no sideways scroll`, !info.overflow);
      ok(`${tag}: full-year button → checkout with the agreement + plan`, !!info.year && info.year.includes(`/academy/${SLUG}?agreement=${signed}&plan=year&option=`), info.year);
      ok(`${tag}: term button → checkout`, !!info.term && info.term.includes("plan=term"), info.term);
      if (expectBps > 0) {
        ok(`${tag}: countdown is drawn`, info.timer);
        ok(`${tag}: shows the discounted year price`, info.text.includes(expectBps === 1000 ? "$2,988" : "$3,154") && info.text.includes("$3,320"), null);
        const s1 = await page.$eval('[data-testid="agreed-countdown"]', (e: any) => e.innerText);
        await new Promise((r) => setTimeout(r, 2200));
        const s2 = await page.$eval('[data-testid="agreed-countdown"]', (e: any) => e.innerText);
        ok(`${tag}: countdown ticks`, s1 !== s2, [s1, s2]);
      }
      ok(`${tag}: $830 term price shown`, info.text.includes("$830"));
      ok(`${tag}: no page errors`, errs.length === 0, errs);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/agreed-${tag}.png`, fullPage: true });

      // On to the checkout the way the button goes.
      await page.goto(info.year!, { waitUntil: "networkidle2", timeout: 60000 });
      await page.waitForSelector('[data-testid="plan-year"]', { timeout: 30000 });
      await new Promise((r) => setTimeout(r, 1200));
      const co = await page.evaluate(() => ({ text: document.body.innerText, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 }));
      ok(`${tag}: checkout opens (not "registrations aren't open")`, !/aren.t open/i.test(co.text), co.text.slice(0, 300));
      ok(`${tag}: checkout shows the same full-year price and %`, co.text.includes(expectBps === 1000 ? "$2,988" : expectBps === 500 ? "$3,154" : "$3,320") && (expectBps === 0 || co.text.includes(`(${expectBps / 100}%)`)), null);
      ok(`${tag}: checkout no sideways scroll`, !co.overflow);
      ok(`${tag}: checkout no page errors`, errs.length === 0, errs);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/checkout-${tag}.png`, fullPage: true });
      await page.close();
    }
    // A stranger at the same checkout sees it closed.
    const page = await browser.newPage();
    await page.goto(`${BASE}/academy/${SLUG}`, { waitUntil: "networkidle2", timeout: 60000 });
    await new Promise((r) => setTimeout(r, 1500));
    ok("a stranger's checkout has no pay-plan picker", !(await page.$('[data-testid="plan-year"]')));
    await page.close();

    await c.query(`delete from esign_documents where id = $1`, [doc2]);
  } catch (e: any) {
    fail++; console.log("✗ threw:", e.message);
  } finally {
    if (browser) await browser.close().catch(() => {});
    const del = await c.query(`delete from esign_documents where title like 'ZZ PROBE%' returning id`);
    const left = await c.query(`select count(*)::int n from esign_signers where email like 'probe%@example.invalid'`);
    console.log(`cleanup: removed ${del.rowCount} probe document(s); probe signers left: ${left.rows[0].n}`);
    await c.end();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
