/**
 * CIC 2027 packages — book, deposit, instalments, players, extras.
 *
 * A club builds a trip on packages.cicyouth.com and presses Book. The page sends
 * the CHOICES (never a price); this file prices them again with the shared
 * engine (shared/cic-packages-core.ts, byte-identical to the page's copy) and
 * the same checked-prices file the page was built from, freezes the quote, and
 * opens a 14-day hold. The manager pays a 10% non-refundable deposit on
 * join.cicyouth.com/cic-package/<token>; then shares the team join link, and
 * each player registers, pays their share of the balance and adds extras.
 *
 * Rules (Ryan Edwards 5 Nov, Daniel 6 Nov 2026):
 *   deposit = 10% of the CIC invoice (flights excluded), non-refundable
 *   hold    = 14 days; no deposit after it
 *   balance = 90%, due across Jan / Mar / Apr 2027; club and players pay ONE balance
 *   extras  = their own money; never reduce the team balance
 *
 * 🔴 Paid state is read back from Stripe (confirm) or arrives by the webhook
 * (metadata.kind = "cic_package"). Both go through markPaid(), an atomic flip.
 * Tokens are 128 random bits; every token miss is a 404.
 */
import crypto from "crypto";
import { pool } from "./db";
import { createCardPaymentIntent, getOrCreateCustomer, retrievePaymentIntent } from "./stripe";
import { sendEmail } from "./email";
import {
  quote, quoteAll, withTeam, cleanInput, AGE_GROUPS, PACKAGES, ORIGINS, INSTALMENTS, DEPOSIT_DAYS, DEPOSIT_RATE, addDays,
  type Catalog, type QuoteInput, type Quote,
} from "@shared/cic-packages-core";
import { loadCatalog, insertHolds, soldOutMessage, describeTeam } from "./cic-packages-catalog";
import { confirmation, sendSubmitEmails, bookingRef } from "./cic-packages-confirm";

export const CIC_ORG_ID = 5;
export const PUBLIC_BASE = "https://join.cicyouth.com";
export const FROM = "Christchurch International Cup <noreply@cicyouth.com>";
export const STAFF_TO = "info@cicyouth.com";

export const token = () => crypto.randomBytes(16).toString("hex");
export const isToken = (t: string) => /^[a-f0-9]{32}$/.test(t);
export const c = (dollars: number) => Math.round(dollars * 100);
export const q = (text: string, params: any[] = []) => pool.query(text, params);

// ── money for a booking ──────────────────────────────────────────────────────
export function priceBooking(input: QuoteInput, cat: Catalog, r: Quote = quote(input, cat)) {
  const totalCents = c(r.total);
  const invoiceCents = totalCents;
  // Postgres checks deposit = round(invoice / 10); compute it the same way.
  const depositCents = Math.round(invoiceCents / 10);
  const perPlayerCents = Math.max(1, c(r.perPlayer));
  // A player's share of the BALANCE: their part of the invoice less the 10% deposit.
  const playerShareCents = Math.max(0, Math.round(perPlayerCents * (1 - DEPOSIT_RATE)));
  return { quote: r, totalCents, flightsCents: 0, invoiceCents, depositCents, perPlayerCents, perAdultCents: 0, playerShareCents };
}

/** Today in New Zealand, as YYYY-MM-DD. */
export const nzToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland" }).format(new Date());
/** Entry and Base: deposit due in 14 days. Legacy teams that fly: set once flights are confirmed. */
export const depositDueFor = (input: QuoteInput) => (input.pkg === "legacy" && input.travel === "fly") ? null : addDays(nzToday(), DEPOSIT_DAYS);

export function money(b: any, paidTowardCents: number) {
  const balance = b.invoice_cents - b.deposit_cents;
  const outstanding = Math.max(0, b.invoice_cents - paidTowardCents);
  const schedule = INSTALMENTS.map((label, i) => {
    const dueCumulative = b.deposit_cents + Math.round((balance * (i + 1)) / INSTALMENTS.length);
    const remaining = Math.max(0, Math.min(dueCumulative - paidTowardCents, outstanding));
    return { label, dueCumulativeCents: dueCumulative, remainingCents: remaining, settled: remaining === 0 };
  });
  const next = schedule.find((s) => !s.settled) ?? null;
  return { balanceCents: balance, paidTowardCents, outstandingCents: outstanding, schedule, next };
}

/** submitted → deposit paid → paid in full (or cancelled). A place is confirmed on submit. */
export function status(b: any, paidTowardCents?: number): "submitted" | "booked" | "paid" | "cancelled" {
  if (b.cancelled_at) return "cancelled";
  if (!b.deposit_paid_at) return "submitted";
  if (paidTowardCents !== undefined && paidTowardCents >= b.invoice_cents) return "paid";
  return "booked";
}
/** Derived, never stored: the deposit date has passed and nothing is paid. */
export const depositOverdue = (b: any) => !b.cancelled_at && !b.deposit_paid_at && !!b.deposit_due_on && (isoDay(b.deposit_due_on) as string) < nzToday();

export async function paidToward(bookingId: number): Promise<number> {
  const r = await q(`SELECT coalesce(sum(amount_cents),0)::int AS s FROM cic_pkg_payments WHERE booking_id=$1 AND paid_at IS NOT NULL`, [bookingId]);
  return r.rows[0].s;
}

// ── rate limit (stranger-facing create endpoints only) ───────────────────────
const hits = new Map<string, number[]>();
export function rateLimited(key: string, max = 10): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= max) { hits.set(key, recent); return true; }
  recent.push(now); hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of Array.from(hits.entries())) if (!v.some((t) => now - t < 3_600_000)) hits.delete(k);
  return false;
}

