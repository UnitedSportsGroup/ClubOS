// Camp shirts on production, as an ORDINARY United Prints admin: the job's "up to date" stamp and
// per-size done counts (changes one count, then puts progress_json back exactly), Shop Orders →
// SIU Camps (every child, exports) and Shop Orders → Analytics. Screenshots to /tmp/camp-shirts-shots.
//   npx tsx --env-file=.env script/_verify-camp-shirts-browser.ts
import pg from "pg"; import bcrypt from "bcryptjs"; import crypto from "crypto"; import fs from "fs";
import puppeteer from "puppeteer-core"; import { execFileSync } from "child_process";
const BASE = "https://app.usg.co.nz", CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", OUT = "/tmp/camp-shirts-shots";
fs.mkdirSync(OUT, { recursive: true });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
let pass = 0; const fails: string[] = []; const ok = (l: string, c: boolean, d = "") => { if (c) { pass++; console.log(`  ✓ ${l}`); } else { fails.push(l); console.log(`  ✗ ${l} ${d}`); } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let userId: number | null = null, browser: any = null;
const link = (await pool.query(`SELECT print_order_id, progress_json FROM camp_shirt_orders WHERE group_key='siu-queenstown-2026'`)).rows[0];
const ORDER = link.print_order_id;
try {
  const email = `shirtprobe-${crypto.randomBytes(5).toString("hex")}@example.com`, password = crypto.randomBytes(16).toString("base64url");
  userId = (await pool.query(`INSERT INTO users (email, first_name, last_name, password, role, active) VALUES ($1,'Shirt','Probe',$2,'coach',true) RETURNING id`, [email, await bcrypt.hash(password, 10)])).rows[0].id;
  await pool.query(`INSERT INTO user_organizations (user_id, organization_id, role, tabs) VALUES ($1,8,'admin',NULL)`, [userId]);
  const h = execFileSync("curl", ["-s", "-D", "-", "-o", "/dev/null", "-X", "POST", "-H", "Content-Type: application/json", "-d", JSON.stringify({ email, password }), `${BASE}/api/auth/login`]).toString();
  const [cn, cv] = (h.match(/^set-cookie:\s*(.+)$/im)?.[1] ?? "").split(";")[0].split("=");
  browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" });
  for (const [vw, vh, tag] of [[1440, 900, "desk"], [390, 844, "phone"]] as const) {
    const p = await browser.newPage(); const errs: string[] = []; p.on("pageerror", (e: any) => errs.push(String(e)));
    await p.setViewport({ width: vw, height: vh, deviceScaleFactor: 2 });
    await p.setCookie({ name: cn, value: cv, domain: "app.usg.co.nz", path: "/", httpOnly: true, secure: true });
    await p.goto(`${BASE}/admin`, { waitUntil: "networkidle2" });
    await p.evaluate(() => localStorage.setItem("clubos_workspace", "united-prints"));

    await p.goto(`${BASE}/admin/print-orders/${ORDER}`, { waitUntil: "networkidle2" });
    await p.waitForSelector('[data-testid="camp-shirt-progress"]', { timeout: 15000 }).catch(() => {});
    const stamp = await p.$eval('[data-testid="camp-shirt-sync"]', (e: any) => e.innerText).catch(() => "");
    ok(`${tag}: job shows the sync stamp`, /Up to date|Last checked|Not checked/.test(stamp), stamp.slice(0, 120));
    const rows = await p.$$('[data-testid^="shirt-row-"]');
    ok(`${tag}: one row per size`, rows.length >= 8, String(rows.length));
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(`${tag}: no sideways scroll on the job`, wide <= 1, String(wide));
    if (tag === "desk") {
      const plus = (await p.$$('[data-testid^="shirt-row-"] button[aria-label="One more done"]'))[0];
      await plus.click();
      await sleep(2500);
      const saved = (await pool.query(`SELECT progress_json FROM camp_shirt_orders WHERE print_order_id=$1`, [ORDER])).rows[0].progress_json;
      ok("desk: a + tap saves a done count with who did it", Object.values<any>(saved).some((x) => x.done === 1 && x.by === "Shirt Probe"), JSON.stringify(saved));
      await p.reload({ waitUntil: "networkidle2" }); await sleep(1500);
      const txt = await p.$eval('[data-testid="camp-shirt-progress"]', (e: any) => e.innerText).catch(() => "");
      ok("desk: total reads 1 of 40 after reload", /1\s+of\s+40 done/.test(txt), txt.slice(0, 80));
    }
    await p.screenshot({ path: `${OUT}/job-${tag}.png`, fullPage: false });

    await p.goto(`${BASE}/admin/shop-orders/camps`, { waitUntil: "networkidle2" });
    await p.waitForSelector('[data-testid="camp-shirts-list"] tbody tr', { timeout: 15000 }).catch(() => {});
    const trs = await p.$$('[data-testid="camp-shirts-list"] tbody tr');
    ok(`${tag}: SIU Camps lists every child`, trs.length >= 40, String(trs.length));
    ok(`${tag}: export buttons`, !!(await p.$('[data-testid="export-xlsx"]')) && !!(await p.$('[data-testid="export-pdf"]')));
    const wideC = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(`${tag}: no sideways scroll on SIU Camps`, wideC <= 1, String(wideC));
    await p.screenshot({ path: `${OUT}/camps-${tag}.png`, fullPage: false });

    await p.goto(`${BASE}/admin/shop-orders/analytics?period=all`, { waitUntil: "networkidle2" });
    await p.waitForFunction(() => /By month/.test(document.body.innerText), { timeout: 15000 }).catch(() => {});
    const at = await p.evaluate(() => document.body.innerText);
    ok(`${tag}: analytics shows by store + by month`, /By store/.test(at) && /By month/.test(at), at.slice(0, 200));
    const wideA = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(`${tag}: no sideways scroll on analytics`, wideA <= 1, String(wideA));
    await p.screenshot({ path: `${OUT}/analytics-${tag}.png`, fullPage: true });
    if (tag === "desk") ok("desk: sidebar shows SIU Camps under Shop Orders", /SIU Camps/.test(at));
    ok(`${tag}: no page errors`, errs.length === 0, errs.join(" | "));
    await p.close();
  }
} finally {
  await pool.query(`UPDATE camp_shirt_orders SET progress_json=$2 WHERE print_order_id=$1`, [ORDER, JSON.stringify(link.progress_json ?? {})]);
  if (browser) await browser.close().catch(() => {});
  if (userId) { await pool.query(`DELETE FROM user_organizations WHERE user_id=$1`, [userId]); await pool.query(`DELETE FROM users WHERE id=$1`, [userId]).catch(() => pool.query(`UPDATE users SET active=false WHERE id=$1`, [userId])); }
  await pool.end(); console.log(`\n${pass} passed, ${fails.length} failed`); if (fails.length) process.exit(1);
}
