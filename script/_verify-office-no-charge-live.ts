// Proves on PRODUCTION that the office form can register a camp child with no
// charge and a shirt size, and that the child reaches the camp shirt list.
//
// Zach, 2026-12-16 (voice note): he could not put a host club president's son on
// the Queenstown camp without recording a payment, and could not enter the size.
//
// Signs in as an SIU team member holding only the Camps tab (Zach's own shape),
// writes ONE probe family on the camp, checks it, then deletes every probe row.
//
//   npx tsx --env-file=.env script/_verify-office-no-charge-live.ts
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE = process.env.VERIFY_BASE || "https://app.usg.co.nz";
const WORKSPACE = "south-island-united";
const CAMP_SLUG = process.env.VERIFY_CAMP || "queenstown-camp";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
let pass = 0, fail = 0;
const ok = (label: string, good: boolean, detail = "") => {
  console.log(`  ${good ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  good ? pass++ : fail++;
};

let tempUserId: number | null = null;
let cookie = "";
const stamp = Date.now();
const parentEmail = `_nocharge_probe_${stamp}@usg.co.nz`;
const regIds: number[] = [];

async function signIn() {
  const email = `_nocharge_staff_${stamp}@usg.co.nz`;
  const pw = `T${Math.random().toString(36).slice(2)}!aA9`;
  const { rows } = await pool.query(
    `INSERT INTO users (email, first_name, last_name, password, role, active)
     VALUES ($1,'NoCharge','Probe',$2,'team_member',true) RETURNING id`, [email, await bcrypt.hash(pw, 10)]);
  tempUserId = rows[0].id;
  const { rows: org } = await pool.query(`SELECT id FROM organizations WHERE slug=$1`, [WORKSPACE]);
  await pool.query(
    `INSERT INTO user_organizations (user_id, organization_id, role, tabs) VALUES ($1,$2,'team_member',$3::jsonb)`,
    [tempUserId, org[0].id, JSON.stringify(["camps"])]);
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  if (!res.ok) throw new Error(`login HTTP ${res.status}`);
  cookie = (res.headers.get("set-cookie") || "").split(";")[0];
}

const post = async (body: any) => {
  const res = await fetch(`${BASE}/api/admin/registrations/manual`, {
    method: "POST", headers: { cookie, "X-Workspace-Slug": WORKSPACE, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json: any = await res.json().catch(() => ({}));
  if (json?.registrationId) regIds.push(json.registrationId);
  return { status: res.status, json };
};

async function main() {
  console.log(`\nOffice no-charge + shirt size: ${BASE}\n`);
  const camp: any = await (await fetch(`${BASE}/api/public/camps/${CAMP_SLUG}`)).json();
  const campId = camp.camp.id;
  const date = camp.dates[0];
  const productType = camp.pricing[0].productType;
  const listCents = camp.pricing[0].priceCents;
  await signIn();

  const base = (child: any, payment: any) => ({
    programId: campId,
    parent: { firstName: "Zz", lastName: "Probe", email: parentEmail, phone: "0210000000" },
    children: [{ firstName: "Zz", lastName: `Probe${stamp}`, dateOfBirth: "2014-05-05", ...child }],
    items: [{ childIndex: 0, campDateId: date.id, productType }],
    payment, referralSource: "friend_teammate",
  });
  const free = { isPaid: true, method: "no_charge", reference: "Probe: host club guest" };

  let r = await post(base({ shirtSize: "10 (140)" }, { isPaid: true, method: "no_charge", reference: "" }));
  ok("no charge without a reason is refused", r.status === 400, `${r.status} ${r.json.message ?? ""}`);

  r = await post(base({}, free));
  ok("camp child without a shirt size is refused", r.status === 400 && r.json.code === "shirt_size_required", `${r.status} ${r.json.message ?? ""}`);

  r = await post(base({ shirtSize: "Gigantic" }, free));
  ok("a size that is not on the list is refused", r.status === 400, `${r.status}`);

  const before = await pool.query(`SELECT count(*)::int n FROM contacts WHERE email=$1`, [parentEmail]);
  ok("refusals wrote nothing", before.rows[0].n === 0, `${before.rows[0].n} contacts`);

  r = await post(base({ shirtSize: "10 (140)" }, free));
  ok("no-charge registration is accepted", r.status === 200, `${r.status} ${r.json.message ?? ""}`);
  ok("it is confirmed", r.json.status === "confirmed", String(r.json.status));
  ok("total is $0.00", r.json.totalCents === 0, String(r.json.totalCents));

  if (r.json.registrationId) {
    const { rows } = await pool.query(
      `SELECT status::text, subtotal_cents, discount_cents, total_cents, amount_paid, payment_method, payment_reference, notes, order_number, served_by_user_id
         FROM registrations WHERE id=$1`, [r.json.registrationId]);
    const g = rows[0];
    ok("list price kept, whole amount discounted", g.subtotal_cents === listCents && g.discount_cents === listCents && g.total_cents === 0, `${g.subtotal_cents}/${g.discount_cents}/${g.total_cents}`);
    ok("recorded as No charge, nothing paid", g.payment_method === "no_charge" && Number(g.amount_paid) === 0, `${g.payment_method} ${g.amount_paid}`);
    ok("reason is on the registration", /host club guest/.test(String(g.payment_reference)) && /No charge/.test(String(g.notes)), String(g.notes));
    ok("has an order number", !!g.order_number, String(g.order_number));

    const kid = await pool.query(
      `SELECT c.id, c.shirt_size FROM children c JOIN registration_items ri ON ri.child_id=c.id WHERE ri.registration_id=$1 LIMIT 1`, [r.json.registrationId]);
    ok("shirt size saved on the child", kid.rows[0]?.shirt_size === "10 (140)", String(kid.rows[0]?.shirt_size));

    const list = await fetch(`${BASE}/api/admin/shop-orders/camp-shirts`, { headers: { cookie, "X-Workspace-Slug": WORKSPACE } });
    if (list.ok) {
      const j: any = await list.json();
      const hit = (j.rows || []).find((x: any) => String(x.child || "").includes(`Probe${stamp}`));
      ok("child is on the SIU Camps shirt list with the size", !!hit && hit.size === "10 (140)", hit ? hit.size : "not found");
    } else {
      const q = await pool.query(
        `SELECT 1 FROM registrations r JOIN registration_items ri ON ri.registration_id=r.id JOIN children c ON c.id=ri.child_id
          WHERE r.id=$1 AND r.status::text IN ('confirmed','refunded','partially_refunded') AND coalesce(c.shirt_size,'')<>''`, [r.json.registrationId]);
      ok("child matches the shirt list's own query (list route not open to this account)", q.rowCount === 1, `route ${list.status}`);
    }
  }

  r = await post(base({ shirtSize: "10 (140)" }, { isPaid: true, method: "eftpos", amountPaidCents: listCents, reference: "probe" }));
  ok("a normal EFTPOS walk-up still works", r.status === 200 && r.json.status === "confirmed" && r.json.totalCents === listCents, `${r.status} ${r.json.status} ${r.json.totalCents}`);
}

async function cleanup() {
  const q = (s: string, p: any[]) => pool.query(s, p).catch((e) => console.log("  cleanup:", e.message));
  const kids = await pool.query(`SELECT c.id FROM children c JOIN contacts p ON p.id=c.parent_id WHERE p.email=$1`, [parentEmail]);
  const kidIds = kids.rows.map((x) => x.id);
  const regs = await pool.query(`SELECT r.id FROM registrations r JOIN contacts p ON p.id=r.contact_id WHERE p.email=$1`, [parentEmail]);
  const ids = Array.from(new Set([...regIds, ...regs.rows.map((x) => x.id)]));
  if (kidIds.length) await q(`DELETE FROM attendance WHERE child_id = ANY($1::int[])`, [kidIds]);
  if (ids.length) {
    await q(`DELETE FROM registration_items WHERE registration_id = ANY($1::int[])`, [ids]);
    await q(`DELETE FROM audit_logs WHERE entity='registration' AND entity_id = ANY($1::int[])`, [ids]);
    await q(`DELETE FROM registrations WHERE id = ANY($1::int[])`, [ids]);
  }
  if (kidIds.length) {
    await q(`DELETE FROM child_medical WHERE child_id = ANY($1::int[])`, [kidIds]);
    await q(`DELETE FROM children WHERE id = ANY($1::int[])`, [kidIds]);
  }
  await q(`DELETE FROM contacts WHERE email=$1`, [parentEmail]);
  if (tempUserId) {
    await q(`DELETE FROM audit_logs WHERE user_id=$1`, [tempUserId]);
    await q(`DELETE FROM user_organizations WHERE user_id=$1`, [tempUserId]);
    await q(`DELETE FROM users WHERE id=$1`, [tempUserId]);
  }
  const left = await pool.query(
    `SELECT (SELECT count(*) FROM contacts WHERE email=$1)::int c, (SELECT count(*) FROM children WHERE last_name=$2)::int k,
            (SELECT count(*) FROM registrations WHERE id = ANY($3::int[]))::int r`, [parentEmail, `Probe${stamp}`, ids]);
  console.log(`  clean-up: ${left.rows[0].c} contacts, ${left.rows[0].k} children, ${left.rows[0].r} registrations left`);
}

main()
  .catch((e) => { console.error("ERROR", e); fail++; })
  .finally(async () => {
    await cleanup();
    await pool.end();
    console.log(`\n${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
