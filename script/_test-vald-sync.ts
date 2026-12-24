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
ok("no dob on squad side = no link", V.matchSquadMember(p("Tui", "Ngata", "2002-02-02T00:00:00.000Z"), squad) === null);
ok("dob read on its parts", V.dobDay("2001-04-09T00:00:00.000Z") === "2001-04-09" && V.dobDay(null) === null);

// ── NordBord (docs example values)
const nb: V.NordbordTest = { testId: "t", profileId: "p", testDateUtc: "2024-03-11T05:50:28.935Z", modifiedDateUtc: "2024-03-11T05:50:28.981Z", leftMaxForce: 219.25, rightMaxForce: 228.25, leftRepetitions: 1, rightRepetitions: 1 };
const nbr = V.nordbordReadings(nb);
ok("NordBord gives left, right and the gap", nbr.length === 3 && nbr.find((r) => r.metricKey === "nordbord_max_force_left_n")!.value === 219.25);
ok("imbalance = |L−R| / stronger", nbr.find((r) => r.metricKey === "nordbord_imbalance_pct")!.value === 3.9, nbr);
ok("a leg with 0 force is not measured: no row, no imbalance", V.nordbordReadings({ ...nb, leftMaxForce: 0 }).map((r) => r.metricKey).join() === "nordbord_max_force_right_n");
ok("nulls give nothing", V.nordbordReadings({ ...nb, leftMaxForce: null, rightMaxForce: undefined }).length === 0);

// ── ForceFrame: only test types the club names
const ff: V.ForceframeTest = { testId: "t", profileId: "p", testDateUtc: "2023-01-25T00:00:00.000Z", modifiedDateUtc: "2023-10-02T03:32:13.5367851Z", testTypeName: "Ankle IN/EV",
  innerLeftMaxForce: 326, innerRightMaxForce: 320, outerLeftMaxForce: 0, outerRightMaxForce: 386 };
ok("ForceFrame takes nothing unless the type is allowed", V.forceframeReadings(ff, []).length === 0);
ok("an allowed type is matched loosely on case", V.forceframeReadings(ff, ["ankle in/ev"]).length === 3);
ok("ForceFrame 0 = not measured", !V.forceframeReadings(ff, ["Ankle IN/EV"]).some((r) => r.metricKey === "forceframe_outer_max_left_n"));

// ── SmartSpeed (fields from the OpenAPI)
const ss: V.SmartspeedSummary = { id: "s", profileId: "p", testDateUtc: "2026-02-01T01:00:00Z", modifiedDateUtc: "2026-02-01T01:05:00Z", isValid: true,
  runningSummaryFields: { totalTimeSeconds: 1.78, velocityFields: { peakVelocityMetersPerSecond: 8.31, distance: 10 } } };
ok("SmartSpeed 10 m sprint → time + peak speed", V.smartspeedReadings(ss).map((r) => r.metricKey).sort().join() === "smartspeed_peak_velocity_ms,smartspeed_sprint_10m_s");
ok("an odd distance gets no time row", !V.smartspeedReadings({ ...ss, runningSummaryFields: { ...ss.runningSummaryFields, velocityFields: { ...ss.runningSummaryFields!.velocityFields, distance: 12.4 } } }).some((r) => r.metricKey.includes("sprint")));
ok("an invalid test gives nothing", V.smartspeedReadings({ ...ss, isValid: false }).length === 0);

// ── DynaMo (docs example)
const dy: V.DynamoTest = { id: "d", athleteId: "p", startTimeUTC: "2024-09-04T05:01:48.60773Z", modifiedDateUtc: "2024-09-04T05:02:00Z", testCategory: "Strength", movement: "Flexion",
  repetitionTypeSummaries: [{ laterality: "LeftSide", maxForceNewtons: 84 }, { laterality: "RightSide", maxForceNewtons: 73.1 }] };
ok("DynaMo takes nothing unless the movement is allowed", V.dynamoReadings(dy, []).length === 0);
ok("DynaMo allowed movement → left and right peak force", V.dynamoReadings(dy, ["flexion"]).map((r) => `${r.metricKey}=${r.value}`).join() === "dynamo_max_force_left_n=84,dynamo_max_force_right_n=73.1");
ok("DynaMo range-of-motion tests are not strength", V.dynamoReadings({ ...dy, testCategory: "RangeofMotion" }, ["Flexion"]).length === 0);

// ── ForceDecks: trials + definitions (guide's shapes)
const defs = new Map<number, V.FdDefinition>([[6553607, { resultId: 6553607, resultIdString: "JUMP_HEIGHT", resultUnit: "Centimeter", resultUnitScaleFactor: 1 }]]);
const trial = (value: number, limb = "Both", name = "JUMP_HEIGHT") => ({ results: [{ resultId: 6553607, value, limb, definition: { result: name } }, { resultId: 13500417, value: 0.07, limb: "Trial", definition: { result: "BAL_COP_TOTAL_EXCURSION" } }] });
const unmapped = new Set<string>();
const fd = V.forcedecksReadings([trial(32.1), trial(35.4), trial(0)], defs, unmapped);
ok("ForceDecks jump height = best of the trials", fd.length === 1 && fd[0].metricKey === "vald_jump_height_cm" && fd[0].value === 35.4, fd);
ok("a result we do not map is reported, not invented", unmapped.has("BAL_COP_TOTAL_EXCURSION"));
ok("only the Both limb counts", V.forcedecksReadings([trial(40, "Left")], defs).length === 0);
ok("a unit we did not expect is skipped", V.forcedecksReadings([trial(35)], new Map([[6553607, { ...defs.get(6553607)!, resultUnit: "Meter" }]])).length === 0);
ok("no definition = no guess", V.forcedecksReadings([trial(35)], new Map()).length === 0);
ok("the scale factor is applied", V.forcedecksReadings([trial(0.35)], new Map([[6553607, { ...defs.get(6553607)!, resultUnitScaleFactor: 100 }]]))[0]?.value === 35);
ok("no trials = no readings", V.forcedecksReadings([], defs).length === 0);

// ── cursor paging
const page = [{ id: "a", modified: "2026-01-01T00:00:00.1000000Z" }, { id: "b", modified: "2026-01-01T00:00:00.200Z" }];
ok("cursor = newest modified in the page", V.nextCursor(new Set(), page) === "2026-01-01T00:00:00.200Z");
ok("a page of already-seen ids stops the loop", V.nextCursor(new Set(["a", "b"]), page) === null);

// ── catalogue: every metric the mapping can emit exists
const emitted = new Set<string>([...V.FORCEDECKS_MAP.map((m) => m.metricKey), ...V.SMARTSPEED_DISTANCES.map((d) => `smartspeed_sprint_${d}m_s`),
  "nordbord_max_force_left_n", "nordbord_max_force_right_n", "nordbord_imbalance_pct", "smartspeed_peak_velocity_ms",
  "forceframe_inner_max_left_n", "forceframe_inner_max_right_n", "forceframe_outer_max_left_n", "forceframe_outer_max_right_n", "dynamo_max_force_left_n", "dynamo_max_force_right_n"]);
ok("every emitted metric is in the Hub catalogue", [...emitted].every((k) => !!metricByKey(k)), [...emitted].filter((k) => !metricByKey(k)));
ok("every catalogue metric key is the safe shape the DB demands", METRICS.every((m) => /^[a-z0-9_]+$/.test(m.key)));
ok("every readings emitter's keys are in the catalogue", [...nbr, ...V.smartspeedReadings(ss), ...fd].every((r) => !!metricByKey(r.metricKey)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
