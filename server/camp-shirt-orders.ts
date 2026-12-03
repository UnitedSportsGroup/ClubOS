// Camp shirts → Dima's Orders board (United Prints).
//
// Every few minutes: for each holiday camp that asks a shirt size (pageContentJson.shirtSize.ask)
// and has not finished, read the paid campers and their sizes, and keep ONE print order per shirt
// run in step with them — made the first time, its size lines rewritten while the job is still
// being set up, and every change after that written to the job's history for Dima to act on.
//
// 🔴 Sizes are read live from the bookings; camp_shirt_orders only links the run to its order and
//    remembers the list last written (to tell a change from no change).
// 🔴 Dima deleting the job is final for that run (the link stays, order id NULL); a cancelled job
//    is left alone.
// 🔴 Two Fly machines: the whole sweep runs under one transaction-scoped advisory lock.
// 🔴 Never sits in the payment path: a failure here logs and waits for the next sweep.

import { sql } from "drizzle-orm";
import { db } from "./db";
import { nextPrintOrderNumber } from "./print-order-number";
import { campPageContentOf, campShirtSize } from "@shared/camp-shirt-size";
import {
  SHIRT_STATUS_SQL, type Camper, type Tally, tallyOf, sizeLines, totalShirts, diffTally, changeIsEmpty,
  changeText, EDITABLE_ORDER_STATUSES, shirtOrderGroup, shirtsNeededBy, orderDescription,
} from "@shared/camp-shirt-orders";
import crypto from "crypto";

const LOCK_KEY = 74_823_401;
const rows = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);

function nzToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland" }).format(new Date());
}
function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-NZ", { day: "numeric", month: "short", timeZone: "UTC" });
}

interface Group { title?: string; key: string; programIds: number[]; names: string[]; orgName: string; first: string | null; last: string | null }

async function shirtGroups(exec: any): Promise<Group[]> {
  const camps = rows(await exec.execute(sql`
    SELECT p.id, p.name, p.page_content_json AS pc, o.name AS org_name,
           (SELECT min(d.date)::text FROM camp_dates d WHERE d.camp_id = p.id) AS first_day,
           (SELECT max(d.date)::text FROM camp_dates d WHERE d.camp_id = p.id) AS last_day
      FROM programs p LEFT JOIN organizations o ON o.id = p.organization_id
     WHERE p.page_content_json IS NOT NULL AND p.page_content_json::text LIKE '%shirtSize%'`));
  const today = nzToday();
  const by = new Map<string, Group>();
  for (const c of camps) {
    const pc = campPageContentOf(c.pc);
    if (!campShirtSize(pc).ask) continue;
    if (c.last_day && c.last_day < today) continue; // camp over: the list is final, leave the job alone
    const key = shirtOrderGroup(pc, c.id);
    const g: Group = by.get(key) ?? { key, programIds: [], names: [], orgName: c.org_name || "Holiday camp", first: null, last: null };
    g.programIds.push(Number(c.id));
    g.names.push(String(c.name));
    const t = pc?.shirtSize?.orderTitle;
    if (typeof t === "string" && t.trim()) g.title = t.trim().slice(0, 80);
    if (c.first_day && (!g.first || c.first_day < g.first)) g.first = c.first_day;
    if (c.last_day && (!g.last || c.last_day > g.last)) g.last = c.last_day;
    by.set(key, g);
  }
  return Array.from(by.values());
}

async function campersOf(exec: any, programIds: number[]): Promise<Camper[]> {
  const r = rows(await exec.execute(sql`
    SELECT DISTINCT c.id, trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')) AS name, coalesce(c.shirt_size,'') AS size
      FROM registrations r
      JOIN registration_items ri ON ri.registration_id = r.id
      JOIN children c ON c.id = ri.child_id
     WHERE r.program_id IN (${sql.join(programIds.map((i) => sql`${i}`), sql`, `)})
       AND r.status::text IN ${sql.raw(SHIRT_STATUS_SQL)}
     ORDER BY c.id`));
  return r.map((x) => ({ childId: Number(x.id), name: String(x.name || ""), size: String(x.size || "") }));
}

async function writeLines(tx: any, orderId: number, t: Tally) {
  await tx.execute(sql`DELETE FROM print_order_items WHERE order_id = ${orderId}`);
  for (const l of sizeLines(t)) {
    await tx.execute(sql`
      INSERT INTO print_order_items (order_id, material_name, description, quantity, config_json, unit_price_cents, subtotal_cents)
      VALUES (${orderId}, ${"Camp shirt — " + l.label}, ${l.names.join(", ")}, ${l.qty},
              ${JSON.stringify({ campShirt: true, size: l.size || null })}::jsonb, 0, 0)`);
  }
}

export interface SweepResult { group: string; action: "created" | "updated" | "noted" | "unchanged" | "skipped"; orderId?: number; shirts: number; note?: string }

/** One pass. Safe to run any time; does nothing while another machine holds the lock. */
export async function syncCampShirtOrders(opts: { dryRun?: boolean } = {}): Promise<SweepResult[]> {
  return db.transaction((tx) => syncCampShirtOrdersIn(tx, opts));
}