export const clean = (v: any, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

// ── 1. book (from the page) ──────────────────────────────────────────────────
export async function createBooking(body: any): Promise<{ error?: string; url?: string }> {
  const cat = await loadCatalog(CIC_ORG_ID);
  const input = cleanInput(body?.input, cat);
  if (!input) return { error: "Something in your trip didn't come through. Go back a step and try again." };
  const who = managerDetails(body);
  if ("error" in who) return who;
  const r = quote(input, cat);
  const problem = bookable(input, r);
  if (problem) return { error: problem };
  const m = priceBooking(input, cat, r);
  if (m.invoiceCents <= 0 || m.depositCents < 50) return { error: "That trip comes to nothing we can take a deposit on." };

  const t = token();
  const db = await pool.connect();
  let row: any;
  try {
    await db.query("BEGIN");
    row = (await db.query(
      `INSERT INTO cic_pkg_bookings
        (organization_id, token, join_token, club_name, team_name, manager_name, manager_email, manager_phone,
         origin, package_id, age_group, players, staff, adults, input, lines, prices_checked_at,
         total_cents, flights_cents, invoice_cents, deposit_cents, per_player_cents, player_share_cents, per_adult_cents,
         terms_accepted_at, expires_at, source, quarantined, visa_support, parents_token,
         checkin, checkout, travel, flights_status, deposit_due_on, margin_pct, depart_from)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,$14,$15,$16,$17,0,$18,$19,$20,$21,0,now(),now(),$22,$23,$24,$25,
               $26,$27,$28,$29,$30,$31,$32) RETURNING *`,
      [CIC_ORG_ID, t, token(), who.clubName, clean(body.teamName) || null, who.managerName, who.managerEmail, who.managerPhone,
       input.origin, input.pkg, input.age, input.players, input.staff,
       JSON.stringify(input), JSON.stringify(m.quote.lines), cat.checkedAt,
       m.totalCents, m.invoiceCents, m.depositCents, m.perPlayerCents, m.playerShareCents,
       clean(body.source, 500) || null, who.quarantined, input.origin === "overseas" ? who.visaSupport : null, token(),
       input.pkg === "entry" ? null : input.checkin, input.pkg === "entry" ? null : input.checkout, input.travel,
       r.flightsByLegacy ? "requested" : "none", depositDueFor(input), cat.margins[input.pkg] ?? 0, who.departFrom],
    )).rows[0];
    await insertHolds(db, row.id, input);
    await db.query("COMMIT");
  } catch (e: any) {
    await db.query("ROLLBACK").catch(() => {});
    const msg = await soldOutMessage(e);
    if (msg) return { error: msg };
    throw e;
  } finally { db.release(); }
  await submitEmails([row], cat, `${PUBLIC_BASE}/cic-package/${t}`, who);
  // ?welcome=1 shows the confirmation page once, then the dashboard.
  return { url: `${PUBLIC_BASE}/cic-package/${t}?welcome=1` };
}

/** The manager's details and the anti-spam checks, shared by single and group bookings. */
function managerDetails(body: any) {
  const clubName = clean(body?.clubName);
  const managerName = clean(body?.managerName);
  const managerEmail = clean(body?.managerEmail).toLowerCase();
  const managerPhone = clean(body?.managerPhone, 40);
  if (!clubName) return { error: "Please tell us your club." };
  if (!managerName) return { error: "Please tell us the team manager's name." };
  if (!emailOk(managerEmail)) return { error: "Please check the email address." };
  if (managerPhone.replace(/\D/g, "").length < 6) return { error: "Please add a mobile number." };
  if (body?.termsAccepted !== true) return { error: "Please tick that you understand the deposit is non-refundable." };
  // Honeypot: stored, flagged, answered the same — and never emailed.
  const quarantined = clean(body?.website).length > 0;
  const visaSupport = typeof body?.visaSupport === "boolean" ? body.visaSupport : null;
  return { clubName, managerName, managerEmail, managerPhone, quarantined, visaSupport, departFrom: clean(body?.departFrom, 80) || null, test: /verify-/.test(String(body?.source ?? "")) };
}

/** What stops a team booking: not enough beds, or something just sold out. */
function bookable(input: QuoteInput, r: Quote): string | null {
  if (r.soldOut.length) return `Sorry, ${r.soldOut[0]} is no longer available for your dates. Choose another option.`;
  if (input.pkg !== "entry") {
    if (!input.rooms.length) return `Choose accommodation for your ${input.age} team.`;
    if (r.bedsShort > 0) return `Your ${input.age} rooms sleep ${r.beds}, and your team is ${r.people}. Add another room.`;
    if (!input.travel) return "Tell us how you're getting to Christchurch.";
  }
  return null;
}

async function submitEmails(rows: any[], cat: Catalog, dashboardUrl: string, who: { quarantined: boolean; managerEmail: string; test: boolean }) {
  if (who.quarantined) return;
  if (rateLimited(`submit-mail:${who.managerEmail}`, 4)) return;
  try {
    await sendSubmitEmails(confirmation(rows, cat, { dashboardUrl }), { test: who.test });
  } catch (e) { console.error("[cic-packages] submit emails:", e); }
}

/** The confirmation for one booking token (single team or the group it belongs to). */
export async function getConfirmation(t: string) {
  const b = await bookingByToken(t);
  if (!b) return null;
  const rows = b.group_id ? (await q(`SELECT * FROM cic_pkg_bookings WHERE group_id=$1 ORDER BY age_group`, [b.group_id])).rows : [b];
  const g = b.group_id ? (await q(`SELECT token FROM cic_pkg_groups WHERE id=$1`, [b.group_id])).rows[0] : null;
  const cat = await loadCatalog(b.organization_id);
  return confirmation(rows, cat, { dashboardUrl: g ? `${PUBLIC_BASE}/cic-package-group/${g.token}` : `${PUBLIC_BASE}/cic-package/${b.token}` });
}

// ── 2. the manager's page ────────────────────────────────────────────────────
export async function bookingByToken(t: string) {
  if (!isToken(t)) return null;
  const r = await q(`SELECT * FROM cic_pkg_bookings WHERE token=$1`, [t]);
  return r.rows[0] ?? null;
}

function publicBooking(b: any, m: ReturnType<typeof money>) {
  const age = AGE_GROUPS.find((a) => a.id === b.age_group);
  return {
    clubName: b.club_name, teamName: b.team_name, managerName: b.manager_name,
    packageName: PACKAGES[b.package_id as keyof typeof PACKAGES]?.name ?? b.package_id,
    packagePromise: PACKAGES[b.package_id as keyof typeof PACKAGES]?.promise ?? "",
    origin: ORIGINS.find((o) => o.id === b.origin)?.label ?? b.origin,
    ageGroup: b.age_group, dates: age?.dates ?? "",
    players: b.players, staff: b.staff, adults: b.adults,
    packageId: b.package_id,
    checkin: b.checkin ? String(b.input?.checkin ?? "") : null, checkout: b.checkout ? String(b.input?.checkout ?? "") : null,
    nights: b.checkin ? Math.round((Date.parse(b.input.checkout + "T12:00:00Z") - Date.parse(b.input.checkin + "T12:00:00Z")) / 86_400_000) : 0,
    travel: b.travel, flightsStatus: b.flights_status, legacyFlightsCents: b.legacy_flights_cents,
    depositDueOn: isoDay(b.deposit_due_on),
    depositOverdue: depositOverdue(b), ref: bookingRef(b.id),
    lines: b.lines,
    totalCents: b.total_cents, flightsCents: b.flights_cents, invoiceCents: b.invoice_cents,
    depositCents: b.deposit_cents, perPlayerCents: b.per_player_cents, perAdultCents: b.per_adult_cents,
    playerShareCents: b.player_share_cents,
    expiresAt: b.expires_at, depositPaidAt: b.deposit_paid_at, status: status(b, m.paidTowardCents),
    ...m,
  };
}

export async function getBooking(t: string) {
  const b = await bookingByToken(t);
  if (!b) return null;
  const m = money(b, await paidToward(b.id));
  const players = (await q(
    `SELECT p.id, p.first_name, p.last_name, p.withdrawn_at,
            coalesce((SELECT sum(amount_cents) FROM cic_pkg_payments x WHERE x.player_id=p.id AND x.paid_at IS NOT NULL),0)::int AS paid_cents,
            coalesce((SELECT sum(extras_cents) FROM cic_pkg_payments x WHERE x.player_id=p.id AND x.paid_at IS NOT NULL),0)::int AS extras_cents
       FROM cic_pkg_players p WHERE p.booking_id=$1 ORDER BY p.created_at`, [b.id],
  )).rows.map((p: any) => ({
    name: `${p.first_name} ${p.last_name}`, paidCents: p.paid_cents, extrasCents: p.extras_cents, withdrawn: !!p.withdrawn_at,
  }));
  const payments = (await q(
    `SELECT kind, amount_cents, extras_cents, paid_at FROM cic_pkg_payments WHERE booking_id=$1 AND paid_at IS NOT NULL ORDER BY paid_at`, [b.id],
  )).rows.map((p: any) => ({ kind: p.kind, amountCents: p.amount_cents, extrasCents: p.extras_cents, paidAt: p.paid_at }));
  return {
    ...publicBooking(b, m), roster: players, payments,
    groupUrl: b.group_id ? `${PUBLIC_BASE}/cic-package-group/${(await q(`SELECT token FROM cic_pkg_groups WHERE id=$1`, [b.group_id])).rows[0]?.token}` : null,
    joinUrl: b.deposit_paid_at ? `${PUBLIC_BASE}/cic-join/${b.join_token}` : null,
  };
}

type PayKind = "deposit" | "instalment" | "balance";

/** The manager pays the deposit, the next instalment, or the whole balance. */
export async function startManagerPayment(t: string, kind: PayKind) {
  const b = await bookingByToken(t);
  if (!b) return { error: "not_found" as const };
  const st = status(b);
  if (st === "cancelled") return { error: "This booking was cancelled. Talk to us if that's a surprise." };
  let amount = 0;
  if (kind === "deposit") {
    if (b.deposit_paid_at) return { error: "Your deposit is already paid." };
    // A team booked with others pays its deposit once, together, on the group page.
    if (b.group_id) return { error: "This team's deposit is paid together with your other teams. Use the link in your booking email." };
    if (b.package_id === "legacy" && b.flights_status === "requested") return { error: "Your deposit is due once Legacy Sport has confirmed your flights. We'll let you know." };
    amount = b.deposit_cents;
  } else {
    if (!b.deposit_paid_at) return { error: "Pay the deposit first." };
    const m = money(b, await paidToward(b.id));
    amount = kind === "balance" ? m.outstandingCents : (m.next?.remainingCents ?? 0);
    if (amount <= 0) return { error: "Nothing is owing. Thank you!" };
  }
  if (amount < 50) return { error: "That amount is too small to charge by card." };
  return createPayment({
    booking: b, kind, amountCents: amount, extrasCents: 0, items: [], playerId: null,
    email: b.manager_email, name: b.manager_name, phone: b.manager_phone,
    description: `CIC 2027 — ${b.club_name} ${b.age_group} — ${kind === "deposit" ? "10% deposit" : kind === "balance" ? "balance" : "instalment"}`,
  });
}

export async function createPayment(o: {
  booking: any; kind: PayKind | "player" | "parent"; amountCents: number; extrasCents: number; items: any[];
  playerId: number | null; email: string; name: string; phone?: string; description: string;
  parentId?: number | null; parentCents?: number;
}) {
  const parentId = o.parentId ?? null, parentCents = o.parentCents ?? 0;
  const total = o.amountCents + o.extrasCents + parentCents;
  // Reuse an unpaid attempt for the same thing in the last half hour (a double
  // tap or a reload must not mint a second charge to confirm).
  const itemsJson = JSON.stringify(o.items);
  const prev = await q(
    `SELECT id, stripe_payment_intent_id FROM cic_pkg_payments
      WHERE booking_id=$1 AND kind=$2 AND player_id IS NOT DISTINCT FROM $3 AND amount_cents=$4 AND extras_cents=$5
        AND items=$6::jsonb AND parent_id IS NOT DISTINCT FROM $7 AND parent_cents=$8 AND paid_at IS NULL AND stripe_payment_intent_id IS NOT NULL AND created_at > now() - interval '30 minutes'
      ORDER BY id DESC LIMIT 1`,
    [o.booking.id, o.kind, o.playerId, o.amountCents, o.extrasCents, itemsJson, parentId, parentCents],
  );
  if (prev.rows[0]) {
    const pi = await retrievePaymentIntent(prev.rows[0].stripe_payment_intent_id);
    if (pi.status !== "canceled" && pi.status !== "succeeded" && pi.client_secret) {
      return { clientSecret: pi.client_secret, amountCents: total, paymentId: prev.rows[0].id as number };
    }
  }
  const ins = await q(
    `INSERT INTO cic_pkg_payments (booking_id, player_id, kind, amount_cents, extras_cents, items, parent_id, parent_cents)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8) RETURNING id`,
    [o.booking.id, o.playerId, o.kind, o.amountCents, o.extrasCents, itemsJson, parentId, parentCents],
  );
  const paymentId = ins.rows[0].id as number;
  let customerId: string | undefined;
  try { customerId = (await getOrCreateCustomer({ email: o.email, name: o.name, phone: o.phone })).id; }
  catch (e) { console.error("[cic-packages] customer failed:", e); }
  const pi = await createCardPaymentIntent({
    amountCents: total, currency: "NZD", receiptEmail: o.email, description: o.description,
    metadata: {
      // 🔴 `kind` is what the webhook branches on. Never `registrationId`.
      kind: "cic_package", cicPkgPaymentId: String(paymentId), cicPkgBookingId: String(o.booking.id),
    },
    customerId,
    idempotencyKey: `cic-pkg-payment-${paymentId}`,
  });
  await q(`UPDATE cic_pkg_payments SET stripe_payment_intent_id=$1 WHERE id=$2`, [pi.id, paymentId]);
  return { clientSecret: pi.client_secret, amountCents: total, paymentId };
}

/** Read the truth back from Stripe. */
export async function confirmPayment(paymentId: number, bookingId: number) {
  const r = await q(`SELECT * FROM cic_pkg_payments WHERE id=$1 AND booking_id=$2`, [paymentId, bookingId]);
  const p = r.rows[0];
  if (!p) return { error: "not_found" as const };
  if (p.paid_at) return { paid: true };
  if (!p.stripe_payment_intent_id) return { paid: false };
  const pi = await retrievePaymentIntent(p.stripe_payment_intent_id);
  if (pi.status !== "succeeded") return { paid: false };
  await markPaid(p.id, pi.id);
  return { paid: true };
}

export async function confirmManagerPayment(t: string, paymentId: number) {
  const b = await bookingByToken(t);
  if (!b) return { error: "not_found" as const };
  return confirmPayment(paymentId, b.id);
}

/** The atomic flip. Webhook and confirm both land here; the second is a no-op. */
async function markPaid(paymentId: number, piId: string): Promise<boolean> {
  const r = await q(
    `UPDATE cic_pkg_payments SET paid_at=now() WHERE id=$1 AND stripe_payment_intent_id=$2 AND paid_at IS NULL
     RETURNING booking_id, kind, amount_cents, extras_cents, player_id, items, parent_id, parent_cents`,
    [paymentId, piId],
  );
  const p = r.rows[0];
  if (!p) return false;
  if (p.kind === "deposit") {
    const u = await q(
      `UPDATE cic_pkg_bookings SET deposit_paid_at=now(), updated_at=now() WHERE id=$1 AND deposit_paid_at IS NULL RETURNING *`,
      [p.booking_id],
    );
    if (u.rows[0]) await depositEmails(u.rows[0]).catch((e) => console.error("[cic-packages] deposit email:", e));
  }
  if (p.kind === "parent") await parentPaidEmail(p).catch((e) => console.error("[cic-packages] parent email:", e));
  return true;
}

export async function markPaidByPaymentIntent(pi: any): Promise<boolean> {
  const id = Number(pi?.metadata?.cicPkgPaymentId);
  if (!Number.isInteger(id)) return false;
  return markPaid(id, pi.id);
}

export const nzd = (cents: number) => "$" + (cents / 100).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!));

