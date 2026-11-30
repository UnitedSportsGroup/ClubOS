// Put the NZF Club Integration Deed (Christchurch United FC) into ClubOS e-Sign
// for the club's two authorised signatories, and print their signing links.
//
// Deliberately NO email: the document is marked "sent" and the two links are
// handed to Daniel, who sends them himself (WhatsApp). The signers can sign in
// any order (sequential = false). When the second one signs, e-Sign finalises
// the PDF (signatures stamped + Certificate of Completion) and emails it to
// both signers and the sender (users.id 1, daniel@cufc.co.nz).
//
// Usage (from apps/clubos):
//   npx tsx --env-file=.env script/create-nzf-deed-esign.ts --pdf <deed.pdf> --fields <fields.json> [--commit]
// Dry-run by default. Refuses to create a second live copy of the same title.

import { Pool } from "pg";
import crypto from "crypto";
import fs from "fs";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const ORG_ID = 1; // Christchurch United
const TITLE = "NZF Club Integration Deed — Christchurch United FC (2026)";
const MESSAGE =
  "NZ Football's Club Integration Deed for Christchurch United — the agreement that lets ClubOS push our registrations into Sporty. Reviewed in full; the committee has resolved to sign it as sent. Please sign as an authorised signatory of Christchurch United Football Club Incorporated.";
const SENDER_EMAIL = "daniel@cufc.co.nz";
const SIGNERS = [
  { owner: "slava", name: "Slava Meyn", email: "slava.meyn.888@gmail.com", order: 0 },
  { owner: "ryan", name: "Ryan Edwards", email: "ryan@cufc.co.nz", order: 1 },
];

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const commit = process.argv.includes("--commit");

async function main() {
  const pdfPath = arg("--pdf"); const fieldsPath = arg("--fields");
  if (!pdfPath || !fieldsPath) throw new Error("Usage: --pdf <deed.pdf> --fields <fields.json> [--commit]");
  const pdfBuf = fs.readFileSync(pdfPath);
  if (pdfBuf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("Not a PDF");
  const meta = JSON.parse(fs.readFileSync(fieldsPath, "utf8"));
  const fields: any[] = meta.fields;
  for (const f of fields) {
    if (!SIGNERS.find((s) => s.owner === f.owner)) throw new Error(`field owner ${f.owner} unknown`);
    for (const k of ["x", "y", "w", "h"]) if (!(f[k] >= 0 && f[k] <= 1)) throw new Error(`field ${f.label} ${k} out of range`);
  }
  const docHash = crypto.createHash("sha256").update(pdfBuf).digest("hex");

  const client = await pool.connect();
  try {
    const sender = (await client.query(`SELECT id, email FROM users WHERE lower(email) = $1`, [SENDER_EMAIL])).rows[0];
    if (!sender) throw new Error(`sender ${SENDER_EMAIL} not in users`);
    const dup = (await client.query(
      `SELECT id, status FROM esign_documents WHERE organization_id = $1 AND title = $2 AND status NOT IN ('voided') ORDER BY id DESC`,
      [ORG_ID, TITLE],
    )).rows;
    if (dup.length) throw new Error(`A live copy already exists: e-Sign doc #${dup[0].id} (${dup[0].status}). Void it first.`);

    console.log(`${commit ? "CREATING" : "DRY RUN"}: "${TITLE}" · org ${ORG_ID} · ${pdfBuf.length} bytes · sha256 ${docHash.slice(0, 12)}… · ${fields.length} fields · sender users.id ${sender.id}`);
    for (const s of SIGNERS) console.log(`  signer ${s.order}: ${s.name} <${s.email}> — ${fields.filter((f) => f.owner === s.owner).map((f) => f.type).join(" + ")}`);
    if (!commit) { console.log("Dry run only. Re-run with --commit."); return; }

    await client.query("BEGIN");
    const doc = (await client.query(
      `INSERT INTO esign_documents (organization_id, title, message, status, sequential, source_file_name, source_pdf, doc_hash, created_by, sent_at)
       VALUES ($1, $2, $3, 'sent', false, $4, $5, $6, $7, now()) RETURNING id`,
      [ORG_ID, TITLE, MESSAGE, "NZF-Club-Integration-Deed-CUFC-for-signing.pdf", pdfBuf.toString("base64"), docHash, sender.id],
    )).rows[0];
    const ids: Record<string, { id: number; token: string }> = {};
    for (const s of SIGNERS) {
      const token = crypto.randomBytes(24).toString("hex");
      const r = await client.query(
        `INSERT INTO esign_signers (document_id, organization_id, name, email, signing_order, status, token)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6) RETURNING id`,
        [doc.id, ORG_ID, s.name, s.email, s.order, token],
      );
      ids[s.owner] = { id: r.rows[0].id, token };
    }
    for (const f of fields) {
      await client.query(
        `INSERT INTO esign_fields (document_id, signer_id, page, x, y, w, h, type, required, label)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [doc.id, ids[f.owner].id, f.page, f.x, f.y, f.w, f.h, f.type, f.required !== false, f.label],
      );
    }
    await client.query(`INSERT INTO esign_events (document_id, type, actor_email, meta) VALUES ($1, 'created', $2, $3)`,
      [doc.id, sender.email, JSON.stringify({ signers: SIGNERS.length, source: "create-nzf-deed-esign" })]);
    await client.query(`INSERT INTO esign_events (document_id, type, actor_email, meta) VALUES ($1, 'sent', $2, $3)`,
      [doc.id, sender.email, JSON.stringify({ via: "signing links handed to Daniel for WhatsApp; no invite emails sent", source: "create-nzf-deed-esign" })]);
    await client.query("COMMIT");

    const base = (process.env.APP_URL || "https://app.usg.co.nz").replace(/\/+$/, "");
    console.log(`\nCreated e-Sign doc #${doc.id} (status sent, no emails).`);
    for (const s of SIGNERS) console.log(`${s.name}: ${base}/sign/${ids[s.owner].token}`);
    console.log(`Admin: ${base}/admin/esign (Christchurch United workspace) → doc #${doc.id}`);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
