// 8 Dec 2026 — SIU Performance "Request access": players ask, staff approve.
//   npx tsx --env-file=.env script/apply-perf-access-requests.ts [--commit]
// Dry run by default: the migration and every check run inside one transaction and are rolled back.
import pg from "pg"; import fs from "fs";
const commit = process.argv.includes("--commit");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  const c = await pool.connect(); await c.query("begin");
  let fail = 0; const check = (ok: boolean, what: string) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) fail++; };
  try {
    await c.query(fs.readFileSync("migrations/2026-12-08_perf_access_requests.sql", "utf8"));
    await c.query(fs.readFileSync("migrations/2026-12-08b_perf_access_requests_password.sql", "utf8"));
    const { rows: [org] } = await c.query(`select id from organizations where slug = 'south-island-united'`);
    const refused = async (sql: string, params: unknown[], what: string) => {
      await c.query("savepoint s"); let ok = false;
      try { await c.query(sql, params); } catch { ok = true; }
      await c.query("rollback to savepoint s"); check(ok, `refused: ${what}`);
    };
    const ins = `insert into perf_access_requests (organization_id, first_name, last_name, email) values ($1,$2,$3,$4) returning id`;
    const { rows: [r] } = await c.query(ins, [org.id, "Probe", "Player", "probe.request@siu.test"]);
    check(!!r.id, "a request can be stored");
    await refused(ins, [org.id, "Probe", "Again", "probe.request@siu.test"], "a second OPEN request for the same email");
    await refused(ins, [org.id, "Probe", "Upper", "Probe.Upper@siu.test"], "an email not stored in lower case");
    await refused(ins, [org.id, "Probe", "Bad", "not-an-email"], "something that is not an email");
    await refused(`update perf_access_requests set status = 'approved', decided_at = now() where id = $1`, [r.id], "approved with no login attached");
    await refused(`update perf_access_requests set status = 'declined' where id = $1`, [r.id], "decided with no decision time");
    await refused(`update perf_access_requests set status = 'maybe', decided_at = now() where id = $1`, [r.id], "an unknown status");
    await refused(`update perf_access_requests set kind = 'coach' where id = $1`, [r.id], "an unknown kind");
    await refused(`update perf_access_requests set staff_role = 'physio' where id = $1`, [r.id], "a staff role on a player request");
    await c.query(`update perf_access_requests set password_hash = 's1$x$00' where id = $1`, [r.id]);
    await refused(`update perf_access_requests set status = 'declined', decided_at = now() where id = $1`, [r.id], "a decided request still holding a password hash");
    await c.query(`update perf_access_requests set status = 'declined', decided_at = now(), password_hash = null where id = $1`, [r.id]);
    const { rows: [r2] } = await c.query(ins, [org.id, "Probe", "Player", "probe.request@siu.test"]);
    check(!!r2.id, "after a decision, the same email can ask again");
    const { rows: [rls] } = await c.query(`select relrowsecurity from pg_class where relname = 'perf_access_requests'`);
    check(rls.relrowsecurity === true, "row level security is on");
    await c.query(`delete from perf_access_requests where email = 'probe.request@siu.test'`);
    if (fail) throw new Error(`${fail} check(s) failed`);
    if (commit) { await c.query("commit"); console.log("COMMITTED"); } else { await c.query("rollback"); console.log("dry run: rolled back (pass --commit to apply)"); }
  } catch (e) { await c.query("rollback"); console.error(e); process.exitCode = 1; }
  finally { c.release(); await pool.end(); }
})();
