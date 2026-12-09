// Price rules for United Prints payment links. Run: npx tsx script/_test-print-payment-links.ts
import { cleanPaymentLinkLines, pricePaymentLink, gstOf } from "../shared/print-payment-links";
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { c ? pass++ : (fail++, console.log("FAIL", m)); };
const p1 = pricePaymentLink([{ description: "Banner", quantity: 2, unitInclGstCents: 11500 }]);
ok(p1.totalCents === 23000, "total = qty × each");
ok(p1.gstCents === 3000, "GST = 3/23 of total");
ok(p1.subtotalExGstCents === 20000, "ex GST");
const p2 = pricePaymentLink([
  { description: "A", quantity: 3, unitInclGstCents: 333 },
  { description: "B", quantity: 7, unitInclGstCents: 1999 },
  { description: "C", quantity: 1, unitInclGstCents: 1 },
]);
ok(p2.lines.reduce((s, l) => s + l.lineExGstCents, 0) === p2.subtotalExGstCents, "lines' ex-GST add up exactly");
ok(p2.gstCents === gstOf(p2.totalCents), "GST taken once, on the total");
ok(p2.totalCents === 999 + 13993 + 1, "total");
ok("error" in cleanPaymentLinkLines([]), "no items refused");
ok("error" in cleanPaymentLinkLines([{ description: "x", quantity: 0, unitInclGstCents: 100 }]), "qty 0 refused");
ok("error" in cleanPaymentLinkLines([{ description: "x", quantity: 1.5, unitInclGstCents: 100 }]), "fractional qty refused");
ok("error" in cleanPaymentLinkLines([{ description: "x", quantity: 1, unitInclGstCents: 0 }]), "$0 refused");
ok("error" in cleanPaymentLinkLines([{ description: "x", quantity: 1, unitInclGstCents: -500 }]), "negative refused");
ok("error" in cleanPaymentLinkLines([{ description: "  ", quantity: 1, unitInclGstCents: 100 }]), "blank description refused");
ok("error" in cleanPaymentLinkLines([{ description: "x", quantity: 1, unitInclGstCents: 10.5 }]), "part-cent refused");
const good = cleanPaymentLinkLines([{ description: "  Mesh banner  ", quantity: "2" as any, unitInclGstCents: "1500" as any }]);
ok("lines" in good && good.lines[0].description === "Mesh banner" && good.lines[0].quantity === 2, "trims + numbers");
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
