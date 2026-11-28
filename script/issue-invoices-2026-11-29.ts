// Two invoices Daniel asked for on 29 Nov 2026, raised in Xero (org 1, CUFC Inc).
//
//   npx tsx --env-file=.env script/issue-invoices-2026-11-29.ts                    → dry run
//   npx tsx --env-file=.env script/issue-invoices-2026-11-29.ts --commit            → AUTHORISED invoices
//   … --commit --email                                                             → and Xero emails them
//   … --only=trust | --only=aesthetica                                             → one of them
//
// 1. Christchurch United Trust — $33,000 DONATION to CUFC Academy. Malcolm Hinman (mhinman@xtra.co.nz),
//    email 28 Nov 2026 8:54am to Ryan: "arrange for an invoice to be issued for $33,000 as a DONATION to
//    CUFC ACADEMY and we will action on receipt." GST: a donation the trust receives nothing for is not
//    consideration for a supply, so NO GST (tax NONE). Account 112-13 and the "Football Trust" theme, the
//    same as the trust's earlier invoices (INV-16879). Note INV-16953 ($20,000, Jul 2026) was coded GST
//    INCLUSIVE — inconsistent with this; flagged for Victor/Olga.
// 2. Aesthetica Clinic — SIU 2027 front-of-shorts partnership, NZ$15,000 + GST = $17,250. Ryan's WhatsApp
//    27 Nov ("Can you please get me an invoice for Ekow?", email henry@absolutehomeservices.co.nz) and his
//    proposal page (aesthetica.ryan-cf3.workers.dev: $15,000 plus GST, one invoice payable within 14 days).
//    Coded like SMC's INV-15455: account 107, OUTPUT2, tracking Funding → Sponsorship.
//
// Idempotent: refuses to create a second invoice with the same reference for the same contact.
import { withXero } from "../server/xero";

const ISSUED = "2026-11-29";
const BANK = "Payment by bank transfer: Christchurch United Football Club Inc, ANZ 01-0635-0374823-00. Please quote the invoice number.";

type Job = {
  key: string;
  contact: { name: string; firstName?: string; lastName?: string; email: string; existingId?: string };
  reference: string; due: string; theme: string;
  amountTypes: "Exclusive" | "Inclusive" | "NoTax";
  line: { description: string; amount: number; accountCode: string; taxType: string; tracking?: { name: string; option: string }[] };
  expectTotal: number;
};

const JOBS: Job[] = [
  {
    key: "trust",
    contact: { name: "(D) Christchurch United Trust", email: "mhinman@xtra.co.nz", existingId: "ce826eec-334e-4ef7-a25d-67b7fca02bb5" },
    reference: "Donation to CUFC Academy",
    due: "2026-12-06",
    theme: "9f83ff27-ace8-4270-9038-8e4e8bd66a03", // Football Trust
    amountTypes: "NoTax",
    line: {
      description: [
        "Donation to the Christchurch United FC Academy, as approved by the Christchurch United Trust on 27 November 2026.",
        "Supporting academy youth development and coaching.",
        "",
        "This is a donation. No goods or services are supplied in return, so no GST is charged.",
        "",
        BANK,
      ].join("\n"),
      amount: 33000, accountCode: "112-13", taxType: "NONE",
    },
    expectTotal: 33000,
  },
  {
    key: "aesthetica",
    contact: { name: "(S) Aesthetica Clinic", firstName: "Ekow", lastName: "Quainoo", email: "henry@absolutehomeservices.co.nz" },
    reference: "SIU 2027 Sponsorship - Aesthetica Clinic",
    due: "2026-12-13",
    theme: "11bcdd65-2855-4b1d-94df-1dd9e558ef66", // Sponsorship
    amountTypes: "Exclusive",
    line: {
      description: [
        "South Island United 2027 Partnership: front-of-shorts sponsor (one designated front panel on SIU first-team home and away match shorts, 2027 OFC Pro League).",
        "Includes business hub invitations for two representatives, four tickets per SIU Christchurch hub fixture, behind-the-scenes access by arrangement, website partner listing and one dedicated social media feature.",
        "Term: 1 January – 31 December 2027.",
        "",
        BANK,
      ].join("\n"),
      amount: 15000, accountCode: "107", taxType: "OUTPUT2",
      tracking: [{ name: "Funding", option: "Sponsorship" }],
    },
    expectTotal: 17250,
  },
];

