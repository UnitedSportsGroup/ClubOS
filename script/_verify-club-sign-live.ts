// Proves the one-off "sign for the club" link on PRODUCTION against a PROBE
// copy of a template (never the real one), then removes everything it made.
//   npx tsx --env-file=.env script/_verify-club-sign-live.ts [templateIdToCopy=22]
import pg from "pg";
import puppeteer from "puppeteer-core";
import { randomBytes } from "crypto";
const BASE = process.env.BASE ?? "https://join.cufc.co.nz";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SRC = Number(process.argv[2] ?? 22);
const SHOTS = process.env.SHOTS ?? "/tmp/travis";
let pass = 0, fail = 0;
const ok = (c: any, m: string) => { c ? pass++ : fail++; console.log(`${c ? "✓" : "✗"} ${m}`); };
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const tok = () => randomBytes(24).toString("base64url");
let tplId = 0; const live = tok(), expired = tok();
let browser: any;
try {
  const before = (await c.query(`select settings->'openLink' ol from esign_templates where id=$1`, [SRC])).rows[0].ol;
  tplId = (await c.query(`insert into esign_templates (organization_id, slug, name, description, brand, content, variables, form, settings, active)
    select organization_id, 'zz-probe-club-sign-' || $2, 'ZZ PROBE club sign', description, brand, content, variables, form, (settings - 'openLink') || '{"published":true}'::jsonb, true from esign_templates where id=$1 returning id`, [SRC, live.slice(0, 8)])).rows[0].id;
  await c.query(`insert into esign_club_sign_invites (template_id,user_id,token,expires_at) values ($1,1,$2,now()+interval '1 hour')`, [tplId, live]);
  await c.query(`insert into esign_club_sign_invites (template_id,user_id,token,created_at,expires_at) values ($1,1,$2,now()-interval '2 days',now()-interval '1 day')`, [tplId, expired]);
  const j = async (path: string, body?: any) => { const r = await fetch(BASE + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); return { s: r.status, b: await r.json().catch(() => ({})) as any }; };

  ok((await j(`/api/public/club-sign/${tok()}`)).s === 404, "unknown token → 404");
  const g = await j(`/api/public/club-sign/${live}`);
  ok(g.s === 200 && g.b.state === "open" && g.b.familyUrl === null && g.b.signerName, `open invite reads open, names the signer (${g.b.signerName})`);
  ok(!JSON.stringify(g.b).includes("@"), "no email address in the public answer");
  ok((await j(`/api/public/club-sign/${expired}`)).b.state === "expired", "expired invite reads expired");
  ok((await j(`/api/public/club-sign/${expired}`, { signatureName: "X Y", signatureImage: "data:image/png;base64,AAAA", consent: true })).s === 410, "expired invite refuses a signature (410)");
  ok((await j(`/api/public/club-sign/${live}`, { signatureName: "X Y", signatureImage: "data:image/png;base64,AAAA", consent: false })).s === 400, "no consent tick → 400");
  ok((await j(`/api/public/club-sign/${live}`, { signatureName: "X Y", consent: true })).s === 400, "no drawn signature → 400");
  ok((await c.query(`select used_at from esign_club_sign_invites where token=$1`, [live])).rows[0].used_at === null, "refused attempts did not use the link up");

  browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" as any, args: ["--no-sandbox"] });
  for (const [w, h, label] of [[1440, 900, "desktop"], [390, 844, "phone"]] as const) {
    const p = await browser.newPage(); await p.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: w < 500, hasTouch: w < 500 });
    const errs: string[] = []; p.on("pageerror", (e: any) => errs.push(String(e)));
    await p.goto(`${BASE}/club-sign/${live}`, { waitUntil: "networkidle2" });
    await p.waitForSelector('[data-testid="club-sign-form"]', { timeout: 20000 });
    const m = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, btn: (document.querySelector('[data-testid="club-sign-submit"]') as HTMLElement).getBoundingClientRect().height, dis: (document.querySelector('[data-testid="club-sign-submit"]') as HTMLButtonElement).disabled, name: (document.querySelector('[data-testid="club-sign-name"]') as HTMLInputElement).value }));
    ok(m.over <= 0, `${label}: no sideways overflow`); ok(m.btn >= 44, `${label}: sign button ${m.btn}px tall`);
    ok(m.dis, `${label}: button is off until signed and ticked`); ok(m.name.length > 2, `${label}: name is prefilled (${m.name})`);
    ok(errs.length === 0, `${label}: no page errors ${errs.join(" | ")}`);
    await p.screenshot({ path: `${SHOTS}/club-sign-${label}.png`, fullPage: true });
    if (label === "phone") {
      const box = await (await p.$('[data-testid="club-sign-pad"] canvas'))!.boundingBox();
      await p.mouse.move(box!.x + 30, box!.y + 90); await p.mouse.down();
      for (let i = 0; i < 12; i++) await p.mouse.move(box!.x + 30 + i * 20, box!.y + 90 + (i % 2 ? -35 : 35), { steps: 4 });
      await p.mouse.up();
      await p.click('[data-testid="club-sign-consent"]');
      await p.waitForFunction(() => !(document.querySelector('[data-testid="club-sign-submit"]') as HTMLButtonElement).disabled, { timeout: 5000 });
      await p.screenshot({ path: `${SHOTS}/club-sign-phone-filled.png`, fullPage: true });
      await p.click('[data-testid="club-sign-submit"]');
      await p.waitForSelector('[data-testid="club-sign-done"]', { timeout: 20000 });
      const url = await p.$eval('[data-testid="club-sign-family-url"]', (e: any) => e.textContent);
      ok(/^https:\/\/join\.cufc\.co\.nz\/agree\/[A-Za-z0-9_-]{20,}$/.test(url), `phone: signed, family link shown (${url.slice(0, 40)}…)`);
      ok(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth <= 0), "phone: done screen has no overflow");
      const ch = await p.$eval('[data-testid="club-sign-copy"]', (e: any) => e.getBoundingClientRect().height);
      ok(ch >= 44, `phone: copy button ${ch}px tall`);
      await p.screenshot({ path: `${SHOTS}/club-sign-phone-done.png`, fullPage: true });
      const ol = (await c.query(`select settings->'openLink' ol from esign_templates where id=$1`, [tplId])).rows[0].ol;
      ok(ol?.enabled === true && ol.clubSignature?.userId === 1 && String(ol.clubSignature?.image ?? "").startsWith("data:image/png") && url.endsWith(ol.token), "database: link open, signature stored against the invited person");
      ok((await j(`/api/public/agree/${ol.token}`)).s === 200, "the family link answers");
      ok((await j(`/api/public/club-sign/${live}`, { signatureName: "Someone Else", signatureImage: "data:image/png;base64,AAAA", consent: true })).s === 409, "second signature refused (409)");
      const again = await j(`/api/public/club-sign/${live}`);
      ok(again.b.state === "signed" && again.b.familyUrl === url, "re-opening the link shows the family link, not the form");
    }
    await p.close();
  }
  const after = (await c.query(`select settings->'openLink' ol from esign_templates where id=$1`, [SRC])).rows[0].ol;
  ok(JSON.stringify(before) === JSON.stringify(after), `the real template ${SRC} was not touched`);
} finally {
  if (browser) await browser.close();
  if (tplId) {
    await c.query(`delete from esign_club_sign_invites where template_id=$1`, [tplId]);
    await c.query(`delete from esign_templates where id=$1 and name='ZZ PROBE club sign'`, [tplId]);
    const left = (await c.query(`select count(*)::int n from esign_templates where name='ZZ PROBE club sign'`)).rows[0].n;
    console.log(left === 0 ? "cleaned up" : `!! ${left} probe template(s) left`);
  }
  await c.end();
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
