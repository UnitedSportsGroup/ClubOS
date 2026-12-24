# VALD sync — what was verified, and where

Read 24 Dec 2026. VALD's support site blocks automated page fetches (HTTP 403), so the help-centre
articles were read through the help centre's own public JSON feed
(`https://support.vald.com/api/v2/help_center/en-au/sections/5213949442585/articles.json`, section
"Build your own integrations"). The field names come from each VALD API's own public OpenAPI file
(`…/swagger/v1/swagger.json`, or `…/openapi/v2019q3.json` for ForceDecks, `…/openapi/v1.json` for
ForceFrame). **No call has been made with the club's keys: nothing here is proven against live data.**

## Sign-in (confirmed)
- Token URL: `POST https://auth.prd.vald.com/oauth/token`, form-encoded, `grant_type=client_credentials`,
  `client_id`, `client_secret`, **`audience=vald-api-external`**. No `scope`. Response carries `access_token`
  and `expires_in` (valid "several hours"); send as `Authorization: Bearer`. The old
  `https://security.valdperformance.com/connect/token` is deprecated.
  Sources: <https://support.vald.com/hc/en-au/articles/55205316766233> (API Updates – March 2026),
  <https://support.vald.com/hc/en-au/articles/23415335574553> (How to integrate with VALD APIs).
- Token requests are rate-limited: cache the token until it expires (the code does). Handle 401, 429,
  `invalid_client` (same sources).
- Credentials issued before March 2026 stop working; the club needs the NEW clientId/clientSecret.

## Region (confirmed pattern, choice is mine)
- A tenant's data is only reachable on its own region's host. Three regions exist: Australia (East) `aue`,
  United States (East) `use`, Europe (West) `euw`. New Zealand is not one of them (same articles).
- Host pattern, from each guide's "Identify your region": `https://prd-<region>-api-<service>.valdperformance.com`
  with service = `externaltenants`, `externalprofile`, `extforcedecks`, `externalnordbord`,
  `externalforceframe`, `extsmartspeed`, `extdynamo`.
- **Default `aue`** because it is the region nearest New Zealand. NOT CONFIRMED that the club's tenant lives
  there: the probe prints how many tenants are visible; zero means try `VALD_REGION=use|euw` (VALD support
  says contact support@vald.com when unsure). Every base URL is overridable (`VALD_BASE_<SERVICE>`).

## Endpoints used (all GET)
| API | Endpoint | Paging | Source |
|---|---|---|---|
| Tenants | `/tenants` → `{tenants:[{id,name}]}` | none | Tenants guide <…/29360921426585> |
| Profiles | `/profiles?TenantId=…[&ModifiedFromUtc=…]` → `{profiles:[{profileId, givenName, familyName, dateOfBirth, modifiedDateUtc, beingMergedWithProfileId…}]}` (204 when empty) | see NOT CONFIRMED | Profiles guide <…/29362274413209> + OpenAPI |
| ForceDecks | `/tests?TenantId&ModifiedFromUtc` → `{tests:[{testId, profileId, recordedDateUtc, recordedDateOffset, modifiedDateUtc, testType, parameter…}]}`; **ModifiedFromUtc is required**, ordered by `modifiedDateUtc`, repeat with the last test's `modifiedDateUtc` until HTTP 204 | cursor | ForceDecks guide <…/38086939480729> |
| ForceDecks | `/v2019q3/teams/{tenantId}/tests/{testId}/trials` → trials with `results[{resultId, value, limb, repeat, definition{result,unit,…}}]` | per test | same |
| ForceDecks | `/resultdefinitions` → `{resultDefinitions:[{resultId,resultIdString,resultUnit,resultUnitScaleFactor,…}]}`; "multiply value by resultUnitScaleFactor to get resultUnit" | none | same (FAQ) |
| NordBord | `/tests/v2?TenantId&ModifiedFromUtc` → `{tests:[{profileId,testId,modifiedDateUtc,testDateUtc,testTypeName,leftMaxForce,rightMaxForce,leftRepetitions,…}]}`, oldest→newest, cursor on `modifiedDateUtc`, 204 at end | cursor | NordBord guide <…/29364033087513> |
| ForceFrame | `/tests/v2` same shape: `innerLeft/Right MaxForce`, `outerLeft/Right MaxForce`, `testTypeName`, `testPositionName` | cursor | ForceFrame guide <…/29365519335065> |
| SmartSpeed | `/v1/test/tests-by-modified-date?TenantId&ModifiedFromUtc` → per the OpenAPI an array of `{summaries:[…]}` (the code accepts an object too); summary fields `id, profileId, testDateUtc, modifiedDateUtc, isValid, testTypeName, runningSummaryFields{totalTimeSeconds, velocityFields{peakVelocityMetersPerSecond, distance}}` | cursor | SmartSpeed OpenAPI (the guide documents the older page-numbered `/v1/team/{teamId}/tests`) |
| DynaMo | `/v1/test/tests-by-modified-date?TenantId&ModifiedFromUtc` → `{tests:[{id, athleteId, startTimeUTC, modifiedDateUtc, testCategory, movement, repetitionTypeSummaries[{laterality, maxForceNewtons}]}]}` | cursor | DynaMo guide <…/30388298175385> + OpenAPI |

- **Rate limits**: VALD says they exist and return `429 Too Many Requests`; the numbers are not published in
  these articles. The client backs off on 429 (honours `Retry-After`, else 2,4,8… s, up to 6 tries) and the
  ForceDecks per-test trial calls are spaced 120 ms apart.
- Dates: ForceDecks `recordedDateUtc` / NordBord `testDateUtc` etc. are UTC instants; the Hub day is the
  `Pacific/Auckland` calendar day of that instant.

