import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const r = await c.query(`select * from email_campaigns order by id desc limit 12`);
console.log(Object.keys(r.rows[0]||{}).join(","));
for (const x of r.rows) console.log(JSON.stringify({id:x.id,org:x.organization_id,subj:x.subject,status:x.status,sent:x.sent_count,total:x.total_recipients??x.recipient_count,created:x.created_at,sentAt:x.sent_at,err:x.error??x.last_error}));
await c.end();
