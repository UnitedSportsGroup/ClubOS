// Academy 2027: the approved fee ($830 a term, every age group), the full-year
// early-bird ladder (10% to Sun 17 Jan 2027 11:59pm, 5% to Sun 31 Jan 11:59pm,
// then full price) and the link from the 2027 Academy Player Agreement (e-Sign
// template 22) to the Academy programme, so a family who signs can pay.
//
//   npx tsx --env-file=.env script/apply-academy-agreement-pay.ts            (dry run: rolled back)
//   npx tsx --env-file=.env script/apply-academy-agreement-pay.ts --commit
//
// One transaction. Idempotent. The programme stays CLOSED to the public
// (registration_open is not touched): a signed agreement is the way in.
import pg from "pg";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const COMMIT = process.argv.includes("--commit");
const PROGRAM = 17, TEMPLATE = 22, TERM1_2027 = 20, FEE = 83000;
const OPTIONS: Record<number, number[]> = { 10: [80500, FEE], 11: [88200, FEE] }; // id → fees it may hold before this runs
const TIERS = [
  { until: "2027-01-17T23:59:59+13:00", bps: 1000 },
  { until: "2027-01-31T23:59:59+13:00", bps: 500 },
];
const here = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { cond ? (pass++, console.log("✓", name)) : (fail++, console.log("✗", name, got ?? "")); };

(async () => {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  const one = async (s: string, p: any[] = []) => (await c.query(s, p)).rows[0];
  await c.query("BEGIN");
  try {
    await c.query(readFileSync(join(here, "../migrations/2026-12-24_academy_agreement_pay.sql"), "utf8"));

    const before = await one(`select slug, type, organization_id, term_id, registration_open from programs where id = $1`, [PROGRAM]);
    ok("programme 17 is CUFC's Academy", before?.slug === "academy-u13-u17" && before?.type === "academy" && before?.organization_id === 1, before);
    const tpl = await one(`select slug, organization_id, active from esign_templates where id = $1`, [TEMPLATE]);
    ok("template 22 is the 2027 Academy Player Agreement", tpl?.slug === "cufc-academy-player-agreement-2027" && tpl?.organization_id === 1 && tpl?.active === true, tpl);
    const term = await one(`select name, term_number, year, organization_id from terms where id = $1`, [TERM1_2027]);
    ok("term 20 is CUFC Term 1 2027", term?.term_number === 1 && term?.year === 2027 && term?.organization_id === 1, term);
    for (const [id, allowed] of Object.entries(OPTIONS)) {
      const o = await one(`select program_id, full_price_cents, is_active from program_options where id = $1`, [Number(id)]);
      ok(`option ${id} belongs to the Academy and holds an expected fee`, o?.program_id === PROGRAM && allowed.includes(o?.full_price_cents), o);
    }
    if (fail) throw new Error("a precondition failed — nothing changed");

    await c.query(`update programs set term_id = $2, season_year = 2027, age_max = 20, full_year_discount_tiers = $3::jsonb, agreement_template_id = $4 where id = $1`,
      [PROGRAM, TERM1_2027, JSON.stringify(TIERS), TEMPLATE]);
    await c.query(`update program_options set full_price_cents = $2 where id = any($1::int[])`, [Object.keys(OPTIONS).map(Number), FEE]);

    const after = await one(`select term_id, season_year, age_min, age_max, registration_open, full_year_discount_tiers, agreement_template_id from programs where id = $1`, [PROGRAM]);
    ok("Academy is on Term 1 2027, season 2027", after.term_id === TERM1_2027 && after.season_year === 2027, after);
    ok("ages U13–U20", after.age_min === 13 && after.age_max === 20, after);
    ok("still closed to the public", after.registration_open === before.registration_open && after.registration_open === false, after);
    ok("ladder stored: 10% then 5%", Array.isArray(after.full_year_discount_tiers) && after.full_year_discount_tiers.length === 2 && TIERS.every((x, i) => after.full_year_discount_tiers[i].until === x.until && after.full_year_discount_tiers[i].bps === x.bps), after.full_year_discount_tiers);
    ok("agreement linked", after.agreement_template_id === TEMPLATE);
    const fees = (await c.query(`select full_price_cents from program_options where program_id = $1 and is_active`, [PROGRAM])).rows.map((r) => r.full_price_cents);
    ok("every Academy option on sale is $830", fees.length === 2 && fees.every((f) => f === FEE), fees);
    const others = await one(`select count(*)::int n from programs where agreement_template_id is not null and id <> $1`, [PROGRAM]);
    ok("no other programme carries an agreement", others.n === 0, others);
    const flat = await one(`select count(*)::int n from programs where full_year_discount_tiers is not null and id <> $1`, [PROGRAM]);
    ok("no other programme's full-year discount changed", flat.n === 0, flat);

    console.log(`\n${pass} passed, ${fail} failed`);
    if (fail) throw new Error("a check failed");
    if (COMMIT) { await c.query("COMMIT"); console.log("COMMITTED"); }
    else { await c.query("ROLLBACK"); console.log("dry run — rolled back. Add --commit to apply."); }
  } catch (e: any) {
    await c.query("ROLLBACK").catch(() => {});
    console.error("ROLLED BACK:", e.message); process.exitCode = 1;
  } finally { await c.end(); }
})();
