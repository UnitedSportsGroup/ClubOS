// Applies migrations/2026-12-04_camp_shirt_orders.sql, groups the two Queenstown camps into ONE shirt run,
// and shows what the sweep would write. Dry run by default (all in a rolled-back transaction): --commit to keep.
import fs from "fs"; import { sql } from "drizzle-orm"; import { db } from "../server/db"; import { syncCampShirtOrdersIn } from "../server/camp-shirt-orders";
const commit = process.argv.includes("--commit");
const GROUP = "siu-queenstown-2026"; const PROGRAMS = [71, 72];
const rows = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);
class Rollback extends Error {}
try {
  await db.transaction(async (tx) => {
    await tx.execute(sql.raw(fs.readFileSync("migrations/2026-12-04_camp_shirt_orders.sql", "utf8")));
    for (const id of PROGRAMS) {
      const [p] = rows(await tx.execute(sql`SELECT page_content_json AS pc FROM programs WHERE id = ${id}`));
      const pc = typeof p.pc === "string" ? JSON.parse(p.pc) : (p.pc || {});
      if (!pc.shirtSize?.ask) throw new Error(`program ${id} does not ask a shirt size`);
      pc.shirtSize.orderGroup = GROUP;
      pc.shirtSize.orderTitle = "SIU Queenstown Holiday Camp";
      await tx.execute(sql`UPDATE programs SET page_content_json = ${JSON.stringify(pc)} WHERE id = ${id}`);
    }
    const rls = rows(await tx.execute(sql`SELECT relrowsecurity FROM pg_class WHERE relname = 'camp_shirt_orders'`))[0];
    console.log("RLS on:", rls?.relrowsecurity);
    // refusal: a second link to the same order
    const [o] = rows(await tx.execute(sql`SELECT id FROM print_orders ORDER BY id LIMIT 1`));
    await tx.execute(sql`SAVEPOINT s1`);
    await tx.execute(sql`INSERT INTO camp_shirt_orders (group_key, print_order_id) VALUES ('t-a', ${o.id})`);
    try { await tx.execute(sql`INSERT INTO camp_shirt_orders (group_key, print_order_id) VALUES ('t-b', ${o.id})`); console.log("FAIL: duplicate link allowed"); }
    catch { console.log("ok: one order cannot serve two shirt runs"); }
    await tx.execute(sql`ROLLBACK TO SAVEPOINT s1`);
    if (commit) return; // the migration + grouping only; the server makes the job on its first sweep
    // the sweep, for real inside this transaction
    const r1 = await syncCampShirtOrdersIn(tx);
    console.log("sweep 1:", JSON.stringify(r1));
    const oid = r1.find((x) => x.group === GROUP)?.orderId;
    if (oid) {
      const [ord] = rows(await tx.execute(sql`SELECT order_number, title, status::text, due_date::text, customer_name, organization_id, description FROM print_orders WHERE id = ${oid}`));
      console.log(ord);
      for (const it of rows(await tx.execute(sql`SELECT material_name, quantity, description FROM print_order_items WHERE order_id = ${oid} ORDER BY id`))) console.log(" ", it.quantity, "×", it.material_name, "—", it.description);
      const r2 = await syncCampShirtOrdersIn(tx);
      console.log("sweep 2 (nothing changed):", JSON.stringify(r2));
      // simulate a size change and Dima starting to print
      const [kid] = rows(await tx.execute(sql`SELECT (key)::int AS id FROM camp_shirt_orders, jsonb_each(tally_json) WHERE group_key = ${GROUP} LIMIT 1`));
      await tx.execute(sql`UPDATE children SET shirt_size = 'XL' WHERE id = ${kid.id}`);
      const r3 = await syncCampShirtOrdersIn(tx); console.log("sweep 3 (size changed):", JSON.stringify(r3));
      await tx.execute(sql`UPDATE print_orders SET status = 'in_production' WHERE id = ${oid}`);
      await tx.execute(sql`UPDATE children SET shirt_size = 'XXL' WHERE id = ${kid.id}`);
      const r4 = await syncCampShirtOrdersIn(tx); console.log("sweep 4 (after printing started):", JSON.stringify(r4));
      for (const e of rows(await tx.execute(sql`SELECT event_type, notes FROM print_order_events WHERE order_id = ${oid} ORDER BY id`))) console.log("  event:", e.event_type, "|", e.notes.replace(/\n/g, " / "));
      await tx.execute(sql`DELETE FROM print_orders WHERE id = ${oid}`);
      const r5 = await syncCampShirtOrdersIn(tx); console.log("sweep 5 (Dima deleted it):", JSON.stringify(r5));
      if (commit) throw new Error("rehearsal changed data; run without --commit for the rehearsal");
    }
    if (!commit) throw new Rollback();
  });
  console.log("COMMITTED");
} catch (e) { if (e instanceof Rollback) console.log("dry run — rolled back. Re-run with --commit."); else throw e; }
process.exit(0);
