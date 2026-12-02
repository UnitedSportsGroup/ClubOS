/**
 * CIC 2027 packages — the partner catalogue (walkthrough 2 Dec 2026).
 *
 * Accommodation providers and room types, vehicle providers and vehicles,
 * insurance options, the dinner delivery fee, the margin per package and the
 * Legacy Sport contact. All of it is staff-edited in ClubOS → CIC → Packages,
 * so a rate, an allotment or a photo changes with no deploy.
 *
 * `left` is computed from the live holds: allotment minus every active hold on
 * that night. The database (cic_pkg_check_hold) is what actually refuses an
 * over-booking; this only tells the page what is still available.
 */
import type { PoolClient } from "pg";
import { pool } from "./db";
import { nightsOf, addDays, AGE_GROUPS, STAY_SLACK_DAYS, type Catalog, type QuoteInput, type Basis } from "@shared/cic-packages-core";

const q = (text: string, params: any[] = []) => pool.query(text, params);
const dollars = (cents: number | null) => (cents == null ? null : cents / 100);

// The whole window any team could stay in: a week before the first game to a week after the last.
const FIRST = AGE_GROUPS.reduce((m, a) => (a.start < m ? a.start : m), "9999-12-31");
const LAST = AGE_GROUPS.reduce((m, a) => (a.end > m ? a.end : m), "0000-01-01");
const WINDOW = nightsOf(addDays(FIRST, -STAY_SLACK_DAYS), addDays(LAST, STAY_SLACK_DAYS + 1));

const DEFAULT_LEGACY = { name: "Richard Gorrett", company: "Legacy Sport", email: "rich@legacysport.co.nz", phone: "022 455 9102" };

export async function settings(orgId: number) {
  const r = (await q(`SELECT * FROM cic_pkg_settings WHERE organization_id=$1`, [orgId])).rows[0];
  return {
    dinnerDropCents: r?.dinner_drop_cents ?? 6000,
    margins: { entry: Number(r?.margins?.entry ?? 0), base: Number(r?.margins?.base ?? 0), legacy: Number(r?.margins?.legacy ?? 0) },
    legacy: (r?.legacy_contact as typeof DEFAULT_LEGACY) ?? DEFAULT_LEGACY,
  };
}

