// Isaac's five test cases from the Legacy Sport walkthrough (2 Dec 2026), run
// against PRODUCTION through the public API, then every row they made removed.
//   npx tsx --env-file=../../.env script/_verify-cic-walkthrough-live.ts
//   … --keep     leave the bookings in place (to click through them by hand)
//
//   1. South Melbourne (Australia), every age group, Legacy, flying
//   2. Auckland U15, Base, 2 vans
//   3. Wellington, ferry, their own vans (0 vehicles)
//   4. A parent with children in U10 and U14 (fills the link in twice)
//   5. A Legacy team waiting on flights holds beds; another team tries the same beds
// Emails go to Resend's test inboxes (delivered+…@resend.dev); `source` carries
// "verify-" so the staff copy and Legacy Sport's handover go there too.
import pg from "pg";
import { AGE_GROUPS, leftFor, nightsOf, defaultStay, type Catalog } from "../shared/cic-packages-core";

const API = process.env.BASE ?? "https://join.cicyouth.com/api/public/cic/packages";
const KEEP = process.argv.includes("--keep");
const SRC = "https://packages.cicyouth.com/packages?verify-walkthrough";
let checks = 0; const fails: string[] = [];
const ok = (c: boolean, l: string) => { checks++; if (c) console.log(`  ✓ ${l}`); else { fails.push(l); console.log(`  ✗ ${l}`); } };
const mail = (tag: string) => `delivered+cic-${tag}@resend.dev`;
const tok = (url: string) => url.split("/").pop()!.split("?")[0];

