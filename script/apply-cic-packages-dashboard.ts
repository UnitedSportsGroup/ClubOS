// Apply migrations/2026-12-02_cic_packages_dashboard.sql (squad list, officials,
// proof of birth, parents, video/photo/design add-ons), rehearsing first.
//
//   npx tsx --env-file=.env script/apply-cic-packages-dashboard.ts            (dry run, rolled back)
//   npx tsx --env-file=.env script/apply-cic-packages-dashboard.ts --commit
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
    await c.query(readFileSync(join(process.cwd(), "migrations/2026-12-02_cic_packages_dashboard.sql"), "utf8"));
    ok("migration ran");
    for (const t of ["cic_pkg_player_docs", "cic_pkg_doc_views", "cic_pkg_officials", "cic_pkg_parents", "cic_pkg_interest"]) {
      const r = await c.query(`SELECT relrowsecurity FROM pg_class WHERE relname=$1`, [t]);
      r.rows[0]?.relrowsecurity ? ok(`RLS on ${t}`) : bad(`RLS OFF on ${t}`);
    }
    const seeded = await c.query(`SELECT category, price_cents FROM cic_pkg_extras WHERE category IN ('video','photo','design')`);
    seeded.rows.length === 3 && seeded.rows.every((r) => r.price_cents === null) ? ok("video, photo and design packages seeded with NO price") : bad("the three new packages are not as expected");

    await c.query("SAVEPOINT probe");
    const user = (await c.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id;
    const b = (await c.query(
      `INSERT INTO cic_pkg_bookings (organization_id, token, join_token, parents_token, club_name, manager_name, manager_email, manager_phone,
         origin, package_id, age_group, players, staff, adults, input, lines, total_cents, flights_cents, invoice_cents,
         deposit_cents, per_player_cents, player_share_cents, per_adult_cents, terms_accepted_at, expires_at)
       VALUES (5, md5(random()::text), md5(random()::text), md5(random()::text), 'Probe FC', 'Probe', 'probe@example.com', '0210000000',
         'north', 'base', 'U12', 2, 1, 0, '{}', '[]', 10000, 0, 10000, 1000, 5000, 4500, 0, now(), now() + interval '14 days') RETURNING id`)).rows[0].id;

    // players: listed first, registered after
    const listed = (await c.query(`INSERT INTO cic_pkg_players (booking_id, token, first_name, last_name, shirt_number, listed_by_manager) VALUES ($1, md5(random()::text), 'Listed', 'Player', 7, true) RETURNING id`, [b])).rows[0].id;
    ok("a manager can list a player with no guardian yet");
    await refuse(c, "registering a player with no date of birth or guardian", `UPDATE cic_pkg_players SET registered_at=now() WHERE id=$1`, [listed]);
    await refuse(c, "shirt number 100", `UPDATE cic_pkg_players SET shirt_number=100 WHERE id=$1`, [listed]);
    await c.query(`UPDATE cic_pkg_players SET registered_at=now(), date_of_birth='2015-03-04', guardian_name='G', guardian_email='g@example.com', guardian_phone='021000000' WHERE id=$1`, [listed]);
    ok("the family registers into the same place");
    await c.query(`INSERT INTO cic_pkg_players (booking_id, token, first_name, last_name) VALUES ($1, md5(random()::text), 'Second', 'Player')`, [b]);
    await refuse(c, "a third player in a squad priced for two (listed players count)", `INSERT INTO cic_pkg_players (booking_id, token, first_name, last_name) VALUES ($1, md5(random()::text), 'Third', 'Player')`, [b]);

    // proof of birth
    const doc = (await c.query(`INSERT INTO cic_pkg_player_docs (player_id, doc_type, storage_key, storage_backend, mime, size_bytes, checksum) VALUES ($1,'passport','k1','probe','image/jpeg',10,'x') RETURNING id`, [listed])).rows[0].id;
    ok("a passport copy is recorded");
    await refuse(c, "a second current document for one player", `INSERT INTO cic_pkg_player_docs (player_id, doc_type, storage_key, storage_backend, mime, size_bytes, checksum) VALUES ($1,'birth_certificate','k2','probe','image/jpeg',10,'x')`, [listed]);
    await refuse(c, "a document type that is not a birth certificate or passport", `INSERT INTO cic_pkg_player_docs (player_id, doc_type, storage_key, storage_backend, mime, size_bytes, checksum) VALUES ($1,'drivers_licence','k3','probe','image/jpeg',10,'x')`, [listed]);
    await refuse(c, "verified with nobody named as the checker", `UPDATE cic_pkg_player_docs SET status='verified', reviewed_at=now() WHERE id=$1`, [doc]);
    await c.query(`UPDATE cic_pkg_player_docs SET status='verified', reviewed_at=now(), reviewed_by_user_id=$2 WHERE id=$1`, [doc, user]);
    ok("verified, with who and when");
    await refuse(c, "a destroyed file that still has its key", `UPDATE cic_pkg_player_docs SET purged_at=now() WHERE id=$1`, [doc]);
    await refuse(c, "deleting a player who has a document", `DELETE FROM cic_pkg_players WHERE id=$1`, [listed]);
    await c.query(`INSERT INTO cic_pkg_doc_views (doc_id, user_id) VALUES ($1,$2)`, [doc, user]);
    ok("an open is written down");

    // parents
    await refuse(c, "a parent party whose total is not adults × price", `INSERT INTO cic_pkg_parents (booking_id, token, name, email, phone, adults, choices, lines, per_adult_cents, total_cents) VALUES ($1, md5(random()::text), 'P', 'p@example.com', '021', 2, '{}', '[]', 5000, 9000)`, [b]);
    const pa = (await c.query(`INSERT INTO cic_pkg_parents (booking_id, token, name, email, phone, adults, choices, lines, per_adult_cents, total_cents) VALUES ($1, md5(random()::text), 'P', 'p@example.com', '021', 2, '{}', '[]', 5000, 10000) RETURNING id`, [b])).rows[0].id;
    ok("a parent party is added to the booking");
    await refuse(c, "a parent payment before the team's deposit", `INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, parent_id, parent_cents) VALUES ($1,'parent',0,$2,1000)`, [b, pa]);
    await c.query(`UPDATE cic_pkg_bookings SET deposit_paid_at=now() WHERE id=$1`, [b]);
    await c.query(`INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, parent_id, parent_cents, extras_cents, paid_at, stripe_payment_intent_id) VALUES ($1,'parent',0,$2,1000,500,now(),'pi_probe_' || md5(random()::text))`, [b, pa]);
    ok("a parent pays toward their own trip, with an add-on");
    const toward = (await c.query(`SELECT coalesce(sum(amount_cents),0)::int AS s FROM cic_pkg_payments WHERE booking_id=$1 AND paid_at IS NOT NULL`, [b])).rows[0].s;
    toward === 0 ? ok("the parent's money did not touch the team balance") : bad(`team balance moved by ${toward}`);
    await refuse(c, "a parent payment that pays off the team balance", `INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, parent_id, parent_cents) VALUES ($1,'parent',500,$2,1000)`, [b, pa]);
    await refuse(c, "a 'parent' payment with no parent", `INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, parent_cents) VALUES ($1,'parent',0,1000)`, [b]);
    await refuse(c, "parent money on a player's payment", `INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, player_id, parent_cents) VALUES ($1,'player',100,$2,1000)`, [b, listed]);
    const b2 = (await c.query(`SELECT id FROM cic_pkg_bookings WHERE id<>$1 LIMIT 1`, [b])).rows[0]?.id;
    if (b2) await refuse(c, "a parent from another team's booking", `INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, parent_id, parent_cents) VALUES ($1,'parent',0,$2,1000)`, [b2, pa]);
    // the old rules still hold
    await c.query(`INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, player_id, extras_cents) VALUES ($1,'player',4500,$2,9500)`, [b, listed]);
    ok("a player's share + extras is still accepted");
    await refuse(c, "extras on an instalment", `INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, extras_cents) VALUES ($1,'instalment',100,100)`, [b]);

    // interest
    const vid = (await c.query(`SELECT id FROM cic_pkg_extras WHERE category='video' LIMIT 1`)).rows[0].id;
    await c.query(`INSERT INTO cic_pkg_interest (player_id, extra_id) VALUES ($1,$2)`, [listed, vid]);
    await refuse(c, "the same interest twice", `INSERT INTO cic_pkg_interest (player_id, extra_id) VALUES ($1,$2)`, [listed, vid]);
    await refuse(c, "an add-on category that does not exist", `INSERT INTO cic_pkg_extras (organization_id, category, name) VALUES (5,'lottery','Probe')`);
    await c.query("ROLLBACK TO SAVEPOINT probe");
    ok("probe rows rolled back");
  } catch (e: any) {
    bad(`threw: ${e.message}`);
  }
  if (problems.length || !COMMIT) {
    await c.query("ROLLBACK");
    console.log(problems.length ? `\n${problems.length} PROBLEM(S) of ${checks} checks — rolled back` : `\n${checks} checks passed — DRY RUN, rolled back. Re-run with --commit.`);
  } else {
    await c.query("COMMIT");
    console.log(`\n${checks} checks passed — COMMITTED`);
  }
  await c.end();
  process.exit(problems.length ? 1 : 0);
}
main();
