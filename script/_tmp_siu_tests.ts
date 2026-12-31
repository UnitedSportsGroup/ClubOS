// 25 Nov 2026 — VALD ForceDecks / NordBord / ForceFrame + field tests as Testing definitions (SIU),
// with SAMPLE results on the Test Player only (never on a real player).
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const ORG = 2, TEST_CONTACT = 40938;
// name, unit, higherIsBetter, sample values oldest → newest
const TESTS: [string, string, boolean, number[]][] = [
  ["ForceDecks CMJ · Jump height", "cm", true, [38.2, 39.1, 37.4, 35.9]],
  ["ForceDecks CMJ · RSI-modified", "m/s", true, [0.52, 0.54, 0.49, 0.44]],
  ["ForceDecks CMJ · Peak power", "W/kg", true, [54.1, 55.0, 53.2, 51.8]],
  ["ForceDecks CMJ · Contraction time", "ms", false, [712, 705, 748, 790]],
  ["ForceDecks CMJ · Landing asymmetry", "%", false, [4.1, 3.8, 6.2, 9.4]],
  ["ForceDecks IMTP · Peak force", "N", true, [2840, 2910, 2875, 2890]],
  ["NordBord · Hamstring left", "N", true, [388, 396, 401, 372]],
  ["NordBord · Hamstring right", "N", true, [402, 410, 405, 409]],
  ["NordBord · Imbalance", "%", false, [3.5, 3.4, 1.0, 9.0]],
  ["ForceFrame · Groin squeeze", "N", true, [455, 462, 470, 448]],
  ["10m sprint", "s", false, [1.74, 1.72, 1.73, 1.75]],
  ["30m sprint", "s", false, [4.12, 4.08, 4.1, 4.15]],
  ["Yo-Yo IR1", "m", true, [2040, 2120, 2200, 2240]],
];
const DATES = ["2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"];
(async () => {
  const c = await pool.connect(); await c.query("begin");
  try {
    const { rows: [u] } = await c.query(`select id from users where role='super_admin' order by id limit 1`);
    const { rows: existing } = await c.query(`select id, name from perf_tests where organization_id=$1`, [ORG]);
    console.log("existing:", existing.map((e: any) => e.name).join(" | ") || "none");
    let made = 0, res = 0;
    for (const [name, unit, hib, vals] of TESTS) {
      let t = existing.find((e: any) => e.name.toLowerCase() === name.toLowerCase());
      if (!t) { ({ rows: [t] } = await c.query(`insert into perf_tests (organization_id,name,unit,higher_is_better,created_by) values ($1,$2,$3,$4,$5) returning id`, [ORG, name, unit, hib, u.id])); made++; }
      for (let i = 0; i < vals.length; i++) {
        await c.query(`insert into perf_test_results (test_id,contact_id,tested_on,value,entered_by,notes) values ($1,$2,$3,$4,$5,'Sample data')
          on conflict (test_id,contact_id,tested_on) do update set value=excluded.value`, [t.id, TEST_CONTACT, DATES[i], vals[i], u.id]);
        res++;
      }
    }
    await c.query("commit"); console.log(JSON.stringify({ made, res }));
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); await pool.end(); }
})();
