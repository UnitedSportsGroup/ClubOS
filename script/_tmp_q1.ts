import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async()=>{
 const q = async (s:string,p:any[]=[])=> (await pool.query(s,p)).rows;
 console.log(await q(`select id,name,slug,season_year,is_active from club_squads where organization_id=2`));
 console.log(await q(`select m.id, c.id cid, c.first_name, c.last_name, c.email, m.position, c.date_of_birth from club_squad_members m join club_squads s on s.id=m.squad_id join contacts c on c.id=m.contact_id where s.organization_id=2 and m.left_at is null order by c.last_name`));
 console.log(await q(`select id, source_athlete_key, source_name, contact_id from perf_athletes where organization_id=2`));
 console.log(await q(`select count(*) from perf_sessions where organization_id=2`), await q(`select source, count(*) from perf_metric_values where organization_id=2 group by 1`));
 console.log(await q(`select column_name from information_schema.columns where table_name='club_squad_members'`).then(r=>r.map((x:any)=>x.column_name).join(",")));
 await pool.end();
})();
