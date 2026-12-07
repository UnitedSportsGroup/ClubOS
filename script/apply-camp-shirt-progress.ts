// Applies migrations/2026-12-07_camp_shirt_progress.sql (additive: two columns on camp_shirt_orders).
import fs from "fs"; import { sql } from "drizzle-orm"; import { db } from "../server/db";
await db.execute(sql.raw(fs.readFileSync("migrations/2026-12-07_camp_shirt_progress.sql", "utf8")));
const r: any = await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'camp_shirt_orders' ORDER BY ordinal_position`);
console.log((r.rows ?? r).map((x: any) => x.column_name).join(", "));
process.exit(0);
