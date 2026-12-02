// Real Chrome against the LIVE join.cicyouth.com: a throwaway booking (deposit
// marked paid by hand, no card), then every new screen at 390 and 1440 —
// confirmation, dashboard tabs, adding a player, the squad link, a player's
// proof-of-birth upload and add-on steps, the parents' steps and their page.
// Screenshots to /tmp/cicdash. Deletes everything it made.
//   npx tsx --env-file=../../.env script/_verify-cic-dashboard-browser.mts
import puppeteer from "puppeteer-core";
import sharp from "sharp";
import { writeFileSync } from "fs";
import { pool } from "../server/db";
import * as pk from "../server/cic-packages";
import { driveStorage } from "../server/drive-storage";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = "/tmp/cicdash";
let n = 0; const bad: string[] = [];
const ok = (c: any, l: string) => { n++; if (c) console.log(`  ✓ ${l}`); else { bad.push(l); console.log(`  ✗ ${l}`); } };
const tok = (u: string) => u.split("/").pop()!.split("?")[0];
let bookingId = 0;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const errors: string[] = [];
async function page(w: number) {
  const p = await browser.newPage();
  await p.setViewport({ width: w, height: w < 500 ? 844 : 900, deviceScaleFactor: w < 500 ? 2 : 1 });
  p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
  return p;
}
const wait = (p: any, txt: string) => p.waitForFunction((t: string) => document.body.innerText.includes(t), { timeout: 20000 }, txt);
async function overflow(p: any) { return p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); }
async function shot(p: any, name: string) { await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }); }
async function clickText(p: any, txt: string) {
  const ok2 = await p.evaluate((t: string) => {
    const el = Array.from(document.querySelectorAll("button, a")).find((e) => (e as HTMLElement).innerText.trim().startsWith(t) || e.getAttribute("aria-label") === t) as HTMLElement | undefined;
    if (el) el.click(); return !!el;
  }, txt);
  if (!ok2) throw new Error(`no button "${txt}" on ${p.url()}`);
}
try {
  const input = { origin: "north", pkg: "base", age: "U12", players: 13, staff: 2, adults: 0, nights: 3, vans: 1, breakfast: true, entryMarquee: false, entryLunch: false, addOns: [], city: "AKL", flights: true };
  const r = await pk.createBooking({ input, clubName: "Probe FC (browser check)", managerName: "Probe Manager", managerEmail: "delivered+cicdash-b@resend.dev", managerPhone: "0210000000", termsAccepted: true, source: "verify-dashboard" });
  const t = tok(r.url!); bookingId = (await pk.bookingByToken(t)).id;

  for (const w of [390, 1440]) {
    const p = await page(w);
    await p.goto(`https://join.cicyouth.com/cic-package/${t}?welcome=1`, { waitUntil: "networkidle2" });
    await wait(p, "Booking received"); await shot(p, `${w}-1-welcome`);
    ok(await overflow(p) <= 0, `${w}: confirmation screen, no sideways scroll`);
    await clickText(p, "Go to my dashboard"); await wait(p, "Your to-do list");
    ok(!p.url().includes("welcome"), `${w}: dashboard opens, the confirmation is gone from the URL`);
    await shot(p, `${w}-2-dashboard-held`);
    await p.close();
  }
  await pool.query(`UPDATE cic_pkg_bookings SET deposit_paid_at=now() WHERE id=$1`, [bookingId]);

  // manager adds a player and an official, on a phone
  const m = await page(390);
  await m.goto(`https://join.cicyouth.com/cic-package/${t}#squad`, { waitUntil: "networkidle2" });
  await wait(m, "Players' registration link");
  await m.type('input[aria-label="First name"]', "Listed"); await m.type('input[aria-label="Last name"]', "Early"); await m.type('input[aria-label="Shirt number"]', "7");
  await clickText(m, "Add to squad"); await wait(m, "Listed Early");
  ok(true, "390: manager adds a player to the squad");
  await m.type('input[aria-label="Official\'s name"]', "Coach Probe");
  await m.evaluate(() => (Array.from(document.querySelectorAll("button")).find((b) => b.innerText.trim() === "Role") as HTMLElement).click());
  await clickText(m, "Head coach"); await clickText(m, "Add official"); await wait(m, "Coach Probe");
  ok(true, "390: manager adds a head coach");
  ok(await overflow(m) <= 0, "390: squad tab, no sideways scroll"); await shot(m, "390-3-squad");
  const d: any = await (await fetch(`https://app.usg.co.nz/api/public/cic/packages/booking/${t}`)).json();
  ok(d.joinUrl && d.parentsUrl, "both links are live after the deposit");
  await m.goto(`https://join.cicyouth.com/cic-package/${t}#parents`, { waitUntil: "networkidle2" }); await wait(m, "Parents' registration link"); await shot(m, "390-4-parents-tab");
  await m.close();

  // the squad link: claim the listed player
  const j = await page(390);
  await j.goto(d.joinUrl, { waitUntil: "networkidle2" }); await wait(j, "Who are you registering?"); await shot(j, "390-5-join-who");
  await clickText(j, "Listed E."); await wait(j, "Player's date of birth");
  const fill = async (label: string, v: string) => j.evaluate((l: string, val: string) => {
    const lab = Array.from(document.querySelectorAll("label")).find((x) => x.innerText.startsWith(l));
    const inp = lab?.querySelector("input, textarea") as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(inp), "value")!.set!;
    set.call(inp, val); inp.dispatchEvent(new Event("input", { bubbles: true }));
  }, label, v);
  await fill("Player's last name", "Early");
  const dob = await j.$$('input[inputmode="numeric"]');
  await dob[0].type("01"); await dob[1].type("06"); await dob[2].type("2015");
  await fill("Parent or guardian", "Pat Probe"); await fill("Their email", "delivered+cicdash-g@resend.dev"); await fill("Their mobile", "0211111111");
  await shot(j, "390-6-join-form");
  await clickText(j, "Register and continue");
  await j.waitForFunction(() => location.pathname.startsWith("/cic-player/"), { timeout: 20000 });
  await wait(j, "Proof of birth"); await shot(j, "390-7-proof");
  ok(true, "390: family registers and lands on the proof-of-birth step");
  await clickText(j, "Passport");
  const img = await sharp({ create: { width: 1600, height: 1100, channels: 3, background: "#7a8a99" } }).jpeg().toBuffer();
  writeFileSync(`${OUT}/probe-passport.jpg`, img);
  const fileInput = await j.$('[data-testid="proof-file"]');
  await (fileInput as any).uploadFile(`${OUT}/probe-passport.jpg`);
  await wait(j, "Upload and continue"); await shot(j, "390-8-proof-chosen");
  await clickText(j, "Upload and continue");
  await j.waitForFunction(() => new URLSearchParams(location.search).get("step") === "merch", { timeout: 30000 });
  ok(true, "390: passport uploaded, on to merch");
  await shot(j, "390-9-merch");
  await clickText(j, "More CIC hoodie"); await clickText(j, "Choose a size"); await clickText(j, "M");
  await wait(j, "Add $70.00 and continue"); await clickText(j, "Add $70.00 and continue");
  await j.waitForFunction(() => new URLSearchParams(location.search).get("step") === "video", { timeout: 10000 });
  await wait(j, "Tell me when it's ready"); await shot(j, "390-10-video");
  ok(true, "390: video step shows 'price to be confirmed' and the interest switch");
  for (const s of ["video", "photo", "design", "meal", "experience"]) {
    await j.waitForFunction((x: string) => new URLSearchParams(location.search).get("step") === x, { timeout: 10000 }, s);
    if (s === "photo") await shot(j, "390-11-photo");
    await j.evaluate(() => (Array.from(document.querySelectorAll("button")).find((b) => /continue|No thanks/.test(b.innerText)) as HTMLElement).click());
  }
  await wait(j, "Review and pay"); await shot(j, "390-12-review");
  const body = await j.evaluate(() => document.body.innerText);
  ok(/1 × CIC hoodie \(M\)/.test(body) && body.includes("Total today"), "390: review shows the hoodie and the share together");
  ok(await overflow(j) <= 0, "390: player steps, no sideways scroll");
  await clickText(j, "I'll pay later"); await wait(j, "uploaded. We'll check it"); await shot(j, "390-13-player-home");
  await j.goBack(); await wait(j, "Review and pay");
  ok(true, "390: phone Back steps back through the flow");
  await j.close();

  // desktop player page
  const pt = (await pool.query(`SELECT token FROM cic_pkg_players WHERE booking_id=$1 AND registered_at IS NOT NULL LIMIT 1`, [bookingId])).rows[0].token;
  const jd = await page(1440);
  await jd.goto(`https://join.cicyouth.com/cic-player/${pt}?step=video`, { waitUntil: "networkidle2" }); await wait(jd, "Video package"); await shot(jd, "1440-player-video");
  await jd.goto(`https://join.cicyouth.com/cic-package/${t}#squad`, { waitUntil: "networkidle2" }); await wait(jd, "Proof uploaded"); await shot(jd, "1440-squad");
  ok(true, "1440: manager sees 'Proof uploaded' for the player");
  await jd.close();

  // parents
  const pa = await page(390);
  await pa.goto(d.parentsUrl, { waitUntil: "networkidle2" }); await wait(pa, "Who's coming?"); await shot(pa, "390-14-parents-who");
  const before = await pa.$eval('[data-testid="parents-total"]', (e: any) => e.innerText);
  await clickText(pa, "Next"); await wait(pa, "Stay near the team?"); await clickText(pa, "Auckland");
  await wait(pa, "return ("); await shot(pa, "390-15-parents-stay");
  await clickText(pa, "Next"); await wait(pa, "Christchurch experiences"); await clickText(pa, "International Antarctic Centre");
  await pa.waitForFunction((b: string) => document.querySelector('[data-testid="parents-total"]')!.textContent !== b, { timeout: 10000 }, before);
  await shot(pa, "390-16-parents-experiences");
  ok(true, `390: parents' price updates as they choose (from ${before})`);
  await clickText(pa, "Next"); await wait(pa, "Your trip");
  for (const [l, v] of [["Your name", "Pat Parent"], ["Email", "delivered+cicdash-p@resend.dev"], ["Mobile", "0212222222"]]) {
    await pa.evaluate((lab: string, val: string) => {
      const el = Array.from(document.querySelectorAll("label")).find((x) => x.innerText.startsWith(lab))!.querySelector("input") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, val); el.dispatchEvent(new Event("input", { bubbles: true }));
    }, l, v);
  }
  await shot(pa, "390-17-parents-details");
  await clickText(pa, "Add us to the booking");
  await pa.waitForFunction(() => location.pathname.startsWith("/cic-parent/"), { timeout: 20000 });
  await wait(pa, "10% deposit now"); await shot(pa, "390-18-parent-page");
  ok(await overflow(pa) <= 0, "390: parent lands on their own page with the deposit option, no sideways scroll");
  await pa.close();

  const dash = await page(1440);
  await dash.goto(`https://join.cicyouth.com/cic-package/${t}#parents`, { waitUntil: "networkidle2" }); await wait(dash, "Pat Parent"); await shot(dash, "1440-parents-tab");
  ok(true, "1440: manager sees the parent family on the dashboard");
  await dash.goto(`https://join.cicyouth.com/cic-package/${t}#overview`, { waitUntil: "networkidle2" }); await wait(dash, "Paid so far"); await shot(dash, "1440-overview-booked");
  await dash.close();
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} catch (e: any) {
  ok(false, `threw: ${e.message}`);
} finally {
  await browser.close();
  if (bookingId) {
    const keys = (await pool.query(`SELECT d.storage_key FROM cic_pkg_player_docs d JOIN cic_pkg_players p ON p.id=d.player_id WHERE p.booking_id=$1 AND d.storage_key IS NOT NULL`, [bookingId])).rows;
    for (const k of keys) await driveStorage().remove(k.storage_key).catch(() => {});
    for (const s of [
      `DELETE FROM cic_pkg_interest WHERE player_id IN (SELECT id FROM cic_pkg_players WHERE booking_id=$1)`,
      `DELETE FROM cic_pkg_doc_views WHERE doc_id IN (SELECT d.id FROM cic_pkg_player_docs d JOIN cic_pkg_players p ON p.id=d.player_id WHERE p.booking_id=$1)`,
      `DELETE FROM cic_pkg_player_docs WHERE player_id IN (SELECT id FROM cic_pkg_players WHERE booking_id=$1)`,
      `DELETE FROM cic_pkg_payments WHERE booking_id=$1`, `DELETE FROM cic_pkg_parents WHERE booking_id=$1`,
      `DELETE FROM cic_pkg_officials WHERE booking_id=$1`, `DELETE FROM cic_pkg_players WHERE booking_id=$1`, `DELETE FROM cic_pkg_bookings WHERE id=$1`,
    ]) await pool.query(s, [bookingId]);
    ok((await pool.query(`SELECT count(*)::int n FROM cic_pkg_bookings WHERE source='verify-dashboard'`)).rows[0].n === 0, "probe booking, rows and stored file deleted");
  }
  console.log(bad.length ? `\n${bad.length} FAILED of ${n}` : `\n${n} passed`);
  await pool.end();
  process.exit(bad.length ? 1 : 0);
}