async function parentPaidEmail(p: any) {
  const r = await q(
    `SELECT pa.*, b.club_name, b.age_group FROM cic_pkg_parents pa JOIN cic_pkg_bookings b ON b.id=pa.booking_id WHERE pa.id=$1`, [p.parent_id]);
  const pa = r.rows[0];
  if (!pa) return;
  await sendEmail({
    to: STAFF_TO, from: FROM,
    subject: `CIC 2027 parents: ${pa.name} paid ${nzd(p.parent_cents + p.extras_cents)} (${pa.club_name} ${pa.age_group})`,
    html: `<p>${esc(pa.name)} · ${pa.adults} adult${pa.adults > 1 ? "s" : ""} travelling with ${esc(pa.club_name)} ${pa.age_group}${pa.player_name ? ` (family of ${esc(pa.player_name)})` : ""}.</p>
      <p>Their trip: ${nzd(pa.total_cents)}. This payment: ${nzd(p.parent_cents)} toward the trip${p.extras_cents ? `, ${nzd(p.extras_cents)} add-ons` : ""}.</p>
      <ul>${(pa.lines ?? []).map((l: any) => `<li>${esc(l.label)}: ${esc(l.detail ?? "")}</li>`).join("")}</ul>
      ${(pa.on_request ?? []).length ? `<p>Asked for, no price yet: ${esc(pa.on_request.join(", "))}.</p>` : ""}
      <p>${esc(pa.email)} · ${esc(pa.phone)}</p><p>ClubOS → CIC → Packages.</p>`,
  });
}

