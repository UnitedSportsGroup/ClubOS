/**
 * SIU Performance — "Request access". Daniel, 8 Dec 2026: the boys ask for a login
 * themselves and the coaches approve it, instead of the club loading every email first.
 *
 *   public  POST /api/public/athlete/request-access          the form on the sign-in screen
 *   staff   GET  /api/public/athlete/staff/requests          the app / web staff login
 *   staff   POST /api/public/athlete/staff/requests/:id/(approve|decline)
 *   ClubOS  GET  /api/admin/performance/access-requests      Performance → Players
 *   ClubOS  POST /api/admin/performance/access-requests/:id/(approve|decline)
 *
 *  🔴 A request is not an account. Until a performance-staff member approves it, the
 *     person has nothing: no login, no squad place, no email.
 *  🔴 The form NEVER emails the address typed into it (a public form that mails the
 *     submitter is a spam relay). The set-password email is sent only on approval.
 *  🔴 One identical answer for every outcome (new, repeat, already has a login,
 *     honeypot, rate-limited), so the form cannot be used to test which emails we hold.
 *  🔴 Approving does three things in ONE transaction: the player's contact (re-used
 *     when the email already belongs to a player with no login), a place on the current
 *     SIU squad, and the login. Then the link is emailed.
 *  🔴 A held request (looked automated) is stored and listed with the reason, never
 *     notified. A real player who was held still gets approved by a human.
 *  🔴 ONE WAY IN (Daniel, 8 Dec: "add to home screen, request access, enter their details and that's
 *     it — no invite links"). The person chooses their password ON the request (only the scrypt hash
 *     is kept, and only while it is pending); approval makes that the login, so nothing is emailed.
 *     Staff ask the same way (kind 'staff') and are approved ONLY from ClubOS, never from the phone.
 */
import type { Express, Request, Response } from "express";
import crypto from "crypto";
import { looksRandomName } from "@shared/form-guard";
import { pool } from "./db";
import { sendEmail, SIU_FROM } from "./email";
import { sendExpoPushBatch } from "./push";

type Row = Record<string, any>;
const q = async <T = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await pool.query(text, params)).rows as T[];
const one = async <T = Row>(text: string, params: unknown[] = []): Promise<T | undefined> => (await q<T>(text, params))[0];

