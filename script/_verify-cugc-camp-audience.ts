/**
 * The gym Mailer's holiday-camp audiences, checked against the bookings
 * themselves. READ-ONLY: resolves audiences and counts rows; sends nothing.
 *   npx tsx --env-file=.env script/_verify-cugc-camp-audience.ts
 */
import { pool } from "../server/db";
import { resolveMailerAudience } from "../server/mailer-audience";

const REAL = "('confirmed','refunded','partially_refunded')";
let fails = 0;
const ok = (name: string, pass: boolean, detail = "") => { console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); if (!pass) fails++; };

async function sqlEmails(campId: number, where: string, params: unknown[] = []): Promise<Set<string>> {
  const r = await pool.query(
    `select distinct lower(trim(e.email)) email
       from registrations r
       join contacts c on c.id = r.contact_id
       left join contacts g on g.id = r.guardian_id
       cross join lateral (values (c.email), (g.email)) e(email)
      where r.program_id = $1 and r.status in ${REAL}
        and e.email is not null and position('@' in e.email) > 0
        and ${where}`, [campId, ...params]);
  return new Set(r.rows.map((x: any) => x.email));
}
const same = (a: Set<string>, b: string[]) => a.size === b.length && b.every((e) => a.has(e));

async function main() {
  const org = (await pool.query(`select id from organizations where slug='united-gymnastics'`)).rows[0].id as number;
  const ws = { orgId: org, includeUntied: false };
  const camps = (await pool.query(
    `select p.id, p.name from programs p where p.organization_id=$1 and (p.schedule_type is null or p.schedule_type<>'term')
        and exists (select 1 from camp_dates d where d.camp_id=p.id) order by p.id`, [org])).rows;
  ok("the gym has a camp with days", camps.length > 0, camps.map((c: any) => c.name).join(", "));
  for (const camp of camps) {
    const whole = await resolveMailerAudience("camp", { campId: camp.id }, [], ws);
    ok(`${camp.name}: whole camp = every paid booking's family`, same(await sqlEmails(camp.id, "true"), whole.emails), `${whole.emails.length} families`);
    ok(`${camp.name}: every family carries a child's name`, whole.emails.every((e) => (whole.byEmail.get(e)?.players.length ?? 0) > 0));

    const days = (await pool.query(`select id, date::text from camp_dates where camp_id=$1 order by date`, [camp.id])).rows;
    let dayUnion = new Set<string>();
    for (const d of days) {
      const item = (types: string[] | null) =>
        `exists (select 1 from registration_items i where i.registration_id=r.id and i.camp_date_id=$2${types ? ` and i.product_type in (${types.map((t) => `'${t}'`).join(",")})` : ""})`;
      const day = await resolveMailerAudience("day", { campId: camp.id, campDateId: d.id }, [], ws);
      const dayOk = same(await sqlEmails(camp.id, item(null), [d.id]), day.emails);
      day.emails.forEach((e) => dayUnion.add(e));
      const am = await resolveMailerAudience("session", { campId: camp.id, campDateId: d.id, sessionTypes: ["MORNING", "FULL_DAY"] }, [], ws);
      const pm = await resolveMailerAudience("session", { campId: camp.id, campDateId: d.id, sessionTypes: ["AFTERNOON", "FULL_DAY"] }, [], ws);
      const fd = await resolveMailerAudience("session", { campId: camp.id, campDateId: d.id, sessionTypes: ["FULL_DAY"] }, [], ws);
      const amOk = same(await sqlEmails(camp.id, item(["MORNING", "FULL_DAY"]), [d.id]), am.emails);
      const pmOk = same(await sqlEmails(camp.id, item(["AFTERNOON", "FULL_DAY"]), [d.id]), pm.emails);
      const fdOk = same(await sqlEmails(camp.id, item(["FULL_DAY"]), [d.id]), fd.emails);
      const inside = [...am.emails, ...pm.emails].every((e) => day.emails.includes(e)) && fd.emails.every((e) => am.emails.includes(e) && pm.emails.includes(e));
      const union = new Set([...am.emails, ...pm.emails]).size === day.emails.length;
      // Children named on a day email are only the ones booked that day.
      const kids = (await pool.query(
        `select count(distinct i.child_id)::int n from registration_items i join registrations r on r.id=i.registration_id
          where i.camp_date_id=$1 and r.status in ${REAL} and i.child_id is not null`, [d.id])).rows[0].n as number;
      const maxNamed = day.emails.reduce((s, e) => Math.max(s, day.byEmail.get(e)!.players.length), 0);
      ok(`${d.date}: day ${day.emails.length} · morning ${am.emails.length} · afternoon ${pm.emails.length} · full day ${fd.emails.length}`,
        dayOk && amOk && pmOk && fdOk && inside && union && maxNamed <= Math.max(kids, 0),
        `${kids} children booked`);
    }
    ok(`${camp.name}: the days together = the whole camp`, dayUnion.size === whole.emails.length, `${dayUnion.size} vs ${whole.emails.length}`);
    const amAll = await resolveMailerAudience("session", { campId: camp.id, sessionTypes: ["MORNING", "FULL_DAY"] }, [], ws);
    ok(`${camp.name}: morning on any day`, same(await sqlEmails(camp.id,
      `exists (select 1 from registration_items i join camp_dates d on d.id=i.camp_date_id where i.registration_id=r.id and d.camp_id=$1 and i.product_type in ('MORNING','FULL_DAY'))`), amAll.emails), `${amAll.emails.length} families`);
  }
  // Another workspace's camp is refused, not widened.
  const other = (await pool.query(
    `select p.id from programs p where p.organization_id<>$1 and p.type='holiday_camp'
       and exists (select 1 from registrations r where r.program_id=p.id and r.status in ${REAL}) limit 1`, [org])).rows[0];
  if (other) {
    const x = await resolveMailerAudience("camp", { campId: other.id }, [], ws);
    ok("another club's camp reaches nobody from the gym's Mailer", x.emails.length === 0);
  }
  // An unpaid checkout is never on a list.
  const pend = (await pool.query(
    `select lower(trim(coalesce(nullif(g.email,''), c.email))) email, r.program_id from registrations r join contacts c on c.id=r.contact_id left join contacts g on g.id=r.guardian_id
      join programs p on p.id=r.program_id where p.organization_id=$1 and r.status='pending'
        and not exists (select 1 from registrations r2 left join contacts c2 on c2.id=r2.contact_id left join contacts g2 on g2.id=r2.guardian_id
                         where r2.program_id=r.program_id and r2.status in ${REAL} and lower(trim(coalesce(nullif(g.email,''), c.email))) in (lower(trim(c2.email)), lower(trim(g2.email)))) limit 1`, [org])).rows[0];
  if (pend) {
    const x = await resolveMailerAudience("camp", { campId: pend.program_id }, [], ws);
    ok("an unfinished checkout is not on the list", !x.emails.includes(pend.email));
  } else console.log("SKIP  no unpaid-only family to test with");
  console.log(fails ? `\n${fails} FAILED` : "\nAll passed");
  await pool.end();
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
