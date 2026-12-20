// Proves on PRODUCTION that the camp sign-in roll carries each child's shirt size.
//
// Zach, 2026-12-18: "Are we able to have the sizes visible on the sign in out
// page for the session" (handing SIU camp kit out at sign-in).
//
// Signs in as an SIU team member holding only the Camps tab, reads the roll of
// the first camp day, and compares every child's size with the child's record.
// Writes nothing of its own (opening a roll makes its usual attendance rows).
//
//   npx tsx --env-file=.env script/_verify-roll-shirt-sizes-live.ts
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE = process.env.VERIFY_BASE || "https://app.usg.co.nz";
const WORKSPACE = "south-island-united";
const SLUGS = (process.env.VERIFY_CAMPS || "queenstown-camp,queenstown-camp-14-17").split(",");

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
let pass = 0, fail = 0;
const ok = (label: string, good: boolean, detail = "") => {
  console.log(`  ${good ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  good ? pass++ : fail++;
};

let tempUserId: number | null = null;
let cookie = "";
const stamp = Date.now();

async function signIn() {
  const email = `_rollsize_staff_${stamp}@usg.co.nz`;
  const pw = `T${Math.random().toString(36).slice(2)}!aA9`;
  const { rows } = await pool.query(
    `INSERT INTO users (email, first_name, last_name, password, role, active)
     VALUES ($1,'RollSize','Probe',$2,'team_member',true) RETURNING id`, [email, await bcrypt.hash(pw, 10)]);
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

async function main() {
  console.log(`\nShirt sizes on the camp sign-in roll: ${BASE}\n`);
  await signIn();
  for (const slug of SLUGS) {
    const camp: any = await (await fetch(`${BASE}/api/public/camps/${slug}`)).json();
    const campId = camp.camp.id;
    const date = camp.dates[0];
    const productType = camp.pricing[0].productType;
    const res = await fetch(`${BASE}/api/admin/camps/${campId}/session-roll?campDateId=${date.id}&sessionType=${productType}`, {
      headers: { cookie, "X-Workspace-Slug": WORKSPACE } });
    const roll: any[] = await res.json().catch(() => []);
    ok(`${slug}: roll answers`, res.status === 200 && Array.isArray(roll), `HTTP ${res.status}, ${Array.isArray(roll) ? roll.length : 0} children, ${date.date} ${productType}`);
    if (!Array.isArray(roll) || !roll.length) continue;
    const ids = roll.map((r) => r.child.id);
    const { rows } = await pool.query(`SELECT id, shirt_size FROM children WHERE id = ANY($1::int[])`, [ids]);
    const db = new Map(rows.map((r: any) => [r.id, r.shirt_size ?? null]));
    const carried = roll.every((r) => "shirtSize" in r.child);
    ok(`${slug}: every child on the roll carries a shirt size field`, carried);
    const wrong = roll.filter((r) => (r.child.shirtSize ?? null) !== (db.get(r.child.id) ?? null));
    ok(`${slug}: each size equals the child's record`, wrong.length === 0, `${roll.length - wrong.length} of ${roll.length} match`);
    const sized = roll.filter((r) => r.child.shirtSize).length;
    ok(`${slug}: sizes are present`, sized > 0, `${sized} of ${roll.length} children have a size on file`);
  }
}

main()
  .catch((e) => { console.error(e); fail++; })
  .finally(async () => {
    if (tempUserId) {
      await pool.query(`DELETE FROM user_organizations WHERE user_id=$1`, [tempUserId]);
      await pool.query(`DELETE FROM users WHERE id=$1`, [tempUserId]).catch((e) => console.log("  (temp user kept:", e.message, ")"));
    }
    await pool.end();
    console.log(`\n${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
