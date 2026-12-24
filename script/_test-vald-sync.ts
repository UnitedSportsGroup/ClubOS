// Pure tests (no network, no database) for shared/vald-mapping.ts.
// Fixtures are shaped exactly like the examples in VALD's own guides (see VALD.md).
//   npx tsx script/_test-vald-sync.ts
import * as V from "../shared/vald-mapping";
import { METRICS, metricByKey } from "../shared/performance";

let pass = 0, fail = 0;
const ok = (label: string, cond: boolean, detail?: unknown) => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); } else { fail++; console.log(`  ✗ ${label}`, detail ?? ""); }
};

// ── regions + urls
ok("default region is Australia (East)", V.valdBase("forcedecks") === "https://prd-aue-api-extforcedecks.valdperformance.com");
ok("US region host", V.valdBase("tenants", "use") === "https://prd-use-api-externaltenants.valdperformance.com");
ok("unknown region falls back to aue", V.valdBase("dynamo", "mars") === "https://prd-aue-api-extdynamo.valdperformance.com");
ok("override wins, trailing slash trimmed", V.valdBase("nordbord", "aue", "https://example.test/x/") === "https://example.test/x");

// ── NZ date
ok("00:30 UTC on 2 Jan is 1:30pm NZDT on 2 Jan", V.nzDay("2026-01-02T00:30:00.000Z") === "2026-01-02");
ok("11:30 UTC on 1 Jan is 12:30am NZDT on 2 Jan (NOT 1 Jan)", V.nzDay("2026-01-01T11:30:00.000Z") === "2026-01-02");
ok("winter (NZST +12): 12:30 UTC on 30 Jun is 1 Jul", V.nzDay("2026-06-30T12:30:00Z") === "2026-07-01");
ok("VALD 7-digit fractions parse", V.nzDay("2023-10-02T03:32:13.5367851Z") === "2023-10-02");
ok("junk is not a date", V.nzDay("nope") === null && V.nzDay(undefined) === null);

// ── keys
ok("external key = product:testId", V.valdExternalKey("nordbord", "abc") === "nordbord:abc");
ok("modifiedFrom stamp", V.valdStamp(new Date("2026-01-01T00:00:00Z")) === "2026-01-01T00:00:00.000Z");

// ── matching: name AND dob, exactly one
const squad: V.SquadPerson[] = [
  { contactId: 1, firstName: "Ana", lastName: "Müller", dob: "2001-04-09" },
  { contactId: 2, firstName: "Sam", lastName: "Lee", dob: "2000-01-01" },
  { contactId: 3, firstName: "Sam", lastName: "Lee", dob: "2000-01-01" },   // true twin: two squad members identical
  { contactId: 4, firstName: "Tui", lastName: "Ngata", dob: null },
];
const p = (g: string, f: string, d: string | null): V.ValdProfile => ({ profileId: "x", givenName: g, familyName: f, dateOfBirth: d });
ok("exact name + dob links", V.matchSquadMember(p("Ana", "Müller", "2001-04-09T00:00:00.000Z"), squad) === 1);
ok("case, accents and spacing do not matter", V.matchSquadMember(p(" ANA ", "muller", "2001-04-09T00:00:00.000Z"), squad) === 1);
ok("name alone never links (wrong dob)", V.matchSquadMember(p("Ana", "Müller", "2001-04-10T00:00:00.000Z"), squad) === null);
ok("dob alone never links (wrong name)", V.matchSquadMember(p("Anna", "Müller", "2001-04-09T00:00:00.000Z"), squad) === null);
ok("two squad matches = no link", V.matchSquadMember(p("Sam", "Lee", "2000-01-01T00:00:00.000Z"), squad) === null);
ok("no dob on VALD side = no link", V.matchSquadMember(p("Ana", "Müller", null), squad) === null);
ok("no dob on squad side = no link (strict, no profile list)", V.matchSquadMember(p("Tui", "Ngata", "2002-02-02T00:00:00.000Z"), squad) === null);
{
  const tui = p("Tui", "Ngata", "2002-02-02T00:00:00.000Z"), ana = p("Ana", "Müller", "2001-04-10T00:00:00.000Z");
  ok("no dob on the squad side + a name only one VALD profile has = link", V.matchSquadMember(tui, squad, [tui, ana]) === squad.find((s) => s.firstName === "Tui")!.contactId);
  ok("…but two VALD profiles with that name = no link", V.matchSquadMember(tui, squad, [tui, p("tui", "ngata", null)]) === null);
  ok("a date of birth that disagrees still blocks the link", V.matchSquadMember(ana, squad, [tui, ana]) === null);
  ok("two squad players of that name still = no link", V.matchSquadMember(p("Sam", "Lee", null), squad, [p("Sam", "Lee", null)]) === null);
}
ok("dob read on its parts", V.dobDay("2001-04-09T00:00:00.000Z") === "2001-04-09" && V.dobDay(null) === null);

