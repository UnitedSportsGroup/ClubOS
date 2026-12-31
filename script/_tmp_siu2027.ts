// 25 Nov 2026 — SIU 2027 squad from Catapult's "South Island United 2027" squad, the first two
// training days (TS 231126, TS 241126) exactly as Catapult reports them, and one test player.
import pg from "pg"; import crypto from "crypto";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const ORG = 2, SRC = "catapult_one";
const PLAYERS: Record<number, number> = { 127159: 40858, 127160: 37434, 127162: 37432, 127163: 37435, 127164: 37439, 127167: 37424, 127175: 40859, 127176: 37438, 127178: 37422 };
const NAMES: Record<number, string> = { 127159: "PARTRIDGE", 127160: "VAN RIJSSEL", 127162: "ROGERSON", 127163: "RODWELL", 127164: "YOO", 127167: "MCLEOD", 127175: "BEALE", 127176: "ZEB", 127178: "BOYERS" };
const F = ["distance","sprintDistance","topSpeed","distancePerMin","powerPlays","playerLoad","energy","impacts","hrLoad","hrMax","timeInRedZone","maxAcceleration","maxDeceleration","powerScore","workRatio"];
const MAP: Record<string, [string, (v: number) => number]> = {
  distance: ["total_distance_m", v => v * 1000], sprintDistance: ["sprint_distance_m", v => v], topSpeed: ["top_speed_kmh", v => v * 3.6],
  distancePerMin: ["distance_per_min", v => v], powerPlays: ["power_plays", v => v], playerLoad: ["player_load", v => v], energy: ["energy_kcal", v => v],
  impacts: ["impacts", v => v], hrLoad: ["hr_load", v => v], hrMax: ["hr_max", v => v], timeInRedZone: ["time_red_zone_min", v => v],
  maxAcceleration: ["max_acceleration", v => v], maxDeceleration: ["max_deceleration", v => v], powerScore: ["power_score", v => v], workRatio: ["work_ratio", v => v] };
const SESS = [
 { id: 509080, date: "2026-11-23", title: "TS 231126", rows: "127175:4.19,99.43,6.87,72.36,22,213.97,508.4,6,0,17,0,4.41,7.51,4.07,14.4|127160:4.2,68.83,6.81,73.53,23,193.66,516.7,0,0,0,0,5.08,6.64,4.18,13.74|127162:3.83,15.03,5.87,67.41,19,178.6,458.8,2,0,0,0,5.5,5.5,3.21,9.84|127167:3.38,78.96,6.64,59.7,18,166.17,409,1,0,0,0,6.49,7.17,3.33,10.86|127159:4.05,154.8,8,71.9,24,185.21,498.8,0,0,0,0,5.53,6.22,3.47,10.89|127176:1.5,18.16,6.29,26.55,3,86.86,176.5,0,0,0,0,3.79,4.33,1.24,3.69|127178:3.78,49.53,6.92,67.02,19,198.99,461.5,1,0,0,0,4.9,5.75,3.45,11.15" },
 { id: 509191, date: "2026-11-24", title: "TS 241126", rows: "127160:5.94,664.08,8.26,72.91,49,260.83,759.2,3,0,0,0,6.51,6.76,3.43,9.69|127167:1.71,0.59,5.29,28.27,2,102.37,191.6,0,0,0,0,4.45,4.82,1.53,4.33|127176:3.16,419.78,7.25,37.84,27,157.15,398.9,0,0,0,0,5.84,7.1,1.4,3.8|127159:6.01,664.24,7.68,74.22,55,258.31,771.9,2,0,0,0,6.72,7.8,2.75,7.65|127175:5.9,329.39,7.18,72.85,44,283.1,733.1,1,0,0,0,6.54,6.8,4.09,13.87|127162:4.88,371.07,7.22,60.23,40,233.91,608.1,3,0,0,0,5.69,7.36,2.89,8.45|127178:6.03,379.9,7.41,74.47,51,288.73,759,2,0,0,0,5.86,7.24,3.62,12.24" } ];