async function depositEmails(b: any) {
  const page = `${PUBLIC_BASE}/cic-package/${b.token}`;
  const pkg = PACKAGES[b.package_id as keyof typeof PACKAGES]?.name ?? b.package_id;
  if (b.quarantined) return;
  await sendEmail({
    to: b.manager_email, from: FROM, replyTo: STAFF_TO,
    subject: `Deposit received: CIC 2027 ${b.age_group} (${pkg})`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
      <p>Kia ora ${esc(b.manager_name.split(" ")[0])},</p>
      <p>Your ${nzd(b.deposit_cents)} deposit is in for ${esc(b.club_name)}'s ${b.age_group} team. Thank you.</p>
      <p>The ${nzd(b.invoice_cents - b.deposit_cents)} balance is due by 30 April 2027, in instalments if you like (${INSTALMENTS.join(", ")}).</p>
      <p>Your dashboard: <a href="${page}">${page}</a></p>
      <p>Christchurch International Cup · booking ${bookingRef(b.id)}</p></div>`,
  });
  await sendEmail({
    to: STAFF_TO, from: FROM,
    subject: `Deposit paid: ${b.club_name} ${b.age_group} (${pkg}) — ${nzd(b.deposit_cents)}`,
    html: `<p>${esc(b.club_name)} · ${b.age_group} · ${pkg} · ${b.players} players, ${b.staff} staff. Invoice ${nzd(b.invoice_cents)}, deposit ${nzd(b.deposit_cents)} paid.</p>
      ${b.visa_support === true ? "<p><b>Needs visa support.</b></p>" : ""}<p>ClubOS → CIC → Packages.</p>`,
  });
}

// ── 3. the players' join link ────────────────────────────────────────────────
export async function bookingByJoin(t: string) {
  if (!isToken(t)) return null;
  const r = await q(`SELECT * FROM cic_pkg_bookings WHERE join_token=$1 AND deposit_paid_at IS NOT NULL AND cancelled_at IS NULL`, [t]);
  return r.rows[0] ?? null;
}

export async function listExtras(orgId = CIC_ORG_ID) {
  const r = await q(
    `SELECT id, category, name, description, partner, price_cents, options FROM cic_pkg_extras
      WHERE organization_id=$1 AND active AND price_cents IS NOT NULL ORDER BY sort, id`, [orgId],
  );
  return r.rows.map((x: any) => ({
    id: x.id, category: x.category, name: x.name, description: x.description, partner: x.partner,
    priceCents: x.price_cents, options: x.options ?? [],
  }));
}

export async function getJoin(t: string) {
  const b = await bookingByJoin(t);
  if (!b) return null;
  const n = (await q(`SELECT count(*)::int AS n FROM cic_pkg_players WHERE booking_id=$1 AND withdrawn_at IS NULL`, [b.id])).rows[0].n;
  // Players the manager has listed who have not registered yet: first name and
  // an initial only, so a family can pick themselves instead of taking a new place.
  const listed = (await q(
    `SELECT id, first_name, last_name, shirt_number FROM cic_pkg_players
      WHERE booking_id=$1 AND withdrawn_at IS NULL AND registered_at IS NULL ORDER BY last_name, first_name`, [b.id],
  )).rows.map((p: any) => ({ id: p.id, label: `${p.first_name} ${String(p.last_name).slice(0, 1)}.${p.shirt_number != null ? ` (#${p.shirt_number})` : ""}` }));
  return {
    listed,
    clubName: b.club_name, teamName: b.team_name, ageGroup: b.age_group,
    dates: AGE_GROUPS.find((a) => a.id === b.age_group)?.dates ?? "",
    packageName: PACKAGES[b.package_id as keyof typeof PACKAGES]?.name ?? b.package_id,
    playerShareCents: b.player_share_cents, spotsLeft: Math.max(0, b.players - n), squad: b.players,
  };
}

/** What a family types about a player; shared by the squad link and a player's own link. */
export function playerDetails(body: any): { error: string } | {
  first: string; last: string; dob: string; guardianName: string; guardianEmail: string; guardianPhone: string; medical: string | null;
} {
  const first = clean(body?.firstName, 80), last = clean(body?.lastName, 80);
  const guardianName = clean(body?.guardianName, 120);
  const guardianEmail = clean(body?.guardianEmail).toLowerCase();
  const guardianPhone = clean(body?.guardianPhone, 40);
  const dob = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.dateOfBirth || "")) ? String(body.dateOfBirth) : null;
  if (!first || !last) return { error: "Please add the player's first and last name." };
  if (!dob) return { error: "Please add the player's date of birth." };
  const y = Number(dob.slice(0, 4));
  if (y < 2005 || y > 2022) return { error: "Please check the date of birth." };
  if (!guardianName) return { error: "Please add a parent or guardian's name." };
  if (!emailOk(guardianEmail)) return { error: "Please check the parent's email address." };
  if (guardianPhone.replace(/\D/g, "").length < 6) return { error: "Please add a parent's mobile number." };
  return { first, last, dob, guardianName, guardianEmail, guardianPhone, medical: clean(body?.medical, 1000) || null };
}

/** The family's way back in. Bounded: one per squad place, and the link that reaches this is a secret. */
export async function playerWelcomeEmail(b: any, p: { token: string; first: string; guardianName: string; guardianEmail: string }) {
  const page = `${PUBLIC_BASE}/cic-player/${p.token}`;
  await sendEmail({
    to: p.guardianEmail, from: FROM, replyTo: STAFF_TO,
    subject: `${p.first} is registered for CIC 2027 (${b.club_name} ${b.age_group})`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
      <p>Kia ora ${esc(p.guardianName.split(" ")[0])},</p>
      <p>${esc(p.first)} is registered with ${esc(b.team_name || b.club_name)} for the Christchurch International Cup 2027.</p>
      <p><b>${esc(p.first)}'s page</b> (keep this link: upload proof of birth, pay your share, add extras):<br><a href="${page}">${page}</a></p>
      <p>Questions? Just reply to this email.</p>
      <p>Christchurch International Cup</p></div>`,
  });
}

