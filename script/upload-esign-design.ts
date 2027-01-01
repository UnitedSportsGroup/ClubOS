// Attach (or replace) the designed PDF a native e-Sign template's signed copies
// are stamped onto. See shared/esign-design.ts.
//
//   npx tsx --env-file=.env script/upload-esign-design.ts <templateId> <base.pdf> <layout.json> [--commit]
//
// Run it AFTER the template's words are saved: it records the words the template
// has now, and the design is only used while they stay the same. Dry run by default.
import fs from "fs";
import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { esignTemplates, esignTemplateDesigns } from "../shared/schema";
import { esignDesignKey, ESIGN_DESIGN_BOX_SLOTS } from "../shared/esign-design";

const [idArg, pdfPath, layoutPath] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const commit = process.argv.includes("--commit");
if (!idArg || !pdfPath || !layoutPath) { console.error("usage: upload-esign-design.ts <templateId> <base.pdf> <layout.json> [--commit]"); process.exit(1); }

const [tpl] = await db.select().from(esignTemplates).where(eq(esignTemplates.id, Number(idArg)));
if (!tpl) { console.error(`no template ${idArg}`); process.exit(1); }
const pdf = fs.readFileSync(pdfPath);
const layout = JSON.parse(fs.readFileSync(layoutPath, "utf8"));
const formKeys = ((tpl.form ?? []) as any[]).map((f) => String(f.key));
const missing = [...formKeys, ...ESIGN_DESIGN_BOX_SLOTS].filter((k) => !layout.slots?.[k]);
if (missing.length) { console.error("the layout has no slot for:", missing.join(", ")); process.exit(1); }
const { PDFDocument } = await import("pdf-lib");
const pages = (await PDFDocument.load(pdf)).getPageCount();
if (pages !== layout.pageCount) { console.error(`PDF has ${pages} pages, layout says ${layout.pageCount}`); process.exit(1); }

console.log(`template #${tpl.id} "${tpl.name}" · ${pages} pages · ${Math.round(pdf.length / 1024)} KB · ${Object.keys(layout.slots).length} slots`);
if (!commit) { console.log("dry run: add --commit"); process.exit(0); }
const row = { templateId: tpl.id, contentKey: esignDesignKey(tpl.content, tpl.form), pdfB64: pdf.toString("base64"), layout, updatedAt: new Date() };
await db.insert(esignTemplateDesigns).values(row).onConflictDoUpdate({ target: esignTemplateDesigns.templateId, set: row });
const [back] = await db.select().from(esignTemplateDesigns).where(eq(esignTemplateDesigns.templateId, tpl.id));
console.log(back && back.pdfB64.length === row.pdfB64.length ? "saved and read back" : "SAVE NOT CONFIRMED");
process.exit(0);