// ── NordBord (docs example values)
const nb: V.NordbordTest = { testId: "t", profileId: "p", testDateUtc: "2024-03-11T05:50:28.935Z", modifiedDateUtc: "2024-03-11T05:50:28.981Z", leftMaxForce: 219.25, rightMaxForce: 228.25, leftRepetitions: 1, rightRepetitions: 1 };
const nbr = V.nordbordReadings(nb);
ok("NordBord gives left, right and the gap", nbr.length === 3 && nbr.find((r) => r.metricKey === "nordbord_max_force_left_n")!.value === 219.25);
ok("imbalance = |L−R| / stronger", nbr.find((r) => r.metricKey === "nordbord_imbalance_pct")!.value === 3.9, nbr);
ok("a leg with 0 force is not measured: no row, no imbalance", V.nordbordReadings({ ...nb, leftMaxForce: 0 }).map((r) => r.metricKey).join() === "nordbord_max_force_right_n");
ok("nulls give nothing", V.nordbordReadings({ ...nb, leftMaxForce: null, rightMaxForce: undefined }).length === 0);

// ── ForceFrame: only the test positions in FORCEFRAME_MAP
const ff: V.ForceframeTest = { testId: "t", profileId: "p", testDateUtc: "2023-01-25T00:00:00.000Z", modifiedDateUtc: "2023-10-02T03:32:13.5367851Z", testTypeName: "Hip AD/AB", testPositionName: "Hip AD/AB - 60",
  innerLeftMaxForce: 326, innerRightMaxForce: 320, outerLeftMaxForce: 0, outerRightMaxForce: 386 };
ok("ForceFrame takes nothing for a position we do not map", V.forceframeReadings({ ...ff, testPositionName: "Knee Extension - Prone" }).length === 0);
ok("a mapped position is matched loosely on case", V.forceframeReadings({ ...ff, testPositionName: "hip ad/ab - 60" }).length === 3);
ok("ForceFrame keys carry the position", V.forceframeReadings(ff).map((r) => r.metricKey).join() === "ff_hip60_inner_l_n,ff_hip60_inner_r_n,ff_hip60_outer_r_n");
ok("two positions never share a metric", new Set(V.FORCEFRAME_MAP.map((e) => e.slug)).size === V.FORCEFRAME_MAP.length);

// ── SmartSpeed (fields from the OpenAPI)
const ss: V.SmartspeedSummary = { id: "s", profileId: "p", testDateUtc: "2026-02-01T01:00:00Z", modifiedDateUtc: "2026-02-01T01:05:00Z", isValid: true,
  runningSummaryFields: { totalTimeSeconds: 1.78, velocityFields: { peakVelocityMetersPerSecond: 8.31, distance: 10 } } };
ok("SmartSpeed 10 m sprint → time + peak speed", V.smartspeedReadings(ss).map((r) => r.metricKey).sort().join() === "smartspeed_peak_velocity_ms,smartspeed_sprint_10m_s");
ok("an odd distance gets no time row", !V.smartspeedReadings({ ...ss, runningSummaryFields: { ...ss.runningSummaryFields, velocityFields: { ...ss.runningSummaryFields!.velocityFields, distance: 12.4 } } }).some((r) => r.metricKey.includes("sprint")));
ok("an invalid test gives nothing", V.smartspeedReadings({ ...ss, isValid: false }).length === 0);

// ── SmartSpeed: a middle gate means a distance only for the named test
const siu: V.SmartspeedSummary = { ...ss, testName: "10 & 40m Sprint (SIU Sprint Test)", runningSummaryFields: { totalTimeSeconds: 4.919, velocityFields: { peakVelocityMetersPerSecond: 9.107, distance: 40 }, gateSummaryFields: { cumulativeOne: 1.625, cumulativeTwo: 4.919, cumulativeThree: 0 } } };
ok("SIU sprint test → 10 m split, 40 m time, peak speed", V.smartspeedReadings(siu).map((r) => `${r.metricKey}=${r.value}`).sort().join() === "smartspeed_peak_velocity_ms=9.11,smartspeed_sprint_10m_s=1.625,smartspeed_sprint_40m_s=4.919");
ok("another 40 m test's first gate is NOT called 10 m", !V.smartspeedReadings({ ...siu, testName: "40m Sprint" }).some((r) => r.metricKey === "smartspeed_sprint_10m_s"));
ok("a 'distance 100' test gets no time row (the club's is mis-set)", V.smartspeedReadings({ ...ss, runningSummaryFields: { totalTimeSeconds: 1.9, velocityFields: { peakVelocityMetersPerSecond: 52.6, distance: 100 } } }).length === 0);
ok("a peak speed no person can run is not a reading", !V.smartspeedReadings({ ...ss, runningSummaryFields: { totalTimeSeconds: 1.7, velocityFields: { peakVelocityMetersPerSecond: 12.6, distance: 10 } } }).some((r) => r.metricKey === "smartspeed_peak_velocity_ms"));

