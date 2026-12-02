/**
 * CIC 2027 packages — the team manager's dashboard and what hangs off it
 * (Daniel, 2 Dec 2026): the squad list and team officials, proof of birth,
 * the add-on catalogue a player is led through, and the parents' link.
 *
 * The money rules stay in server/cic-packages.ts. This file adds people and
 * paperwork around them:
 *   * the manager's token is still the whole authentication for a team
 *   * the squad, parents' and players' links work only once the deposit is paid
 *   * proof of birth is a child's identity document: stored privately, never
 *     handed back through a family or manager link, opened by staff only, and
 *     every open is written down (cic_pkg_doc_views)
 *   * a parent's trip is priced by the SAME engine as the team's (an adult's
 *     share, `perAdult`), is their own money and never reduces the team balance
 *   * an add-on with no price is never sold; a family can ask to be told
 */
import sharp from "sharp";
import { pool } from "./db";
import { sendEmail } from "./email";
import { driveStorage } from "./drive-storage";
import * as pk from "./cic-packages";
import {
  quote, AGE_GROUPS, PACKAGES, ADD_ONS, RATES, CITIES, BASE_NIGHTS, TOURNAMENT_DAYS, DEPOSIT_RATE,
  accommodationIn, breakfastIn, fareIn, type QuoteInput, type TripPrices,
} from "@shared/cic-packages-core";

const q = pk.q;
const { clean, emailOk, nzd, esc, PUBLIC_BASE } = pk;
const TOURNAMENT_YEAR = 2027;
export const OFFICIAL_ROLES = ["Head coach", "Assistant coach", "Team manager", "Physio / medic", "Other"];
// Meals and attractions in the catalogue are priced for a child; a parent buys those through their trip instead.
const PARENT_CATS = ["promo", "merch", "video", "photo", "design"];
const DOC_LABEL: Record<string, string> = { birth_certificate: "Birth certificate", passport: "Passport" };

const dates = (age: string) => AGE_GROUPS.find((a) => a.id === age)?.dates ?? "";
const pkgName = (id: string) => PACKAGES[id as keyof typeof PACKAGES]?.name ?? id;
/** U12 in 2027 = born 2015 or later. Older is a flag for a human, never a block. */
function overAge(ageGroup: string, dob: string | null): boolean {
  const n = Number(String(ageGroup).replace(/\D/g, ""));
  if (!dob || !n) return false;
  return Number(dob.slice(0, 4)) < TOURNAMENT_YEAR - n;
}
const open = (b: any) => !b.cancelled_at && (b.deposit_paid_at || new Date(b.expires_at).getTime() >= Date.now());

// ── the manager's dashboard ──────────────────────────────────────────────────
async function squadRows(bookingId: number) {
  return (await q(
    `SELECT p.id, p.token, p.first_name, p.last_name, p.shirt_number, p.date_of_birth::text AS dob, p.registered_at,
            p.guardian_name, p.guardian_email, p.guardian_phone, p.medical, p.withdrawn_at,
            d.status AS doc_status, d.doc_type, d.review_note,
            coalesce((SELECT sum(amount_cents) FROM cic_pkg_payments x WHERE x.player_id=p.id AND x.paid_at IS NOT NULL),0)::int AS paid_cents,
            coalesce((SELECT sum(extras_cents) FROM cic_pkg_payments x WHERE x.player_id=p.id AND x.paid_at IS NOT NULL),0)::int AS extras_cents
       FROM cic_pkg_players p
       LEFT JOIN cic_pkg_player_docs d ON d.player_id=p.id AND d.replaced_at IS NULL
      WHERE p.booking_id=$1 AND p.withdrawn_at IS NULL
      ORDER BY p.shirt_number NULLS LAST, p.last_name, p.first_name`, [bookingId],
  )).rows;
}

