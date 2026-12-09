// ─────────────────────────────────────────────────────────────────────────────
// UNITED PRINTS — payment links. The ONE place a payment link's money is worked
// out, used by the admin form (to show the total as Dima types) and by the
// server (which re-prices every link from the lines it is sent, so what the
// customer is charged can never differ from what Dima saw).
//
// Dima types each line's price EACH, INCLUDING GST — the number a NZ customer
// is quoted. GST is taken out of the whole total once (3/23), never line by
// line, so the GST on the receipt is the GST on the total.
// ─────────────────────────────────────────────────────────────────────────────

export const PAYMENT_LINK_MAX_LINES = 30;
export const PAYMENT_LINK_MAX_QTY = 10_000;
/** $50,000 incl GST. A bigger job is a Xero invoice and a conversation. */
export const PAYMENT_LINK_MAX_TOTAL_CENTS = 5_000_000;

export type PaymentLinkLineInput = {
  description: string;
  quantity: number;
  unitInclGstCents: number;
};

export type PaymentLinkLine = PaymentLinkLineInput & {
  lineInclGstCents: number;
  /** ex-GST share of this line; the lines' ex-GST figures add to subtotalExGstCents exactly. */
  lineExGstCents: number;
};

export type PaymentLinkPrice = {
  lines: PaymentLinkLine[];
  totalCents: number;
  gstCents: number;
  subtotalExGstCents: number;
};

export type PaymentLinkMode = "card" | "xero";

export const gstOf = (inclCents: number) => Math.round((inclCents * 3) / 23);

/** Clean what a browser sent. Returns an error message, or the clean lines. */
export function cleanPaymentLinkLines(raw: unknown): { error: string } | { lines: PaymentLinkLineInput[] } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: "Add at least one item." };
  if (raw.length > PAYMENT_LINK_MAX_LINES) return { error: `A link can hold up to ${PAYMENT_LINK_MAX_LINES} items.` };
  const lines: PaymentLinkLineInput[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    const n = i + 1;
    const description = typeof (r as any)?.description === "string" ? (r as any).description.trim().slice(0, 300) : "";
    const quantity = Number((r as any)?.quantity);
    const unit = Number((r as any)?.unitInclGstCents);
    if (!description) return { error: `Item ${n} needs a description.` };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > PAYMENT_LINK_MAX_QTY) return { error: `Item ${n}: quantity must be a whole number from 1 to ${PAYMENT_LINK_MAX_QTY}.` };
    if (!Number.isInteger(unit) || unit < 1) return { error: `Item ${n} needs a price above $0.` };
    lines.push({ description, quantity, unitInclGstCents: unit });
  }
  return { lines };
}

export function pricePaymentLink(lines: PaymentLinkLineInput[]): PaymentLinkPrice {
  const priced = lines.map((l) => ({ ...l, lineInclGstCents: l.unitInclGstCents * l.quantity, lineExGstCents: 0 }));
  const totalCents = priced.reduce((s, l) => s + l.lineInclGstCents, 0);
  const gstCents = gstOf(totalCents);
  const subtotalExGstCents = totalCents - gstCents;
  // Each line's ex-GST share; whatever rounding leaves over sits on the last line.
  let used = 0;
  priced.forEach((l, i) => {
    l.lineExGstCents = i === priced.length - 1 ? subtotalExGstCents - used : l.lineInclGstCents - gstOf(l.lineInclGstCents);
    used += l.lineExGstCents;
  });
  return { lines: priced, totalCents, gstCents, subtotalExGstCents };
}

/** "$1,234.50" */
export function nzd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Where a customer pays. ClubOS serves the print shop's own host. */
export const PAYMENT_LINK_BASE = "https://shop.unitedprints.co.nz/print/pay";
export const paymentLinkUrl = (token: string) => `${PAYMENT_LINK_BASE}/${token}`;