// ── DynaMo: only (body part, movement, position) in DYNAMO_MAP
const dy: V.DynamoTest = { id: "d", athleteId: "p", startTimeUTC: "2024-09-04T05:01:48.60773Z", modifiedDateUtc: "2024-09-04T05:02:00Z", testCategory: "Strength", bodyRegion: "Knee", movement: "Flexion", position: "Seated",
  repetitionTypeSummaries: [{ laterality: "LeftSide", maxForceNewtons: 84 }, { laterality: "RightSide", maxForceNewtons: 73.1 }, { laterality: "RightSide", maxForceNewtons: 70 }] };
ok("DynaMo takes nothing for a movement we do not map", V.dynamoReadings({ ...dy, bodyRegion: "Shoulder" }).length === 0);
ok("DynaMo takes nothing for another position of a mapped movement", V.dynamoReadings({ ...dy, position: "Supine45DegreeKneeFlexion" }).length === 0);
ok("DynaMo mapped movement → best left and right", V.dynamoReadings(dy).map((r) => `${r.metricKey}=${r.value}`).join() === "dynamo_knee_flex_l_n=84,dynamo_knee_flex_r_n=73.1");
ok("DynaMo range-of-motion tests are not strength", V.dynamoReadings({ ...dy, testCategory: "RangeofMotion" }).length === 0);

// ── ForceDecks: trials + definitions (shapes read off the club's account)
const defs = new Map<number, V.FdDefinition>([[6553607, { resultId: 6553607, resultIdString: "JUMP_HEIGHT", resultUnit: "Centimeter", resultUnitScaleFactor: 1 }],
  [6553698, { resultId: 6553698, resultIdString: "RSI_MODIFIED", resultUnit: "RSIModified", resultUnitScaleFactor: 0.01 }]]);
const trial = (value: number, limb = "Trial", name = "JUMP_HEIGHT") => ({ results: [{ resultId: 6553607, value, limb, definition: { result: name } }, { resultId: 6553698, value: value + 10, limb: "Trial", definition: { result: "RSI_MODIFIED" } }, { resultId: 13500417, value: 0.07, limb: "Trial", definition: { result: "BAL_COP_TOTAL_EXCURSION" } }] });
const unmapped = new Set<string>();
const fd = V.forcedecksReadings("CMJ", [trial(32.1), trial(35.4), trial(0)], defs, unmapped);
ok("CMJ height = best of the trials", fd.find((r) => r.metricKey === "fd_cmj_height_cm")?.value === 35.4, fd);
ok("RSI-modified is scaled ×0.01 to m/s", fd.find((r) => r.metricKey === "fd_cmj_rsi_mod")?.value === 0.454, fd);
ok("a result we do not map is reported, not invented", unmapped.has("BAL_COP_TOTAL_EXCURSION"));
ok("the same result on a squat jump is its own metric", V.forcedecksReadings("SJ", [trial(30)], defs).map((r) => r.metricKey).join() === "fd_sj_height_cm");
ok("a test type we do not map gives nothing", V.forcedecksReadings("SLJ", [trial(30)], defs).length === 0);
ok("only the whole-body (Trial) limb counts", !V.forcedecksReadings("CMJ", [trial(40, "Left")], defs).some((r) => r.metricKey === "fd_cmj_height_cm"));
ok("a unit we did not expect is skipped", !V.forcedecksReadings("CMJ", [trial(35)], new Map([[6553607, { ...defs.get(6553607)!, resultUnit: "Meter" }]])).some((r) => r.metricKey === "fd_cmj_height_cm"));
ok("no definition = no guess", V.forcedecksReadings("CMJ", [trial(35)], new Map()).length === 0);
ok("no trials = no readings", V.forcedecksReadings("CMJ", [], defs).length === 0);

// ── cursor paging
const page = [{ id: "a", modified: "2026-01-01T00:00:00.1000000Z" }, { id: "b", modified: "2026-01-01T00:00:00.200Z" }];
ok("cursor = newest modified in the page", V.nextCursor(new Set(), page) === "2026-01-01T00:00:00.200Z");
ok("a page of already-seen ids stops the loop", V.nextCursor(new Set(["a", "b"]), page) === null);

// ── catalogue: every metric the mapping can emit exists
const emitted = new Set<string>(V.VALD_METRICS.map((m) => m.key));
ok("no VALD metric key is listed twice", emitted.size === V.VALD_METRICS.length);
ok("every emitted metric is in the Hub catalogue", [...emitted].every((k) => !!metricByKey(k)), [...emitted].filter((k) => !metricByKey(k)));
ok("every catalogue metric key is the safe shape the DB demands", METRICS.every((m) => /^[a-z0-9_]+$/.test(m.key)));
ok("every readings emitter's keys are in the catalogue", [...nbr, ...V.smartspeedReadings(siu), ...fd, ...V.forceframeReadings(ff), ...V.dynamoReadings(dy)].every((r) => !!metricByKey(r.metricKey)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