export async function getDashboard(t: string) {
  const base = await pk.getBooking(t);
  if (!base) return null;
  const b = await pk.bookingByToken(t);
  const paid = !!b.deposit_paid_at;
  const squad = (await squadRows(b.id)).map((p: any) => ({
    id: p.id, firstName: p.first_name, lastName: p.last_name, shirtNumber: p.shirt_number,
    registered: !!p.registered_at, dateOfBirth: p.dob, overAge: overAge(b.age_group, p.dob),
    guardianName: p.guardian_name, guardianEmail: p.guardian_email, guardianPhone: p.guardian_phone, medical: p.medical,
    proof: p.doc_status ?? "none", proofType: p.doc_type ? DOC_LABEL[p.doc_type] : null,
    paidCents: p.paid_cents, extrasCents: p.extras_cents,
    // A player's own link exists only once the place is confirmed.
    link: paid ? `${PUBLIC_BASE}/cic-player/${p.token}` : null,
  }));
  const officials = (await q(
    `SELECT id, name, role, email, phone FROM cic_pkg_officials WHERE booking_id=$1 AND removed_at IS NULL ORDER BY id`, [b.id],
  )).rows;
  const parents = (await q(
    `SELECT pa.id, pa.name, pa.player_name, pa.adults, pa.total_cents, pa.created_at,
            coalesce((SELECT sum(parent_cents) FROM cic_pkg_payments x WHERE x.parent_id=pa.id AND x.paid_at IS NOT NULL),0)::int AS paid_cents
       FROM cic_pkg_parents pa WHERE pa.booking_id=$1 AND pa.withdrawn_at IS NULL ORDER BY pa.created_at`, [b.id],
  )).rows.map((p: any) => ({ name: p.name, playerName: p.player_name, adults: p.adults, totalCents: p.total_cents, paidCents: p.paid_cents }));
  return {
    ...base, squad, officials, parents, roles: OFFICIAL_ROLES,
    canEdit: open(b),
    parentsUrl: paid ? `${PUBLIC_BASE}/cic-parents/${b.parents_token}` : null,
    dashboardUrl: `${PUBLIC_BASE}/cic-package/${b.token}`,
    counts: {
      listed: squad.length, registered: squad.filter((p) => p.registered).length,
      proof: squad.filter((p) => p.proof === "uploaded" || p.proof === "verified").length,
      sharePaid: squad.filter((p) => p.registered && p.paidCents >= b.player_share_cents).length,
    },
  };
}

async function editable(t: string) {
  const b = await pk.bookingByToken(t);
  if (!b) return { error: "not_found" as const };
  if (!open(b)) return { error: "This booking is closed. Email info@cicyouth.com if you need to change it." };
  return { b };
}
const shirtNo = (v: any): number | null | "bad" => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 99 ? n : "bad";
};
async function numberTaken(bookingId: number, n: number, exceptId = 0) {
  const r = await q(`SELECT 1 FROM cic_pkg_players WHERE booking_id=$1 AND shirt_number=$2 AND withdrawn_at IS NULL AND id<>$3`, [bookingId, n, exceptId]);
  return r.rows.length > 0;
}

/** The manager lists a player. The family fills in the rest on the squad link. */
export async function addSquadPlayer(t: string, body: any) {
  const e = await editable(t);
  if ("error" in e) return e;
  const b = e.b;
  const first = clean(body?.firstName, 80), last = clean(body?.lastName, 80);
  if (!first || !last) return { error: "Add the player's first and last name." };
  const num = shirtNo(body?.shirtNumber);
  if (num === "bad") return { error: "Shirt numbers are 0 to 99." };
  if (num !== null && await numberTaken(b.id, num)) return { error: `Number ${num} is already taken in this squad.` };
  try {
    await q(
      `INSERT INTO cic_pkg_players (booking_id, token, first_name, last_name, shirt_number, listed_by_manager) VALUES ($1,$2,$3,$4,$5,true)`,
      [b.id, pk.token(), first, last, num],
    );
  } catch (err: any) {
    if (String(err?.message).includes("cic_pkg_squad_full")) {
      return { error: `Your booking is priced for ${b.players} players and the list is full. Email info@cicyouth.com to add more.` };
    }
    throw err;
  }
  return { ok: true };
}

export async function updateSquadPlayer(t: string, id: number, body: any) {
  const e = await editable(t);
  if ("error" in e) return e;
  const p = (await q(`SELECT * FROM cic_pkg_players WHERE id=$1 AND booking_id=$2 AND withdrawn_at IS NULL`, [id, e.b.id])).rows[0];
  if (!p) return { error: "not_found" as const };
  const num = shirtNo(body?.shirtNumber);
  if (num === "bad") return { error: "Shirt numbers are 0 to 99." };
  if (num !== null && await numberTaken(e.b.id, num, id)) return { error: `Number ${num} is already taken in this squad.` };
  // Once a family has registered, the name is theirs to spell.
  const first = p.registered_at ? p.first_name : (clean(body?.firstName, 80) || p.first_name);
  const last = p.registered_at ? p.last_name : (clean(body?.lastName, 80) || p.last_name);
  await q(`UPDATE cic_pkg_players SET first_name=$1, last_name=$2, shirt_number=$3, updated_at=now() WHERE id=$4`, [first, last, num, id]);
  return { ok: true };
}

