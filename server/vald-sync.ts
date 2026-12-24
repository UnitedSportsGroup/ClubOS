// ─────────────────────────────────────────────────────────────────────────────
// VALD (ForceDecks · NordBord · ForceFrame · SmartSpeed · DynaMo) → SIU
// Performance Hub, automatically. Same shape as server/catapult-sync.ts.
//
// Unlike Catapult One this is VALD's OFFICIAL external API (OAuth client
// credentials), so it is documented — see VALD.md for every fact and its source.
//
// 🔴 READ ONLY. GET requests only (plus the OAuth token POST). Nothing in VALD
//    is written, edited or deleted.
// 🔴 INERT until VALD_CLIENT_ID + VALD_CLIENT_SECRET are set, and the timer
//    only runs with VALD_SYNC=1. A missing key never crashes the server.
// 🔴 BLANK IS NOT ZERO — see shared/vald-mapping.ts.
// 🔴 A VALD profile is not a squad member until BOTH full name and date of
//    birth match exactly one squad member. Otherwise it stays unlinked for a
//    human (Dashboard → Data to fix). A link a human made is never touched.
//
// Env:
//   VALD_CLIENT_ID / VALD_CLIENT_SECRET   the API client (Fly secrets only; never logged)
//   VALD_SYNC=1                           turn the schedule on (default off)
//   VALD_SYNC_MINUTES=60                  how often (min 15)
//   VALD_TENANT_ID                        optional; else every tenant the client can see
//   VALD_REGION=aue                       aue (Australia East, default) | use | euw
//   VALD_TOKEN_URL                        default https://auth.prd.vald.com/oauth/token
//   VALD_BASE_<TENANTS|PROFILES|FORCEDECKS|NORDBORD|FORCEFRAME|SMARTSPEED|DYNAMO>   full base URL overrides
//   VALD_BACKFILL_FROM=2026-01-01         first-run start (yyyy-mm-dd)
//   VALD_PRODUCTS=forcedecks,nordbord,…   limit to some products (default all five)
//   VALD_FORCEFRAME_TEST_TYPES            exact ForceFrame test type names to take (default none)
//   VALD_DYNAMO_MOVEMENTS                 exact DynaMo movement names to take (default none)
// ─────────────────────────────────────────────────────────────────────────────
import type { Express, Request, Response, NextFunction } from "express";
import { pool } from "./db";
import {
  VALD_AUDIENCE, VALD_DEFAULT_TOKEN_URL, VALD_PRODUCTS, VALD_SOURCE, nzDay, valdAthleteKey, valdBase, valdExternalKey, valdStamp,
  matchSquadMember, profileDisplayName, nextCursor, splitList, forcedecksReadings, nordbordReadings, forceframeReadings,
  smartspeedReadings, dynamoReadings,
  type FdDefinition, type NordbordTest, type ForceframeTest, type SmartspeedSummary, type DynamoTest, type Reading,
  type SquadPerson, type ValdProduct, type ValdProfile, type ValdService,
} from "../shared/vald-mapping";
import { isIsoDate } from "../shared/performance";

export { VALD_SOURCE };
const LOCK_KEY = 74_200_312; // pg advisory lock — one sync at a time across both Fly machines
const OVERLAP_MS = 24 * 3600_000; // re-read the last day: a re-pull is a retry, never a duplicate
const MAX_PAGES = 400;

export function valdConfigured(): boolean {
  return !!(process.env.VALD_CLIENT_ID && process.env.VALD_CLIENT_SECRET);
}
const syncMinutes = () => Math.max(15, Number(process.env.VALD_SYNC_MINUTES) || 60);
const enabledProducts = (): ValdProduct[] => {
  const want = splitList(process.env.VALD_PRODUCTS).map((s) => s.toLowerCase());
  return want.length ? VALD_PRODUCTS.filter((p) => want.includes(p)) : VALD_PRODUCTS;
};

