// READ-ONLY survey of what the club has actually recorded in VALD since VALD_BACKFILL_FROM
// (default 2026-01-01): counts by test type per product, date range, athletes. No names printed.
import { VALD_AUDIENCE, VALD_DEFAULT_TOKEN_URL, valdBase, nzDay, type ValdService } from "../shared/vald-mapping";
const id = process.env.VALD_CLIENT_ID!, secret = process.env.VALD_CLIENT_SECRET!;
const region = process.env.VALD_REGION || "aue";
const base = (s: ValdService) => valdBase(s, region, null);
const from0 = new Date(`${process.env.VALD_BACKFILL_FROM || "2026-01-01"}T00:00:00Z`).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const tr = await fetch(VALD_DEFAULT_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret, audience: VALD_AUDIENCE }).toString() });
  const tok = (await tr.json() as any).access_token;
  const get = async (s: ValdService, path: string, q: Record<string, string> = {}) => {
    const u = new URL(base(s) + path); for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    const res = await fetch(u, { headers: { Authorization: `Bearer ${tok}` } });
    return res.status === 200 ? await res.json() as any : null;
  };
  const tenant = (await get("tenants", "/tenants")).tenants[0].id;
  const all = async (s: ValdService, path: string, key: string, idOf: (t: any) => string) => {
    const out = new Map<string, any>(); let from = from0;
    for (let i = 0; i < 200; i++) {
      const b = await get(s, path, { TenantId: tenant, ModifiedFromUtc: from });
      const list: any[] = b == null ? [] : (Array.isArray(b) ? b.flatMap((x: any) => x?.[key] ?? []) : (b[key] ?? []));
      const fresh = list.filter((t) => !out.has(idOf(t))); if (!fresh.length) break;
      for (const t of list) out.set(idOf(t), t);
      from = list.reduce((m, t) => (Date.parse(String(t.modifiedDateUtc).replace(/(\.\d{3})\d+/, "$1")) > Date.parse(m.replace(/(\.\d{3})\d+/, "$1")) ? String(t.modifiedDateUtc) : m), from);
      await sleep(150);
    }
    return [...out.values()];
  };
  const tally = (label: string, list: any[], keyOf: (t: any) => string, dayOf: (t: any) => string | null, who: (t: any) => string) => {
    const days = list.map(dayOf).filter(Boolean).sort() as string[];
    console.log(`\n${label}: ${list.length} tests, ${new Set(list.map(who)).size} athletes, ${new Set(days).size} days, ${days[0] ?? "-"} → ${days[days.length - 1] ?? "-"}`);
    const c = new Map<string, number>(); for (const t of list) c.set(keyOf(t), (c.get(keyOf(t)) ?? 0) + 1);
    for (const [k, n] of [...c].sort((a, b) => b[1] - a[1])) console.log(`   ${String(n).padStart(5)}  ${k}`);
  };
  const fd = await all("forcedecks", "/tests", "tests", (t) => String(t.testId));
  tally("ForceDecks", fd, (t) => String(t.testType), (t) => nzDay(t.recordedDateUtc), (t) => String(t.profileId));
  const ff = await all("forceframe", "/tests/v2", "tests", (t) => String(t.testId));
  tally("ForceFrame", ff, (t) => `${t.testTypeName} | ${t.testPositionName}`, (t) => nzDay(t.testDateUtc), (t) => String(t.profileId));
  const nb = await all("nordbord", "/tests/v2", "tests", (t) => String(t.testId));
  tally("NordBord", nb, (t) => String(t.testTypeName), (t) => nzDay(t.testDateUtc), (t) => String(t.profileId));
  const ss = await all("smartspeed", "/v1/test/tests-by-modified-date", "summaries", (t) => String(t.id));
  tally("SmartSpeed", ss, (t) => `${t.testTypeName} | ${t.testName} | dist ${t.runningSummaryFields?.velocityFields?.distance ?? "-"} | valid ${t.isValid} | gates ${(t.runningSummaryFields?.gateSummaryFields ? Object.keys(t.runningSummaryFields.gateSummaryFields).join("/") : "-")}`, (t) => nzDay(t.testDateUtc), (t) => String(t.profileId));
  if (ss[0]) console.log("   sample running fields (numbers only):", JSON.stringify(ss.find((x) => x.runningSummaryFields)?.runningSummaryFields).slice(0, 900));
  const dy = await all("dynamo", "/v1/test/tests-by-modified-date", "tests", (t) => String(t.id));
  tally("DynaMo", dy, (t) => `${t.testCategory} | ${t.bodyRegion} | ${t.movement} | ${t.position} | ${t.laterality}`, (t) => nzDay(t.startTimeUTC), (t) => String(t.athleteId));
  if (dy[0]) console.log("   sample summaries:", JSON.stringify(dy[0].repetitionTypeSummaries).slice(0, 700));
  // ForceDecks: which limb labels carry JUMP_HEIGHT / RSI_MODIFIED / power per test type (one test each)
  const seenType = new Set<string>();
  for (const t of fd) { if (seenType.has(t.testType)) continue; seenType.add(t.testType);
    const trials: any[] = (await get("forcedecks", `/v2019q3/teams/${tenant}/tests/${t.testId}/trials`)) ?? [];
    const want = ["JUMP_HEIGHT", "JUMP_HEIGHT_IMP_MOM", "RSI_MODIFIED", "RSI", "BODYMASS_RELATIVE_TAKEOFF_POWER", "PEAK_TAKEOFF_POWER", "PEAK_VERTICAL_FORCE", "PEAK_LANDING_FORCE", "CONCENTRIC_IMPULSE", "PEAK_FORCE", "BODY_WEIGHT"];
    const got = new Map<string, string>(); let n = 0;
    for (const x of trials) for (const r of x.results ?? []) { n++; const nm = r.definition?.result; if (want.includes(nm)) got.set(`${nm}/${r.limb}`, `${r.definition?.unit} e.g. ${Math.round(r.value * 1000) / 1000}`); }
    console.log(`\n  FD ${t.testType}: ${trials.length} trials, ${n} results; ${[...got].map(([k, v]) => `${k} (${v})`).join("; ")}`);
    await sleep(150);
  }
})().catch((e) => { console.error("survey failed:", String(e?.message ?? e).slice(0, 300)); process.exit(1); });