/** The sweep inside a caller's transaction (the rehearsal script runs it and rolls back). */
export async function syncCampShirtOrdersIn(tx: any, opts: { dryRun?: boolean } = {}): Promise<SweepResult[]> {
  {
    const got = rows(await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS ok`))[0]?.ok;
    if (!got) return [];
    const up = rows(await tx.execute(sql`SELECT id FROM organizations WHERE slug = 'united-prints' LIMIT 1`))[0];
    if (!up) throw new Error("United Prints workspace not found");
    const out: SweepResult[] = [];

    for (const g of await shirtGroups(tx)) {
      const tally = tallyOf(await campersOf(tx, g.programIds));
      const n = totalShirts(tally);
      const link = rows(await tx.execute(sql`
        SELECT l.print_order_id, l.tally_json, o.status::text AS status
          FROM camp_shirt_orders l LEFT JOIN print_orders o ON o.id = l.print_order_id
         WHERE l.group_key = ${g.key}`))[0];
      const dates = g.first ? (g.last && g.last !== g.first ? `${dayLabel(g.first)} – ${dayLabel(g.last)}` : dayLabel(g.first)) : "";
      const title = `${g.title || g.names.join(" + ")} — camp shirts (${n})`;
      const description = orderDescription(g.names, dates, tally);

      if (link && link.print_order_id == null) { out.push({ group: g.key, action: "skipped", shirts: n, note: "job deleted on the board; not recreated" }); continue; }
      if (!link) {
        if (n === 0) { out.push({ group: g.key, action: "unchanged", shirts: 0, note: "no paid campers yet" }); continue; }
        if (opts.dryRun) { out.push({ group: g.key, action: "created", shirts: n, note: "dry run" }); continue; }
        const orderNumber = await nextPrintOrderNumber(tx);
        const [order] = rows(await tx.execute(sql`
          INSERT INTO print_orders (organization_id, order_number, customer_name, title, description, status, amount,
                                    subtotal_cents, gst_cents, total_cents, paid_cents, delivery_method, magic_link_token,
                                    due_date, notes)
          VALUES (${up.id}, ${orderNumber}, ${g.orgName}, ${title}, ${description}, 'confirmed', '0.00', 0, 0, 0, 0, 'pickup',
                  ${crypto.randomBytes(24).toString("hex")}, ${shirtsNeededBy(g.first)},
                  ${"Made automatically from holiday camp bookings. Needed by the day before the camp starts."})
          RETURNING id`));
        await writeLines(tx, order.id, tally);
        await tx.execute(sql`INSERT INTO print_order_events (order_id, event_type, notes, metadata_json)
          VALUES (${order.id}, 'created', ${`Made from ${n} paid camp booking${n === 1 ? "" : "s"}.`}, ${JSON.stringify({ campShirts: g.key, programIds: g.programIds })}::jsonb)`);
        await tx.execute(sql`INSERT INTO camp_shirt_orders (group_key, print_order_id, tally_json) VALUES (${g.key}, ${order.id}, ${JSON.stringify(tally)}::jsonb)`);
        out.push({ group: g.key, action: "created", orderId: order.id, shirts: n });
        continue;
      }

      const before: Tally = (typeof link.tally_json === "string" ? JSON.parse(link.tally_json) : link.tally_json) || {};
      const change = diffTally(before, tally);
      if (changeIsEmpty(change)) { out.push({ group: g.key, action: "unchanged", orderId: link.print_order_id, shirts: n }); continue; }
      if (link.status === "cancelled") { out.push({ group: g.key, action: "skipped", orderId: link.print_order_id, shirts: n, note: "job cancelled" }); continue; }
      if (opts.dryRun) { out.push({ group: g.key, action: "updated", orderId: link.print_order_id, shirts: n, note: changeText(change) }); continue; }

      const orderId = Number(link.print_order_id);
      const editable = EDITABLE_ORDER_STATUSES.has(String(link.status));
      if (editable) {
        await writeLines(tx, orderId, tally);
        await tx.execute(sql`UPDATE print_orders SET title = ${title}, description = ${description}, updated_at = now() WHERE id = ${orderId}`);
      } else {
        await tx.execute(sql`UPDATE print_orders SET updated_at = now() WHERE id = ${orderId}`);
      }
      const head = editable ? "Shirt list updated." : `⚠ Changed after printing started: the lines were NOT changed. Now ${n} shirts in total.`;
      await tx.execute(sql`INSERT INTO print_order_events (order_id, event_type, notes, metadata_json)
        VALUES (${orderId}, 'note_added', ${head + "\n" + changeText(change)}, ${JSON.stringify({ campShirts: g.key, ...change })}::jsonb)`);
      await tx.execute(sql`UPDATE camp_shirt_orders SET tally_json = ${JSON.stringify(tally)}::jsonb, updated_at = now() WHERE group_key = ${g.key}`);
      out.push({ group: g.key, action: editable ? "updated" : "noted", orderId, shirts: n, note: changeText(change) });
    }
    return out;
  }
}

export function startCampShirtOrdersCron() {
  if (process.env.CAMP_SHIRT_ORDERS === "0") { console.log("[camp-shirts] off (CAMP_SHIRT_ORDERS=0)"); return; }
  const run = () => syncCampShirtOrders()
    .then((r) => { const did = r.filter((x) => x.action !== "unchanged"); if (did.length) console.log("[camp-shirts]", JSON.stringify(did)); })
    .catch((e) => console.error("[camp-shirts] sweep failed:", e?.message || e));
  setInterval(run, 5 * 60 * 1000);
  setTimeout(run, 60 * 1000);
  console.log("[camp-shirts] sweep on (every 5 min)");
}