async function call(path: string, body?: any) {
  const r = await fetch(`${API}${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j: any = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
const who = (club: string, tag: string) => ({
  clubName: club, managerName: `Test ${tag}`, managerEmail: mail(tag), managerPhone: "021 000 0000",
  termsAccepted: true, source: SRC, website: "",
});
function team(age: string, cat: Catalog, extra: any = {}) {
  const a = AGE_GROUPS.find((x) => x.id === age)!;
  const stay = defaultStay(age);
  const room = cat.rooms.find((r) => r.rate !== null)!;
  const people = a.squad + 2;
  return { age, players: a.squad, staff: 2, ...stay, rooms: [{ id: room.id, qty: Math.ceil(people / room.sleeps) }], vehicles: [], insurance: [], ...extra };
}
const input = (base: any, t: any) => ({ entryMarquee: false, entryLunch: false, addOns: [], ...base, ...t });

async function main() {
  const made: string[] = [];
  const cat: Catalog = await (await fetch(`${API}/catalog`)).json();
  const room = cat.rooms.find((r) => r.rate !== null)!;
  const van = cat.vehicles.find((v) => v.rate !== null && (v.seats ?? 0) >= 12)!;
  ok(!!room && !!van, `catalogue loads (${room?.name} at $${room?.rate}, ${van?.name} at $${van?.rate}/day)`);

  console.log("\n1 · South Melbourne, every age group, Legacy, flying");
  const sm = await call("/book-group", {
    ...who("South Melbourne FC", "southmelb"), departFrom: "Melbourne", visaSupport: false,
    inputs: AGE_GROUPS.map((a) => input({ origin: "overseas", pkg: "legacy", travel: "fly", legacyFlights: true, addOns: ["orana"] }, team(a.id, cat))),
  });
  ok(!!sm.url, `submitted (${sm.url ? "dashboard link back" : sm.message || sm.error || sm.status})`);
  if (sm.url) {
    made.push(tok(sm.url));
    const g = await call(`/group/${tok(sm.url)}`);
    ok(g.teams?.length === AGE_GROUPS.length, `${g.teams?.length} teams in one booking`);
    ok(g.status === "submitted", `status submitted (${g.status})`);
    ok(g.flightsPending === true && g.depositDueOn === null, "deposit waits on Legacy flights (no due date)");
    const c = await call(`/booking/${g.teams[0].token}/confirmation`);
    ok(/confirmed/i.test(c.headline ?? ""), `confirmation headline: "${c.headline}"`);
    ok(c.depositWaitsOnFlights === true && !!c.legacyContact?.email, `Richard's details on the confirmation (${c.legacyContact?.name})`);
    ok((c.teams ?? []).every((t: any) => t.parentsUrl), "every team has a parents' link");
    ok(!JSON.stringify(c).match(/service fee/i), "no 'service fee' anywhere");
    const pay = await call(`/group/${tok(sm.url)}/pay`, {});
    ok(!!pay.error || pay.status >= 400, `card deposit refused while flights are pending (${pay.message || pay.error})`);
  }

  console.log("\n2 · Auckland U15, Base, 2 vans");
  const ak = await call("/book", {
    ...who("Auckland City Test", "auckland"),
    input: input({ origin: "north", pkg: "base", travel: "fly", legacyFlights: false }, team("U15", cat, { vehicles: [{ id: van.id, qty: 2 }] })),
  });
  ok(!!ak.url, `submitted (${ak.url ? "ok" : ak.message || ak.error})`);
  if (ak.url) {
    made.push(tok(ak.url));
    const c = await call(`/booking/${tok(ak.url)}/confirmation`);
    const b = await call(`/booking/${tok(ak.url)}`);
    ok(/^\d{4}-\d{2}-\d{2}$/.test(b.depositDueOn ?? ""), `deposit due ${b.depositDueOn}`);
    ok((c.teams?.[0]?.included ?? []).some((x: string) => /Vehicles: 2 ×/.test(x) || /2 ×/.test(x) || /Vehicles/.test(x)), "vans listed in what's included");
    ok(c.canPayByCard === true && !c.legacyContact, "pays by card now, no Legacy handover");
    ok(c.perPlayerCents === Math.round(c.totalCents / 16) || Math.abs(c.perPlayerCents - c.totalCents / 16) <= 1, `per player = total ÷ 16 (${c.perPlayerCents / 100})`);
  }

  console.log("\n3 · Wellington, ferry, own vans");
  const wg = await call("/book", {
    ...who("Wellington Test FC", "wellington"),
    input: input({ origin: "north", pkg: "base", travel: "ferry", legacyFlights: false }, team("U13", cat)),
  });
  ok(!!wg.url, `submitted with 0 vehicles (${wg.url ? "ok" : wg.message || wg.error})`);
  if (wg.url) {
    made.push(tok(wg.url));
    const b = await call(`/booking/${tok(wg.url)}`);
    ok(!(b.lines ?? []).some((l: any) => l.group === "vehicles"), "no vehicle lines");
    ok(b.flightsStatus === "none", "no flights asked for");
  }

  console.log("\n4 · A parent with children in U10 and U14");
  if (sm.url) {
    const g = await call(`/group/${tok(sm.url)}`);
    for (const age of ["U10", "U14"]) {
      const t = g.teams.find((x: any) => x.ageGroup === age);
      const c = await call(`/booking/${t.token}/confirmation`);
      const link = c.teams.find((x: any) => x.ageGroup === age)?.parentsUrl;
      const j = await call(`/parents/${tok(link)}`);
      ok(j.child?.perPlayerCents > 0 && j.child.included.length > 2, `${age}: sees the child's place (${j.child?.perPlayerCents / 100} per player, ${j.child?.included.length} items)`);
      const pr = j.rooms?.[0];
      const r = await call(`/parents/${tok(link)}`, {
        name: "Test Parent", email: mail("parent"), phone: "021 111 1111", playerName: `Test ${age} player`,
        choices: { adults: 2, children: 1, stay: !!pr, rooms: pr ? [{ id: pr.id, qty: 1 }] : [], meals: true, addOns: ["orana"] },
      });
      ok(!!r.url, `${age}: family of 2 adults + 1 child added (${r.url ? "own page" : r.message || r.error})`);
      if (r.url) {
        const p = await call(`/parent/${tok(r.url)}`);
        ok(p.adults === 2 && p.children === 1 && p.totalCents > 0, `${age}: priced at $${(p.totalCents ?? 0) / 100}`);
      }
    }
  }

  console.log("\n5 · Beds held for a Legacy team waiting on flights");
  const age = "U14";
  const nights = nightsOf(defaultStay(age).checkin, defaultStay(age).checkout);
  const fresh: Catalog = await (await fetch(`${API}/catalog`)).json();
  const left = leftFor(fresh, "room", room.id, nights);
  ok(left < leftFor(cat, "room", room.id, nights) || !sm.url, `South Melbourne's ${age} rooms are held (${left} left of the allotment)`);
  const tooMany = await call("/book", {
    ...who("Contention Test FC", "contention"),
    input: input({ origin: "south", pkg: "base", travel: "drive" }, { ...team(age, cat), players: 25, staff: 6, rooms: [{ id: room.id, qty: left + 1 }] }),
  });
  ok(!tooMany.url && /no longer available|full|isn't available/i.test(tooMany.message || tooMany.error || ""), `asking for ${left + 1} rooms is refused: "${tooMany.message || tooMany.error}"`);
  if (tooMany.url) made.push(tok(tooMany.url));
  const exact = await call("/book", {
    ...who("Contention Test FC", "contention"),
    input: input({ origin: "south", pkg: "base", travel: "drive" }, { ...team(age, cat), players: 25, staff: 6, rooms: [{ id: room.id, qty: left }] }),
  });
  ok(!!exact.url, `the last ${left} rooms can still be taken`);
  if (exact.url) made.push(tok(exact.url));
  const after: Catalog = await (await fetch(`${API}/catalog`)).json();
  ok(leftFor(after, "room", room.id, nights) === 0, "and then none are left");
  const one = await call("/book", {
    ...who("Late Test FC", "late"),
    input: input({ origin: "south", pkg: "base", travel: "drive" }, team(age, cat)),
  });
  ok(!one.url, `a later team is refused: "${one.message || one.error}"`);
  if (one.url) made.push(tok(one.url));

  // ── clean up ──
  if (!KEEP) {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();
    const ids = (await c.query(`SELECT id, group_id FROM cic_pkg_bookings WHERE source = $1`, [SRC])).rows;
    const bid = ids.map((r) => r.id), gid = Array.from(new Set(ids.map((r) => r.group_id).filter(Boolean)));
    await c.query("BEGIN");
    for (const sql of [
      `DELETE FROM cic_pkg_holds WHERE booking_id = ANY($1::int[])`,
      `DELETE FROM cic_pkg_payments WHERE booking_id = ANY($1::int[])`,
      `DELETE FROM cic_pkg_parents WHERE booking_id = ANY($1::int[])`,
      `DELETE FROM cic_pkg_officials WHERE booking_id = ANY($1::int[])`,
      `DELETE FROM cic_pkg_players WHERE booking_id = ANY($1::int[])`,
      `DELETE FROM cic_pkg_bookings WHERE id = ANY($1::int[])`,
    ]) await c.query(sql, [bid]);
    if (gid.length) await c.query(`DELETE FROM cic_pkg_groups WHERE id = ANY($1::int[])`, [gid]);
    await c.query("COMMIT");
    const left2 = (await c.query(`SELECT count(*)::int n FROM cic_pkg_bookings WHERE source=$1`, [SRC])).rows[0].n;
    ok(left2 === 0, `cleaned up ${bid.length} bookings`);
    await c.end();
  } else console.log(`\nKept: ${made.join(", ")}`);

  console.log(`\n${checks - fails.length}/${checks} passed`);
  if (fails.length) { console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