## What is mapped (and why only this)
Only fields whose names appear in the pages/OpenAPI above. Mapping is data in `shared/vald-mapping.ts`.
| Product | Hub metric (unit) | From |
|---|---|---|
| ForceDecks | `vald_jump_height_cm` (cm) | result `JUMP_HEIGHT`, limb `Both`, unit `Centimeter` (named in the ForceDecks guide); best of the test's trials; scaled by `resultUnitScaleFactor` |
| NordBord | `nordbord_max_force_left_n` / `_right_n` (N) | `leftMaxForce` / `rightMaxForce` |
| NordBord | `nordbord_imbalance_pct` (%) | **derived by us**: abs(L−R)/stronger leg |
| SmartSpeed | `smartspeed_peak_velocity_ms` (m/s) | `runningSummaryFields.velocityFields.peakVelocityMetersPerSecond` |
| SmartSpeed | `smartspeed_sprint_{5,10,20,30,40}m_s` (s) | `totalTimeSeconds`, only when `velocityFields.distance` is exactly one of those |
| ForceFrame | `ff_<position>_{inner,outer}_{l,r}_n` (N) | max force per pad, only for the test positions listed in `FORCEFRAME_MAP` |
| DynaMo | `dynamo_<movement>_{l,r}_n` (N) | `maxForceNewtons` per side, only Strength tests listed in `DYNAMO_MAP` |
A value of 0, null or missing writes **no row**. An invalid SmartSpeed test (`isValid:false`) writes nothing.

## NOT CONFIRMED (the code fails soft: logs/skips, never invents)
1. **ForceDecks result names other than `JUMP_HEIGHT`.** RSI-modified, peak power / BM, asymmetry etc. exist in
   VALD products, but the `resultIdString` for each is not on any VALD page I could read (the definitions list
   needs a login). Not mapped. `script/vald-probe.ts` prints the result names a real test returns; adding one is one
   line in `FORCEDECKS_MAP`. Until then ForceDecks gives jump height only.
2. **Whether `JUMP_HEIGHT`'s trial `value` is already centimetres.** The guide says to multiply by
   `resultUnitScaleFactor` (its example shows factor 1 for a cm result). The code does that and skips the result if
   the definition's unit is not `Centimeter`.
3. **Units of NordBord / ForceFrame force.** Pages give no unit for `leftMaxForce` etc.; Newtons is inferred from the
   sibling fields (`…NewtonsPerSecond`). ForceFrame `inner`/`outer` meaning depends on the test type (e.g. ankle
   inversion/eversion) — that is why test types are an allow-list the club chooses after the probe.
4. **SmartSpeed `distance` unit** (assumed metres) and whether `/v1/test/tests-by-modified-date` returns `summaries` as
   the OpenAPI says (the guide documents only the page-numbered endpoint). Wrong → no rows, no crash.
5. **Whether `/profiles` pages.** The Profiles guide documents no paging; the code asks for everything once and then
   follows a `modifiedDateUtc` cursor only if more arrives.
6. **Date-of-birth time zone.** VALD stores `YYYY-MM-DDT00:00:00.000Z`; the date part is compared as-is to the squad
   member's date of birth. If VALD stored local-midnight-as-UTC, nobody auto-links and everyone waits for a human —
   safe, but visible in the probe ("with a date of birth: n") and the status card.
7. Exact rate-limit numbers; whether the club's API client has been given every product; the club's region.
8. Cursor inclusivity (`modifiedFromUtc` ">" vs ">="): the paging stops when a page brings no new test ids, so
   either way it ends.

## Safety rules kept
Read-only; inert without `VALD_CLIENT_ID`/`VALD_CLIENT_SECRET`; timer only with `VALD_SYNC=1`; token and secret never
logged; profile auto-link needs name AND date of birth to match exactly one current SIU squad member and never
overrides a human link; a re-pull is a retry (`perf_metric_values` unique on source + external key + metric).
No migration needed: watermarks are `perf_sync_runs` rows (`source = 'vald:<product>'`), first run backfills from
`VALD_BACKFILL_FROM` (default 2026-01-01), later runs re-read the last 24 h.


## Confirmed against the club's own account (24 Dec 2026, `script/vald-probe.ts` + `script/vald-survey.ts`)
- Region `aue` is right: token 200, 1 tenant, 25 profiles (every one has a date of birth, many are placeholders like 2000-01-xx).
- ForceDecks whole-body results carry limb **`Trial`** (not `Both`); units are `Centimeter`, `WattPerKilo`, `RSIModified` (scale 0.01 → m/s).
  Mapped: CMJ height / RSI-modified / peak power per kg, SJ height, DJ height + RSI. NOT mapped yet: SLJ, RSHIP, SLCMRJ, SLLAH, SLHJ, RSAIP.
- ForceFrame positions in use: Hip AD/AB - 60, Hip AD/AB - Supine (Ankle), Shoulder IR/ER - Supine (90 Degrees AB), Ankle Plantar Flexion - Seated.
  Which movement the inner and outer pads mean for shoulder and ankle is NOT confirmed; they are labelled "inner pads" / "outer pads".
- SmartSpeed tests in use: 100m Sprint, 40m Sprint, 10m Sprint, "10 & 40m Sprint (SIU Sprint Test)" (first gate = 10 m, by that test's name only).
- DynaMo in use: Hip Adduction (SupineKnees45Degrees, mostly recorded as LeftSide only), Knee Flexion and Extension (Seated).
- NordBord: HTTP 204, no tests.
- The SIU squad in ClubOS holds NO dates of birth, so the link rule accepts a name that is unique on both sides when a date is missing (a date that disagrees still blocks). See `matchSquadMember`.
