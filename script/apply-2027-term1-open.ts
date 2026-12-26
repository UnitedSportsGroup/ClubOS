/**
 * Open U4–U8, Pre-Academy and Technification for Term 1 2027 at the fees
 * approved 24 Dec 2026 (Ryan, Daniel, Travis, Paul, Slava), with the same
 * year-up-front early-bird ladder as the Academy (Daniel, 27 Dec 2026):
 * 10% to Sun 17 Jan 11:59pm · 5% to Sun 31 Jan 11:59pm · then full price.
 * Term by term is always full price.
 *
 *   npx tsx --env-file=.env script/apply-2027-term1-open.ts            (dry run)
 *   npx tsx --env-file=.env script/apply-2027-term1-open.ts --commit
 */
import pg from "pg";
const COMMIT = process.argv.includes("--commit");
const TERM1_2027 = 20;
const TIERS = [
  { until: "2027-01-17T23:59:59+13:00", bps: 1000 },
  { until: "2027-01-31T23:59:59+13:00", bps: 500 },
];
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { c ? pass++ : fail++; console.log(`${c ? "  ok " : "FAIL "} ${m}`); };

(async () => {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query("BEGIN");
  try {
    const t = (await c.query("select id, name, organization_id, start_date from terms where id=$1", [TERM1_2027])).rows[0];
    ok(t && t.name === "Term 1" && t.organization_id === 1 && new Date(t.start_date).getUTCFullYear() === 2027, "term 20 is CUFC Term 1 2027");

    const progs = (await c.query("select id, slug from programs where slug = any($1) and organization_id=1", [["u4-u8", "pre-academy-u9-u12", "technification"]])).rows;
    ok(progs.length === 3, "three programmes found");
    const id = (s: string) => progs.find((p: any) => p.slug === s)!.id as number;

    await c.query(
      `update programs set term_id=$1, season_year=2027, registration_open=true, is_active=true,
              full_year_discount_tiers=$2::jsonb, term_price_cents=null
        where id = any($3)`, [TERM1_2027, JSON.stringify(TIERS), progs.map((p: any) => p.id)]);

    // U4–U8: one $160 pass → two age options. The pass is retired, never deleted
    // (277 registrations point at it).
    const u48 = id("u4-u8");
    await c.query("update program_options set is_active=false where program_id=$1 and name='U4-U8 All-Access Pass'", [u48]);
    for (const [name, cents, sched, ord] of [
      ["U4–U6", 17000, null, 0],
      ["U7–U8", 20000, "60-minute sessions", 1],
    ] as const) {
      const ex = (await c.query("select id from program_options where program_id=$1 and name=$2", [u48, name])).rows[0];
      if (ex) await c.query("update program_options set full_price_cents=$1, schedule_text=$2, display_order=$3, is_active=true where id=$4", [cents, sched, ord, ex.id]);
      else await c.query(
        `insert into program_options (program_id, name, schedule_text, full_price_cents, pricing_model, session_count, allow_pay_weekly, display_order, is_active)
         values ($1,$2,$3,$4,'term_prorated',10,false,$5,true)`, [u48, name, sched, cents, ord]);
    }

    // Pre-Academy: U9/U10 $420 · U11/U12 $560.
    const pre = id("pre-academy-u9-u12");
    await c.query("update program_options set full_price_cents=42000 where program_id=$1 and name in ('U9','U10','U9–U10')", [pre]);
    await c.query("update program_options set full_price_cents=56000 where program_id=$1 and name in ('U11','U12','U11–U12')", [pre]);

    // Technification: $160.
    await c.query("update program_options set full_price_cents=16000 where program_id=$1", [id("technification")]);

    // ── read back ──
    const rb = (await c.query(
      `select p.slug, p.term_id, p.season_year, p.registration_open, p.full_year_discount_tiers t, p.term_price_cents,
              (select json_agg(json_build_object('n',o.name,'c',o.full_price_cents) order by o.display_order) from program_options o where o.program_id=p.id and o.is_active) opts
         from programs p where p.id = any($1) order by p.id`, [progs.map((p: any) => p.id)])).rows;
    const want: Record<string, Record<string, number>> = {
      "u4-u8": { "U4–U6": 17000, "U7–U8": 20000 },
      "technification": { "U9–U10": 16000, "U11–U12": 16000 },
      "pre-academy-u9-u12": { "U9": 42000, "U10": 42000, "U11": 56000, "U12": 56000 },
    };
    for (const r of rb) {
      ok(r.term_id === TERM1_2027 && r.season_year === 2027 && r.registration_open === true, `${r.slug}: Term 1 2027, open`);
      const tiers = r.t as any[];
      ok(tiers.length === 2 && tiers[0].bps === 1000 && tiers[0].until === TIERS[0].until && tiers[1].bps === 500 && tiers[1].until === TIERS[1].until, `${r.slug}: ladder 10% → 5%`);
      const got = Object.fromEntries((r.opts as any[]).map((o) => [o.n, o.c]));
      ok(JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want[r.slug]).sort()), `${r.slug}: options ${JSON.stringify(got)}`);
    }
    const acad = (await c.query("select registration_open, term_id from programs where slug='academy-u13-u17'")).rows[0];
    ok(acad.registration_open === false && acad.term_id === TERM1_2027, "Academy U13+ untouched (still closed, agreement only)");

    if (fail) throw new Error(`${fail} check(s) failed`);
    if (COMMIT) { await c.query("COMMIT"); console.log(`\nCOMMITTED — ${pass} passed`); }
    else { await c.query("ROLLBACK"); console.log(`\nDRY RUN, rolled back — ${pass} passed`); }
  } catch (e) { await c.query("ROLLBACK"); console.error("ROLLED BACK:", (e as Error).message); process.exitCode = 1; }
  await c.end();
})();