/** The catalogue as the page and the engine read it. `excludeBookingId` leaves one booking's own holds out. */
export async function loadCatalog(orgId: number, opts: { excludeBookingId?: number; client?: PoolClient } = {}): Promise<Catalog> {
  const run = (text: string, params: any[] = []) => (opts.client ? opts.client.query(text, params) : q(text, params));
  const [providers, rooms, vehicles, insurance, s, holds, dinner] = await Promise.all([
    run(`SELECT * FROM cic_pkg_providers WHERE organization_id=$1 AND active ORDER BY kind, sort, id`, [orgId]),
    run(`SELECT r.* FROM cic_pkg_rooms r JOIN cic_pkg_providers p ON p.id=r.provider_id WHERE p.organization_id=$1 AND r.active AND p.active ORDER BY p.sort, r.sort, r.id`, [orgId]),
    run(`SELECT v.* FROM cic_pkg_vehicles v JOIN cic_pkg_providers p ON p.id=v.provider_id WHERE p.organization_id=$1 AND v.active AND p.active ORDER BY p.sort, v.sort, v.id`, [orgId]),
    run(`SELECT i.* FROM cic_pkg_insurance i JOIN cic_pkg_providers p ON p.id=i.provider_id WHERE p.organization_id=$1 AND i.active ORDER BY p.sort, i.sort, i.id`, [orgId]),
    settings(orgId),
    run(`SELECT h.kind, coalesce(h.room_id, h.vehicle_id) AS item, h.qty, h.start_date::text AS s, h.end_date::text AS e
           FROM cic_pkg_holds h JOIN cic_pkg_bookings b ON b.id=h.booking_id
          WHERE b.organization_id=$1 AND h.released_at IS NULL AND b.cancelled_at IS NULL AND b.id IS DISTINCT FROM $2`, [orgId, opts.excludeBookingId ?? null]),
    // Teams (not parents) staying at each provider each night: they share the dinner drop.
    run(`SELECT DISTINCT r.provider_id AS p, h.booking_id AS b, h.start_date::text AS s, h.end_date::text AS e
           FROM cic_pkg_holds h JOIN cic_pkg_rooms r ON r.id=h.room_id JOIN cic_pkg_bookings b ON b.id=h.booking_id
          WHERE b.organization_id=$1 AND h.kind='room' AND h.parent_id IS NULL AND h.released_at IS NULL AND b.cancelled_at IS NULL
            AND b.id IS DISTINCT FROM $2`, [orgId, opts.excludeBookingId ?? null]),
  ]);
  const left: Record<string, number> = {};
  for (const r of rooms.rows) for (const d of WINDOW) left[`room:${r.id}|${d}`] = r.allotment;
  for (const v of vehicles.rows) for (const d of WINDOW) left[`vehicle:${v.id}|${d}`] = v.fleet;
  for (const h of holds.rows) for (const d of nightsOf(h.s, h.e)) {
    const k = `${h.kind}:${h.item}|${d}`;
    if (k in left) left[k] -= h.qty;
  }
  const dinnerTeams: Record<string, number> = {};
  const seen = new Set<string>();
  for (const h of dinner.rows) for (const d of nightsOf(h.s, h.e)) {
    const k = `${h.p}|${d}`;
    if (seen.has(`${k}|${h.b}`)) continue;
    seen.add(`${k}|${h.b}`);
    dinnerTeams[k] = (dinnerTeams[k] ?? 0) + 1;
  }
  return {
    checkedAt: new Date().toISOString(),
    providers: providers.rows.map((p: any) => ({ id: p.id, kind: p.kind, name: p.name, blurb: p.blurb, photo: p.photo_url, website: p.website, perks: p.perks ?? [] })),
    rooms: rooms.rows.map((r: any) => ({ id: r.id, providerId: r.provider_id, name: r.name, sleeps: r.sleeps, rate: dollars(r.rate_cents), basis: r.basis as Basis, note: r.note, photo: r.photo_url })),
    vehicles: vehicles.rows.map((v: any) => ({ id: v.id, providerId: v.provider_id, name: v.name, seats: v.seats, rate: dollars(v.rate_cents), basis: v.basis as Basis, note: v.note, photo: v.photo_url })),
    insurance: insurance.rows.map((i: any) => ({ id: i.id, providerId: i.provider_id, name: i.name, daily: dollars(i.daily_cents), basis: i.basis as Basis, excess: i.excess, note: i.note, isDefault: i.is_default })),
    dinnerDrop: s.dinnerDropCents / 100,
    margins: s.margins,
    dinnerTeams, left,
    legacy: s.legacy,
  };
}

/** Write the holds for one team (or one parent party) inside the caller's transaction. */
export async function insertHolds(db: PoolClient, bookingId: number, input: { checkin: string; checkout: string; rooms: { id: number; qty: number }[]; vehicles: { id: number; qty: number }[] }, parentId: number | null = null) {
  for (const r of input.rooms) {
    if (r.qty > 0) await db.query(
      `INSERT INTO cic_pkg_holds (booking_id, parent_id, kind, room_id, qty, start_date, end_date) VALUES ($1,$2,'room',$3,$4,$5,$6)`,
      [bookingId, parentId, r.id, r.qty, input.checkin, input.checkout]);
  }
  for (const v of input.vehicles) {
    if (v.qty > 0) await db.query(
      `INSERT INTO cic_pkg_holds (booking_id, parent_id, kind, vehicle_id, qty, start_date, end_date) VALUES ($1,$2,'vehicle',$3,$4,$5,$6)`,
      [bookingId, parentId, v.id, v.qty, input.checkin, input.checkout]);
  }
}