const BASE = "/api/admin/performance";
const PUB = "/api/public/athlete";
export const REQUEST_RECEIVED = "Request sent. Once the SIU staff approve it, sign in here with your email and the password you just chose.";
export const STAFF_ROLES_ACCESS = ["coach", "physio", "performance"] as const;
const MIN_PASSWORD = 10;
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;
// The same scheme as the athlete accounts (s1$salt$hex), so an approved hash IS the login.
function hashPassword(plain: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `s1$${salt}$${crypto.scryptSync(plain, salt, 64, SCRYPT).toString("hex")}`;
}
function verifyPassword(candidate: string, stored: string | null): boolean {
  const [scheme, salt, hex] = String(stored ?? "s1$x$00").split("$");
  const expected = Buffer.from(hex || "00", "hex");
  const got = crypto.scryptSync(candidate, salt || "x", expected.length || 1, SCRYPT);
  if (scheme !== "s1" || !salt || !hex || stored == null) return false;
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}
/** Sign-in asks this when there is no login: the right password on a request still waiting → say so. */
export async function pendingRequestMatches(email: string, password: string): Promise<boolean> {
  try {
    const r = await one(`select password_hash from perf_access_requests where email = $1 and status = 'pending' and password_hash is not null order by id desc limit 1`, [email]);
    return !!r && verifyPassword(password, r.password_hash);
  } catch { return false; }
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const ipOf = (req: Request) => String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.ip || null;
const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export interface AccessDeps {
  gate: readonly any[];
  viewer: (req: Request) => { userId: number; org: number };
  requireStaff: any;
  athleteOf: (req: Request) => { accountId: number; org: number };
  sendLink: (accountId: number, email: string, firstName: string | null, kind: "set" | "reset", staff?: boolean) => Promise<boolean>;
  handle: (fn: (req: Request, res: Response) => Promise<unknown>) => any;
  siuOrg: () => Promise<number>;
}

class Refused extends Error { constructor(public status: number, message: string) { super(message); } }

async function listRequests(org: number) {
  const rows = await q(`
    select r.*, u.first_name uf, u.last_name ul, c.first_name af, c.last_name al
    from perf_access_requests r
    left join users u on u.id = r.decided_by_user
    left join perf_athlete_accounts sa on sa.id = r.decided_by_account
    left join contacts c on c.id = sa.contact_id
    where r.organization_id = $1 and (r.status = 'pending' or r.decided_at > now() - interval '30 days')
    order by (r.status = 'pending') desc, coalesce(r.decided_at, r.created_at) desc limit 200`, [org]);
  return rows.map((r) => ({
    id: r.id, firstName: r.first_name, lastName: r.last_name, name: [r.first_name, r.last_name].filter(Boolean).join(" "),
    email: r.email, phone: r.phone, status: r.status as "pending" | "approved" | "declined",
    kind: r.kind as "player" | "staff", staffRole: r.staff_role as string | null, hasPassword: !!r.password_hash,
    held: !!r.held_reason, createdAt: r.created_at, decidedAt: r.decided_at,
    decidedBy: [r.uf, r.ul].filter(Boolean).join(" ") || [r.af, r.al].filter(Boolean).join(" ") || null,
  }));
}

/** The current SIU squad: the active one with the latest season. */
async function currentSquad(org: number, c: { query: typeof pool.query }) {
  const r = await c.query(`select id, name, season_year from club_squads where organization_id = $1 and is_active order by season_year desc, id desc limit 1`, [org]);
  return r.rows[0] as { id: number; name: string; season_year: number } | undefined;
}

async function approve(org: number, id: number, by: { userId?: number; accountId?: number }, d: AccessDeps, staffRoleIn?: unknown) {
  const c = await pool.connect();
  let acct: { id: number; email: string; first: string; hadPassword: boolean; chosePassword: boolean; staff: boolean };
  try {
    await c.query("begin");
    const r = (await c.query(`select * from perf_access_requests where id = $1 and organization_id = $2 for update`, [id, org])).rows[0];
    if (!r) throw new Refused(404, "Not found");
    if (r.status !== "pending") throw new Refused(409, r.status === "approved" ? "That request has already been approved." : "That request was declined. Ask them to send a new one.");
    if (r.kind === "staff") {
      // 🔴 Staff are approved from ClubOS only — a phone staff login must not be able to mint another staff login.
      if (!by.userId) throw new Refused(403, "Staff requests are approved in ClubOS.");
      const role = (STAFF_ROLES_ACCESS as readonly string[]).includes(String(staffRoleIn)) ? String(staffRoleIn) : (r.staff_role ?? "performance");
      const existing = (await c.query(`select id, staff_role, password_hash from perf_athlete_accounts where lower(email) = $1`, [r.email])).rows[0];
      if (existing && !existing.staff_role) throw new Refused(409, "That email is already a player's login. Staff need their own email.");
      let accountId: number;
      if (existing) {
        accountId = existing.id;
        await c.query(`update perf_athlete_accounts set staff_role = $1, notify_reports = true, disabled_at = null,
          password_hash = coalesce($2, password_hash), updated_at = now() where id = $3`, [role, r.password_hash, existing.id]);
      } else {
        // 🔴 Never reuse a PLAYER's contact for a staff login.
        const found = (await c.query(`select c.id from contacts c where lower(c.email) = $1 and c.type = 'staff'
          and not exists (select 1 from perf_athlete_accounts a where a.contact_id = c.id) order by c.id limit 1`, [r.email])).rows[0];
        const contactId = found?.id ?? (await c.query(`insert into contacts (type, first_name, last_name, email, phone, notes) values ('staff',$1,$2,$3,$4,'SIU Performance staff login (asked in the app)') returning id`,
          [r.first_name, r.last_name, r.email, r.phone])).rows[0].id;
        accountId = (await c.query(`insert into perf_athlete_accounts (organization_id, contact_id, email, invited_by, staff_role, notify_reports, password_hash)
          values ($1,$2,$3,$4,$5,true,$6) returning id`, [org, contactId, r.email, by.userId, role, r.password_hash])).rows[0].id;
      }
      await c.query(`update perf_access_requests set status = 'approved', decided_at = now(), decided_by_user = $2, account_id = $3, staff_role = $4, password_hash = null where id = $1`,
        [id, by.userId, accountId, role]);
      await c.query("commit");
      acct = { id: accountId, email: r.email, first: r.first_name, hadPassword: !!existing?.password_hash, chosePassword: !!r.password_hash, staff: true };
      const emailed = acct.chosePassword ? false : await d.sendLink(acct.id, acct.email, acct.first, acct.hadPassword ? "reset" : "set", true).catch(() => false);
      return { emailed, needsNothing: acct.chosePassword };
    }
    const squad = await currentSquad(org, c);
    if (!squad) throw new Refused(409, "There's no active South Island United squad to add them to. Set one up in Squads first.");
    // A login with this email already?
    const existing = (await c.query(`select id, contact_id, staff_role, password_hash from perf_athlete_accounts where lower(email) = $1`, [r.email])).rows[0];
    if (existing?.staff_role) throw new Refused(409, "That email is a staff login. Players need their own email.");
    let contactId: number;
    if (existing) {
      contactId = existing.contact_id;
    } else {
      // Re-use a PLAYER contact with this email that has no login (e.g. last season's squad); else a new one.
      const found = (await c.query(`select c.id from contacts c where lower(c.email) = $1 and c.type = 'player'
        and not exists (select 1 from perf_athlete_accounts a where a.contact_id = c.id) order by c.id limit 1`, [r.email])).rows[0];
      contactId = found?.id ?? (await c.query(`insert into contacts (type, first_name, last_name, email, phone, notes) values ('player',$1,$2,$3,$4,$5) returning id`,
        [r.first_name, r.last_name, r.email, r.phone, `Asked for SIU Performance access ${new Date().toISOString().slice(0, 10)}; approved in the app.`])).rows[0].id;
    }
    const onSquad = (await c.query(`select 1 from club_squad_members where squad_id = $1 and contact_id = $2 and left_at is null`, [squad.id, contactId])).rows[0];
    // A player who LEFT this squad comes back on their old row (unique on squad+contact+role), never a second one.
    if (!onSquad) await c.query(`insert into club_squad_members (squad_id, contact_id, role, joined_at, notes) values ($1,$2,'player',current_date,'Added by approving an app access request')
      on conflict (squad_id, contact_id, role) do update set left_at = null, joined_at = current_date, notes = 'Back on the squad by approving an app access request'`, [squad.id, contactId]);
    const invitedBy = by.userId ?? (await c.query(`select invited_by from perf_athlete_accounts where id = $1`, [by.accountId])).rows[0]?.invited_by;
    const a = (await c.query(`
      insert into perf_athlete_accounts (organization_id, contact_id, email, invited_by, password_hash) values ($1,$2,$3,$4,$5)
      on conflict (organization_id, contact_id) do update set email = excluded.email, disabled_at = null, invited_at = now(), updated_at = now(),
        password_hash = coalesce(excluded.password_hash, perf_athlete_accounts.password_hash)
      returning id, password_hash`, [org, contactId, r.email, invitedBy, r.password_hash])).rows[0];
    await c.query(`update perf_access_requests set status = 'approved', decided_at = now(), decided_by_user = $2, decided_by_account = $3, account_id = $4, password_hash = null where id = $1`,
      [id, by.userId ?? null, by.accountId ?? null, a.id]);
    await c.query("commit");
    acct = { id: a.id, email: r.email, first: r.first_name, hadPassword: !!a.password_hash, chosePassword: !!r.password_hash, staff: false };
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
  // They chose their password on the request: nothing to email, they just sign in.
  const emailed = acct.chosePassword ? false : await d.sendLink(acct.id, acct.email, acct.first, acct.hadPassword ? "reset" : "set").catch(() => false);
  return { emailed, needsNothing: acct.chosePassword };
}

async function decline(org: number, id: number, by: { userId?: number; accountId?: number }) {
  // A phone staff login may decline only players; staff requests are ClubOS's.
  const r = await one(`update perf_access_requests set status = 'declined', decided_at = now(), decided_by_user = $3, decided_by_account = $4, password_hash = null
    where id = $1 and organization_id = $2 and status = 'pending' and ($3::int is not null or kind = 'player') returning id`, [id, org, by.userId ?? null, by.accountId ?? null]);
  if (!r) throw new Refused(409, "That request has already been dealt with.");
}

/** Tell staff who asked to be told. Names only on the lock screen; the email has name + email. */
async function notifyStaff(org: number, name: string, email: string) {
  const staff = await q(`select a.id, a.email, c.first_name from perf_athlete_accounts a join contacts c on c.id = a.contact_id
    where a.organization_id = $1 and a.staff_role is not null and a.notify_reports and a.disabled_at is null and a.password_hash is not null`, [org]);
  if (!staff.length) return;
  const tokens = await q(`select token from perf_athlete_push_tokens where disabled_at is null and account_id = any($1::int[])`, [staff.map((s) => s.id)]);
  if (tokens.length) await sendExpoPushBatch(tokens.map((t) => ({ to: t.token, title: "Access request", body: `${name} has asked for a check-in login.`, data: { screen: "squad" }, sound: "default" as const }))).catch(() => {});
  for (const s of staff) {
    if (/@siu\.test$/i.test(s.email)) continue;
    await sendEmail({
      from: SIU_FROM, to: s.email, subject: `Access request: ${name}`,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#161616">
        <p>${s.first_name ? `Kia ora ${esc(s.first_name)},` : "Kia ora,"}</p>
        <p><strong>${esc(name)}</strong> (${esc(email)}) has asked for a login to the SIU player check-in.</p>
        <p>Approve or decline it at <a href="https://join.southislandunited.com/athlete">join.southislandunited.com/athlete</a> (signed in as staff), or in ClubOS under Performance, Players.</p>
        <p style="color:#666;font-size:13px">Only approve players you know are in the squad. Approving adds them to the squad and emails them a link to set a password.</p></div>`,
    }).catch(() => false);
  }
}

export function registerPerformanceAccessRoutes(app: Express, d: AccessDeps) {
  const { gate, viewer, requireStaff, athleteOf, handle } = d;
  const refusal = (res: Response, e: unknown) => {
    if (e instanceof Refused) return res.status(e.status).json({ message: e.message });
    if ((e as any)?.code === "23505") return res.status(409).json({ message: "Another player already uses that email." });
    console.error("[athlete] access request", e);
    return res.status(500).json({ message: "That could not be done. Try again." });
  };

  // ── public: the form ───────────────────────────────────────────────────────
  app.post(`${PUB}/request-access`, async (req, res) => {
    const done = () => res.json({ ok: true, message: REQUEST_RECEIVED });
    try {
      const b = req.body ?? {};
      const first = clean(b.firstName, 60), last = clean(b.lastName, 60), phone = clean(b.phone, 30) || null;
      const email = clean(b.email, 200).toLowerCase();
      const password = String(b.password ?? "");
      const kind = b.kind === "staff" ? "staff" : "player";
      const staffRole = kind === "staff" && (STAFF_ROLES_ACCESS as readonly string[]).includes(String(b.staffRole)) ? String(b.staffRole) : null;
      if (!first || !last) return res.status(400).json({ message: "Add your first and last name." });
      if (!EMAIL_RE.test(email)) return res.status(400).json({ message: "Add your email address." });
      if (password.length < MIN_PASSWORD) return res.status(400).json({ message: `Choose a password of at least ${MIN_PASSWORD} characters.` });
      if (clean(b.website, 200)) return done();                       // honeypot: a person never fills it
      const ip = ipOf(req);
      const recent = await one(`select count(*)::int n from perf_access_requests where ip = $1 and created_at > now() - interval '1 hour'`, [ip]);
      if ((recent?.n ?? 0) >= 6) return done();                       // a team on one wifi is fine; a script is not
      const org = await d.siuOrg();
      // A working login (with a password) already: nothing to do — they sign in. An account made by an
      // invite that never got a password CAN ask, and approval gives it the password they chose here.
      const has = await one(`select 1 from perf_athlete_accounts where lower(email) = $1 and disabled_at is null and password_hash is not null`, [email]);
      if (has) return done();
      const held = looksRandomName(first) || looksRandomName(last) ? "name looks automated" : null;
      const r = await one(`
        insert into perf_access_requests (organization_id, first_name, last_name, email, phone, held_reason, ip, user_agent, password_hash, kind, staff_role)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        on conflict (organization_id, email) where status = 'pending'
        do update set first_name = excluded.first_name, last_name = excluded.last_name, phone = coalesce(excluded.phone, perf_access_requests.phone),
          password_hash = excluded.password_hash, kind = excluded.kind, staff_role = excluded.staff_role
        returning (xmax = 0) inserted`, [org, first, last, email, phone, held, ip, String(req.headers["user-agent"] || "").slice(0, 300) || null, hashPassword(password), kind, staffRole]);
      if (r?.inserted && !held && kind === "player") void notifyStaff(org, `${first} ${last}`, email).catch((e) => console.error("[athlete] notify access", e));
      done();
    } catch (e) { console.error("[athlete] request-access", e); done(); }
  });

  // ── the app / web, signed in as staff ──────────────────────────────────────
  app.get(`${PUB}/staff/requests`, requireStaff, async (req, res) => {
    try { res.setHeader("Cache-Control", "no-store"); res.json({ requests: (await listRequests(athleteOf(req).org)).filter((x) => x.kind === "player") }); }
    catch (e) { refusal(res, e); }
  });
  app.post(`${PUB}/staff/requests/:id/approve`, requireStaff, async (req, res) => {
    try { const a = athleteOf(req); const r = await approve(a.org, Number(req.params.id), { accountId: a.accountId }, d); res.json({ ok: true, ...r, requests: (await listRequests(a.org)).filter((x) => x.kind === "player") }); }
    catch (e) { refusal(res, e); }
  });
  app.post(`${PUB}/staff/requests/:id/decline`, requireStaff, async (req, res) => {
    try { const a = athleteOf(req); await decline(a.org, Number(req.params.id), { accountId: a.accountId }); res.json({ ok: true, requests: (await listRequests(a.org)).filter((x) => x.kind === "player") }); }
    catch (e) { refusal(res, e); }
  });

  // ── ClubOS: Performance → Players ──────────────────────────────────────────
  app.get(`${BASE}/access-requests`, ...gate, handle(async (req, res) => { res.json({ requests: await listRequests(viewer(req).org) }); }));
  app.post(`${BASE}/access-requests/:id/approve`, ...gate, async (req: Request, res: Response) => {
    try { const v = viewer(req); const r = await approve(v.org, Number(req.params.id), { userId: v.userId }, d, req.body?.staffRole); res.json({ ok: true, ...r, requests: await listRequests(v.org) }); }
    catch (e) { refusal(res, e); }
  });
  app.post(`${BASE}/access-requests/:id/decline`, ...gate, async (req: Request, res: Response) => {
    try { const v = viewer(req); await decline(v.org, Number(req.params.id), { userId: v.userId }); res.json({ ok: true, requests: await listRequests(v.org) }); }
    catch (e) { refusal(res, e); }
  });
}

/** The SIU Performance app's STAFF password, checked for the same email at the ClubOS login. */
export async function perfStaffPasswordMatches(email: string, password: string): Promise<boolean> {
  const row = await one(`select password_hash from perf_athlete_accounts where lower(email) = lower($1)
    and staff_role is not null and disabled_at is null and password_hash is not null limit 1`, [String(email).trim()]);
  const stored: string | undefined = row?.password_hash;
  if (!stored) return false;
  const [scheme, salt, hex] = stored.split("$");
  if (scheme !== "s1" || !salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const got = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}
