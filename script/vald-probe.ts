// READ-ONLY live probe for the VALD sync. Run once the keys exist:
//   npx tsx --env-file=.env script/vald-probe.ts
// Gets a token, lists tenants, counts profiles, and for each product fetches ONE page of
// recent tests, printing only top-level field NAMES and counts — never athlete names, ids
// or the token. This is how the shapes in VALD.md get confirmed against the real service.
// GET requests only (plus the OAuth token POST). Writes nothing anywhere.
import { VALD_AUDIENCE, VALD_DEFAULT_TOKEN_URL, valdBase, type ValdService } from "../shared/vald-mapping";

const id = process.env.VALD_CLIENT_ID, secret = process.env.VALD_CLIENT_SECRET;
if (!id || !secret) { console.log("Set VALD_CLIENT_ID and VALD_CLIENT_SECRET first."); process.exit(0); }
const region = process.env.VALD_REGION || "aue";
const base = (s: ValdService) => valdBase(s, region, process.env[`VALD_BASE_${s.toUpperCase()}`]);

async function token(): Promise<string> {
  const res = await fetch(process.env.VALD_TOKEN_URL || VALD_DEFAULT_TOKEN_URL, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id!, client_secret: secret!, audience: VALD_AUDIENCE }).toString(),
  });
  const b: any = await res.json().catch(() => null);
  console.log(`token: HTTP ${res.status}${b?.expires_in ? `, expires_in ${b.expires_in}s` : ""}${b?.scope ? ", (response carried a scope)" : ""}`);
  if (!b?.access_token) { console.log("  no access_token; error field:", typeof b?.error === "string" ? b.error : "(none)"); process.exit(1); }
  return b.access_token;
}

const names = (o: any): string[] => (o && typeof o === "object" ? Object.keys(o) : []);
async function get(t: string, service: ValdService, path: string, q: Record<string, string> = {}) {
  const u = new URL(base(service) + path); for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  const res = await fetch(u, { headers: { Authorization: `Bearer ${t}`, Accept: "application/json" } });
  const body = res.status === 200 ? await res.json().catch(() => null) : null;
  return { status: res.status, body };
}
const since = new Date(Date.now() - 90 * 86_400_000).toISOString();

(async () => {
  console.log(`region ${region}`);
  const t = await token();
  const tn = await get(t, "tenants", "/tenants");
  const tenants: Array<{ id: string; name?: string }> = tn.body?.tenants ?? [];
  console.log(`tenants: HTTP ${tn.status}, ${tenants.length} visible; field names: ${names(tenants[0]).join(", ") || "-"}`);
  if (!tenants.length) { console.log("No tenants in this region. Try VALD_REGION=use or euw."); return; }
  const tenant = process.env.VALD_TENANT_ID || tenants[0].id;

  const pr = await get(t, "profiles", "/profiles", { TenantId: tenant });
  const profiles: any[] = pr.body?.profiles ?? [];
  console.log(`profiles: HTTP ${pr.status}, ${profiles.length} returned (one call, no paging params); field names: ${names(profiles[0]).join(", ") || "-"}`);
  console.log(`  with a date of birth: ${profiles.filter((p) => p.dateOfBirth).length}`);

  const show = (label: string, r: { status: number; body: any }, listKey: string) => {
    const list: any[] = r.body?.[listKey] ?? (Array.isArray(r.body) ? r.body : []);
    console.log(`${label}: HTTP ${r.status}, ${list.length} in the page (top-level keys: ${names(r.body).join(", ") || "-"}); item field names: ${names(list[0]).join(", ") || "-"}`);
    return list;
  };
  const fd = show("forcedecks /tests", await get(t, "forcedecks", "/tests", { TenantId: tenant, ModifiedFromUtc: since }), "tests");
  if (fd[0]) {
    const tr = await get(t, "forcedecks", `/v2019q3/teams/${tenant}/tests/${fd[0].testId}/trials`);
    const trials: any[] = Array.isArray(tr.body) ? tr.body : [];
    const seen = new Map<string, string>();
    for (const x of trials) for (const r of x.results ?? []) if (r.definition?.result) seen.set(r.definition.result, `${r.definition.unit ?? "?"}/${r.limb}`);
    console.log(`  trials: HTTP ${tr.status}, ${trials.length} trial(s); result names seen (name → unit/limb): ${[...seen].map(([k, v]) => `${k} → ${v}`).join("; ") || "-"}`);
  }
  const defs = await get(t, "forcedecks", "/resultdefinitions");
  console.log(`  resultdefinitions: HTTP ${defs.status}, ${(defs.body?.resultDefinitions ?? []).length} definitions; field names: ${names(defs.body?.resultDefinitions?.[0]).join(", ") || "-"}`);
  show("nordbord /tests/v2", await get(t, "nordbord", "/tests/v2", { TenantId: tenant, ModifiedFromUtc: since }), "tests");
  const ff = show("forceframe /tests/v2", await get(t, "forceframe", "/tests/v2", { TenantId: tenant, ModifiedFromUtc: since }), "tests");
  if (ff.length) console.log(`  forceframe test types seen: ${[...new Set(ff.map((x) => x.testTypeName))].join(", ")}  → put the ones you want in VALD_FORCEFRAME_TEST_TYPES`);
  const ss = show("smartspeed /v1/test/tests-by-modified-date", await get(t, "smartspeed", "/v1/test/tests-by-modified-date", { TenantId: tenant, ModifiedFromUtc: since }), "summaries");
  if (ss[0]) console.log(`  smartspeed runningSummaryFields keys: ${names(ss[0].runningSummaryFields).join(", ") || "-"}; velocityFields keys: ${names(ss[0].runningSummaryFields?.velocityFields).join(", ") || "-"}`);
  const dy = show("dynamo /v1/test/tests-by-modified-date", await get(t, "dynamo", "/v1/test/tests-by-modified-date", { TenantId: tenant, ModifiedFromUtc: since }), "tests");
  if (dy.length) console.log(`  dynamo movements seen: ${[...new Set(dy.map((x) => `${x.testCategory}/${x.movement}`))].join(", ")}  → put the Strength movements you want in VALD_DYNAMO_MOVEMENTS`);
  console.log("done (HTTP 204 = no records in the last 90 days; 403/404 = that product is not available to this API client).");
})().catch((e) => { console.error("probe failed:", String(e?.message ?? e).slice(0, 300)); process.exit(1); });