/** Turn the database's refusal into words a manager can act on. */
export async function soldOutMessage(err: any): Promise<string | null> {
  const m = /cic_pkg_sold_out:(room|vehicle):(\d+)/.exec(String(err?.message ?? ""));
  if (!m) return null;
  const table = m[1] === "room" ? "cic_pkg_rooms" : "cic_pkg_vehicles";
  const r = (await q(`SELECT t.name, p.name AS provider FROM ${table} t JOIN cic_pkg_providers p ON p.id=t.provider_id WHERE t.id=$1`, [Number(m[2])])).rows[0];
  const what = r ? `${r.provider} ${r.name}` : m[1];
  return `Sorry, ${what} has just been taken by another team for some of your nights. Go back a step and choose another option.`;
}

/** What a team booked, in words (for the confirmation page, the emails and the parents' link). */
export function describeTeam(input: QuoteInput, cat: Catalog) {
  const name = (list: { id: number; name: string; providerId: number }[], id: number) => {
    const x = list.find((i) => i.id === id);
    const p = x ? cat.providers.find((pp) => pp.id === x.providerId) : null;
    return x ? `${p?.name ?? ""} ${x.name}`.trim() : "";
  };
  return {
    rooms: input.rooms.map((r) => `${r.qty} × ${name(cat.rooms as any, r.id)}`),
    vehicles: input.vehicles.map((v) => `${v.qty} × ${name(cat.vehicles as any, v.id)}`),
    insurance: input.insurance.map((i) => cat.insurance.find((x) => x.id === i.id)?.name).filter(Boolean) as string[],
    providers: Array.from(new Set(input.rooms.map((r) => cat.rooms.find((x) => x.id === r.id)?.providerId).filter(Boolean)))
      .map((id) => cat.providers.find((p) => p.id === id)?.name).filter(Boolean) as string[],
  };
}

// ── staff ────────────────────────────────────────────────────────────────────
export async function adminCatalog(orgId: number) {
  const cat = await loadCatalog(orgId);
  const [providers, rooms, vehicles, insurance, s] = await Promise.all([
    q(`SELECT * FROM cic_pkg_providers WHERE organization_id=$1 ORDER BY kind, sort, id`, [orgId]),
    q(`SELECT r.* FROM cic_pkg_rooms r JOIN cic_pkg_providers p ON p.id=r.provider_id WHERE p.organization_id=$1 ORDER BY p.sort, r.sort, r.id`, [orgId]),
    q(`SELECT v.* FROM cic_pkg_vehicles v JOIN cic_pkg_providers p ON p.id=v.provider_id WHERE p.organization_id=$1 ORDER BY p.sort, v.sort, v.id`, [orgId]),
    q(`SELECT i.* FROM cic_pkg_insurance i JOIN cic_pkg_providers p ON p.id=i.provider_id WHERE p.organization_id=$1 ORDER BY p.sort, i.sort, i.id`, [orgId]),
    settings(orgId),
  ]);
  // The busiest night for each item: what is held at the tightest point.
  const peak = (kind: string, id: number, cap: number) => cap - Math.min(...WINDOW.map((d) => cat.left[`${kind}:${id}|${d}`] ?? cap));
  return {
    providers: providers.rows,
    rooms: rooms.rows.map((r: any) => ({ ...r, held_peak: peak("room", r.id, r.allotment) })),
    vehicles: vehicles.rows.map((v: any) => ({ ...v, held_peak: peak("vehicle", v.id, v.fleet) })),
    insurance: insurance.rows,
    settings: s,
  };
}