// ── the client (GET only) ────────────────────────────────────────────────────
class ValdError extends Error {}
/** The club does not own this product / is not allowed it. Recorded as "no data", never as a failure. */
class ValdNoAccess extends Error {}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class ValdClient {
  private token: { value: string; expiresAt: number } | null = null;
  private region = process.env.VALD_REGION || "aue";
  base(service: ValdService): string {
    return valdBase(service, this.region, process.env[`VALD_BASE_${service.toUpperCase()}`]);
  }

  private async getToken(force = false): Promise<string> {
    if (!force && this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    // VALD rate-limits token requests: the token is cached until it expires.
    const res = await fetch(process.env.VALD_TOKEN_URL || VALD_DEFAULT_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: process.env.VALD_CLIENT_ID!,
        client_secret: process.env.VALD_CLIENT_SECRET!,
        audience: VALD_AUDIENCE,
      }).toString(),
    });
    const body: any = await res.json().catch(() => null);
    // Never echo the response: it can carry account details.
    if (!res.ok || !body?.access_token) throw new ValdError(`VALD sign-in refused (HTTP ${res.status}${typeof body?.error === "string" ? `, ${body.error}` : ""})`);
    this.token = { value: String(body.access_token), expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
    return this.token.value;
  }

  /** GET JSON. Returns null for 204 (no more records). 429 backs off; 401 re-signs-in once; 403/404 → ValdNoAccess. */
  async get<T = any>(service: ValdService, path: string, query: Record<string, string | undefined> = {}): Promise<T | null> {
    const url = new URL(`${this.base(service)}${path}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") url.searchParams.set(k, v);
    let reauthed = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const res = await fetch(url, { method: "GET", headers: { Authorization: `Bearer ${await this.getToken()}`, Accept: "application/json" } });
      if (res.status === 204) return null;
      if (res.status === 401 && !reauthed) { reauthed = true; await this.getToken(true); continue; }
      if (res.status === 429) {
        const wait = Math.min(60, Number(res.headers.get("retry-after")) || 2 ** attempt * 2);
        await sleep(wait * 1000);
        continue;
      }
      if (res.status === 403 || res.status === 404) throw new ValdNoAccess(`${service} ${path}: HTTP ${res.status}`);
      if (!res.ok) throw new ValdError(`${service} ${path}: HTTP ${res.status}`);
      return (await res.json().catch(() => null)) as T | null;
    }
    throw new ValdError(`${service} ${path}: still rate-limited after retries`);
  }
}

// ── result type ──────────────────────────────────────────────────────────────
export type ValdSyncResult = {
  ok: boolean; skipped?: string; error?: string;
  athletesSeen: number; athletesLinkedNow: number; valuesWritten: number;
  products: Record<string, { state: "data" | "no data" | "error"; tests: number; values: number; note?: string }>;
};
const empty = (): ValdSyncResult => ({ ok: false, athletesSeen: 0, athletesLinkedNow: 0, valuesWritten: 0, products: {} });

async function siuOrgId(): Promise<number> {
  const { rows } = await pool.query(`select id from organizations where slug = 'south-island-united'`);
  if (!rows[0]) throw new Error("South Island United organisation not found");
  return rows[0].id;
}

async function squad(org: number): Promise<SquadPerson[]> {
  const { rows } = await pool.query(`
    select distinct on (c.id) c.id, c.first_name, c.last_name, c.date_of_birth
    from club_squads s
    join club_squad_members m on m.squad_id = s.id and m.left_at is null and m.role = 'player'
    join contacts c on c.id = m.contact_id
    where s.organization_id = $1 and s.is_active
    order by c.id, s.season_year desc`, [org]);
  return rows.map((r: any) => {
    // pg returns DATE as a local-midnight Date: read its LOCAL parts.
    const d = r.date_of_birth as Date | string | null;
    const dob = d == null ? null : typeof d === "string" ? d.slice(0, 10)
      : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { contactId: r.id, firstName: r.first_name, lastName: r.last_name, dob };
  });
}

/** Where a product's last good pull started (we keep one perf_sync_runs row per product, source 'vald:<product>'). */
async function watermark(org: number, product: ValdProduct): Promise<Date> {
  const { rows } = await pool.query(
    `select max(started_at) at from perf_sync_runs where organization_id = $1 and source = $2 and ok = true`, [org, `${VALD_SOURCE}:${product}`]);
  if (rows[0]?.at) return new Date(new Date(rows[0].at).getTime() - OVERLAP_MS);
  const from = process.env.VALD_BACKFILL_FROM;
  return new Date(`${isIsoDate(from) ? from : "2026-01-01"}T00:00:00.000Z`);
}
async function recordProduct(org: number, product: ValdProduct, trigger: string, startedAt: Date, ok: boolean, tests: number, values: number, note: string | null) {
  await pool.query(
    `insert into perf_sync_runs (organization_id, source, trigger, started_at, finished_at, ok, sessions_seen, stats_written, error) values ($1,$2,$3,$4,now(),$5,$6,$7,$8)`,
    [org, `${VALD_SOURCE}:${product}`, trigger, startedAt, ok, tests, values, note]);
}

async function writeValues(org: number, a: { id: number; contactId: number | null }, product: ValdProduct, testId: string, day: string, readings: Reading[]): Promise<number> {
  let n = 0;
  for (const r of readings) {
    await pool.query(`
      insert into perf_metric_values (organization_id, contact_id, athlete_id, observed_on, metric_key, value, source, external_key)
      values ($1,$2,$3,$4,$5,$6,$7,$8)
      on conflict (organization_id, source, external_key, metric_key) do update set
        value = excluded.value, observed_on = excluded.observed_on,
        contact_id = coalesce(perf_metric_values.contact_id, excluded.contact_id), updated_at = now()`,
      [org, a.contactId, a.id, day, r.metricKey, r.value, VALD_SOURCE, valdExternalKey(product, testId)]);
    n++;
  }
  return n;
}

/** Every record of a cursor-paged endpoint, oldest to newest, until 204 or nothing new. */
async function* pages<T>(fetchPage: (from: string) => Promise<T[] | null>, idOf: (t: T) => string, modOf: (t: T) => string, from: Date): AsyncGenerator<T[]> {
  let cursor = valdStamp(from);
  let seen = new Set<string>();
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await fetchPage(cursor);
    if (!page || !page.length) return;
    yield page;
    const next = nextCursor(seen, page.map((t) => ({ id: idOf(t), modified: modOf(t) })));
    if (!next) return;
    seen = new Set(page.map(idOf));
    cursor = next;
  }
}

/** One sync pass. Idempotent: every write is an upsert on a natural key, so a second pass changes nothing. */
export async function runValdSync(trigger: "cron" | "manual"): Promise<ValdSyncResult> {
  if (!valdConfigured()) return { ...empty(), skipped: "not configured" };
  const db = await pool.connect();
  const result = empty();
  let runId: number | null = null;
  let org = 0;
  try {
    org = await siuOrgId();
    const { rows: [lock] } = await db.query(`select pg_try_advisory_lock($1) as got`, [LOCK_KEY]);
    if (!lock.got) return { ...empty(), ok: true, skipped: "another sync is running" };
    const { rows: [run] } = await db.query(`insert into perf_sync_runs (organization_id, source, trigger) values ($1,$2,$3) returning id`, [org, VALD_SOURCE, trigger]);
    runId = run.id;

    const client = new ValdClient();

    // Tenants: the one named in env, else every tenant this client can see.
    let tenants: Array<{ id: string; name: string | null }>;
    if (process.env.VALD_TENANT_ID) tenants = [{ id: process.env.VALD_TENANT_ID, name: null }];
    else {
      const t: any = await client.get("tenants", "/tenants");
      tenants = (t?.tenants ?? []).map((x: any) => ({ id: String(x.id), name: x.name ?? null }));
    }
    if (!tenants.length) throw new ValdError("VALD returned no tenants for this client in this region (check VALD_REGION)");

    const people = await squad(org);
    const { rows: linkedAlready } = await db.query(`select contact_id from perf_athletes where organization_id = $1 and source = $2 and contact_id is not null`, [org, VALD_SOURCE]);
    const taken = new Set<number>(linkedAlready.map((r: any) => r.contact_id));
    const athletes = new Map<string, { id: number; contactId: number | null }>();

    // ── profiles: everyone, every run (a squad is small) ──
    for (const tenant of tenants) {
      for await (const batch of pages<any>(
        async (from) => ((await client.get<any>("profiles", "/profiles", { TenantId: tenant.id, ModifiedFromUtc: from === valdStamp(new Date(0)) ? undefined : from }))?.profiles ?? null),
        (p) => String(p.profileId), (p) => String(p.modifiedDateUtc), new Date(0),
      )) {
        for (const p of batch as Array<ValdProfile & { modifiedDateUtc?: string; beingMergedWithProfileId?: string | null }>) {
          if (p.beingMergedWithProfileId) continue; // being merged away: its twin carries the history
          const key = valdAthleteKey(String(p.profileId));
          const { rows: [a] } = await db.query(`
            insert into perf_athletes (organization_id, source, source_athlete_key, source_name, source_squads)
            values ($1,$2,$3,$4,$5)
            on conflict (organization_id, source, source_athlete_key) do update set
              source_name = coalesce(excluded.source_name, perf_athletes.source_name), source_squads = excluded.source_squads, last_seen_at = now()
            returning id, contact_id`,
            [org, VALD_SOURCE, key, profileDisplayName(p), tenant.name ? [tenant.name] : []]);
          let contactId: number | null = a.contact_id;
          if (contactId == null) {
            const hit = matchSquadMember(p, people);
            // Never link twice to one person (a unique index would refuse it), and never over a human's link.
            if (hit != null && !taken.has(hit)) {
              const r = await db.query(`update perf_athletes set contact_id = $1, linked_at = now() where id = $2 and contact_id is null`, [hit, a.id]);
              if (r.rowCount) {
                contactId = hit; taken.add(hit); result.athletesLinkedNow++;
                await db.query(`update perf_metric_values set contact_id = $1, updated_at = now() where athlete_id = $2 and contact_id is null`, [hit, a.id]);
              }
            }
          }
          athletes.set(key, { id: a.id, contactId });
          result.athletesSeen++;
        }
      }
    }

    // ── tests, product by product ──
    const claim = (profileId: string) => athletes.get(valdAthleteKey(profileId));
    for (const product of enabledProducts()) {
      const started = new Date();
      let tests = 0, values = 0;
      const from = await watermark(org, product);
      try {
        for (const tenant of tenants) {
          if (product === "forcedecks") {
            const defsRes: any = await client.get("forcedecks", "/resultdefinitions");
            const defs = new Map<number, FdDefinition>((defsRes?.resultDefinitions ?? []).map((d: FdDefinition) => [d.resultId, d]));
            for await (const batch of pages<any>(
              async (f) => ((await client.get<any>("forcedecks", "/tests", { TenantId: tenant.id, ModifiedFromUtc: f }))?.tests ?? null),
              (t) => String(t.testId), (t) => String(t.modifiedDateUtc), from,
            )) {
              for (const t of batch) {
                tests++;
                const a = claim(String(t.profileId)); const day = nzDay(t.recordedDateUtc);
                if (!a || !day) continue;
                const trials: any = await client.get("forcedecks", `/v2019q3/teams/${tenant.id}/tests/${t.testId}/trials`).catch((e) => { if (e instanceof ValdNoAccess) return null; throw e; });
                values += await writeValues(org, a, product, String(t.testId), day, forcedecksReadings(trials ?? [], defs));
                await sleep(120);
              }
            }
          } else if (product === "nordbord" || product === "forceframe") {
            const allowed = splitList(process.env.VALD_FORCEFRAME_TEST_TYPES);
            for await (const batch of pages<any>(
              async (f) => ((await client.get<any>(product, "/tests/v2", { TenantId: tenant.id, ModifiedFromUtc: f }))?.tests ?? null),
              (t) => String(t.testId), (t) => String(t.modifiedDateUtc), from,
            )) {
              for (const t of batch) {
                tests++;
                const a = claim(String(t.profileId)); const day = nzDay(t.testDateUtc);
                if (!a || !day) continue;
                const readings = product === "nordbord" ? nordbordReadings(t as NordbordTest) : forceframeReadings(t as ForceframeTest, allowed);
                values += await writeValues(org, a, product, String(t.testId), day, readings);
              }
            }
          } else if (product === "smartspeed") {
            for await (const batch of pages<any>(
              async (f) => {
                // The OpenAPI says this answers an ARRAY of { summaries: [...] }; accept a single object too.
                const body: any = await client.get<any>("smartspeed", "/v1/test/tests-by-modified-date", { TenantId: tenant.id, ModifiedFromUtc: f });
                return body == null ? null : (Array.isArray(body) ? body : [body]).flatMap((b: any) => b?.summaries ?? []);
              },
              (t) => String(t.id), (t) => String(t.modifiedDateUtc), from,
            )) {
              for (const t of batch) {
                tests++;
                const a = claim(String(t.profileId)); const day = nzDay(t.testDateUtc);
                if (!a || !day) continue;
                values += await writeValues(org, a, product, String(t.id), day, smartspeedReadings(t as SmartspeedSummary));
              }
            }
          } else if (product === "dynamo") {
            const allowed = splitList(process.env.VALD_DYNAMO_MOVEMENTS);
            for await (const batch of pages<any>(
              async (f) => ((await client.get<any>("dynamo", "/v1/test/tests-by-modified-date", { TenantId: tenant.id, ModifiedFromUtc: f }))?.tests ?? null),
              (t) => String(t.id), (t) => String(t.modifiedDateUtc), from,
            )) {
              for (const t of batch) {
                tests++;
                const a = claim(String(t.athleteId)); const day = nzDay(t.startTimeUTC);
                if (!a || !day) continue;
                values += await writeValues(org, a, product, String(t.id), day, dynamoReadings(t as DynamoTest, allowed));
              }
            }
          }
        }
        result.valuesWritten += values;
        result.products[product] = { state: tests > 0 ? "data" : "no data", tests, values };
        await recordProduct(org, product, trigger, started, true, tests, values, null);
      } catch (e: any) {
        if (e instanceof ValdNoAccess) {
          // The club does not own this hardware (or the API client was not given it): not an error.
          result.products[product] = { state: "no data", tests: 0, values: 0, note: "not available to this API client" };
          await recordProduct(org, product, trigger, started, true, 0, 0, "no data: not available to this API client");
        } else {
          const msg = String(e?.message ?? e).slice(0, 300);
          result.products[product] = { state: "error", tests, values, note: msg };
          result.valuesWritten += values;
          await recordProduct(org, product, trigger, started, false, tests, values, msg);
        }
      }
    }

    const failed = Object.values(result.products).filter((p) => p.state === "error");
    result.ok = failed.length === 0;
    if (failed.length) result.error = failed.map((p) => p.note).join("; ").slice(0, 400);
    await db.query(`update perf_sync_runs set finished_at = now(), ok = $2, sessions_seen = $3, sessions_written = $4, stats_written = $5, error = $6 where id = $1`,
      [runId, result.ok, result.athletesSeen, result.athletesLinkedNow, result.valuesWritten, result.error ?? null]);
    return result;
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 500);
    if (runId) await db.query(`update perf_sync_runs set finished_at = now(), ok = false, error = $2 where id = $1`, [runId, msg]).catch(() => {});
    console.error("[vald-sync]", msg);
    return { ...result, ok: false, error: msg };
  } finally {
    await db.query(`select pg_advisory_unlock($1)`, [LOCK_KEY]).catch(() => {});
    db.release();
  }
}

export function startValdSyncCron() {
  if (process.env.VALD_SYNC !== "1") return;
  if (!valdConfigured()) { console.warn("[vald-sync] VALD_SYNC=1 but no VALD_CLIENT_ID/VALD_CLIENT_SECRET — not running"); return; }
  const run = () => runValdSync("cron").then((r) => {
    if (r.valuesWritten || !r.ok) console.log(`[vald-sync] ok=${r.ok} athletes=${r.athletesSeen} values=${r.valuesWritten}${r.error ? ` error=${r.error}` : ""}`);
  }).catch((e) => console.error("[vald-sync]", e?.message ?? e));
  setTimeout(run, 120_000);
  setInterval(run, syncMinutes() * 60_000);
}

/** Status + "Sync now", behind the Performance tab's own gate (same gate as Catapult). */
export function registerValdSyncRoutes(
  app: Express,
  gate: ReadonlyArray<(req: Request, res: Response, next: NextFunction) => unknown>,
) {
  app.get("/api/admin/performance/sync/vald", ...(gate as any), async (_req: Request, res: Response) => {
    try {
      const org = await siuOrgId();
      const { rows } = await pool.query(
        `select started_at, finished_at, ok, trigger, sessions_seen, sessions_written, stats_written, error
           from perf_sync_runs where organization_id = $1 and source = $2 order by started_at desc limit 10`, [org, VALD_SOURCE]);
      const { rows: [a] } = await pool.query(
        `select count(*)::int seen, count(contact_id)::int linked from perf_athletes where organization_id = $1 and source = $2`, [org, VALD_SOURCE]);
      const { rows: prod } = await pool.query(
        `select distinct on (source) source, started_at, ok, sessions_seen, stats_written, error
           from perf_sync_runs where organization_id = $1 and source like $2 order by source, started_at desc`, [org, `${VALD_SOURCE}:%`]);
      const lastOk = rows.find((r: any) => r.ok);
      res.json({
        configured: valdConfigured(),
        scheduled: process.env.VALD_SYNC === "1" && valdConfigured(),
        everyMinutes: syncMinutes(),
        lastRunAt: rows[0]?.started_at ?? null,
        lastSuccessAt: lastOk?.finished_at ?? null,
        failing: rows.length > 0 && rows[0].ok === false,
        lastError: rows[0]?.ok === false ? rows[0].error : null,
        athletesSeen: a.seen, athletesLinked: a.linked, unlinkedAthletes: a.seen - a.linked,
        resultsWrittenLastRun: rows[0]?.stats_written ?? null,
        products: prod.map((p: any) => ({
          product: String(p.source).slice(VALD_SOURCE.length + 1),
          state: p.ok === false ? "error" : (p.sessions_seen ?? 0) > 0 ? "data" : "no data",
          tests: p.sessions_seen ?? 0, values: p.stats_written ?? 0, lastRunAt: p.started_at, note: p.error ?? null,
        })),
        runs: rows,
      });
    } catch (e: any) {
      console.error("[vald-sync] status failed:", e?.message ?? e);
      res.status(500).json({ message: "Could not read the sync status." });
    }
  });

  app.post("/api/admin/performance/sync/vald", ...(gate as any), async (_req: Request, res: Response) => {
    if (!valdConfigured()) return res.status(409).json({ message: "The VALD login has not been set up yet." });
    const r = await runValdSync("manual");
    res.status(r.ok ? 200 : 502).json(r);
  });
}
