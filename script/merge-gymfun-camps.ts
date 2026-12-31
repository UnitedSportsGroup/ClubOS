// Merge GymFun January (76) into GymFun (74): one camp, every Dec + Jan day in one checkout,
// like CUFC's FUNdamentals Summer 2027. Moves rows, deletes nothing. Dry run unless --commit.
import pg from "pg";
const COMMIT = process.argv.includes("--commit");
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
await c.query("BEGIN");
try {
  const [a, b] = (await c.query(`select * from programs where id in (74,76) order by id`)).rows;
  if (!a || !b || a.organization_id !== 6 || b.organization_id !== 6) throw new Error("unexpected programmes");
  const pc = JSON.parse(a.page_content_json);
  Object.assign(pc, {
    infoDates: "21–23 Dec · 11–22 Jan",
    infoDatesNote: "Book any day, December or January",
    pricingSub: "A morning, an afternoon or the full day, on any of the 13 days before Christmas and in January. Secure online payment and instant confirmation.",
    finalCtaEyebrow: "21–23 Dec · 11–15 & 18–22 Jan",
    finalCtaTitle: "Save their summer spots",
  });
  pc.experience = pc.experience.map((e: any) => e.title === "New friends" ? { ...e, desc: "Summer-holiday days with kids their own age." } : e);
  const faq = JSON.parse(a.faq_json).map((f: any) => f.q === "Can I book just one day?"
    ? { ...f, a: "Yes. Book a morning (9am – 12pm), an afternoon (12pm – 3pm) or a full day (9am – 3pm), on any of the 13 days: 21–23 December, 11–15 January and 18–22 January. Mix December and January in one booking, and book brothers and sisters together in one checkout." } : f);
  const desc = "GymFun Holiday Camp for 4–8 year olds at United Gymnastics, 21–23 December 2026, 11–15 and 18–22 January 2027. Mornings 9am – 12pm or afternoons 12pm – 3pm for $30, full days 9am – 3pm for $50.";
  const moved: Record<string, number> = {};
  moved.camp_dates = (await c.query(`update camp_dates set camp_id=74 where camp_id=76`)).rowCount!;
  moved.registrations = (await c.query(`update registrations set program_id=74 where program_id=76`)).rowCount!;
  for (const t of ["attendance", "email_logs", "meta_event_logs", "session_coaches", "camp_settings"])
    moved[t] = (await c.query(`update ${t} set camp_id=74 where camp_id=76`)).rowCount!;
  await c.query(`update programs set end_date=$1, description=$2, description_short=$2,
      hero_subheadline=$3, faq_json=$4, page_content_json=$5 where id=74`,
    [b.end_date, desc,
     "Summer-holiday gymnastics for 4 to 8 year olds: 21–23 December, then 11–15 and 18–22 January. Book any days you like, a morning, an afternoon or the full day.",
     JSON.stringify(faq), JSON.stringify(pc)]);
  await c.query(`update programs set is_active=false, registration_open=false where id=76`);
  const check = (await c.query(`select (select count(*) from camp_dates where camp_id=74)::int dates,
     (select min(date)::text||'..'||max(date)::text from camp_dates where camp_id=74) span,
     (select count(*) from registrations where program_id=74 and status='confirmed')::int paid,
     (select count(*) from camp_dates where camp_id=76)::int left76`)).rows[0];
  console.log({ moved, check });
  if (check.dates !== 13 || check.left76 !== 0) throw new Error("check failed");
  await c.query(COMMIT ? "COMMIT" : "ROLLBACK");
  console.log(COMMIT ? "COMMITTED" : "dry run — rolled back");
} catch (e) { await c.query("ROLLBACK"); throw e; } finally { await c.end(); }