export async function removeSquadPlayer(t: string, id: number) {
  const e = await editable(t);
  if ("error" in e) return e;
  const p = (await q(
    `SELECT p.*, coalesce((SELECT sum(amount_cents + extras_cents) FROM cic_pkg_payments x WHERE x.player_id=p.id AND x.paid_at IS NOT NULL),0)::int AS paid
       FROM cic_pkg_players p WHERE p.id=$1 AND p.booking_id=$2 AND p.withdrawn_at IS NULL`, [id, e.b.id])).rows[0];
  if (!p) return { error: "not_found" as const };
  if (p.paid > 0) return { error: `${p.first_name} has paid ${nzd(p.paid)}. Email info@cicyouth.com and we'll sort the refund before removing them.` };
  if (!p.registered_at) {
    await q(`DELETE FROM cic_pkg_players WHERE id=$1 AND registered_at IS NULL`, [id]);
  } else {
    // Registered: kept on record, off the squad. Their place opens up again.
    await q(`UPDATE cic_pkg_players SET withdrawn_at=now(), updated_at=now() WHERE id=$1`, [id]);
  }
  return { ok: true };
}

export async function addOfficial(t: string, body: any) {
  const e = await editable(t);
  if ("error" in e) return e;
  const name = clean(body?.name, 120);
  const role = OFFICIAL_ROLES.includes(body?.role) ? body.role : null;
  const email = clean(body?.email).toLowerCase(), phone = clean(body?.phone, 40);
  if (!name) return { error: "Add their name." };
  if (!role) return { error: "Choose their role." };
  if (email && !emailOk(email)) return { error: "Please check the email address." };
  const n = (await q(`SELECT count(*)::int AS n FROM cic_pkg_officials WHERE booking_id=$1 AND removed_at IS NULL`, [e.b.id])).rows[0].n;
  if (n >= 20) return { error: "That's the most officials one team can list. Email info@cicyouth.com if you need more." };
  await q(`INSERT INTO cic_pkg_officials (booking_id, name, role, email, phone) VALUES ($1,$2,$3,$4,$5)`, [e.b.id, name, role, email || null, phone || null]);
  return { ok: true };
}

export async function removeOfficial(t: string, id: number) {
  const e = await editable(t);
  if ("error" in e) return e;
  const r = await q(`UPDATE cic_pkg_officials SET removed_at=now() WHERE id=$1 AND booking_id=$2 AND removed_at IS NULL RETURNING id`, [id, e.b.id]);
  return r.rows[0] ? { ok: true } : { error: "not_found" as const };
}

// ── the add-on catalogue a player is led through ─────────────────────────────
/** Everything active. A NULL price is "not on sale yet": shown to take interest, never charged. */
export async function listCatalogue(orgId = pk.CIC_ORG_ID) {
  const r = await q(
    `SELECT id, category, name, description, partner, price_cents, options FROM cic_pkg_extras WHERE organization_id=$1 AND active ORDER BY sort, id`, [orgId]);
  return r.rows.map((x: any) => ({
    id: x.id, category: x.category, name: x.name, description: x.description, partner: x.partner,
    priceCents: x.price_cents as number | null, options: x.options ?? [],
  }));
}

// ── a player's own page ──────────────────────────────────────────────────────
async function currentDoc(playerId: number) {
  return (await q(`SELECT * FROM cic_pkg_player_docs WHERE player_id=$1 AND replaced_at IS NULL`, [playerId])).rows[0] ?? null;
}

export async function getPlayerPage(t: string) {
  const f = await pk.playerByToken(t);
  if (!f) return null;
  const { player: p, booking: b } = f;
  const team = {
    clubName: b.club_name, teamName: b.team_name, ageGroup: b.age_group, dates: dates(b.age_group),
    packageName: pkgName(b.package_id), playerShareCents: b.player_share_cents,
  };
  // Listed by the manager, not registered yet: this link is where the family registers.
  if (!p.registered_at) return { registered: false, firstName: p.first_name, lastName: p.last_name, ...team };
  const base = await pk.getPlayer(t);
  const doc = await currentDoc(p.id);
  const interested = (await q(`SELECT extra_id FROM cic_pkg_interest WHERE player_id=$1`, [p.id])).rows.map((r: any) => r.extra_id);
  return {
    registered: true, ...base,
    // ::text, never through a Date: pg hands a DATE back at local midnight.
    dateOfBirth: (await q(`SELECT date_of_birth::text AS d FROM cic_pkg_players WHERE id=$1`, [p.id])).rows[0]?.d ?? null,
    guardianName: p.guardian_name,
    proof: doc ? { status: doc.status, docType: doc.doc_type, label: DOC_LABEL[doc.doc_type], uploadedAt: doc.uploaded_at, note: doc.status === "rejected" ? doc.review_note : null } : null,
    catalogue: await listCatalogue(b.organization_id), interested,
  };
}

