/**
 * VALD → SIU Performance Hub: everything that can be decided WITHOUT the
 * network or the database. Pure, so `script/_test-vald-sync.ts` can prove it.
 *
 * Every field name below was read from VALD's own help-centre guides or from
 * the public OpenAPI files each VALD API serves (see VALD.md for the source of
 * each). Anything not confirmed there is NOT mapped here — add it as one line
 * in a table once `script/vald-probe.ts` has shown the real name.
 *
 * 🔴 BLANK IS NOT ZERO. A field VALD did not return, returned as null, or
 *    returned as 0 for a force/time/velocity (a device that measured nothing)
 *    produces NO reading. Never a 0 row.
 * 🔴 NEVER LINK A PERSON ON NAME ALONE. Full name AND date of birth must both
 *    match exactly one member of the squad.
 */

// ── where VALD's APIs live ────────────────────────────────────────────────────
export type ValdRegion = "aue" | "use" | "euw";
export const VALD_DEFAULT_REGION: ValdRegion = "aue"; // Australia (East): the one nearest New Zealand
export const VALD_DEFAULT_TOKEN_URL = "https://auth.prd.vald.com/oauth/token";
export const VALD_AUDIENCE = "vald-api-external";

/** The host fragment each API uses, from the "Identify your region" section of each guide. */
export const VALD_SERVICES = {
  tenants: "externaltenants",
  profiles: "externalprofile",
  forcedecks: "extforcedecks",
  nordbord: "externalnordbord",
  forceframe: "externalforceframe",
  smartspeed: "extsmartspeed",
  dynamo: "extdynamo",
} as const;
export type ValdService = keyof typeof VALD_SERVICES;

export function valdBase(service: ValdService, region: string = VALD_DEFAULT_REGION, override?: string | null): string {
  if (override && override.trim()) return override.trim().replace(/\/+$/, "");
  const r = (["aue", "use", "euw"] as const).includes(region as ValdRegion) ? region : VALD_DEFAULT_REGION;
  return `https://prd-${r}-api-${VALD_SERVICES[service]}.valdperformance.com`;
}

