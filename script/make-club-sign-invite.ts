// Make a ONE-OFF link for a named staff member to sign an agreement for the
// club with no ClubOS login (/club-sign/<token>). Works once, expires.
//   npx tsx --env-file=.env script/make-club-sign-invite.ts <templateId> <staff email> [--days 7] [--by <email>] --commit
import pg from "pg";
import { randomBytes } from "crypto";
const [tplArg, email] = process.argv.slice(2);
const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const commit = process.argv.includes("--commit");
const days = Number(flag("--days") ?? 7);
if (!tplArg || !email || !(days > 0 && days <= 30)) { console.error("usage: <templateId> <staff email> [--days 1-30] [--by <email>] --commit"); process.exit(1); }
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const t = (await c.query(`select id, name, organization_id, active, settings->>'published' published from esign_templates where id=$1`, [Number(tplArg)])).rows[0];
if (!t || !t.active) { console.error("No such active template."); process.exit(1); }
if (t.published !== "true") { console.error("Template is not published."); process.exit(1); }
const u = (await c.query(`select u.id, u.email, u.first_name, u.last_name from users u join user_organizations uo on uo.user_id=u.id and uo.organization_id=$2 where lower(u.email)=lower($1)`, [email, t.organization_id])).rows[0];
if (!u) { console.error(`${email} is not a staff member of this template's workspace. Refusing.`); process.exit(1); }
const by = flag("--by") ? (await c.query(`select id from users where lower(email)=lower($1)`, [flag("--by")])).rows[0]?.id ?? null : null;
const token = randomBytes(24).toString("base64url");
console.log(`Template ${t.id}: ${t.name}\nSigner: ${u.first_name} ${u.last_name} <${u.email}> (user ${u.id})\nExpires in ${days} days`);
if (!commit) { console.log("DRY RUN. Add --commit to make the link."); await c.end(); process.exit(0); }
await c.query(`insert into esign_club_sign_invites (template_id, user_id, token, created_by, expires_at) values ($1,$2,$3,$4, now() + ($5 || ' days')::interval)`, [t.id, u.id, token, by, String(days)]);
const base = t.organization_id === 1 ? "https://join.cufc.co.nz" : "https://app.usg.co.nz";
console.log(`\n${base}/club-sign/${token}`);
await c.end();