/** A manager-listed player's family registers on the player's own link. */
export async function registerListedPlayer(t: string, body: any) {
  const f = await pk.playerByToken(t);
  if (!f) return { error: "not_found" as const };
  const d = pk.playerDetails(body);
  if ("error" in d) return d;
  const r = await q(
    `UPDATE cic_pkg_players SET first_name=$1, last_name=$2, date_of_birth=$3, guardian_name=$4, guardian_email=$5, guardian_phone=$6,
            medical=$7, registered_at=now(), updated_at=now()
      WHERE id=$8 AND registered_at IS NULL RETURNING token`,
    [d.first, d.last, d.dob, d.guardianName, d.guardianEmail, d.guardianPhone, d.medical, f.player.id],
  );
  if (!r.rows[0]) return { error: "This player is already registered." };
  await pk.playerWelcomeEmail(f.booking, { token: t, first: d.first, guardianName: d.guardianName, guardianEmail: d.guardianEmail })
    .catch((e) => console.error("[cic-packages] player email:", e));
  return { ok: true };
}

// ── proof of birth ───────────────────────────────────────────────────────────
export const PROOF_MAX_BYTES = 12 * 1024 * 1024;

/** A photo is stood upright, stripped of its metadata and capped at 2400px; a PDF is kept as it is. */
async function readProof(buf: Buffer): Promise<{ buf: Buffer; mime: string; ext: string } | { error: string }> {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") {
    if (buf.length > 8 * 1024 * 1024) return { error: "That PDF is over 8MB. Take a photo of the page instead." };
    return { buf, mime: "application/pdf", ext: "pdf" };
  }
  try {
    const out = await sharp(buf, { failOn: "none" }).rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 84 }).toBuffer();
    return { buf: out, mime: "image/jpeg", ext: "jpg" };
  } catch {
    return { error: "We couldn't read that file. Upload a photo (JPG or PNG) or a PDF." };
  }
}

export async function uploadProof(t: string, file: { buffer: Buffer } | undefined, docTypeRaw: any) {
  const f = await pk.playerByToken(t);
  if (!f) return { error: "not_found" as const };
  const p = f.player;
  if (!p.registered_at) return { error: "Register first, then upload proof of birth." };
  const docType = docTypeRaw === "birth_certificate" || docTypeRaw === "passport" ? docTypeRaw : null;
  if (!docType) return { error: "Choose birth certificate or passport." };
  if (!file?.buffer?.length) return { error: "Choose a photo or PDF to upload." };
  const old = await currentDoc(p.id);
  if (old?.status === "verified") return { error: "Your proof of birth has already been checked and accepted." };
  const read = await readProof(file.buffer);
  if ("error" in read) return read;
  const put = await driveStorage().put(read.buf, read.mime, `proof.${read.ext}`);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query(`UPDATE cic_pkg_player_docs SET replaced_at=now() WHERE player_id=$1 AND replaced_at IS NULL`, [p.id]);
    await db.query(
      `INSERT INTO cic_pkg_player_docs (player_id, doc_type, storage_key, storage_backend, mime, size_bytes, checksum) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [p.id, docType, put.storageKey, put.backend, read.mime, put.sizeBytes, put.checksum],
    );
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    await driveStorage().remove(put.storageKey).catch(() => {});
    throw e;
  } finally {
    db.release();
  }
  // The copy this one replaces is destroyed: we keep one document per child, no more.
  if (old?.storage_key) await purgeDoc(old.id, old.storage_key).catch((e) => console.error("[cic-packages] purge old proof:", e));
  return { ok: true };
}

async function purgeDoc(docId: number, key: string) {
  await driveStorage().remove(key);
  await q(`UPDATE cic_pkg_player_docs SET storage_key=NULL, purged_at=now() WHERE id=$1 AND storage_key IS NOT NULL`, [docId]);
}

/** "Tell me when it's on sale" for add-ons with no price yet. Replaces the player's whole list. */
export async function setInterest(t: string, body: any) {
  const f = await pk.playerByToken(t);
  if (!f) return { error: "not_found" as const };
  if (!f.player.registered_at) return { error: "Register first." };
  const unpriced = new Set((await listCatalogue(f.booking.organization_id)).filter((x) => x.priceCents === null).map((x) => x.id));
  const want = Array.from(new Set<number>((Array.isArray(body?.extraIds) ? body.extraIds : []).map(Number))).filter((id) => unpriced.has(id)).slice(0, 30);
  await q(`DELETE FROM cic_pkg_interest WHERE player_id=$1 AND NOT (extra_id = ANY($2::int[]))`, [f.player.id, want]);
  for (const id of want) {
    await q(`INSERT INTO cic_pkg_interest (player_id, extra_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [f.player.id, id]);
  }
  return { ok: true };
}

