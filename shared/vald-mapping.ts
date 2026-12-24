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
 * The squad member this VALD profile IS, or null. Full name (case, accent and
 * spacing insensitive) AND date of birth must both match, and exactly ONE squad
 * member may match. Two matches, or none, or no date of birth on either side:
 * null — a human decides.
 */
export function matchSquadMember(p: ValdProfile, squad: SquadPerson[]): number | null {
  const name = normName(`${p.givenName ?? ""} ${p.familyName ?? ""}`);
  const dob = dobDay(p.dateOfBirth);
  if (!name || !dob) return null;
  const hits = squad.filter((s) => s.dob === dob && normName(`${s.firstName ?? ""} ${s.lastName ?? ""}`) === name);
  return hits.length === 1 ? hits[0].contactId : null;
}

export const profileDisplayName = (p: ValdProfile): string | null =>
  [p.givenName, p.familyName].map((x) => (x ?? "").trim()).filter(Boolean).join(" ") || null;

// ── readings ──────────────────────────────────────────────────────────────────
export interface Reading { metricKey: string; value: number }
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A measured, positive quantity — 0, null and NaN all mean "not measured". */
const measured = (v: unknown): number | null => { const n = finite(v); return n != null && n > 0 ? n : null; };
const round = (n: number, dp = 3) => Math.round(n * 10 ** dp) / 10 ** dp;

/** ForceDecks result (VALD's `definition.result` string + limb) → Hub metric. ONE line adds a metric. */
export interface ForceDecksMapEntry {
  result: string;                       // TrialResultDTO.definition.result
  limb: "Both" | "Trial" | "Left" | "Right" | "Asym";
  unit: string;                         // the ResultDefinition.resultUnit we expect; anything else is skipped
  metricKey: string;
  agg: "max" | "mean";                  // across the test's trials (reps)
}
export const FORCEDECKS_MAP: ForceDecksMapEntry[] = [
  // Confirmed in VALD's ForceDecks guide: resultIdString JUMP_HEIGHT, "Jump Height (Flight Time)", unit Centimeter.
  // Bilateral metrics from the combined force carry limb "Both" (guide FAQ "What does the limb value represent").
  { result: "JUMP_HEIGHT", limb: "Both", unit: "Centimeter", metricKey: "vald_jump_height_cm", agg: "max" },
];

export interface FdTrial { results?: Array<{ resultId: number; value: number; limb?: string; definition?: { result?: string } | null }> | null }
export interface FdDefinition { resultId: number; resultIdString?: string; resultUnit?: string; resultUnitScaleFactor?: number }

/**
 * ForceDecks trials + the result definitions → readings. The value is multiplied
 * by `resultUnitScaleFactor` (VALD: "what the value must be scaled by to be in
 * the resultUnit"), and a result whose unit is not the one we mapped is skipped.
 * `unmapped` collects result names we saw but do not map, for the probe/status.
 */