export async function registerPlayer(t: string, body: any) {
  const b = await bookingByJoin(t);
  if (!b) return { error: "not_found" as const };
  const d = playerDetails(body);
  if ("error" in d) return d;
  let pt: string;
  const claimId = Number(body?.claimId);
  if (Number.isInteger(claimId) && claimId > 0) {
    // A player the manager listed: the family fills in the same place, once.
    const r = await q(
      `UPDATE cic_pkg_players SET first_name=$1, last_name=$2, date_of_birth=$3, guardian_name=$4, guardian_email=$5, guardian_phone=$6,
              medical=$7, registered_at=now(), updated_at=now()
        WHERE id=$8 AND booking_id=$9 AND registered_at IS NULL AND withdrawn_at IS NULL RETURNING token`,
      [d.first, d.last, d.dob, d.guardianName, d.guardianEmail, d.guardianPhone, d.medical, claimId, b.id],
    );
    if (!r.rows[0]) return { error: "That player is already registered. If that wasn't you, ask your team manager." };
    pt = r.rows[0].token;
  } else {
    pt = token();
    try {
      await q(
        `INSERT INTO cic_pkg_players (booking_id, token, first_name, last_name, date_of_birth, guardian_name, guardian_email, guardian_phone, medical, registered_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())`,
        [b.id, pt, d.first, d.last, d.dob, d.guardianName, d.guardianEmail, d.guardianPhone, d.medical],
      );
    } catch (e: any) {
      if (String(e?.message).includes("cic_pkg_squad_full")) return { error: `All ${b.players} places in this squad are taken. Ask your team manager.` };
      throw e;
    }
  }
  await playerWelcomeEmail(b, { token: pt, first: d.first, guardianName: d.guardianName, guardianEmail: d.guardianEmail })
    .catch((e) => console.error("[cic-packages] player email:", e));
  return { url: `${PUBLIC_BASE}/cic-player/${pt}` };
}

// ── 4. a player's own page ───────────────────────────────────────────────────
export async function playerByToken(t: string) {
  if (!isToken(t)) return null;
  const r = await q(
    `SELECT p.*, b.id AS b_id FROM cic_pkg_players p JOIN cic_pkg_bookings b ON b.id=p.booking_id
      WHERE p.token=$1 AND b.cancelled_at IS NULL AND b.deposit_paid_at IS NOT NULL AND p.withdrawn_at IS NULL`, [t],
  );
  if (!r.rows[0]) return null;
  const b = (await q(`SELECT * FROM cic_pkg_bookings WHERE id=$1`, [r.rows[0].booking_id])).rows[0];
  return { player: r.rows[0], booking: b };
}

export async function playerSharePaid(playerId: number) {
  const r = await q(`SELECT coalesce(sum(amount_cents),0)::int AS s FROM cic_pkg_payments WHERE player_id=$1 AND paid_at IS NOT NULL`, [playerId]);
  return r.rows[0].s as number;
}

export async function getPlayer(t: string) {
  const f = await playerByToken(t);
  if (!f) return null;
  const { player: p, booking: b } = f;
  const sharePaid = await playerSharePaid(p.id);
  const m = money(b, await paidToward(b.id));
  const shareDue = Math.max(0, Math.min(b.player_share_cents - sharePaid, m.outstandingCents));
  const bought = (await q(
    `SELECT items, paid_at FROM cic_pkg_payments WHERE player_id=$1 AND paid_at IS NOT NULL AND extras_cents > 0 ORDER BY paid_at`, [p.id],
  )).rows.flatMap((r: any) => r.items ?? []);
  return {
    firstName: p.first_name, lastName: p.last_name,
    clubName: b.club_name, teamName: b.team_name, ageGroup: b.age_group,
    dates: AGE_GROUPS.find((a) => a.id === b.age_group)?.dates ?? "",
    packageName: PACKAGES[b.package_id as keyof typeof PACKAGES]?.name ?? b.package_id,
    playerShareCents: b.player_share_cents, sharePaidCents: sharePaid, shareDueCents: shareDue,
    teamBalanceCleared: m.outstandingCents === 0,
    extras: await listExtras(b.organization_id), bought,
  };
}

export async function startPlayerPayment(t: string, body: any) {
  const f = await playerByToken(t);
  if (!f) return { error: "not_found" as const };
  const { player: p, booking: b } = f;
  if (!p.registered_at) return { error: "Register first, then you can pay." };
  const sharePaid = await playerSharePaid(p.id);
  const m = money(b, await paidToward(b.id));
  const shareDue = Math.max(0, Math.min(b.player_share_cents - sharePaid, m.outstandingCents));
  const share = body?.payShare === true ? shareDue : 0;

  // Extras are priced HERE from the catalogue. The browser names items, never prices.
  const catalogue = new Map((await listExtras(b.organization_id)).map((x) => [x.id, x]));
  const items: any[] = [];
  let extras = 0;
  for (const raw of Array.isArray(body?.items) ? body.items.slice(0, 30) : []) {
    const x = catalogue.get(Number(raw?.extraId));
    if (!x) continue;
    const qty = Math.min(10, Math.max(1, Math.round(Number(raw?.qty) || 1)));
    const option = x.options.length ? (x.options.includes(String(raw?.option)) ? String(raw.option) : null) : null;
    if (x.options.length && !option) return { error: `Please choose a size for ${x.name}.` };
    items.push({ extraId: x.id, name: x.name, option, qty, priceCents: x.priceCents });
    extras += x.priceCents * qty;
  }
  if (share + extras <= 0) return { error: "Choose what to pay for first." };
  if (share + extras < 50) return { error: "That amount is too small to charge by card." };
  return createPayment({
    booking: b, kind: "player", amountCents: share, extrasCents: extras, items, playerId: p.id,
    email: p.guardian_email, name: p.guardian_name, phone: p.guardian_phone,
    description: `CIC 2027 — ${b.club_name} ${b.age_group} — ${p.first_name} ${p.last_name}${extras ? " (incl. extras)" : ""}`,
  });
}

export async function confirmPlayerPayment(t: string, paymentId: number) {
  const f = await playerByToken(t);
  if (!f) return { error: "not_found" as const };
  return confirmPayment(paymentId, f.booking.id);
}

// ── 5. staff ─────────────────────────────────────────────────────────────────
export async function adminList(orgId: number) {
  const r = await q(
    `SELECT b.*,
       coalesce((SELECT sum(amount_cents) FROM cic_pkg_payments x WHERE x.booking_id=b.id AND x.paid_at IS NOT NULL),0)::int AS paid_toward,
       coalesce((SELECT sum(extras_cents) FROM cic_pkg_payments x WHERE x.booking_id=b.id AND x.paid_at IS NOT NULL),0)::int AS extras_paid,
       (SELECT count(*) FROM cic_pkg_players p WHERE p.booking_id=b.id AND p.withdrawn_at IS NULL)::int AS registered
     FROM cic_pkg_bookings b WHERE b.organization_id=$1 ORDER BY b.created_at DESC`, [orgId],
  );
  return r.rows.map((b: any) => {
    const m = money(b, b.paid_toward);
    return {
      id: b.id, clubName: b.club_name, teamName: b.team_name, ageGroup: b.age_group,
      packageName: PACKAGES[b.package_id as keyof typeof PACKAGES]?.name ?? b.package_id, origin: b.origin,
      managerName: b.manager_name, managerEmail: b.manager_email, managerPhone: b.manager_phone,
      players: b.players, staff: b.staff, adults: b.adults, registered: b.registered,
      totalCents: b.total_cents, invoiceCents: b.invoice_cents, depositCents: b.deposit_cents,
      paidTowardCents: b.paid_toward, extrasPaidCents: b.extras_paid, outstandingCents: m.outstandingCents,
      overpaidCents: Math.max(0, b.paid_toward - b.invoice_cents),
      status: status(b, b.paid_toward), quarantined: b.quarantined, createdAt: b.created_at, expiresAt: b.expires_at,
      ref: bookingRef(b.id), packageId: b.package_id, travel: b.travel, departFrom: b.depart_from,
      checkin: b.input?.checkin ?? null, checkout: b.input?.checkout ?? null,
      flightsStatus: b.flights_status, legacyFlightsCents: b.legacy_flights_cents,
      depositDueOn: isoDay(b.deposit_due_on),
      depositOverdue: depositOverdue(b),
      depositPaidAt: b.deposit_paid_at, staffNotes: b.staff_notes, groupId: b.group_id ?? null, visaSupport: b.visa_support ?? null,
      teamUrl: `${PUBLIC_BASE}/cic-package/${b.token}`,
      joinUrl: b.deposit_paid_at ? `${PUBLIC_BASE}/cic-join/${b.join_token}` : null,
    };
  });
}