const str = (v: any, max = 300) => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const cents = (v: any): number | null | "bad" => {
  if (v === null || v === undefined || v === "") return null;
  const n = Math.round(Number(v) * 100);
  return Number.isFinite(n) && n >= 0 ? n : "bad";
};
const int = (v: any, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const BASES = ["2026", "quoted", "meeting", "est", "checked"];

async function ownedProvider(orgId: number, id: number, kind?: string) {
  const r = (await q(`SELECT * FROM cic_pkg_providers WHERE id=$1 AND organization_id=$2`, [id, orgId])).rows[0];
  return r && (!kind || r.kind === kind) ? r : null;
}

export async function adminSaveProvider(orgId: number, body: any, id?: number) {
  const name = str(body?.name, 120);
  const kind = body?.kind === "stay" || body?.kind === "vehicle" ? body.kind : null;
  if (!name) return { error: "Name the provider." };
  const perks = Array.isArray(body?.perks) ? body.perks.map((p: any) => str(p, 120)).filter(Boolean).slice(0, 12) : [];
  const vals = [name, str(body?.blurb, 400), str(body?.photoUrl, 500), str(body?.website, 300), perks, body?.active !== false, int(body?.sort, -999, 999) ?? 0];
  if (id) {
    if (!(await ownedProvider(orgId, id))) return { error: "not_found" as const };
    await q(`UPDATE cic_pkg_providers SET name=$1, blurb=$2, photo_url=$3, website=$4, perks=$5, active=$6, sort=$7 WHERE id=$8`, [...vals, id]);
    return { ok: true };
  }
  if (!kind) return { error: "Choose accommodation or vehicles." };
  await q(`INSERT INTO cic_pkg_providers (name, blurb, photo_url, website, perks, active, sort, organization_id, kind) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [...vals, orgId, kind]);
  return { ok: true };
}

export async function adminSaveRoom(orgId: number, body: any, id?: number) {
  const providerId = Number(body?.providerId);
  if (!(await ownedProvider(orgId, providerId, "stay"))) return { error: "Choose an accommodation provider." };
  const name = str(body?.name, 120), sleeps = int(body?.sleeps, 1, 20), allotment = int(body?.allotment, 0, 2000);
  const rate = cents(body?.rate);
  if (!name || sleeps === null) return { error: "A room needs a name and how many it sleeps." };
  if (rate === "bad" || allotment === null) return { error: "Check the rate and the number of rooms." };
  const basis = BASES.includes(body?.basis) ? body.basis : "quoted";
  const vals = [providerId, name, sleeps, rate, basis, str(body?.note, 400), str(body?.photoUrl, 500), allotment, body?.active !== false, int(body?.sort, -999, 999) ?? 0];
  if (id) {
    const own = (await q(`SELECT 1 FROM cic_pkg_rooms r JOIN cic_pkg_providers p ON p.id=r.provider_id WHERE r.id=$1 AND p.organization_id=$2`, [id, orgId])).rows[0];
    if (!own) return { error: "not_found" as const };
    await q(`UPDATE cic_pkg_rooms SET provider_id=$1, name=$2, sleeps=$3, rate_cents=$4, basis=$5, note=$6, photo_url=$7, allotment=$8, active=$9, sort=$10 WHERE id=$11`, [...vals, id]);
  } else {
    await q(`INSERT INTO cic_pkg_rooms (provider_id, name, sleeps, rate_cents, basis, note, photo_url, allotment, active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, vals);
  }
  return { ok: true };
}

export async function adminSaveVehicle(orgId: number, body: any, id?: number) {
  const providerId = Number(body?.providerId);
  if (!(await ownedProvider(orgId, providerId, "vehicle"))) return { error: "Choose a vehicle provider." };
  const name = str(body?.name, 120), fleet = int(body?.fleet, 0, 500);
  const seats = body?.seats === "" || body?.seats == null ? null : int(body?.seats, 0, 60);
  const rate = cents(body?.rate);
  if (!name) return { error: "Name the vehicle." };
  if (rate === "bad" || fleet === null) return { error: "Check the rate and the number available." };
  const basis = BASES.includes(body?.basis) ? body.basis : "quoted";
  const vals = [providerId, name, seats, rate, basis, str(body?.note, 400), str(body?.photoUrl, 500), fleet, body?.active !== false, int(body?.sort, -999, 999) ?? 0];
  if (id) {
    const own = (await q(`SELECT 1 FROM cic_pkg_vehicles v JOIN cic_pkg_providers p ON p.id=v.provider_id WHERE v.id=$1 AND p.organization_id=$2`, [id, orgId])).rows[0];
    if (!own) return { error: "not_found" as const };
    await q(`UPDATE cic_pkg_vehicles SET provider_id=$1, name=$2, seats=$3, rate_cents=$4, basis=$5, note=$6, photo_url=$7, fleet=$8, active=$9, sort=$10 WHERE id=$11`, [...vals, id]);
  } else {
    await q(`INSERT INTO cic_pkg_vehicles (provider_id, name, seats, rate_cents, basis, note, photo_url, fleet, active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, vals);
  }
  return { ok: true };
}

export async function adminSaveInsurance(orgId: number, body: any, id?: number) {
  const providerId = Number(body?.providerId);
  if (!(await ownedProvider(orgId, providerId, "vehicle"))) return { error: "Choose a vehicle provider." };
  const name = str(body?.name, 120), excess = str(body?.excess, 120);
  const daily = cents(body?.daily);
  if (!name || !excess) return { error: "Name the option and its excess." };
  if (daily === "bad") return { error: "Check the daily price." };
  const basis = BASES.includes(body?.basis) ? body.basis : "quoted";
  const isDefault = body?.isDefault === true;
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    if (isDefault) await db.query(`UPDATE cic_pkg_insurance SET is_default=false WHERE provider_id=$1`, [providerId]);
    const vals = [providerId, name, daily, basis, excess, str(body?.note, 400), isDefault, body?.active !== false, int(body?.sort, -999, 999) ?? 0];
    if (id) {
      const own = (await db.query(`SELECT 1 FROM cic_pkg_insurance i JOIN cic_pkg_providers p ON p.id=i.provider_id WHERE i.id=$1 AND p.organization_id=$2`, [id, orgId])).rows[0];
      if (!own) { await db.query("ROLLBACK"); return { error: "not_found" as const }; }
      await db.query(`UPDATE cic_pkg_insurance SET provider_id=$1, name=$2, daily_cents=$3, basis=$4, excess=$5, note=$6, is_default=$7, active=$8, sort=$9 WHERE id=$10`, [...vals, id]);
    } else {
      await db.query(`INSERT INTO cic_pkg_insurance (provider_id, name, daily_cents, basis, excess, note, is_default, active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, vals);
    }
    await db.query("COMMIT");
  } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  return { ok: true };
}

export async function adminSaveSettings(orgId: number, body: any) {
  const drop = cents(body?.dinnerDrop);
  if (drop === null || drop === "bad") return { error: "Check the delivery fee." };
  const m = (v: any) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null; };
  const margins = { entry: m(body?.margins?.entry), base: m(body?.margins?.base), legacy: m(body?.margins?.legacy) };
  if (margins.entry === null || margins.base === null || margins.legacy === null) return { error: "Margins are 0 to 100%." };
  const lc = body?.legacy ?? {};
  const legacy = { name: str(lc.name, 120) ?? "", company: str(lc.company, 120) ?? "Legacy Sport", email: (str(lc.email, 200) ?? "").toLowerCase(), phone: str(lc.phone, 40) ?? "" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(legacy.email)) return { error: "Check the Legacy Sport email." };
  await q(`INSERT INTO cic_pkg_settings (organization_id, dinner_drop_cents, margins, legacy_contact, updated_at) VALUES ($1,$2,$3,$4,now())
           ON CONFLICT (organization_id) DO UPDATE SET dinner_drop_cents=$2, margins=$3, legacy_contact=$4, updated_at=now()`,
    [orgId, drop, JSON.stringify(margins), JSON.stringify(legacy)]);
  return { ok: true };
}
