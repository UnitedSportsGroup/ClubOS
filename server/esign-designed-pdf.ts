// Stamps a signer's answers and the drawn signatures into a DESIGNED agreement
// PDF (see shared/esign-design.ts). Nothing here typesets the agreement itself:
// the words are already on the pages; only the empty slots are filled.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { EsignDesignLayout } from "@shared/esign-design";

const INK = rgb(0.1, 0.13, 0.25);

function decodePng(b64: string): Uint8Array {
  const raw = b64.includes(",") ? b64.split(",")[1] : b64;
  return Uint8Array.from(Buffer.from(raw, "base64"));
}

/** Helvetica holds Western European letters only. A macron or other mark it lacks is drawn as its base letter. */
function drawable(s: string, font: PDFFont): string {
  let out = "";
  for (const ch of String(s).replace(/[\r\n\t]+/g, " ")) {
    try { font.encodeText(ch); out += ch; continue; } catch { /* try the base letter */ }
    const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    try { if (base) { font.encodeText(base); out += base; continue; } } catch { /* not drawable */ }
    out += "?";
  }
  return out.replace(/\s+/g, " ").trim();
}

function wrap(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    const probe = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(probe, size) <= maxW) line = probe;
    else { if (line) out.push(line); line = w; }
  }
  if (line) out.push(line);
  return out;
}

export async function stampDesignedPdf(opts: {
  basePdf: Uint8Array | Buffer;
  layout: EsignDesignLayout;
  text: Record<string, string | null | undefined>;
  images: Record<string, string | null | undefined>;   // slot → PNG data URL / base64
  typedFallback?: Record<string, string | null | undefined>; // slot → name to write when no signature was drawn
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(opts.basePdf);
  const pages = pdf.getPages();
  if (pages.length !== opts.layout.pageCount) throw new Error("designed PDF and its layout disagree on page count");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);

  for (const [key, slot] of Object.entries(opts.layout.slots)) {
    const page = pages[slot.page];
    if (!page) continue;
    const ph = page.getSize().height;

    if (key.endsWith("_sig")) {
      const img = opts.images[key];
      const typed = opts.typedFallback?.[key];
      if (img) {
        try {
          const png = await pdf.embedPng(decodePng(img));
          const s = Math.min(slot.w / png.width, slot.h / png.height);
          const w = png.width * s, h = png.height * s;
          page.drawImage(png, { x: slot.x + (slot.w - w) / 2, y: ph - slot.y - slot.h + (slot.h - h) / 2, width: w, height: h });
          continue;
        } catch { /* unreadable image: fall through to the typed name */ }
      }
      if (typed) {
        const t = drawable(typed, italic);
        let size = 15;
        while (size > 8 && italic.widthOfTextAtSize(t, size) > slot.w) size -= 0.5;
        page.drawText(t, { x: slot.x, y: ph - slot.y - slot.h / 2 - size * 0.3, size, font: italic, color: INK });
      }
      continue;
    }

    const raw = opts.text[key];
    if (raw == null || String(raw).trim() === "") continue;
    const value = drawable(String(raw), font);
    const maxLines = Math.max(1, slot.lines ?? 1);
    let size = slot.size ?? 10;
    let lines = wrap(value, font, size, slot.w);
    while (lines.length > maxLines && size > 7.5) { size -= 0.5; lines = wrap(value, font, size, slot.w); }
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      let last = lines[maxLines - 1];
      while (last.length > 1 && font.widthOfTextAtSize(`${last}…`, size) > slot.w) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
    // The slot's y/h are the box of a small marker on the first line; centre our text on that line.
    let baseline = ph - (slot.y + slot.h / 2) - size * 0.35;
    for (const l of lines) {
      page.drawText(l, { x: slot.x, y: baseline, size, font, color: INK });
      baseline -= size * 1.3;
    }
  }
  return pdf.save();
}
