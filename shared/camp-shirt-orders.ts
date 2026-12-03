// What goes on Dima's job for a camp's shirts, and what changed since it was last written.
//
// Daniel, 2026-12-04: "when someone signs up for holiday camp and they choose size for shirt it
// automatically puts that into dima's orders workflow so he can track it and get it done."
//
// Pure: no database. server/camp-shirt-orders.ts reads the paid sign-ups, calls these, and writes.
//
// 🔴 A camper is a CHILD, counted once per shirt run however many days or camps they booked.
// 🔴 Only paid sign-ups count (confirmed, partially refunded). Fully refunded = no shirt;
//    pending = a checkout nobody finished ("if you ain't paid you ain't registered").
// 🔴 A child with no size is listed as "Size not given", never guessed.

import { CAMP_SHIRT_SIZES, shirtSizeLabel } from "./camp-shirt-size";

export const SHIRT_STATUSES = ["confirmed", "partially_refunded"] as const;
export const SHIRT_STATUS_SQL = "('confirmed','partially_refunded')";
export const NO_SIZE = "";

export interface Camper { childId: number; name: string; size: string }
/** What the job was last written from: child id → name + size. */
export type Tally = Record<string, { name: string; size: string }>;

export function tallyOf(campers: Camper[]): Tally {
  const t: Tally = {};
  for (const c of campers) {
    const key = String(c.childId);
    if (t[key]) continue; // one shirt per child
    t[key] = { name: c.name.trim().replace(/\s+/g, " ") || "Name not given", size: (c.size || "").trim() };
  }
  return t;
}

function sizeRank(size: string): number {
  if (!size) return 10_000;
  const i = CAMP_SHIRT_SIZES.indexOf(size);
  return i < 0 ? 5_000 : i;
}
export function sizeName(size: string): string {
  return size ? shirtSizeLabel(size) : "Size not given";
}

export interface SizeLine { size: string; label: string; qty: number; names: string[] }

/** One line per size, smallest first; "Size not given" last. */
export function sizeLines(t: Tally): SizeLine[] {
  const by = new Map<string, string[]>();
  for (const v of Object.values(t)) {
    const arr = by.get(v.size) ?? [];
    arr.push(v.name);
    by.set(v.size, arr);
  }
  return Array.from(by.entries())
    .sort((a, b) => sizeRank(a[0]) - sizeRank(b[0]) || a[0].localeCompare(b[0]))
    .map(([size, names]) => ({ size, label: sizeName(size), qty: names.length, names: names.sort((x, y) => x.localeCompare(y)) }));
}

export function totalShirts(t: Tally): number {
  return Object.keys(t).length;
}

export interface TallyChange { added: string[]; removed: string[]; resized: string[] }

export function diffTally(before: Tally, after: Tally): TallyChange {
  const added: string[] = [], removed: string[] = [], resized: string[] = [];
  for (const [id, a] of Object.entries(after)) {
    const b = before[id];
    if (!b) added.push(`${a.name} (${sizeName(a.size)})`);
    else if (b.size !== a.size) resized.push(`${a.name}: ${sizeName(b.size)} → ${sizeName(a.size)}`);
  }
  for (const [id, b] of Object.entries(before)) if (!after[id]) removed.push(`${b.name} (${sizeName(b.size)})`);
  return { added, removed, resized };
}

export function changeIsEmpty(c: TallyChange): boolean {
  return !c.added.length && !c.removed.length && !c.resized.length;
}

export function changeText(c: TallyChange): string {
  return [
    c.added.length ? `Added: ${c.added.join(", ")}` : "",
    c.removed.length ? `No longer coming (refunded or moved): ${c.removed.join(", ")}` : "",
    c.resized.length ? `Size changed: ${c.resized.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

/**
 * Statuses where the job is still being set up, so the size lines may be rewritten.
 * Once it is printing (or done) the lines are left exactly as Dima has them and a
 * change is written to the job's history instead, for him to act on.
 */
export const EDITABLE_ORDER_STATUSES = new Set([
  "inquiry", "draft", "quoted", "quote_sent", "confirmed", "paid",
  "artwork_pending", "in_design", "in_proof", "proof_approved",
]);

/** The group a camp's shirts are printed in. Camps sharing a shirt can name one group. */
export function shirtOrderGroup(pageContent: any, programId: number): string {
  const g = pageContent?.shirtSize?.orderGroup;
  if (typeof g === "string" && /^[a-z0-9][a-z0-9-]{1,60}$/.test(g.trim())) return g.trim();
  return `program-${programId}`;
}

/** The day before the first camp day: the shirts are handed out on day one. ISO in, ISO out. */
export function shirtsNeededBy(firstCampDay: string | null): string | null {
  if (!firstCampDay || !/^\d{4}-\d{2}-\d{2}$/.test(firstCampDay)) return null;
  const [y, m, d] = firstCampDay.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  return t.toISOString().slice(0, 10);
}

export function orderDescription(campNames: string[], dates: string, t: Tally): string {
  const lines = sizeLines(t);
  return [
    `Free camp shirt for every child booked on ${campNames.join(" + ")}${dates ? ` (${dates})` : ""}.`,
    `Total: ${totalShirts(t)} shirt${totalShirts(t) === 1 ? "" : "s"}`,
    ...lines.map((l) => `${l.label} × ${l.qty}`),
    "",
    "This job updates itself from paid camp bookings. Each new booking, refund or size change is noted in its history.",
  ].join("\n");
}
