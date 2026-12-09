// Sporty PRODUCTION probe — READ-ONLY.
//
// Proves the live keys NZ Football / Sporty issued on 2026-12-02 work, and
// compares production's reference vocabulary (countries, genders, ethnicity
// groups) with UAT's, so we know the mapper proven in UAT holds on the real
// register. It calls ONLY: POST /api/token (sign-in) and three GET reference
// endpoints. It NEVER calls RegisterPerson and writes nothing to the database.
//
// Credentials come from the AIOS credentials file, never .env, so production
// keys cannot leak into a UAT harness by accident:
//   ~/Desktop/AIOS/DanielMeynOS/credentials/sporty-production.txt
//
//   npx tsx --env-file=.env script/sporty-prod-probe.ts
//   (--env-file is only for the UAT comparison; omit it to skip that part)

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { SportyClient } from "../server/sporty-client";
import { sportyEnvironmentFor } from "../shared/sporty";

const ROOT = `${process.env.HOME}/Desktop/AIOS/DanielMeynOS`;
const CRED = `${ROOT}/credentials/sporty-production.txt`;
const OUT = `${ROOT}/outputs/sporty-nrs/2026-12-02-production-keys`;
const PROD_BASE = "https://www.sporty.co.nz";

function readProd() {
  const kv: Record<string, string> = {};
  for (const line of readFileSync(CRED, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) kv[m[1]] = m[2].trim();
  }
  const apiKey = kv.SPORTY_PROD_API_KEY, username = kv.SPORTY_PROD_API_USERNAME, password = kv.SPORTY_PROD_API_PASSWORD;
  if (!apiKey || !username || !password) throw new Error(`incomplete credentials in ${CRED}`);
  return { baseUrl: PROD_BASE, apiKey, username, password };
}

async function pull(client: SportyClient) {
  return {
    countries: await client.getCountries(),
    genders: await client.getGenders(),
    ethnicityGroups: await client.getEthnicityGroups(),
  };
}

function summary(ref: Awaited<ReturnType<typeof pull>>) {
  return {
    countries: ref.countries.length,
    genders: ref.genders,
    ethnicityGroups: ref.ethnicityGroups.map((g) => ({
      id: g.EthnicityGroupId, name: g.EthnicityGroupName,
      min: g.MinimumSelectionsRequired, max: g.MaximumSelectionsRequired,
      selections: g.EthnicityGroupSelections?.length ?? 0,
    })),
  };
}

async function main() {
  const cfg = readProd();
  const env = sportyEnvironmentFor(cfg.baseUrl);
  console.log(`base URL    : ${cfg.baseUrl}`);
  console.log(`environment : ${env}   (must read 'prod')`);
  if (env !== "prod") throw new Error("production host did not resolve to 'prod' — STOP, the namespacing guard is wrong");
  console.log(`username    : ${cfg.username}\n`);

  const prod = new SportyClient(cfg);
  const t0 = Date.now();
  const conn = await prod.testConnection();
  console.log(`sign-in + GetGenders → ${JSON.stringify(conn)} (${Date.now() - t0}ms)`);
  if (!(conn as any).ok) process.exit(1);

  const prodRef = await pull(prod);
  const p = summary(prodRef);
  console.log(`\nPRODUCTION reference: ${p.countries} countries · genders ${JSON.stringify(p.genders)}`);
  for (const g of p.ethnicityGroups) console.log(`  · ${g.name} (id ${g.id}) min ${g.min} max ${g.max}, ${g.selections} selections`);

  const report: any = { probedAt: new Date().toISOString(), production: p, codeChecks: {} };
  const code = (c: string) => prodRef.countries.find((x) => x.CountryCode === c)?.CountryName ?? null;
  for (const c of ["NZL", "SAM", "TGA", "FIJ", "RSA", "GER", "NED", "ENG", "WSM"]) report.codeChecks[c] = code(c);
  console.log(`\nFIFA-code checks: ${JSON.stringify(report.codeChecks)}`);

  // UAT comparison — only when UAT creds are in the environment.
  if (process.env.SPORTY_API_KEY && !/www\.sporty|\/\/sporty/.test(process.env.SPORTY_BASE_URL || "")) {
    const uat = new SportyClient({
      baseUrl: (process.env.SPORTY_BASE_URL || "https://uat.sporty.co.nz").replace(/\/+$/, ""),
      apiKey: process.env.SPORTY_API_KEY!, username: process.env.SPORTY_API_USERNAME!, password: process.env.SPORTY_API_PASSWORD!,
    });
    try {
      const uRef = await pull(uat);
      const u = summary(uRef);
      const uCodes = new Set(uRef.countries.map((c) => c.CountryCode));
      const pCodes = new Set(prodRef.countries.map((c) => c.CountryCode));
      const uSel = new Map(uRef.ethnicityGroups.flatMap((g) => (g.EthnicityGroupSelections ?? []).map((s: any) => [`${g.EthnicityGroupId}:${s.EthnicityGroupSelectionId ?? s.Id ?? JSON.stringify(s)}`, s])));
      const pSel = new Map(prodRef.ethnicityGroups.flatMap((g) => (g.EthnicityGroupSelections ?? []).map((s: any) => [`${g.EthnicityGroupId}:${s.EthnicityGroupSelectionId ?? s.Id ?? JSON.stringify(s)}`, s])));
      report.uatDiff = {
        countriesOnlyInProd: [...pCodes].filter((c) => !uCodes.has(c)),
        countriesOnlyInUat: [...uCodes].filter((c) => !pCodes.has(c)),
        gendersSame: JSON.stringify(u.genders) === JSON.stringify(p.genders),
        groupsSame: JSON.stringify(u.ethnicityGroups) === JSON.stringify(p.ethnicityGroups),
        selectionIdsOnlyInProd: [...pSel.keys()].filter((k) => !uSel.has(k)).length,
        selectionIdsOnlyInUat: [...uSel.keys()].filter((k) => !pSel.has(k)).length,
      };
      console.log(`\nUAT vs PRODUCTION: ${JSON.stringify(report.uatDiff)}`);
    } catch (e: any) {
      report.uatDiff = { error: String(e?.message ?? e) };
      console.log(`\nUAT comparison failed (not fatal): ${e?.message ?? e}`);
    }
  }

  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/probe-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(report, null, 2));
  console.log(`\n✓ Production keys work (read-only). Report: ${OUT}`);
}

main().catch((e) => { console.error("✗", e?.message ?? e); process.exit(1); });
