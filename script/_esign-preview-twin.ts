// Make a PREVIEW twin of an e-Sign document: same PDF, same field boxes, but every
// signer is the person previewing (default daniel@cufc.co.nz), so they can open the
// links freely without stamping "viewed" on the real signers' links.
//
//   npx tsx --env-file=.env script/_esign-preview-twin.ts --pdf <file.pdf> --fields <fields.json> --title "<real title>" [--email daniel@cufc.co.nz] [--org 1] --commit
//   npx tsx --env-file=.env script/_esign-preview-twin.ts --void <docId>        # throw the preview away afterwards
//
// The fields JSON is the same shape create-nzf-deed-esign.ts takes: { fields:[{owner,page,x,y,w,h,type,label,required}] }.
// Signer names come from --signer "<owner>=<Display name>" (repeatable); the preview names say PREVIEW.

import { Pool } from "pg";
import crypto from "crypto";
import fs from "fs";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

function arg(flag: string): string | undefined { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : undefined; }
function args(flag: string): string[] { const out: string[] = []; process.argv.forEach((a, i) => { if (a === flag && process.argv[i + 1]) out.push(process.argv[i + 1]); }); return out; }
const commit = process.argv.includes("--commit");

async function voidDoc(id: number) {
  const c = await pool.connect();
  try {
    const d = (await c.query(`SELECT id, title, status FROM esign_documents WHERE id = $1`, [id])).rows[0];
    if (!d) throw new Error(`no doc #${id}`);
    if (!/PREVIEW/i.test(d.title)) throw new Error(`#${id} "${d.title}" is not a preview twin — refusing to void it from here`);
    await c.query("BEGIN");
    await c.query(`UPDATE esign_documents SET status = 'voided' WHERE id = $1`, [id]);
    await c.query(`INSERT INTO esign_events (document_id, type, actor_email, meta) VALUES ($1, 'voided', 'daniel@cufc.co.nz', $2)`,
      [id, JSON.stringify({ reason: "preview twin, no longer needed", source: "_esign-preview-twin" })]);
    await c.query("COMMIT");
    console.log(`Voided preview doc #${id} ("${d.title}", was ${d.status}). Its links now refuse.`);
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

async function main() {
  const v = arg("--void");
  if (v) { await voidDoc(Number(v)); return; }

  const pdfPath = arg("--pdf"); const fieldsPath = arg("--fields"); const realTitle = arg("--title");
  if (!pdfPath || !fieldsPath || !realTitle) throw new Error("Usage: --pdf <pdf> --fields <json> --title <real title> [--email] [--org] --signer owner=Name ... --commit");
  const email = (arg("--email") || "daniel@cufc.co.nz").toLowerCase();
  const orgId = Number(arg("--org") || 1);
  const names: Record<string, string> = {};
  for (const s of args("--signer")) { const [k, ...rest] = s.split("="); names[k] = rest.join("="); }

  const pdfBuf = fs.readFileSync(pdfPath);
  if (pdfBuf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("Not a PDF");
  const fields: any[] = JSON.parse(fs.readFileSync(fieldsPath, "utf8")).fields;
  const owners = Array.from(new Set(fields.map((f) => f.owner as string)));
  for (const o of owners) if (!names[o]) throw new Error(`no --signer ${o}=<Name> given`);
  const docHash = crypto.createHash("sha256").update(pdfBuf).digest("hex");
  const title = `PREVIEW ONLY — ${realTitle} — Daniel's test copy, void after looking`;
  const message = `This is a PREVIEW copy for checking how the signing page looks. It is not the real document and nothing signed here counts. The real one is sent separately.`;

  const client = await pool.connect();
  try {
    const sender = (await client.query(`SELECT id, email FROM users WHERE lower(email) = $1`, [email])).rows[0];
    if (!sender) throw new Error(`${email} not in users`);
    console.log(`${commit ? "CREATING" : "DRY RUN"}: "${title}" · org ${orgId} · sha256 ${docHash.slice(0, 12)}… · ${fields.length} fields · all signers = ${email}`);
    for (const o of owners) console.log(`  ${o}: "${names[o]} (PREVIEW — what ${names[o].split(" ")[0]} will see)" — ${fields.filter((f) => f.owner === o).map((f) => f.type).join(" + ")}`);
    if (!commit) { console.log("Dry run. Re-run with --commit."); return; }

    await client.query("BEGIN");
    const doc = (await client.query(
      `INSERT INTO esign_documents (organization_id, title, message, status, sequential, source_file_name, source_pdf, doc_hash, created_by, sent_at)
       VALUES ($1, $2, $3, 'sent', false, $4, $5, $6, $7, now()) RETURNING id`,
      [orgId, title, message, "PREVIEW-" + pdfPath.split("/").pop(), pdfBuf.toString("base64"), docHash, sender.id],
    )).rows[0];
    const ids: Record<string, { id: number; token: string }> = {};
    let order = 0;
    for (const o of owners) {
      const token = crypto.randomBytes(24).toString("hex");
      const r = await client.query(
        `INSERT INTO esign_signers (document_id, organization_id, name, email, signing_order, status, token)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6) RETURNING id`,
        [doc.id, orgId, `${names[o]} (PREVIEW — what ${names[o].split(" ")[0]} will see)`, email, order++, token],
      );
      ids[o] = { id: r.rows[0].id, token };
    }
    for (const f of fields) {
      await client.query(
        `INSERT INTO esign_fields (document_id, signer_id, page, x, y, w, h, type, required, label)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [doc.id, ids[f.owner].id, f.page, f.x, f.y, f.w, f.h, f.type, f.required !== false, f.label],
      );
    }
    await client.query(`INSERT INTO esign_events (document_id, type, actor_email, meta) VALUES ($1, 'created', $2, $3)`,
      [doc.id, sender.email, JSON.stringify({ preview_of_title: realTitle, source: "_esign-preview-twin" })]);
    await client.query(`INSERT INTO esign_events (document_id, type, actor_email, meta) VALUES ($1, 'sent', $2, $3)`,
      [doc.id, sender.email, JSON.stringify({ via: "preview twin; links handed to Daniel only; no emails", source: "_esign-preview-twin" })]);
    await client.query("COMMIT");

    const base = (process.env.APP_URL || "https://app.usg.co.nz").replace(/\/+$/, "");
    console.log(`\nCreated PREVIEW doc #${doc.id} (status sent, no emails).`);
    for (const o of owners) console.log(`${names[o]}'s view: ${base}/sign/${ids[o].token}`);
    console.log(`Void it afterwards: npx tsx --env-file=.env script/_esign-preview-twin.ts --void ${doc.id}`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; } finally { client.release(); await pool.end(); }
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