// ── parents ──────────────────────────────────────────────────────────────────
async function bookingByParents(t: string) {
  if (!pk.isToken(t)) return null;
  const r = await q(`SELECT * FROM cic_pkg_bookings WHERE parents_token=$1 AND deposit_paid_at IS NOT NULL AND cancelled_at IS NULL`, [t]);
  return r.rows[0] ?? null;
}

type ParentChoices = { adults: number; stay: boolean; nights: number; breakfast: boolean; lunch: boolean; addOns: string[]; city: string | null };

function cleanChoices(raw: any, b: any): ParentChoices {
  const int = (v: any, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const local = b.origin === "chch";
  const stay = !local && raw?.stay === true;
  const island = b.origin === "north" || b.origin === "south" ? b.origin : null;
  const city = island && CITIES.some((c) => c.code === raw?.city && c.island === island) ? String(raw.city) : null;
  return {
    adults: int(raw?.adults, 1, 12, 1),
    stay, nights: stay ? int(raw?.nights, 1, 8, b.input?.nights || BASE_NIGHTS) : 0,
    breakfast: stay && raw?.breakfast === true,
    lunch: !stay && raw?.lunch === true,
    addOns: ADD_ONS.filter((a) => Array.isArray(raw?.addOns) && raw.addOns.includes(a.id)).map((a) => a.id),
    city,
  };
}

/**
 * One adult's price is the engine's `perAdult` for the team's own dates, on a
 * dummy one-player team (perAdult carries none of the team's costs). Flights are
 * never on our invoice: the family books them, and we only show the fare we found.
 */
function priceParents(b: any, ch: ParentChoices, tp: TripPrices) {
  const input: QuoteInput = {
    origin: b.origin, pkg: ch.stay ? "base" : "entry", age: b.age_group, players: 1, staff: 0, adults: 1,
    nights: ch.nights, vans: 0, breakfast: ch.breakfast, entryMarquee: false, entryLunch: ch.lunch,
    addOns: ch.addOns, flights: false,
  };
  const r = quote(input, tp);
  const perAdultCents = Math.round(r.perAdult * 100);
  const n = ch.adults;
  const each = (dollars: number) => Math.round(dollars * 100);
  const onRequest = [...r.onRequest];
  const lines: { label: string; detail: string; amountCents: number }[] = [];
  if (ch.stay) {
    const acc = accommodationIn(tp, b.age_group), bf = breakfastIn(tp, b.age_group);
    if (acc.amount === null) onRequest.push("Accommodation");
    lines.push({ label: "Accommodation", detail: `Drifter Christchurch, near the team · ${ch.nights} night${ch.nights > 1 ? "s" : ""} · 4 to a room`, amountCents: each((acc.amount ?? 0) * ch.nights) * n });
    const meals = (ch.breakfast ? (bf.amount ?? 0) * ch.nights : 0) + (RATES.lunch.amount ?? 0) * TOURNAMENT_DAYS + (RATES.dinner.amount ?? 0) * ch.nights;
    lines.push({ label: "Meals", detail: `Victoria Foods · ${ch.breakfast ? `${ch.nights} breakfasts, ` : ""}${TOURNAMENT_DAYS} lunches, ${ch.nights} dinners each`, amountCents: each(meals) * n });
  } else if (ch.lunch) {
    lines.push({ label: "Lunch at the ground", detail: `Victoria Foods · ${TOURNAMENT_DAYS} game days`, amountCents: each((RATES.lunch.amount ?? 0) * TOURNAMENT_DAYS) * n });
  }
  for (const a of ADD_ONS.filter((x) => ch.addOns.includes(x.id))) {
    if (a.child.amount === null || a.adult.amount === null) continue; // on request, as the engine treats it
    lines.push({ label: a.name, detail: `${a.partner} · ${nzd(each(a.adult.amount))} each`, amountCents: each(a.adult.amount) * n });
  }
  const totalCents = perAdultCents * n;
  // The lines only EXPLAIN the engine's figure. If they ever stop adding up to it, show the figure alone.
  const explained = lines.reduce((s, l) => s + l.amountCents, 0);
  const drift = totalCents - explained;
  let shown = lines;
  if (lines.length && Math.abs(drift) <= n * lines.length) lines[lines.length - 1].amountCents += drift; // rounding only
  else if (drift !== 0) shown = totalCents > 0 ? [{ label: "Your trip", detail: `${n} adult${n > 1 ? "s" : ""}`, amountCents: totalCents }] : [];
  const fare = ch.city ? fareIn(tp, b.age_group, ch.city) : null;
  return {
    perAdultCents, totalCents, lines: shown, onRequest,
    depositCents: Math.round(totalCents * DEPOSIT_RATE),
    fare: fare ? { cheapestCents: each(fare.cheapest), airline: fare.cheapestAirline, city: CITIES.find((c) => c.code === ch.city)?.name ?? ch.city } : null,
  };
}

export async function getParentsJoin(t: string) {
  const b = await bookingByParents(t);
  if (!b) return null;
  const island = b.origin === "north" || b.origin === "south" ? b.origin : null;
  const defaults = cleanChoices({ adults: 2, stay: b.origin !== "chch", nights: b.input?.nights || BASE_NIGHTS, breakfast: true, addOns: [] }, b);
  return {
    clubName: b.club_name, teamName: b.team_name, ageGroup: b.age_group, dates: dates(b.age_group),
    local: b.origin === "chch", overseas: b.origin === "overseas",
    cities: island ? CITIES.filter((c) => c.island === island).map((c) => ({ code: c.code, name: c.name })) : [],
    addOns: ADD_ONS.map((a) => ({
      id: a.id, name: a.name, blurb: a.blurb,
      adultCents: a.child.amount === null || a.adult.amount === null ? null : Math.round(a.adult.amount * 100),
    })),
    defaults, quote: priceParents(b, defaults, await pk.tripPrices()),
  };
}

export async function quoteParents(t: string, body: any) {
  const b = await bookingByParents(t);
  if (!b) return { error: "not_found" as const };
  const ch = cleanChoices(body?.choices, b);
  return { choices: ch, ...priceParents(b, ch, await pk.tripPrices()) };
}

export async function registerParent(t: string, body: any) {
  const b = await bookingByParents(t);
  if (!b) return { error: "not_found" as const };
  const name = clean(body?.name, 120);
  const email = clean(body?.email).toLowerCase();
  const phone = clean(body?.phone, 40);
  if (!name) return { error: "Please add your name." };
  if (!emailOk(email)) return { error: "Please check your email address." };
  if (phone.replace(/\D/g, "").length < 6) return { error: "Please add a mobile number." };
  const ch = cleanChoices(body?.choices, b);
  const m = priceParents(b, ch, await pk.tripPrices());
  const pt = pk.token();
  try {
    await q(
      `INSERT INTO cic_pkg_parents (booking_id, token, name, email, phone, player_name, adults, choices, lines, per_adult_cents, total_cents, on_request)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12)`,
      [b.id, pt, name, email, phone, clean(body?.playerName, 120) || null, ch.adults, JSON.stringify(ch), JSON.stringify(m.lines), m.perAdultCents, m.totalCents, m.onRequest],
    );
  } catch (e: any) {
    if (String(e?.message).includes("cic_pkg_parents_full")) return { error: "This team's parents list is full. Email info@cicyouth.com and we'll add you." };
    throw e;
  }
  const page = `${PUBLIC_BASE}/cic-parent/${pt}`;
  await sendEmail({
    to: email, from: pk.FROM, replyTo: pk.STAFF_TO,
    subject: `Your CIC 2027 trip with ${b.club_name} ${b.age_group}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
      <p>Kia ora ${esc(name.split(" ")[0])},</p>
      <p>You're on ${esc(b.team_name || b.club_name)}'s list for the Christchurch International Cup 2027 (${b.age_group}, ${dates(b.age_group)}).</p>
      <p><b>Your page</b> (keep this link: what you chose, and how to pay):<br><a href="${page}">${page}</a></p>
      <p>Questions? Just reply to this email.</p>
      <p>Christchurch International Cup</p></div>`,
  }).catch((e) => console.error("[cic-packages] parent email:", e));
  return { url: page };
}

async function parentByToken(t: string) {
  if (!pk.isToken(t)) return null;
  const pa = (await q(`SELECT * FROM cic_pkg_parents WHERE token=$1 AND withdrawn_at IS NULL`, [t])).rows[0];
  if (!pa) return null;
  const b = (await q(`SELECT * FROM cic_pkg_bookings WHERE id=$1 AND cancelled_at IS NULL AND deposit_paid_at IS NOT NULL`, [pa.booking_id])).rows[0];
  return b ? { parent: pa, booking: b } : null;
}
async function parentPaid(parentId: number) {
  return (await q(`SELECT coalesce(sum(parent_cents),0)::int AS s FROM cic_pkg_payments WHERE parent_id=$1 AND paid_at IS NOT NULL`, [parentId])).rows[0].s as number;
}

export async function getParent(t: string) {
  const f = await parentByToken(t);
  if (!f) return null;
  const { parent: pa, booking: b } = f;
  const paid = await parentPaid(pa.id);
  const owing = Math.max(0, pa.total_cents - paid);
  const bought = (await q(
    `SELECT items FROM cic_pkg_payments WHERE parent_id=$1 AND paid_at IS NOT NULL AND extras_cents > 0 ORDER BY paid_at`, [pa.id],
  )).rows.flatMap((r: any) => r.items ?? []);
  return {
    name: pa.name, playerName: pa.player_name, adults: pa.adults,
    clubName: b.club_name, teamName: b.team_name, ageGroup: b.age_group, dates: dates(b.age_group),
    lines: pa.lines, onRequest: pa.on_request ?? [], perAdultCents: pa.per_adult_cents,
    totalCents: pa.total_cents, paidCents: paid, owingCents: owing,
    // 10% holds it, the same rule as the team; offered only before anything is paid.
    depositCents: paid === 0 && pa.total_cents > 0 ? Math.round(pa.total_cents * DEPOSIT_RATE) : 0,
    extras: (await pk.listExtras(b.organization_id)).filter((x) => PARENT_CATS.includes(x.category)), bought,
  };
}

export async function startParentPayment(t: string, body: any) {
  const f = await parentByToken(t);
  if (!f) return { error: "not_found" as const };
  const { parent: pa, booking: b } = f;
  const paid = await parentPaid(pa.id);
  const owing = Math.max(0, pa.total_cents - paid);
  let trip = 0;
  if (body?.pay === "full") trip = owing;
  else if (body?.pay === "deposit") {
    if (paid > 0) return { error: "Your deposit is already paid." };
    trip = Math.min(owing, Math.round(pa.total_cents * DEPOSIT_RATE));
  }
  const catalogue = new Map((await pk.listExtras(b.organization_id)).filter((x) => PARENT_CATS.includes(x.category)).map((x) => [x.id, x]));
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
  if (trip + extras <= 0) return { error: "Choose what to pay for first." };
  if (trip + extras < 50) return { error: "That amount is too small to charge by card." };
  return pk.createPayment({
    booking: b, kind: "parent", amountCents: 0, extrasCents: extras, items, playerId: null,
    parentId: pa.id, parentCents: trip,
    email: pa.email, name: pa.name, phone: pa.phone,
    description: `CIC 2027 — ${b.club_name} ${b.age_group} — parents: ${pa.name}${extras ? " (incl. extras)" : ""}`,
  });
}

export async function confirmParentPayment(t: string, paymentId: number) {
  const f = await parentByToken(t);
  if (!f) return { error: "not_found" as const };
  return pk.confirmPayment(paymentId, f.booking.id);
}

// ── staff ────────────────────────────────────────────────────────────────────
export async function adminMore(orgId: number, bookingId: number) {
  const b = (await q(`SELECT * FROM cic_pkg_bookings WHERE id=$1 AND organization_id=$2`, [bookingId, orgId])).rows[0];
  if (!b) return null;
  const squad = (await q(
    `SELECT p.id, p.first_name, p.last_name, p.shirt_number, p.date_of_birth::text AS dob, p.registered_at, p.withdrawn_at,
            p.guardian_name, p.guardian_email, p.guardian_phone, p.medical,
            d.id AS doc_id, d.status AS doc_status, d.doc_type, d.review_note, d.uploaded_at AS doc_uploaded_at, d.storage_key IS NOT NULL AS doc_has_file,
            (u.first_name || ' ' || u.last_name) AS doc_reviewed_by
       FROM cic_pkg_players p
       LEFT JOIN cic_pkg_player_docs d ON d.player_id=p.id AND d.replaced_at IS NULL
       LEFT JOIN users u ON u.id=d.reviewed_by_user_id
      WHERE p.booking_id=$1 ORDER BY p.withdrawn_at NULLS FIRST, p.shirt_number NULLS LAST, p.last_name`, [b.id],
  )).rows.map((p: any) => ({ ...p, over_age: overAge(b.age_group, p.dob), doc_label: p.doc_type ? DOC_LABEL[p.doc_type] : null }));
  const officials = (await q(`SELECT id, name, role, email, phone FROM cic_pkg_officials WHERE booking_id=$1 AND removed_at IS NULL ORDER BY id`, [b.id])).rows;
  const parents = (await q(
    `SELECT pa.id, pa.name, pa.email, pa.phone, pa.player_name, pa.adults, pa.lines, pa.on_request, pa.total_cents, pa.created_at,
            coalesce((SELECT sum(parent_cents) FROM cic_pkg_payments x WHERE x.parent_id=pa.id AND x.paid_at IS NOT NULL),0)::int AS paid_cents
       FROM cic_pkg_parents pa WHERE pa.booking_id=$1 AND pa.withdrawn_at IS NULL ORDER BY pa.created_at`, [b.id],
  )).rows;
  return { squad, officials, parents, parentsUrl: b.deposit_paid_at ? `${PUBLIC_BASE}/cic-parents/${b.parents_token}` : null };
}

/** Who has asked to be told about add-ons that have no price yet. */
export async function adminInterest(orgId: number) {
  return (await q(
    `SELECT e.id, e.name, e.category, count(i.id)::int AS n FROM cic_pkg_extras e
       LEFT JOIN cic_pkg_interest i ON i.extra_id=e.id
      WHERE e.organization_id=$1 AND e.active AND e.price_cents IS NULL GROUP BY e.id ORDER BY e.sort, e.id`, [orgId])).rows;
}

async function docForOrg(orgId: number, docId: number) {
  return (await q(
    `SELECT d.*, p.first_name, p.last_name, p.guardian_name, p.guardian_email, p.token AS player_token, b.club_name, b.age_group
       FROM cic_pkg_player_docs d JOIN cic_pkg_players p ON p.id=d.player_id JOIN cic_pkg_bookings b ON b.id=p.booking_id
      WHERE d.id=$1 AND b.organization_id=$2`, [docId, orgId])).rows[0] ?? null;
}

/** A two-minute link to the file, and a row saying who opened it. */
export async function adminDocUrl(orgId: number, docId: number, userId: number) {
  const d = await docForOrg(orgId, docId);
  if (!d || !d.storage_key) return null;
  await q(`INSERT INTO cic_pkg_doc_views (doc_id, user_id) VALUES ($1,$2)`, [d.id, userId]);
  return driveStorage().signedUrl(d.storage_key, { expiresIn: 120 });
}

export async function adminReviewDoc(orgId: number, docId: number, userId: number, body: any) {
  const d = await docForOrg(orgId, docId);
  if (!d || d.replaced_at) return { error: "not_found" as const };
  const status = body?.status === "verified" || body?.status === "rejected" ? body.status : null;
  if (!status) return { error: "Choose accept or ask again." };
  const note = clean(body?.note, 300);
  if (status === "rejected" && !note) return { error: "Say what's wrong so the family knows what to send." };
  await q(`UPDATE cic_pkg_player_docs SET status=$1, reviewed_at=now(), reviewed_by_user_id=$2, review_note=$3 WHERE id=$4`, [status, userId, note || null, d.id]);
  if (status === "rejected" && d.guardian_email) {
    const page = `${PUBLIC_BASE}/cic-player/${d.player_token}`;
    await sendEmail({
      to: d.guardian_email, from: pk.FROM, replyTo: pk.STAFF_TO,
      subject: `CIC 2027: we need another copy of ${d.first_name}'s proof of birth`,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
        <p>Kia ora ${esc(String(d.guardian_name || "").split(" ")[0])},</p>
        <p>We couldn't accept the proof of birth uploaded for ${esc(d.first_name)} ${esc(d.last_name)} (${esc(d.club_name)} ${d.age_group}): ${esc(note)}</p>
        <p>Please upload it again here:<br><a href="${page}">${page}</a></p>
        <p>Christchurch International Cup</p></div>`,
    }).catch((e) => console.error("[cic-packages] proof email:", e));
  }
  return { ok: true };
}