const hash = (p: string) => { const salt = crypto.randomBytes(16).toString("hex"); return `s1$${salt}$${crypto.scryptSync(p, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex")}`; };
const TEST_EMAIL = "test.player@siu.test";
(async () => {
  const c = await pool.connect(); await c.query("begin");
  try {
    let { rows: [sq] } = await c.query(`select id from club_squads where organization_id=$1 and slug='siu-first-team' and season_year=2027`, [ORG]);
    if (!sq) ({ rows: [sq] } = await c.query(`insert into club_squads (organization_id,name,slug,season_year,competition,is_active,notes) values ($1,'SIU First Team','siu-first-team',2027,'OFC Pro League',true,$2) returning id`, [ORG, "From Catapult's 'South Island United 2027' squad, 25 Nov 2026. Add signings as they join."]));
    await c.query(`update club_squads set is_active=false where organization_id=$1 and slug='siu-first-team' and season_year=2026`, [ORG]);
    for (const cid of Object.values(PLAYERS)) {
      const { rows: [old] } = await c.query(`select m.position, m.squad_number from club_squad_members m join club_squads s on s.id=m.squad_id where s.organization_id=$1 and s.season_year=2026 and m.contact_id=$2 limit 1`, [ORG, cid]);
      const { rows: [m] } = await c.query(`select 1 from club_squad_members where squad_id=$1 and contact_id=$2 and left_at is null`, [sq.id, cid]);
      if (!m) await c.query(`insert into club_squad_members (squad_id,contact_id,role,position,squad_number) values ($1,$2,'player',$3,$4)`, [sq.id, cid, old?.position ?? null, old?.squad_number ?? null]);
    }
    let { rows: [t] } = await c.query(`select id from contacts where email=$1`, [TEST_EMAIL]);
    if (!t) ({ rows: [t] } = await c.query(`insert into contacts (type,first_name,last_name,email,notes) values ('player','Test','Player',$1,'Test player for the SIU Performance demo, 25 Nov 2026. Not a real person.') returning id`, [TEST_EMAIL]));
    const { rows: [tm] } = await c.query(`select 1 from club_squad_members where squad_id=$1 and contact_id=$2 and left_at is null`, [sq.id, t.id]);
    if (!tm) await c.query(`insert into club_squad_members (squad_id,contact_id,role,position) values ($1,$2,'player','Midfielder')`, [sq.id, t.id]);
    const pw = "Siu-" + crypto.randomBytes(4).toString("hex");
    const { rows: [u] } = await c.query(`select id from users where role='super_admin' order by id limit 1`);
    const { rows: [acct] } = await c.query(`select id from perf_athlete_accounts where contact_id=$1`, [t.id]);
    if (acct) await c.query(`update perf_athlete_accounts set password_hash=$2, disabled_at=null where id=$1`, [acct.id, hash(pw)]);
    else await c.query(`insert into perf_athlete_accounts (organization_id,contact_id,email,invited_by,password_hash) values ($1,$2,$3,$4,$5)`, [ORG, t.id, TEST_EMAIL, u.id, hash(pw)]);
    const ath: Record<number, number> = {};
    for (const [pid, cid] of Object.entries(PLAYERS)) {
      const { rows: [a] } = await c.query(`insert into perf_athletes (organization_id,source,source_athlete_key,source_name,source_squads,contact_id) values ($1,$2,$3,$4,$5,$6)
        on conflict (organization_id,source,source_athlete_key) do update set contact_id=excluded.contact_id, source_name=excluded.source_name, source_squads=excluded.source_squads, last_seen_at=now() returning id`,
        [ORG, SRC, `pid:${pid}`, NAMES[+pid], ["South Island United 2027"], cid]);
      ath[+pid] = a.id;
    }
    let vals = 0;
    for (const s of SESS) {
      const rows = s.rows.split("|");
      const { rows: [ps] } = await c.query(`insert into perf_sessions (organization_id,source,external_key,session_date,name,source_kind,tags,player_count) values ($1,$2,$3,$4,$5,'type:0','{}',$6)
        on conflict (organization_id,source,external_key) do update set session_date=excluded.session_date, player_count=excluded.player_count, last_synced_at=now() returning id`,
        [ORG, SRC, `sg:${s.id}`, s.date, s.title, rows.length]);
      for (const r of rows) {
        const [pid, v] = r.split(":"); const nums = v.split(",").map(Number);
        for (let i = 0; i < F.length; i++) {
          const raw = nums[i]; if (!Number.isFinite(raw) || raw === 0) continue;
          if (F[i] === "hrMax" && raw < 40) continue; // 17 bpm = no strap worn
          const [key, conv] = MAP[F[i]];
          await c.query(`insert into perf_metric_values (organization_id,contact_id,athlete_id,observed_on,metric_key,value,source,external_key,session_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
            on conflict (organization_id,source,external_key,metric_key) do update set value=excluded.value, contact_id=excluded.contact_id, updated_at=now()`,
            [ORG, PLAYERS[+pid], ath[+pid], s.date, key, Math.round(conv(raw) * 1000) / 1000, SRC, `sg:${s.id}|pid:${pid}`, ps.id]);
          vals++;
        }
      }
    }
    await c.query("commit");
    console.log(JSON.stringify({ squadId: sq.id, testContact: t.id, email: TEST_EMAIL, password: pw, values: vals }));
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); await pool.end(); }
})();
