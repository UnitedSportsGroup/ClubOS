// A name Helvetica cannot draw must never stop an agreement completing.
//   npx tsx script/_test-esign-pdf-names.ts
import { renderNativePdf } from "../server/esign-native-pdf";
import { buildSignedPdf } from "../server/esign-pdf";
import { pdfSafe } from "../server/pdf-safe";
let fail = 0;
const check = (name: string, ok: boolean) => { console.log(ok ? "  ok  " : "  FAIL", name); if (!ok) fail++; };
check("macron becomes its base letter", pdfSafe("Tāne Māhuta") === "Tane Mahuta");
check("Polish ł and Chinese do not throw", pdfSafe("Łukasz 王小明") === "?ukasz ???");
check("plain text untouched", pdfSafe("Zoë O’Brien – U15 • $830") === "Zoë O’Brien – U15 • $830");
const names = ["Tāne Māhuta", "Łukasz Żółć", "王小明", "Siaosi Fa‘asavalu", "Nguyễn Văn"];
for (const n of names) {
  try {
    const src = await renderNativePdf({
      brand: { orgLabel: "Christchurch United" }, settings: { detailsHeading: "Player details" },
      content: { docTitle: "Test", partiesIntro: ["{{player_name}} (“the Player”)"], sections: [{ heading: "One", items: [{ kind: "p", text: "Words." }] }], signAck: "Ack." } as any,
      values: { player_name: n }, formSpec: [{ key: "player_name", label: "Player’s full name", type: "text" }], formData: { player_name: n },
      refereeEmail: "a@b.co", parties: [{ role: "The Club", name: "Paul", signedAt: new Date() }, { role: "The Player", name: n, signedAt: new Date() }],
      guardian: { name: n, relationship: "Māmā", signatureImage: null, signedAt: new Date() }, logoBytes: null, envelopeId: 1,
    });
    const out = await buildSignedPdf({ sourcePdf: src, title: `Agreement — ${n}`, docHash: "x", envelopeId: 1, signers: [{ name: n, email: "a@b.co", signatureName: n, signatureImage: null, signedAt: new Date(), viewedAt: new Date(), ip: "1.1.1.1" }] as any });
    check(`signed PDF builds for "${n}"`, out.length > 1000);
  } catch (e: any) { check(`signed PDF builds for "${n}" (${e.message})`, false); }
}
console.log(fail ? `${fail} FAILED` : "all passed"); process.exit(fail ? 1 : 0);