export async function adminDetail(orgId: number, id: number) {
  const b = (await q(`SELECT * FROM cic_pkg_bookings WHERE id=$1 AND organization_id=$2`, [id, orgId])).rows[0];
  if (!b) return null;
  const players = (await q(
    `SELECT p.id, p.first_name, p.last_name, p.date_of_birth::text AS dob, p.guardian_name, p.guardian_email, p.guardian_phone,
            p.medical, p.shirt_size, p.withdrawn_at, p.created_at
       FROM cic_pkg_players p WHERE p.booking_id=$1 ORDER BY p.created_at`, [b.id],
  )).rows;
  const payments = (await q(
    `SELECT id, kind, player_id, amount_cents, extras_cents, items, paid_at, created_at, stripe_payment_intent_id
       FROM cic_pkg_payments WHERE booking_id=$1 AND paid_at IS NOT NULL ORDER BY paid_at`, [b.id],
  )).rows;
  return { booking: { ...b, lines: b.lines }, players, payments, money: money(b, await paidToward(b.id)) };
}

export async function adminExtrasOrders(orgId: number) {
  const r = await q(
    `SELECT x.paid_at, x.items, b.club_name, b.age_group, p.first_name, p.last_name, p.guardian_email, p.guardian_phone
       FROM cic_pkg_payments x JOIN cic_pkg_bookings b ON b.id=x.booking_id
       LEFT JOIN cic_pkg_players pl ON pl.id=x.player_id LEFT JOIN cic_pkg_parents pa ON pa.id=x.parent_id
       CROSS JOIN LATERAL (SELECT coalesce(pl.first_name, pa.name) AS first_name, coalesce(pl.last_name, CASE WHEN pa.id IS NOT NULL THEN '(parent)' END) AS last_name,
                                  coalesce(pl.guardian_email, pa.email) AS guardian_email, coalesce(pl.guardian_phone, pa.phone) AS guardian_phone) p
      WHERE b.organization_id=$1 AND x.paid_at IS NOT NULL AND x.extras_cents > 0 ORDER BY x.paid_at DESC`, [orgId],
  );
  return r.rows.flatMap((row: any) => (row.items ?? []).map((it: any) => ({
    paidAt: row.paid_at, club: row.club_name, ageGroup: row.age_group,
    player: `${row.first_name} ${row.last_name}`, guardianEmail: row.guardian_email, guardianPhone: row.guardian_phone,
    item: it.name, option: it.option, qty: it.qty, priceCents: it.priceCents,
  })));
}

export async function adminExtras(orgId: number) {
  return (await q(`SELECT * FROM cic_pkg_extras WHERE organization_id=$1 ORDER BY sort, id`, [orgId])).rows;
}

