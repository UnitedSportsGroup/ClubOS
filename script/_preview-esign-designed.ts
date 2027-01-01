// Draw what the designed signed copy of an existing document would look like,
// to a local file. Reads only; changes nothing.
//   npx tsx --env-file=.env script/_preview-esign-designed.ts <docId> <base.pdf> <layout.json> <out.pdf>
import fs from "fs";
import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { esignDocuments, esignSigners } from "../shared/schema";
import { stampDesignedPdf } from "../server/esign-designed-pdf";

const [docId, pdfPath, layoutPath, out] = process.argv.slice(2);
const [doc] = await db.select().from(esignDocuments).where(eq(esignDocuments.id, Number(docId)));
const signers = await db.select().from(esignSigners).where(eq(esignSigners.documentId, doc.id)).orderBy(esignSigners.signingOrder, esignSigners.id);
const primary: any = signers.find((s: any) => s.isFormSigner) ?? signers[0];
const counter: any = signers.find((s) => s.id !== primary.id);
const fd = (primary.formData ?? {}) as Record<string, any>;
const stamp = (d: any) => d ? new Date(d).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", dateStyle: "long", timeStyle: "short" }) + " NZT" : "";
const text: Record<string, string | null> = {};
for (const [k, v] of Object.entries(fd)) if (typeof v === "string" && !v.startsWith("data:")) text[k] = v;
Object.assign(text, { sg_club_name: counter?.signatureName, sg_club_date: stamp(counter?.signedAt), sg_player_name: primary.signatureName, sg_player_date: stamp(primary.signedAt) });
if (process.env.LONG) Object.assign(text, { player_name: "Tāne Māhuta-Whatuira Ngāti Kahungunu Featherstonehaugh-Cholmondeley the Third of Ōtautahi", address: "Flat 12B, 1482 Yaldhurst Road, Yaldhurst, Christchurch 7676, Canterbury, New Zealand, down the long shared driveway past the third gate and the red letterbox on the left", medical: "Asthma (carries a blue inhaler), allergic to penicillin and bee stings, EpiPen in the kit bag, wears contact lenses, recovering from an ankle sprain", sg_guardian_name: "Sample Parent · Mother", sg_guardian_date: stamp(primary.signedAt) });
const bytes = await stampDesignedPdf({
  basePdf: fs.readFileSync(pdfPath), layout: JSON.parse(fs.readFileSync(layoutPath, "utf8")), text,
  images: { sg_club_sig: counter?.signatureImage, sg_player_sig: primary.signatureImage, sg_guardian_sig: process.env.LONG ? primary.signatureImage : fd.guardian_signature },
  typedFallback: { sg_club_sig: counter?.signatureName, sg_player_sig: primary.signatureName },
});
fs.writeFileSync(out, bytes);
console.log("wrote", out, Math.round(bytes.length / 1024), "KB", "· dob raw:", fd.dob);
process.exit(0);
