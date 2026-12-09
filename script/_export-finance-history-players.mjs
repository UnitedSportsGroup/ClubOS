// READ ONLY. Every past registration payment, registration and competition team → outputs/club-finance-2026/history/raw/players.json
// for the finance History tab (outputs/club-finance-2026/history_players.py). Run from apps/clubos:
//   node script/_export-finance-history-players.mjs
import pg from "pg"; import fs from "fs";
const ROOT = "/Users/danielmeyn/Desktop/AIOS/DanielMeynOS";
const env = Object.fromEntries(fs.readFileSync(`${ROOT}/apps/clubos/.env`, "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const c = new pg.Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await c.connect();
await c.query("SET default_transaction_read_only = on");
const q = async (s) => (await c.query(s)).rows;
const out = {
  exportedAt: new Date().toISOString(),
  payments: await q(`select p.id, p.organization_id org, p.contact_id, p.first_name, p.last_name, p.fee_number, p.fee_description, p.term_name, p.season_year, p.programme, p.method, to_char(p.paid_on,'YYYY-MM-DD') paid_on, p.amount_cents, p.source, p.external_key, to_char(c.date_of_birth,'YYYY-MM-DD') dob, c.gender, c.type ctype from fm_payment_history p left join contacts c on c.id=p.contact_id`),
  registrations: await q(`select r.id, r.organization_id org, r.contact_id, r.term_name, r.season_year, r.programme_group, r.source, c.first_name, c.last_name, to_char(c.date_of_birth,'YYYY-MM-DD') dob, c.gender, r.raw_json->>'Date Of Birth' raw_dob, r.raw_json->>'Join Date' join_date from fm_registration_history r left join contacts c on c.id=r.contact_id`),
  competitions: await q(`select * from fm_competition_history`),
  teams: await q(`select id, organization_id, fm_comp_id, fm_division_id, division_name, team_name, club_name, num_players from fm_competition_teams`),
};
fs.writeFileSync(`${ROOT}/outputs/club-finance-2026/history/raw/players.json`, JSON.stringify(out));
console.log(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Array.isArray(v) ? v.length : v])));
await c.end();