export async function adminSaveExtra(orgId: number, body: any, id?: number) {
  const category = ["merch", "meal", "experience", "promo"].includes(body?.category) ? body.category : null;
  const name = clean(body?.name, 120);
  if (!category || !name) return { error: "Category and name are required." };
  const priceCents = body?.priceCents === null || body?.priceCents === "" || body?.priceCents === undefined
    ? null : Math.round(Number(body.priceCents));
  if (priceCents !== null && (!Number.isFinite(priceCents) || priceCents <= 0)) return { error: "Price must be above $0, or blank for 'not on sale'." };
  const options = Array.isArray(body?.options) ? body.options.map((o: any) => clean(o, 30)).filter(Boolean).slice(0, 20) : [];
  const vals = [category, name, clean(body?.description, 400) || null, clean(body?.partner, 120) || null, priceCents, options,
    clean(body?.sourceNote, 300) || null, body?.active !== false, Math.round(Number(body?.sort) || 0)];
  if (id) {
    const r = await q(
      `UPDATE cic_pkg_extras SET category=$1,name=$2,description=$3,partner=$4,price_cents=$5,options=$6,source_note=$7,active=$8,sort=$9,updated_at=now()
        WHERE id=$10 AND organization_id=$11 RETURNING id`, [...vals, id, orgId]);
    return r.rows[0] ? { ok: true } : { error: "not_found" };
  }
  await q(
    `INSERT INTO cic_pkg_extras (category,name,description,partner,price_cents,options,source_note,active,sort,organization_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [...vals, orgId]);
  return { ok: true };
}

export async function adminUpdateBooking(orgId: number, id: number, body: any) {
  if (body?.cancel === true) {
    // Cancelling frees the team's rooms and vehicles (and any parents' holds) for the next team.
    const r = await q(`UPDATE cic_pkg_bookings SET cancelled_at=now(), cancelled_reason=$1, updated_at=now() WHERE id=$2 AND organization_id=$3 AND cancelled_at IS NULL RETURNING id`,
      [clean(body.reason, 300) || null, id, orgId]);
    if (r.rows[0]) await q(`UPDATE cic_pkg_holds SET released_at=now() WHERE booking_id=$1 AND released_at IS NULL`, [id]);
  }
  if (body?.flights) {
    // Legacy Sport has priced the flights: they join the invoice and the deposit date is set.
    const b = (await q(`SELECT * FROM cic_pkg_bookings WHERE id=$1 AND organization_id=$2`, [id, orgId])).rows[0];
    if (!b) return { error: "not_found" as const };
    if (b.deposit_paid_at) return { error: "The deposit is already paid, so the invoice can't change here. Talk to Daniel." };
    const flights = Math.round(Number(body.flights.amount) * 100);
    const due = String(body.flights.depositDueOn ?? "");
    if (!Number.isFinite(flights) || flights < 0) return { error: "Check the flights amount." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return { error: "Choose the deposit due date." };
    const items = b.invoice_cents - b.legacy_flights_cents;
    const invoice = items + flights;
    const perPlayer = Math.max(1, Math.round(invoice / b.players));
    await q(`UPDATE cic_pkg_bookings SET legacy_flights_cents=$1, invoice_cents=$2, total_cents=$2, deposit_cents=round($2::numeric/10),
               per_player_cents=$3, player_share_cents=$4, flights_status='confirmed', deposit_due_on=$5, updated_at=now() WHERE id=$6`,
      [flights, invoice, perPlayer, Math.round(perPlayer * (1 - DEPOSIT_RATE)), due, id]);
    if (b.group_id) {
      await q(`UPDATE cic_pkg_groups g SET deposit_cents=(SELECT sum(deposit_cents) FROM cic_pkg_bookings WHERE group_id=g.id),
                 deposit_due_on=(SELECT min(deposit_due_on) FROM cic_pkg_bookings WHERE group_id=g.id) WHERE g.id=$1`, [b.group_id]);
    }
  }
  if (typeof body?.depositDueOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.depositDueOn)) {
    await q(`UPDATE cic_pkg_bookings SET deposit_due_on=$1, updated_at=now() WHERE id=$2 AND organization_id=$3`, [body.depositDueOn, id, orgId]);
  }
  if (typeof body?.staffNotes === "string") {
    await q(`UPDATE cic_pkg_bookings SET staff_notes=$1, updated_at=now() WHERE id=$2 AND organization_id=$3`, [body.staffNotes.slice(0, 4000), id, orgId]);
  }
  return { ok: true };
}

// ── 6. several age groups, one booking, one deposit ──────────────────────────
// Daniel, 26 Nov 2026. A club picks U12 + U14 (say) on the page; each team is an
// ordinary booking (own quote, own players' link, own balance and instalments),
// tied to a cic_pkg_groups row that carries the manager and ONE deposit. A team
// that belongs to a group never takes a deposit on its own page.
const MAX_TEAMS = AGE_GROUPS.length;

export async function createGroupBooking(body: any): Promise<{ error?: string; url?: string }> {
  const raws = Array.isArray(body?.inputs) ? body.inputs.slice(0, MAX_TEAMS + 1) : [];
  if (raws.length < 2) return { error: "Pick at least two age groups to book them together." };
  if (raws.length > MAX_TEAMS) return { error: "That's more teams than there are age groups." };
  const cat = await loadCatalog(CIC_ORG_ID);
  const inputs: QuoteInput[] = [];
  for (const r of raws) {
    const i = cleanInput(r, cat);
    if (!i) return { error: "Something in your trip didn't come through. Go back a step and try again." };
    inputs.push(i);
  }
  if (new Set(inputs.map((i) => i.age)).size !== inputs.length) return { error: "Each age group can only be booked once here." };
  if (new Set(inputs.map((i) => i.pkg)).size !== 1) return { error: "All your teams need the same package." };
  const who = managerDetails(body);
  if ("error" in who) return who;
  // Each team is priced seeing the teams before it: rooms taken, dinner delivery shared.
  const quotes = quoteAll(inputs, cat);
  for (let k = 0; k < inputs.length; k++) {
    const problem = bookable(inputs[k], quotes[k]);
    if (problem) return { error: problem };
  }
  const priced = inputs.map((input, k) => ({ input, m: priceBooking(input, cat, quotes[k]), r: quotes[k] }));
  if (priced.some((p) => p.m.invoiceCents <= 0)) return { error: "One of those teams comes to nothing we can take a deposit on." };
  const depositCents = priced.reduce((s, p) => s + p.m.depositCents, 0);
  if (depositCents < 50) return { error: "That trip comes to nothing we can take a deposit on." };
  const dues = inputs.map((i) => depositDueFor(i));
  const groupDue = dues.every((d) => d) ? dues.sort()[0] : null;

  const gt = token();
  const db = await pool.connect();
  const rows: any[] = [];
  try {
    await db.query("BEGIN");
    const g = await db.query(
      `INSERT INTO cic_pkg_groups (organization_id, token, club_name, manager_name, manager_email, manager_phone, deposit_cents, expires_at, deposit_due_on)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now(), $8) RETURNING id`,
      [CIC_ORG_ID, gt, who.clubName, who.managerName, who.managerEmail, who.managerPhone, depositCents, groupDue],
    );
    const groupId = g.rows[0].id;
    for (const { input, m, r } of priced) {
      const row = (await db.query(
        `INSERT INTO cic_pkg_bookings
          (organization_id, token, join_token, club_name, team_name, manager_name, manager_email, manager_phone,
           origin, package_id, age_group, players, staff, adults, input, lines, prices_checked_at,
           total_cents, flights_cents, invoice_cents, deposit_cents, per_player_cents, player_share_cents, per_adult_cents,
           terms_accepted_at, expires_at, source, quarantined, group_id, visa_support, parents_token,
           checkin, checkout, travel, flights_status, deposit_due_on, margin_pct, depart_from)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,$14,$15,$16,$17,0,$18,$19,$20,$21,0,now(),now(),$22,$23,$24,$25,$26,
                 $27,$28,$29,$30,$31,$32,$33) RETURNING *`,
        [CIC_ORG_ID, token(), token(), who.clubName, `${who.clubName} ${input.age}`, who.managerName, who.managerEmail, who.managerPhone,
         input.origin, input.pkg, input.age, input.players, input.staff,
         JSON.stringify(input), JSON.stringify(m.quote.lines), cat.checkedAt,
         m.totalCents, m.invoiceCents, m.depositCents, m.perPlayerCents, m.playerShareCents,
         clean(body.source, 500) || null, who.quarantined, groupId, input.origin === "overseas" ? who.visaSupport : null, token(),
         input.pkg === "entry" ? null : input.checkin, input.pkg === "entry" ? null : input.checkout, input.travel,
         r.flightsByLegacy ? "requested" : "none", depositDueFor(input), cat.margins[input.pkg] ?? 0, who.departFrom],
      )).rows[0];
      await insertHolds(db, row.id, input);
      rows.push(row);
    }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    const msg = await soldOutMessage(e);
    if (msg) return { error: msg };
    throw e;
  } finally {
    db.release();
  }
  await submitEmails(rows, cat, `${PUBLIC_BASE}/cic-package-group/${gt}`, who);
  return { url: `${PUBLIC_BASE}/cic-package-group/${gt}?welcome=1` };
}

async function groupByToken(t: string) {
  if (!isToken(t)) return null;
  const r = await q(`SELECT * FROM cic_pkg_groups WHERE token=$1`, [t]);
  return r.rows[0] ?? null;
}
async function groupTeams(groupId: number) {
  return (await q(`SELECT * FROM cic_pkg_bookings WHERE group_id=$1 ORDER BY age_group`, [groupId])).rows;
}
function groupStatus(g: any, teams: any[]): "submitted" | "booked" | "cancelled" {
  if (g.deposit_paid_at) return "booked";
  if (teams.some((b) => b.cancelled_at)) return "cancelled";
  return "submitted";
}

export function isoDay(d: any): string | null {
  if (!d) return null;
  if (d instanceof Date) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return String(d).slice(0, 10);
}

export async function getGroup(t: string) {
  const g = await groupByToken(t);
  if (!g) return null;
  const teams = await groupTeams(g.id);
  const out = [];
  for (const b of teams) {
    const m = money(b, await paidToward(b.id));
    out.push({
      ...publicBooking(b, m), token: b.token,
      teamUrl: `${PUBLIC_BASE}/cic-package/${b.token}`,
      joinUrl: b.deposit_paid_at ? `${PUBLIC_BASE}/cic-join/${b.join_token}` : null,
    });
  }
  return {
    clubName: g.club_name, managerName: g.manager_name,
    depositCents: g.deposit_cents, expiresAt: g.expires_at, depositPaidAt: g.deposit_paid_at,
    depositDueOn: isoDay(g.deposit_due_on),
    ref: teams[0] ? bookingRef(teams[0].id) : null,
    depositOverdue: !g.deposit_paid_at && !!g.deposit_due_on && (isoDay(g.deposit_due_on) as string) < nzToday(),
    flightsPending: teams.some((b) => b.package_id === "legacy" && b.flights_status === "requested"),
    packageId: teams[0]?.package_id,
    status: groupStatus(g, teams),
    totalCents: teams.reduce((s, b) => s + b.total_cents, 0),
    flightsCents: teams.reduce((s, b) => s + b.flights_cents, 0),
    invoiceCents: teams.reduce((s, b) => s + b.invoice_cents, 0),
    teams: out,
  };
}

/** The one deposit for every team in the group. */
export async function startGroupDeposit(t: string) {
  const g = await groupByToken(t);
  if (!g) return { error: "not_found" as const };
  const teams = await groupTeams(g.id);
  const st = groupStatus(g, teams);
  if (st === "booked") return { error: "Your deposit is already paid." };
  if (st === "cancelled") return { error: "One of these teams was cancelled. Email info@cicyouth.com and we'll sort it." };
  if (teams.some((b) => b.package_id === "legacy" && b.flights_status === "requested")) return { error: "Your deposit is due once Legacy Sport has confirmed your flights. We'll let you know." };
  if (teams.some((b) => b.deposit_paid_at)) return { error: "One of these teams already has a deposit. Email info@cicyouth.com and we'll sort it." };
  const amount = teams.reduce((s, b) => s + b.deposit_cents, 0);
  if (amount !== g.deposit_cents) throw new Error(`group ${g.id}: deposit ${g.deposit_cents} ≠ teams ${amount}`);

  // A double tap or reload in the last half hour reuses the same charge.
  const prev = await q(
    `SELECT id, stripe_payment_intent_id FROM cic_pkg_group_payments
      WHERE group_id=$1 AND paid_at IS NULL AND stripe_payment_intent_id IS NOT NULL AND created_at > now() - interval '30 minutes'
      ORDER BY id DESC LIMIT 1`, [g.id],
  );
  if (prev.rows[0]) {
    const pi = await retrievePaymentIntent(prev.rows[0].stripe_payment_intent_id);
    if (pi.status !== "canceled" && pi.status !== "succeeded" && pi.client_secret) {
      return { clientSecret: pi.client_secret, amountCents: amount, paymentId: prev.rows[0].id as number };
    }
  }
  // The group charge and a deposit row on every team, written together, so the
  // database's own checks (10% each, inside the hold) run before any card is asked.
  const db = await pool.connect();
  let gpId: number;
  try {
    await db.query("BEGIN");
    gpId = (await db.query(
      `INSERT INTO cic_pkg_group_payments (group_id, amount_cents) VALUES ($1,$2) RETURNING id`, [g.id, amount],
    )).rows[0].id;
    for (const b of teams) {
      await db.query(
        `INSERT INTO cic_pkg_payments (booking_id, kind, amount_cents, group_payment_id) VALUES ($1,'deposit',$2,$3)`,
        [b.id, b.deposit_cents, gpId],
      );
    }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
  let customerId: string | undefined;
  try { customerId = (await getOrCreateCustomer({ email: g.manager_email, name: g.manager_name, phone: g.manager_phone })).id; }
  catch (e) { console.error("[cic-packages] customer failed:", e); }
  const pi = await createCardPaymentIntent({
    amountCents: amount, currency: "NZD", receiptEmail: g.manager_email,
    description: `CIC 2027 — ${g.club_name} ${teams.map((b) => b.age_group).join(" + ")} — 10% deposit`,
    metadata: {
      // 🔴 `kind` is what the webhook branches on. Never `registrationId`.
      kind: "cic_package_group", cicPkgGroupPaymentId: String(gpId), cicPkgGroupId: String(g.id),
    },
    customerId,
    idempotencyKey: `cic-pkg-group-payment-${gpId}`,
  });
  await q(`UPDATE cic_pkg_group_payments SET stripe_payment_intent_id=$1 WHERE id=$2`, [pi.id, gpId]);
  return { clientSecret: pi.client_secret, amountCents: amount, paymentId: gpId };
}

export async function confirmGroupPayment(t: string, paymentId: number) {
  const g = await groupByToken(t);
  if (!g) return { error: "not_found" as const };
  const p = (await q(`SELECT * FROM cic_pkg_group_payments WHERE id=$1 AND group_id=$2`, [paymentId, g.id])).rows[0];
  if (!p) return { error: "not_found" as const };
  if (p.paid_at) return { paid: true };
  if (!p.stripe_payment_intent_id) return { paid: false };
  const pi = await retrievePaymentIntent(p.stripe_payment_intent_id);
  if (pi.status !== "succeeded") return { paid: false };
  await markGroupPaid(p.id, pi.id);
  return { paid: true };
}

/** The atomic flip for a group: the charge, every team's deposit row, every team. */
async function markGroupPaid(gpId: number, piId: string): Promise<boolean> {
  const db = await pool.connect();
  let groupId: number | null = null;
  try {
    await db.query("BEGIN");
    const r = await db.query(
      `UPDATE cic_pkg_group_payments SET paid_at=now() WHERE id=$1 AND stripe_payment_intent_id=$2 AND paid_at IS NULL RETURNING group_id`,
      [gpId, piId],
    );
    if (!r.rows[0]) { await db.query("ROLLBACK"); return false; }
    groupId = r.rows[0].group_id;
    await db.query(`UPDATE cic_pkg_payments SET paid_at=now() WHERE group_payment_id=$1 AND paid_at IS NULL`, [gpId]);
    await db.query(`UPDATE cic_pkg_bookings SET deposit_paid_at=now(), updated_at=now() WHERE group_id=$1 AND deposit_paid_at IS NULL`, [groupId]);
    await db.query(`UPDATE cic_pkg_groups SET deposit_paid_at=now() WHERE id=$1 AND deposit_paid_at IS NULL`, [groupId]);
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
  const g = (await q(`SELECT * FROM cic_pkg_groups WHERE id=$1`, [groupId])).rows[0];
  await groupDepositEmails(g, await groupTeams(g.id)).catch((e) => console.error("[cic-packages] group deposit email:", e));
  return true;
}

export async function markGroupPaidByPaymentIntent(pi: any): Promise<boolean> {
  const id = Number(pi?.metadata?.cicPkgGroupPaymentId);
  if (!Number.isInteger(id)) return false;
  return markGroupPaid(id, pi.id);
}

async function groupDepositEmails(g: any, teams: any[]) {
  const page = `${PUBLIC_BASE}/cic-package-group/${g.token}`;
  const ages = teams.map((b) => b.age_group).join(" + ");
  if (teams.some((b) => b.quarantined)) return;
  await sendEmail({
    to: g.manager_email, from: FROM, replyTo: STAFF_TO,
    subject: `Deposit received: CIC 2027 ${ages}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
      <p>Kia ora ${esc(g.manager_name.split(" ")[0])},</p>
      <p>Your ${nzd(g.deposit_cents)} deposit is in for ${esc(g.club_name)}'s ${teams.length} teams (${ages}). Thank you.</p>
      <p>Each team's balance is due by 30 April 2027, in instalments if you like (${INSTALMENTS.join(", ")}).</p>
      <p>Your dashboard: <a href="${page}">${page}</a></p>
      <p>Christchurch International Cup</p></div>`,
  });
  await sendEmail({
    to: STAFF_TO, from: FROM,
    subject: `Deposit paid: ${g.club_name} ${ages} — ${nzd(g.deposit_cents)}`,
    html: `<p>${esc(g.club_name)} · ${teams.map((b) => `${b.age_group} (${b.players} players, invoice ${nzd(b.invoice_cents)})`).join(" · ")}. Deposit ${nzd(g.deposit_cents)} paid in one payment.</p><p>ClubOS → CIC → Packages.</p>`,
  });
}
