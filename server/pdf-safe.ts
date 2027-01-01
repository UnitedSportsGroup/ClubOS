// pdf-lib's built-in Helvetica can draw Western European letters only. Asking it
// for anything else (a macron: "Tāne", a Polish ł, Chinese) THROWS, which used to
// stop an e-Sign agreement completing after the person had already signed.
// A letter it lacks is drawn as its base letter (ā → a); anything else as "?".
const WIN_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const ok = (ch: string) => {
  const c = ch.codePointAt(0)!;
  return ch === "\n" || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_EXTRA.includes(ch);
};
export function pdfSafe(s: unknown): string {
  let out = "";
  for (const ch of Array.from(String(s ?? ""))) {
    if (ok(ch)) { out += ch; continue; }
    if (ch === "\t" || ch === "\r") { out += " "; continue; }
    const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    out += base && Array.from(base).every(ok) ? base : "?";
  }
  return out;
}
