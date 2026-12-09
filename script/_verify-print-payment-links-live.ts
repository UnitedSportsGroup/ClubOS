// Live check of United Prints → Payment Links, against PRODUCTION.
// Makes throwaway links (customer "ZZ Paylink Test", NO email sent, no Xero
// request sent), exercises the admin + public routes, then deletes them.
//   npx tsx --env-file=.env script/_verify-print-payment-links-live.ts
// Signs in as a THROWAWAY United Prints team_member holding only this tab
// (the shape of a staff member who is not Daniel), plus one holding a
// different tab (must be refused). Both are deleted at the end.
import pg from "pg"; import bcrypt from "bcryptjs";
const BASE = process.env.BASE || "https://app.usg.co.nz";
const SHOP = process.env.SHOP || "https://shop.unitedprints.co.nz";
const users: number[] = [];
async function account(tag: string, tabs: string[]): Promise<string> {
  const email = `_paylinks_${tag}_${Date.now()}@usg.co.nz`;
  const pw = `P${Math.random().toString(36).slice(2)}!aA9`;
  const { rows } = await db.query(`INSERT INTO users (email, first_name, last_name, password, role, active) VALUES ($1, 'Paylinks', 'Probe', $2, 'team_member', true) RETURNING id`, [email, await bcrypt.hash(pw, 10)]);
  users.push(rows[0].id);
  await db.query(`INSERT INTO user_organizations (user_id, organization_id, role, tabs) VALUES ($1, 8, 'team_member', $2)`, [rows[0].id, JSON.stringify(tabs)]);
  const res = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  if (!res.ok) throw new Error(`login ${tag} failed ${res.status}`);
  return (res.headers.get("set-cookie") || "").split(";")[0];
}
let cookie = "";
const H = (ws = "united-prints") => ({ Cookie: cookie, "Content-Type": "application/json", "X-Workspace-Slug": ws });
const api = async (m: string, p: string, b?: any, ws?: string) => { const r = await fetch(BASE + p, { method: m, headers: H(ws), body: b ? JSON.stringify(b) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) as any }; };
const pub = async (m: string, p: string) => { const r = await fetch(SHOP + p, { method: m, headers: { "Content-Type": "application/json" }, body: m === "POST" ? "{}" : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) as any }; };
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { c ? pass++ : fail++; console.log(`${c ? "✓" : "✗"} ${m}`); };
await db.connect();
const made: number[] = [];
try {
  const other = await account("other", ["faqs"]);
  ok((await fetch(BASE + "/api/admin/print-payment-links", { headers: { Cookie: other, "X-Workspace-Slug": "united-prints" } })).status === 403, "staff without the tab are refused");
  cookie = await account("staff", ["payment-links"]);
  ok((await fetch(BASE + "/api/admin/print-payment-links")).status === 401, "admin list needs a login");
  { const s = (await api("GET", "/api/admin/print-payment-links", undefined, "christchurch-united")).status; ok(s === 404 || s === 403, `another workspace is refused (${s})`); }

  const items = [{ description: "ZZ test mesh banner 3m × 1m", quantity: 2, unitInclGstCents: 11500 }, { description: "ZZ eyelets", quantity: 1, unitInclGstCents: 1 }];
  ok((await api("POST", "/api/admin/print-payment-links", { customerName: "ZZ Paylink Test", items: [{ description: "x", quantity: 0, unitInclGstCents: 100 }] })).status === 400, "refused: quantity 0");
  ok((await api("POST", "/api/admin/print-payment-links", { customerName: "", items })).status === 400, "refused: no customer name");
  ok((await api("POST", "/api/admin/print-payment-links", { customerName: "ZZ Paylink Test", items, emailCustomer: true })).status === 400, "refused: email it with no address");
  ok((await api("POST", "/api/admin/print-payment-links", { customerName: "ZZ Paylink Test", items, mode: "xero" })).status === 400, "refused: Xero with no email or company");

  const c = await api("POST", "/api/admin/print-payment-links", { customerName: "ZZ Paylink Test", items, emailCustomer: false, title: "ZZ verify" });
  ok(c.status === 201 && c.json.totalCents === 23001, `made a card link, server total $230.01 (${c.status} ${c.json.totalCents ?? c.json.message})`);
  ok(c.json.emailed === false && c.json.xeroSent === false, "nothing emailed");
  made.push(c.json.id);
  const token = String(c.json.url || "").split("/").pop()!;
  ok(/^[a-f0-9]{48}$/.test(token) && String(c.json.url).startsWith("https://shop.unitedprints.co.nz/print/pay/"), "link is on the shop host with a 48-hex token");

  const row = (await db.query(`SELECT status, total_cents, gst_cents, subtotal_cents, paid_cents, organization_id FROM print_orders WHERE id=$1`, [c.json.id])).rows[0];
  ok(row.status === "quote_sent" && row.organization_id === 8 && row.paid_cents === 0, "it is a United Prints order awaiting payment");
  ok(row.gst_cents === 3000 && row.subtotal_cents === 20001, "GST $30.00 taken once from the total");

  const list = await api("GET", "/api/admin/print-payment-links");
  const mine = (list.json.links || []).find((l: any) => l.id === c.json.id);
  ok(!!mine && mine.state === "open" && mine.items.length === 2, "listed as open with both items");

  const page = await fetch(`${SHOP}/print/pay/${token}`);
  ok(page.status === 200, `pay page serves on the shop host (${page.status})`);
  const v = await pub("GET", `/api/public/unitedprints/pay/${token}`);
  ok(v.status === 200 && v.json.totalCents === 23001 && v.json.state === "open" && v.json.lines.length === 2, "public view shows the lines and total");
  ok(!("customerEmail" in v.json) && !("customerPhone" in v.json), "public view carries no contact details");
  ok((await pub("GET", `/api/public/unitedprints/pay/${"0".repeat(48)}`)).status === 404, "unknown token 404");

  const i1 = await pub("POST", `/api/public/unitedprints/pay/${token}/intent`);
  ok(i1.status === 200 && typeof i1.json.clientSecret === "string", "card payment started");
  const i2 = await pub("POST", `/api/public/unitedprints/pay/${token}/intent`);
  ok(i2.json.clientSecret === i1.json.clientSecret, "second visit resumes the SAME payment (no second charge)");
  const pi = (await db.query(`SELECT stripe_payment_intent_id FROM print_orders WHERE id=$1`, [c.json.id])).rows[0].stripe_payment_intent_id;
  const { default: Stripe } = await import("stripe");
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
  const spi = await stripe.paymentIntents.retrieve(pi);
  ok(spi.amount === 23001 && spi.currency === "nzd" && spi.payment_method_types.join() === "card" && spi.metadata.printOrderId === String(c.json.id), "Stripe: $230.01 NZD, card only, tied to the order");
  const cf = await pub("POST", `/api/public/unitedprints/pay/${token}/confirm`);
  ok(cf.json.state === "open", "confirm without paying stays open");

  const x = await api("POST", `/api/admin/print-payment-links/${c.json.id}/cancel`);
  ok(x.status === 200, "cancelled");
  ok((await stripe.paymentIntents.retrieve(pi)).status === "canceled", "its Stripe payment cancelled too");
  ok((await pub("POST", `/api/public/unitedprints/pay/${token}/intent`)).status === 409, "a cancelled link can't be paid");
  ok((await api("POST", `/api/admin/print-payment-links/${c.json.id}/mark-paid`, { how: "bank", reference: "x" })).status === 409, "a cancelled link can't be marked paid");

  const d = await api("POST", "/api/admin/print-payment-links", { customerName: "ZZ Paylink Test", items, emailCustomer: false });
  made.push(d.json.id);
  ok((await api("POST", `/api/admin/print-payment-links/${d.json.id}/mark-paid`, { how: "xero" })).status === 400, "mark paid needs a reference");
  const mp = await api("POST", `/api/admin/print-payment-links/${d.json.id}/mark-paid`, { how: "xero", reference: "INV-ZZTEST" });
  ok(mp.status === 200, "marked paid by Xero invoice");
  const r2 = (await db.query(`SELECT status, paid_cents, total_cents FROM print_orders WHERE id=$1`, [d.json.id])).rows[0];
  ok(r2.status === "paid" && r2.paid_cents === r2.total_cents, "order reads paid in full");
  ok((await api("POST", `/api/admin/print-payment-links/${d.json.id}/mark-paid`, { how: "xero", reference: "INV-ZZTEST" })).status === 409, "can't be marked paid twice");
  const tok2 = (await db.query(`SELECT magic_link_token FROM print_orders WHERE id=$1`, [d.json.id])).rows[0].magic_link_token;
  const v2 = await pub("POST", `/api/public/unitedprints/pay/${tok2}/intent`);
  ok(v2.json.paid === true && !v2.json.clientSecret, "a paid link offers no card form");
} finally {
  if (made.filter(Boolean).length) await db.query(`DELETE FROM print_orders WHERE id = ANY($1::int[]) AND customer_name = 'ZZ Paylink Test'`, [made.filter(Boolean)]);
  for (const u of users) { await db.query(`DELETE FROM user_organizations WHERE user_id=$1`, [u]).catch(() => {}); await db.query(`DELETE FROM users WHERE id=$1`, [u]).catch((e) => console.log("user cleanup", e.message)); }
  console.log(`cleaned up ${made.length} throwaway link(s), ${users.length} probe account(s)`);
  await db.end();
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