const commit = process.argv.includes("--commit");
const email = process.argv.includes("--email");
const only = process.argv.find(a => a.startsWith("--only="))?.slice(7);

await withXero(1, async (xero, tenantId) => {
  const api = xero.accountingApi;
  for (const j of JOBS.filter(x => !only || x.key === only)) {
    console.log(`\n── ${j.key}`);
    let contactId = j.contact.existingId;
    if (!contactId) {
      const found = await api.getContacts(tenantId, undefined, `Name=="${j.contact.name}"`);
      contactId = found.body.contacts?.[0]?.contactID;
    }
    console.log(contactId ? `contact: ${j.contact.name} (${contactId})` : `contact to create: ${j.contact.name} <${j.contact.email}>`);
    if (contactId) {
      const inv = await api.getInvoices(tenantId, undefined, `Contact.ContactID==guid("${contactId}") AND Reference=="${j.reference}" AND Status!="VOIDED" AND Status!="DELETED"`);
      if (inv.body.invoices?.length) {
        const i = inv.body.invoices[0];
        console.log(`🔴 already raised: ${i.invoiceNumber} ${i.status} ${i.total}`);
        if (email && commit && !i.sentToContact) { await api.emailInvoice(tenantId, i.invoiceID!, {}); console.log(`emailed ${i.invoiceNumber}`); }
        continue;
      }
    }
    console.log(`invoice: "${j.reference}" · ${ISSUED} due ${j.due} · $${j.line.amount.toFixed(2)} ${j.amountTypes} · acct ${j.line.accountCode} ${j.line.taxType} → expect total $${j.expectTotal.toFixed(2)} · to ${j.contact.email}`);
    if (!commit) continue;

    if (!contactId) {
      const made = await api.createContacts(tenantId, { contacts: [{ name: j.contact.name, firstName: j.contact.firstName, lastName: j.contact.lastName, emailAddress: j.contact.email }] });
      contactId = made.body.contacts![0].contactID;
      console.log(`created contact ${contactId}`);
    }
    const res = await api.createInvoices(tenantId, { invoices: [{
      type: "ACCREC" as any, contact: { contactID: contactId }, date: ISSUED, dueDate: j.due, reference: j.reference,
      brandingThemeID: j.theme, lineAmountTypes: j.amountTypes as any, status: "AUTHORISED" as any, currencyCode: "NZD" as any,
      lineItems: [{ description: j.line.description, quantity: 1, unitAmount: j.line.amount, accountCode: j.line.accountCode, taxType: j.line.taxType, tracking: j.line.tracking as any }],
    }] }, undefined, true);
    const i = res.body.invoices![0];
    if (i.hasErrors) { console.error("Xero refused:", JSON.stringify(i.validationErrors)); process.exit(1); }
    console.log(`🟢 ${i.invoiceNumber} ${i.status} · subtotal ${i.subTotal} · GST ${i.totalTax} · total ${i.total} · ${i.invoiceID}`);
    if (Math.abs(Number(i.total) - j.expectTotal) > 0.001) { console.error(`🔴 total is not $${j.expectTotal} — NOT emailing, check in Xero`); process.exit(1); }
    if (email) { await api.emailInvoice(tenantId, i.invoiceID!, {}); console.log(`emailed ${i.invoiceNumber} to ${j.contact.email} via Xero`); }
  }
});
process.exit(0);
