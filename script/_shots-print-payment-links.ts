// Screenshots of Payment Links (admin) + the customer's pay page at 390 and 1440,
// on PRODUCTION, as a throwaway UP staff account holding only this tab. Makes one
// throwaway link (no email sent), opens the New link dialog, removes it all after.
//   OUT=/tmp/paylink-shots npx tsx --env-file=.env script/_shots-print-payment-links.ts
import pg from "pg";
import bcrypt from "bcryptjs";
import puppeteer from "puppeteer-core";

const BASE = "https://app.usg.co.nz";
const OUT = process.env.OUT || "/tmp/paylink-shots";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const email = `_paylinks_shots_${Date.now()}@usg.co.nz`;
const pw = `P${Math.random().toString(36).slice(2)}!aA9`;
const uid = (await db.query(`INSERT INTO users (email, first_name, last_name, password, role, active) VALUES ($1,'Dima','Probe',$2,'team_member',true) RETURNING id`, [email, await bcrypt.hash(pw, 10)])).rows[0].id;
await db.query(`INSERT INTO user_organizations (user_id, organization_id, role, tabs) VALUES ($1, 8, 'team_member', '["payment-links"]')`, [uid]);
const made: number[] = [];
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const problems: string[] = [];
try {
  const login = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  const H = { Cookie: cookie, "Content-Type": "application/json", "X-Workspace-Slug": "united-prints" };
  const mk: any = await (await fetch(`${BASE}/api/admin/print-payment-links`, {
    method: "POST", headers: H, body: JSON.stringify({
      customerName: "ZZ Paylink Test", customerCompany: "Hornby Rugby Club (TEST)", title: "Clubrooms banners (TEST)", emailCustomer: false,
      items: [
        { description: "3m × 1m mesh banner, hemmed with eyelets every 500mm", quantity: 2, unitInclGstCents: 18900 },
        { description: "Corflute A2 sponsor boards", quantity: 12, unitInclGstCents: 2450 },
      ],
    }),
  })).json();
  made.push(mk.id);
  const eq = cookie.indexOf("=");
  const name = cookie.slice(0, eq), value = cookie.slice(eq + 1);
  for (const [w, h] of [[390, 844], [1440, 900]] as const) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
    page.on("pageerror", (e) => problems.push(`${w} pageerror ${e.message}`));

    await page.goto(mk.url, { waitUntil: "networkidle2" });
    await page.waitForSelector('[data-testid="pay-link-summary"]', { timeout: 20000 });
    await page.waitForSelector("iframe[name^='__privateStripeFrame']", { timeout: 20000 }).catch(() => problems.push(`${w} no card form`));
    await new Promise((r) => setTimeout(r, 2000));
    await page.screenshot({ path: `${OUT}/pay-${w}.png`, fullPage: true });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 0) problems.push(`${w} pay page overflows by ${over}px`);

    await page.setCookie({ name, value, domain: "app.usg.co.nz", path: "/", secure: true, httpOnly: true });
    await page.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => localStorage.setItem("clubos_workspace", "united-prints"));
    await page.goto(`${BASE}/admin/print-payment-links`, { waitUntil: "networkidle2" });
    await page.waitForSelector('[data-testid="payment-link-row"]', { timeout: 20000 }).catch(() => problems.push(`${w} no rows`));
    await page.screenshot({ path: `${OUT}/admin-${w}.png` });
    const over2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over2 > 0) problems.push(`${w} admin overflows by ${over2}px`);
    const buttons = await page.$$("button");
    for (const b of buttons) {
      if (/New link/.test((await b.evaluate((n) => n.textContent)) || "")) { await b.click(); break; }
    }
    await new Promise((r) => setTimeout(r, 700));
    await page.screenshot({ path: `${OUT}/new-${w}.png` });
    await page.close();
  }
} finally {
  await browser.close();
  if (made.length) await db.query(`DELETE FROM print_orders WHERE id = ANY($1::int[]) AND customer_name='ZZ Paylink Test'`, [made]);
  await db.query(`DELETE FROM user_organizations WHERE user_id=$1`, [uid]);
  await db.query(`DELETE FROM users WHERE id=$1`, [uid]);
  await db.end();
}
console.log(problems.length ? problems.join("\n") : "no problems measured");
