// Apply migrations/2026-12-03_cic_packages_catalog.sql (partner catalogue,
// allotments, holds, booking dates/travel/flights), rehearsing first.
//   npx tsx --env-file=../../.env script/apply-cic-packages-catalog.ts            (dry run, rolled back)
//   npx tsx --env-file=../../.env script/apply-cic-packages-catalog.ts --commit
import { readFileSync } from "fs";
import { join } from "path";
import pg from "pg";

const COMMIT = process.argv.includes("--commit");
const problems: string[] = [];
let checks = 0;
const ok = (l: string) => { checks++; console.log(`  ✓ ${l}`); };
const bad = (l: string) => { checks++; problems.push(l); console.log(`  ✗ ${l}`); };
async function refuse(c: pg.Client, label: string, sql: string, p: any[] = []) {
  await c.query("SAVEPOINT s");
  try { await c.query(sql, p); await c.query("ROLLBACK TO SAVEPOINT s"); bad(`${label} — ALLOWED`); }
  catch { await c.query("ROLLBACK TO SAVEPOINT s"); ok(`refused: ${label}`); }
}

async function main() {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  await c.query("BEGIN");
  try {
    await c.query(readFileSync(join(process.cwd(), "migrations/2026-12-03_cic_packages_catalog.sql"), "utf8"));
    ok("migration ran");
    for (const t of ["cic_pkg_providers", "cic_pkg_rooms", "cic_pkg_vehicles", "cic_pkg_insurance", "cic_pkg_settings", "cic_pkg_holds"]) {
      const r = await c.query(`SELECT relrowsecurity FROM pg_class WHERE relname=$1`, [t]);
      r.rows[0]?.relrowsecurity ? ok(`RLS on ${t}`) : bad(`RLS OFF on ${t}`);
    }
    const n = async (sql: string) => Number((await c.query(sql)).rows[0].n);
    (await n(`SELECT count(*) n FROM cic_pkg_providers WHERE organization_id=5`)) === 6 ? ok("6 partners seeded") : bad("partners not seeded as expected");
    (await n(`SELECT count(*) n FROM cic_pkg_vehicles WHERE rate_cents IS NOT NULL`)) === 2 ? ok("only Touchdown's two vehicles carry a rate") : bad("vehicle rates not as expected");
    (await n(`SELECT margins->>'base' AS n FROM cic_pkg_settings WHERE organization_id=5`)) === 0 ? ok("margins start at 0") : bad("margin not 0");

    await c.query("SAVEPOINT probe");
    const prov = (await c.query(`INSERT INTO cic_pkg_providers (organization_id, kind, name) VALUES (5,'stay','Probe Lodge') RETURNING id`)).rows[0].id;
    const room = (await c.query(`INSERT INTO cic_pkg_rooms (provider_id, name, sleeps, rate_cents, allotment) VALUES ($1,'Probe room',4,10000,2) RETURNING id`, [prov])).rows[0].id;
    const mk = async () => (await c.query(
      `INSERT INTO cic_pkg_bookings (organization_id, token, join_token, parents_token, club_name, manager_name, manager_email, manager_phone,
         origin, package_id, age_group, players, staff, adults, input, lines, total_cents, flights_cents, invoice_cents,
         deposit_cents, per_player_cents, player_share_cents, per_adult_cents, terms_accepted_at, expires_at, created_at)
       VALUES (5, md5(random()::text), md5(random()::text), md5(random()::text), 'Probe FC', 'Probe', 'probe@example.com', '0210000000',
         'north', 'base', 'U12', 13, 2, 0, '{}', '[]', 10000, 0, 10000, 1000, 800, 700, 0, now(), now(), now() - interval '30 days') RETURNING id`)).rows[0].id;
    const a = await mk(), b = await mk();
    ok("a booking older than 14 days can now exist (no hold expiry)");
    await c.query(`INSERT INTO cic_pkg_holds (booking_id, kind, room_id, qty, start_date, end_date) VALUES ($1,'room',$2,2,'2027-07-12','2027-07-16')`, [a, room]);
    ok("team A holds both rooms 12–16 July");
    await refuse(c, "team B taking a room on a night A holds", `INSERT INTO cic_pkg_holds (booking_id, kind, room_id, qty, start_date, end_date) VALUES ($1,'room',$2,1,'2027-07-15','2027-07-17')`, [b, room]);
    await c.query(`INSERT INTO cic_pkg_holds (booking_id, kind, room_id, qty, start_date, end_date) VALUES ($1,'room',$2,2,'2027-07-16','2027-07-18')`, [b, room]);
    ok("team B can take the rooms from A's check-out day");
    await c.query(`UPDATE cic_pkg_holds SET released_at=now() WHERE booking_id=$1`, [a]);
    await c.query(`INSERT INTO cic_pkg_holds (booking_id, kind, room_id, qty, start_date, end_date) VALUES ($1,'room',$2,1,'2027-07-13','2027-07-15')`, [b, room]);
    ok("a released hold frees its rooms");
    await refuse(c, "a hold with no nights", `INSERT INTO cic_pkg_holds (booking_id, kind, room_id, qty, start_date, end_date) VALUES ($1,'room',$2,1,'2027-07-13','2027-07-13')`, [b, room]);
    await refuse(c, "a vehicle hold pointing at a room", `INSERT INTO cic_pkg_holds (booking_id, kind, room_id, qty, start_date, end_date) VALUES ($1,'vehicle',$2,1,'2027-07-13','2027-07-14')`, [b, room]);
    await c.query(`INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, paid_at, stripe_payment_intent_id) VALUES ($1,'deposit',1000,now(),'pi_probe_'||md5(random()::text))`, [a]);
    ok("a deposit paid after 14 days is accepted (overdue is a flag, not a refusal)");
    const pa = (await c.query(`INSERT INTO cic_pkg_parents (booking_id, token, name, email, phone, adults, children, choices, lines, per_adult_cents, total_cents) VALUES ($1, md5(random()::text), 'P', 'p@example.com', '021', 0, 2, '{}', '[]', 0, 5000) RETURNING id`, [b])).rows[0].id;
    ok("a parent party of two children and no adults is allowed");
    await refuse(c, "a parent party of nobody", `INSERT INTO cic_pkg_parents (booking_id, token, name, email, phone, adults, children, choices, lines, per_adult_cents, total_cents) VALUES ($1, md5(random()::text), 'P', 'p@example.com', '021', 0, 0, '{}', '[]', 0, 0)`, [b]);
    await c.query(`INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, parent_id, parent_cents, stripe_payment_intent_id) VALUES ($1,'parent',0,$2,500,'pi_probe_'||md5(random()::text))`, [b, pa]);
    ok("a parent can pay before the team's deposit");
    await refuse(c, "an instalment before the deposit", `INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents) VALUES ($1,'instalment',500)`, [b]);
    await refuse(c, "a 101% margin", `UPDATE cic_pkg_settings SET margins='{"entry":0,"base":101,"legacy":0}' WHERE organization_id=5`);
    await refuse(c, "two default insurance options for one provider", `UPDATE cic_pkg_insurance SET is_default=true WHERE name='Excess-free cover'`);
    await c.query("ROLLBACK TO SAVEPOINT probe");
    ok("probe rows rolled back");
  } catch (e: any) { bad(`threw: ${e.message}`); }
  if (problems.length || !COMMIT) {
    await c.query("ROLLBACK");
    console.log(problems.length ? `\n${problems.length} PROBLEM(S) of ${checks} checks — rolled back` : `\n${checks} checks passed — DRY RUN, rolled back. Re-run with --commit.`);
  } else { await c.query("COMMIT"); console.log(`\n${checks} checks passed — COMMITTED`); }
  await c.end();
  process.exit(problems.length ? 1 : 0);
}
main();