// ── dates ─────────────────────────────────────────────────────────────────────
const nzFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit" });
/** The New Zealand calendar day of a UTC instant (an ISO string with a Z). null if it is not a date. */
export function nzDay(isoInstant: unknown): string | null {
  if (typeof isoInstant !== "string") return null;
  // VALD sends 7 fractional digits on some fields ("…:13.5367851Z"); JS keeps 3.
  const s = isoInstant.replace(/(\.\d{3})\d+/, "$1");
  const t = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`);
  if (!Number.isFinite(t)) return null;
  return nzFmt.format(new Date(t));
}

/** `modifiedFromUtc` as VALD wants it: YYYY-MM-DDTHH:mm:ss.sssZ. */
export function valdStamp(d: Date): string {
  return d.toISOString();
}

// ── keys ──────────────────────────────────────────────────────────────────────
export const VALD_SOURCE = "vald";
export type ValdProduct = "forcedecks" | "nordbord" | "forceframe" | "smartspeed" | "dynamo";
export const VALD_PRODUCTS: ValdProduct[] = ["forcedecks", "nordbord", "forceframe", "smartspeed", "dynamo"];

/** One VALD test = one external key; (source, external_key, metric_key) is unique in perf_metric_values, so a re-pull is a retry. */
export function valdExternalKey(product: ValdProduct, testId: string): string {
  return `${product}:${testId}`;
}
export const valdAthleteKey = (profileId: string) => profileId;

// ── people ────────────────────────────────────────────────────────────────────
export const normName = (s: unknown): string =>
  String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** VALD's "YYYY-MM-DDT00:00:00.000Z" date of birth → "YYYY-MM-DD" on its parts (never through a Date). */
export function dobDay(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export interface SquadPerson { contactId: number; firstName: string | null; lastName: string | null; dob: string | null }
export interface ValdProfile { profileId: string; givenName?: string | null; familyName?: string | null; dateOfBirth?: string | null }

/**
 * The squad member this VALD profile IS, or null — a human decides.
 *
 * Full name (case, accent and spacing insensitive) must match exactly ONE squad
 * member. Then the dates of birth decide:
 *   both sides have one  → they must be equal (a different date = not the same person)
 *   either side has none → the name alone is accepted ONLY when no other VALD profile
 *                          in `allProfiles` carries that name. The SIU first-team squad
 *                          in ClubOS holds no dates of birth (checked 24 Dec 2026), so
 *                          demanding one linked nobody; a squad is a closed list of ~20
 *                          adults, and the Players page can re-link a wrong one.
 * Without `allProfiles` the strict rule applies (no date on either side = no link).
 */
export function matchSquadMember(p: ValdProfile, squad: SquadPerson[], allProfiles?: ValdProfile[]): number | null {
  const name = normName(`${p.givenName ?? ""} ${p.familyName ?? ""}`);
  if (!name) return null;
  const hits = squad.filter((s) => normName(`${s.firstName ?? ""} ${s.lastName ?? ""}`) === name);
  if (hits.length !== 1) return null;
  const dob = dobDay(p.dateOfBirth), theirs = hits[0].dob;
  if (dob && theirs) return dob === theirs ? hits[0].contactId : null;
  if (!allProfiles) return null;
  const sameName = allProfiles.filter((o) => normName(`${o.givenName ?? ""} ${o.familyName ?? ""}`) === name);
  return sameName.length === 1 ? hits[0].contactId : null;
}

export const profileDisplayName = (p: ValdProfile): string | null =>
  [p.givenName, p.familyName].map((x) => (x ?? "").trim()).filter(Boolean).join(" ") || null;

// ── readings ──────────────────────────────────────────────────────────────────
export interface Reading { metricKey: string; value: number }
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A measured, positive quantity — 0, null and NaN all mean "not measured". */
const measured = (v: unknown): number | null => { const n = finite(v); return n != null && n > 0 ? n : null; };
const round = (n: number, dp = 3) => Math.round(n * 10 ** dp) / 10 ** dp;

/** One number the Hub shows. `shared/performance.ts` spreads VALD_METRICS into its catalogue. */
export interface ValdMetric { key: string; label: string; unit: string; category: "testing"; higherIsBetter: boolean; decimals: number }

/**
 * ForceDecks: (test type, VALD result name) → Hub metric. ONE line adds a metric.
 * Checked against the club's own account on 24 Dec 2026: whole-body results carry
 * limb "Trial" (not "Both"), units are the ResultDefinition.resultUnit strings, and
 * RSI comes back ×100 with resultUnitScaleFactor 0.01.
 */
export interface ForceDecksMapEntry {
  testType: string;                     // TestDTO.testType, e.g. "CMJ"
  result: string;                       // TrialResultDTO.definition.result
  unit: string;                         // the ResultDefinition.resultUnit we expect; anything else is skipped
  metricKey: string; label: string; outUnit: string; decimals: number;
  agg: "max" | "mean";                  // across the test's trials (reps)
}
export const FORCEDECKS_LIMB = "Trial";
export const FORCEDECKS_MAP: ForceDecksMapEntry[] = [
  { testType: "CMJ", result: "JUMP_HEIGHT", unit: "Centimeter", metricKey: "fd_cmj_height_cm", label: "Countermovement jump height (ForceDecks)", outUnit: "cm", decimals: 1, agg: "max" },
  { testType: "CMJ", result: "RSI_MODIFIED", unit: "RSIModified", metricKey: "fd_cmj_rsi_mod", label: "Countermovement jump RSI-modified (ForceDecks)", outUnit: "m/s", decimals: 2, agg: "max" },
  { testType: "CMJ", result: "BODYMASS_RELATIVE_TAKEOFF_POWER", unit: "WattPerKilo", metricKey: "fd_cmj_peak_power_wkg", label: "Countermovement jump peak power per kg (ForceDecks)", outUnit: "W/kg", decimals: 1, agg: "max" },
  { testType: "SJ", result: "JUMP_HEIGHT", unit: "Centimeter", metricKey: "fd_sj_height_cm", label: "Squat jump height (ForceDecks)", outUnit: "cm", decimals: 1, agg: "max" },
  { testType: "DJ", result: "JUMP_HEIGHT", unit: "Centimeter", metricKey: "fd_dj_height_cm", label: "Drop jump height (ForceDecks)", outUnit: "cm", decimals: 1, agg: "max" },
  { testType: "DJ", result: "RSI", unit: "RSIModified", metricKey: "fd_dj_rsi", label: "Drop jump RSI (ForceDecks)", outUnit: "m/s", decimals: 2, agg: "max" },
];

export interface FdTrial { results?: Array<{ resultId: number; value: number; limb?: string; definition?: { result?: string } | null }> | null }
export interface FdDefinition { resultId: number; resultIdString?: string; resultUnit?: string; resultUnitScaleFactor?: number }

/**
 * ForceDecks trials + the result definitions → readings, for ONE test of `testType`.
 * The value is multiplied by `resultUnitScaleFactor`, and a result whose unit is not
 * the one we mapped is skipped. A test type we do not map gives nothing.
 */
export function forcedecksReadings(testType: string | null | undefined, trials: FdTrial[], defs: Map<number, FdDefinition>, unmapped?: Set<string>): Reading[] {
  const mine = FORCEDECKS_MAP.filter((m) => m.testType === testType);
  if (!mine.length) return [];
  const bucket = new Map<string, number[]>();
  for (const t of trials ?? []) {
    for (const r of t.results ?? []) {
      const name = r.definition?.result;
      if (!name) continue;
      const entry = r.limb === FORCEDECKS_LIMB ? mine.find((m) => m.result === name) : undefined;
      if (!entry) { unmapped?.add(name); continue; }
      const def = defs.get(r.resultId);
      if (!def || def.resultUnit !== entry.unit) continue;          // fail soft: unit not as expected
      const raw = measured(r.value);
      if (raw == null) continue;
      const scale = finite(def.resultUnitScaleFactor) ?? 1;
      const arr = bucket.get(entry.metricKey) ?? [];
      arr.push(raw * scale);
      bucket.set(entry.metricKey, arr);
    }
  }
  const out: Reading[] = [];
  for (const m of mine) {
    const vals = bucket.get(m.metricKey);
    if (!vals?.length) continue;
    const v = m.agg === "max" ? Math.max(...vals) : vals.reduce((x, y) => x + y, 0) / vals.length;
    out.push({ metricKey: m.metricKey, value: round(v) });
  }
  return out;
}

// NordBord /tests/v2 — fields confirmed in the NordBord guide + its OpenAPI TestSummary. (The club had no NordBord tests on 24 Dec 2026.)
export interface NordbordTest { testId: string; profileId: string; testDateUtc: string; modifiedDateUtc: string; testTypeName?: string | null; leftMaxForce?: number | null; rightMaxForce?: number | null; leftRepetitions?: number | null; rightRepetitions?: number | null }
export function nordbordReadings(t: NordbordTest): Reading[] {
  const out: Reading[] = [];
  const l = measured(t.leftMaxForce), r = measured(t.rightMaxForce);
  if (l != null) out.push({ metricKey: "nordbord_max_force_left_n", value: round(l) });
  if (r != null) out.push({ metricKey: "nordbord_max_force_right_n", value: round(r) });
  // Derived by us (not a VALD field): gap between the legs as a share of the stronger one.
  if (l != null && r != null) out.push({ metricKey: "nordbord_imbalance_pct", value: round((Math.abs(l - r) / Math.max(l, r)) * 100, 1) });
  return out;
}

/**
 * ForceFrame /tests/v2: one entry per test POSITION the club uses (testPositionName,
 * read off its own account). A position not listed gives nothing. `inner`/`outer`
 * are what VALD's inner and outer pads measure in that position.
 */
export interface ForceFrameMapEntry { position: string; slug: string; name: string; inner: string; outer: string }
export const FORCEFRAME_MAP: ForceFrameMapEntry[] = [
  { position: "Hip AD/AB - 60", slug: "hip60", name: "Hip (60°)", inner: "squeeze in", outer: "push out" },
  { position: "Hip AD/AB - Supine (Ankle)", slug: "hip_ankle", name: "Hip (lying, at the ankle)", inner: "squeeze in", outer: "push out" },
  { position: "Shoulder IR/ER - Supine (90 Degrees AB)", slug: "shoulder90", name: "Shoulder rotation (lying, 90°)", inner: "inner pads", outer: "outer pads" },
  { position: "Ankle Plantar Flexion - Seated", slug: "ankle_pf", name: "Ankle push down (seated)", inner: "inner pads", outer: "outer pads" },
];
export interface ForceframeTest { testId: string; profileId: string; testDateUtc: string; modifiedDateUtc: string; testTypeName?: string | null; testPositionName?: string | null;
  innerLeftMaxForce?: number | null; innerRightMaxForce?: number | null; outerLeftMaxForce?: number | null; outerRightMaxForce?: number | null }
export function forceframeReadings(t: ForceframeTest): Reading[] {
  const e = FORCEFRAME_MAP.find((m) => normName(m.position) === normName(t.testPositionName));
  if (!e) return [];
  const pairs: Array<[string, unknown]> = [
    [`ff_${e.slug}_inner_l_n`, t.innerLeftMaxForce], [`ff_${e.slug}_inner_r_n`, t.innerRightMaxForce],
    [`ff_${e.slug}_outer_l_n`, t.outerLeftMaxForce], [`ff_${e.slug}_outer_r_n`, t.outerRightMaxForce],
  ];
  return pairs.flatMap(([metricKey, v]) => { const n = measured(v); return n == null ? [] : [{ metricKey, value: round(n) }]; });
}

// SmartSpeed /v1/test/tests-by-modified-date — field names from its OpenAPI, confirmed on the club's account.
export interface SmartspeedSummary { id: string; profileId: string; testDateUtc: string; modifiedDateUtc: string; isValid?: boolean; testTypeName?: string | null; testName?: string | null;
  runningSummaryFields?: { totalTimeSeconds?: number | null; velocityFields?: { peakVelocityMetersPerSecond?: number | null; distance?: number | null } | null;
    gateSummaryFields?: Record<string, number | null | undefined> | null } | null }
/** Straight-line sprint distances we name a metric for. A distance not in this list gets no time row. */
// 🔴 NOT 100: the club's "100m Sprint" test reports distance 100 with times of 1.7–2.1 s (24 Dec 2026), so its
//    distance setting in VALD is wrong. Taking it would show a 100 m in two seconds.
export const SMARTSPEED_DISTANCES = [5, 10, 20, 30, 40] as const;
/** Faster than any person has ever run (the record peak is about 12.4 m/s): a speed above this is a mis-set distance, not a reading. */
export const SMARTSPEED_MAX_HUMAN_MS = 12.5;
/** A middle gate only means a distance because of how THAT test is set up, so it is named per test. */
export const SMARTSPEED_SPLITS: Array<{ testName: string; gate: string; distance: (typeof SMARTSPEED_DISTANCES)[number] }> = [
  { testName: "10 & 40m Sprint (SIU Sprint Test)", gate: "cumulativeOne", distance: 10 },
];
export function smartspeedReadings(s: SmartspeedSummary): Reading[] {
  if (s.isValid === false) return [];
  const out: Reading[] = [];
  const run = s.runningSummaryFields;
  const peak = measured(run?.velocityFields?.peakVelocityMetersPerSecond);
  if (peak != null && peak <= SMARTSPEED_MAX_HUMAN_MS) out.push({ metricKey: "smartspeed_peak_velocity_ms", value: round(peak, 2) });
  const dist = finite(run?.velocityFields?.distance);
  const time = measured(run?.totalTimeSeconds);
  if (time != null && dist != null && (SMARTSPEED_DISTANCES as readonly number[]).includes(Math.round(dist)) && Math.abs(dist - Math.round(dist)) < 0.01) {
    out.push({ metricKey: `smartspeed_sprint_${Math.round(dist)}m_s`, value: round(time, 3) });
  }
  for (const sp of SMARTSPEED_SPLITS) {
    if (normName(sp.testName) !== normName(s.testName)) continue;
    const t = measured(run?.gateSummaryFields?.[sp.gate]);
    const key = `smartspeed_sprint_${sp.distance}m_s`;
    if (t != null && !out.some((o) => o.metricKey === key)) out.push({ metricKey: key, value: round(t, 3) });
  }
  return out;
}

/**
 * DynaMo /v1/test/tests-by-modified-date: one entry per (body part, movement, position)
 * the club uses. Left and right come from repetitionTypeSummaries.laterality.
 */
export interface DynamoMapEntry { bodyRegion: string; movement: string; position: string; slug: string; name: string }
export const DYNAMO_MAP: DynamoMapEntry[] = [
  { bodyRegion: "Hip", movement: "Adduction", position: "SupineKnees45Degrees", slug: "hip_add45", name: "Hip squeeze (lying, knees 45°)" },
  { bodyRegion: "Knee", movement: "Flexion", position: "Seated", slug: "knee_flex", name: "Knee bend (seated)" },
  { bodyRegion: "Knee", movement: "Extension", position: "Seated", slug: "knee_ext", name: "Knee straighten (seated)" },
];
export interface DynamoTest { id: string; athleteId: string; startTimeUTC: string; modifiedDateUtc: string; testCategory?: string | null; bodyRegion?: string | null; movement?: string | null; position?: string | null;
  repetitionTypeSummaries?: Array<{ laterality?: string | null; maxForceNewtons?: number | null }> | null }
export function dynamoReadings(t: DynamoTest): Reading[] {
  if (t.testCategory !== "Strength") return [];
  const e = DYNAMO_MAP.find((m) => m.bodyRegion === t.bodyRegion && m.movement === t.movement && m.position === t.position);
  if (!e) return [];
  const best = (side: string) => {
    const vals = (t.repetitionTypeSummaries ?? []).filter((s) => s.laterality === side).map((s) => measured(s.maxForceNewtons)).filter((v): v is number => v != null);
    return vals.length ? Math.max(...vals) : null;
  };
  const l = best("LeftSide"), r = best("RightSide");
  return [
    ...(l != null ? [{ metricKey: `dynamo_${e.slug}_l_n`, value: round(l) }] : []),
    ...(r != null ? [{ metricKey: `dynamo_${e.slug}_r_n`, value: round(r) }] : []),
  ];
}

/** Every metric the VALD sync can write, for the Hub's catalogue. */
const T = "testing" as const;
export const VALD_METRICS: ValdMetric[] = [
  ...FORCEDECKS_MAP.map((m) => ({ key: m.metricKey, label: m.label, unit: m.outUnit, category: T, higherIsBetter: true, decimals: m.decimals })),
  { key: "nordbord_max_force_left_n", label: "Nordic max force, left", unit: "N", category: T, higherIsBetter: true, decimals: 0 },
  { key: "nordbord_max_force_right_n", label: "Nordic max force, right", unit: "N", category: T, higherIsBetter: true, decimals: 0 },
  { key: "nordbord_imbalance_pct", label: "Nordic left–right gap", unit: "%", category: T, higherIsBetter: false, decimals: 1 },
  ...FORCEFRAME_MAP.flatMap((e) => ([["inner", e.inner], ["outer", e.outer]] as const).flatMap(([io, word]) => ([["l", "left"], ["r", "right"]] as const).map(([lr, side]) => (
    { key: `ff_${e.slug}_${io}_${lr}_n`, label: `${e.name} ${word}, ${side} (ForceFrame)`, unit: "N", category: T, higherIsBetter: true, decimals: 0 })))),
  { key: "smartspeed_peak_velocity_ms", label: "Peak running speed (SmartSpeed)", unit: "m/s", category: T, higherIsBetter: true, decimals: 2 },
  ...SMARTSPEED_DISTANCES.map((d) => ({ key: `smartspeed_sprint_${d}m_s`, label: `Sprint ${d} m`, unit: "s", category: T, higherIsBetter: false, decimals: 2 })),
  ...DYNAMO_MAP.flatMap((e) => ([["l", "left"], ["r", "right"]] as const).map(([lr, side]) => (
    { key: `dynamo_${e.slug}_${lr}_n`, label: `${e.name} max force, ${side} (DynaMo)`, unit: "N", category: T, higherIsBetter: true, decimals: 0 }))),
];

export const splitList = (v: string | undefined | null): string[] => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** Cursor paging: the next `modifiedFromUtc`, or null when the page brought nothing new (stops an endless loop on a shared timestamp). */
export function nextCursor(prevIds: Set<string>, page: Array<{ id: string; modified: string }>): string | null {
  const fresh = page.filter((p) => !prevIds.has(p.id));
  if (!fresh.length) return null;
  const ms = (s: string) => Date.parse(s.replace(/(\.\d{3})\d+/, "$1"));
  return page.reduce((m, p) => (ms(p.modified) > ms(m) ? p.modified : m), page[0].modified);
}