export function forcedecksReadings(trials: FdTrial[], defs: Map<number, FdDefinition>, unmapped?: Set<string>): Reading[] {
  const bucket = new Map<string, number[]>();
  for (const t of trials ?? []) {
    for (const r of t.results ?? []) {
      const name = r.definition?.result;
      if (!name) continue;
      const entry = FORCEDECKS_MAP.find((m) => m.result === name && m.limb === r.limb);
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
  for (const m of FORCEDECKS_MAP) {
    const vals = bucket.get(m.metricKey);
    if (!vals?.length) continue;
    const v = m.agg === "max" ? Math.max(...vals) : vals.reduce((a, b) => a + b, 0) / vals.length;
    if (!out.some((o) => o.metricKey === m.metricKey)) out.push({ metricKey: m.metricKey, value: round(v) });
  }
  return out;
}

// NordBord /tests/v2 — fields confirmed in the NordBord guide + its OpenAPI TestSummary.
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

// ForceFrame /tests/v2 — fields confirmed in the ForceFrame guide. Which test types to take is the club's call (env).
export interface ForceframeTest { testId: string; profileId: string; testDateUtc: string; modifiedDateUtc: string; testTypeName?: string | null;
  innerLeftMaxForce?: number | null; innerRightMaxForce?: number | null; outerLeftMaxForce?: number | null; outerRightMaxForce?: number | null }
export function forceframeReadings(t: ForceframeTest, allowedTypes: string[]): Reading[] {
  if (!allowedTypes.map(normName).includes(normName(t.testTypeName))) return [];
  const pairs: Array<[string, unknown]> = [
    ["forceframe_inner_max_left_n", t.innerLeftMaxForce], ["forceframe_inner_max_right_n", t.innerRightMaxForce],
    ["forceframe_outer_max_left_n", t.outerLeftMaxForce], ["forceframe_outer_max_right_n", t.outerRightMaxForce],
  ];
  return pairs.flatMap(([metricKey, v]) => { const n = measured(v); return n == null ? [] : [{ metricKey, value: round(n) }]; });
}

// SmartSpeed /v1/test/tests-by-modified-date — field names from its OpenAPI (TestCursorHttpResponse_Summary).
export interface SmartspeedSummary { id: string; profileId: string; testDateUtc: string; modifiedDateUtc: string; isValid?: boolean; testTypeName?: string | null;
  runningSummaryFields?: { totalTimeSeconds?: number | null; velocityFields?: { peakVelocityMetersPerSecond?: number | null; distance?: number | null } | null } | null }
/** Straight-line sprint distances we name a metric for. A distance not in this list gets no time row. */
export const SMARTSPEED_DISTANCES = [5, 10, 20, 30, 40] as const;
export function smartspeedReadings(s: SmartspeedSummary): Reading[] {
  if (s.isValid === false) return [];
  const out: Reading[] = [];
  const run = s.runningSummaryFields;
  const peak = measured(run?.velocityFields?.peakVelocityMetersPerSecond);
  if (peak != null) out.push({ metricKey: "smartspeed_peak_velocity_ms", value: round(peak, 2) });
  const dist = finite(run?.velocityFields?.distance);
  const time = measured(run?.totalTimeSeconds);
  if (time != null && dist != null && (SMARTSPEED_DISTANCES as readonly number[]).includes(Math.round(dist)) && Math.abs(dist - Math.round(dist)) < 0.01) {
    out.push({ metricKey: `smartspeed_sprint_${Math.round(dist)}m_s`, value: round(time, 3) });
  }
  return out;
}

// DynaMo /v1/test/tests-by-modified-date — repetitionTypeSummaries.{laterality, maxForceNewtons}. Movements to take: env.
export interface DynamoTest { id: string; athleteId: string; startTimeUTC: string; modifiedDateUtc: string; testCategory?: string | null; movement?: string | null;
  repetitionTypeSummaries?: Array<{ laterality?: string | null; maxForceNewtons?: number | null }> | null }
export function dynamoReadings(t: DynamoTest, allowedMovements: string[]): Reading[] {
  if (t.testCategory !== "Strength") return [];
  if (!allowedMovements.map(normName).includes(normName(t.movement))) return [];
  const best = (side: string) => {
    const vals = (t.repetitionTypeSummaries ?? []).filter((s) => s.laterality === side).map((s) => measured(s.maxForceNewtons)).filter((v): v is number => v != null);
    return vals.length ? Math.max(...vals) : null;
  };
  const l = best("LeftSide"), r = best("RightSide");
  return [
    ...(l != null ? [{ metricKey: "dynamo_max_force_left_n", value: round(l) }] : []),
    ...(r != null ? [{ metricKey: "dynamo_max_force_right_n", value: round(r) }] : []),
  ];
}

export const splitList = (v: string | undefined | null): string[] => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** Cursor paging: the next `modifiedFromUtc`, or null when the page brought nothing new (stops an endless loop on a shared timestamp). */
export function nextCursor(prevIds: Set<string>, page: Array<{ id: string; modified: string }>): string | null {
  const fresh = page.filter((p) => !prevIds.has(p.id));
  if (!fresh.length) return null;
  const ms = (s: string) => Date.parse(s.replace(/(\.\d{3})\d+/, "$1"));
  return page.reduce((m, p) => (ms(p.modified) > ms(m) ? p.modified : m), page[0].modified);
}
