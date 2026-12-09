// ─────────────────────────────────────────────────────────────────────────────
// UNITED PRINTS — payment links (Dima's ask, 9 Dec 2026: "input the item or
// items, people pay with card through that — or tell accounts and we send a
// Xero invoice").
//
//   ADMIN (tab "payment-links", United Prints workspace only)
//   GET  /api/admin/print-payment-links                 every link, newest first
//   POST /api/admin/print-payment-links                 make one (card link or Xero request)
//   POST /api/admin/print-payment-links/:id/email       (re)send the card link to the customer
//   POST /api/admin/print-payment-links/:id/cancel      cancel an unpaid link
//   POST /api/admin/print-payment-links/:id/mark-paid   paid another way (Xero invoice, bank)
//
//   PUBLIC (shop.unitedprints.co.nz/print/pay/:token — the token is the whole auth)
//   GET  /api/public/unitedprints/pay/:token            what is owed
//   POST /api/public/unitedprints/pay/:token/intent     start / resume the card payment
//   POST /api/public/unitedprints/pay/:token/confirm    "I've paid" — read back FROM STRIPE
//
// 🔴 A payment link IS an ordinary print order (status quote_sent = the Jobs
// board's "Awaiting payment" column), marked by a `payment_link` event. Paying
// it runs the SAME money path as every print order: PaymentIntent metadata
// printOrderId → handlePrintPaymentSuccess (one atomic winner) → the
// customer's confirmation + Dima's "new paid order" email + the Xero push.
// 🔴 The amount is the order's own total, re-priced on the server by
// shared/print-payment-links.ts when the link is made. The browser never sends
// an amount. Cards only (no Klarna/Afterpay surprise on a trade job).
// 🔴 "Paid" is read from Stripe, never from the browser.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { requireAuth, requireTab } from "./auth";
import { nextPrintOrderNumber } from "./print-order-number";
import { emailPaymentLink, emailXeroInvoiceRequest } from "./print-email";
import { organizations, printOrderEvents, printOrderItems, printOrders, type PrintOrder } from "@shared/schema";
import {
  PAYMENT_LINK_MAX_TOTAL_CENTS,
  cleanPaymentLinkLines,
  gstOf,
  nzd,
  paymentLinkUrl,
  pricePaymentLink,
  type PaymentLinkMode,
} from "@shared/print-payment-links";

const UP_ORG_ID = 8;
const LINK_EVENT = "payment_link";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Per-machine limiter for the public routes (a scripted hammer, not a quota).
type Hit = { count: number; resetAt: number };
function limiter(max: number, windowMs: number) {
  const hits = new Map<string, Hit>();
  return (key: string): boolean => {
    const now = Date.now();
    const hit = hits.get(key);
    if (!hit || now > hit.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      if (hits.size > 5000) hits.forEach((v, k) => { if (now > v.resetAt) hits.delete(k); });
      return false;
    }
    hit.count += 1;
    return hit.count > max;
  };
}
const ipOf = (req: Request) => String(req.headers["x-forwarded-for"] || req.ip || "unknown").split(",")[0].trim();
const publicPerIp = limiter(60, 10 * 60_000);

/** The workspace must be United Prints — requireTab lets an admin of ANY workspace through. */
async function isUpWorkspace(req: Request): Promise<boolean> {
  const slug = String(req.headers["x-workspace-slug"] || "").trim();
  if (!slug) return false;
  const [org] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, slug));
  return org?.id === UP_ORG_ID;
}

type LinkMeta = { mode: PaymentLinkMode; message?: string | null; emailedAt?: string | null; xeroRequestedAt?: string | null; byName?: string };

/** Derived, never stored. */
function linkState(o: Pick<PrintOrder, "status" | "paidCents" | "totalCents">): "paid" | "cancelled" | "open" {
  if (o.totalCents > 0 && o.paidCents >= o.totalCents) return "paid";
  if (o.status === "cancelled") return "cancelled";
  return "open";
}

async function linesFor(orderId: number) {
  const items = await db.select().from(printOrderItems).where(eq(printOrderItems.orderId, orderId)).orderBy(printOrderItems.id);
  return items.map((it) => {
    const cfg = (it.configJson as any) ?? {};
    const unit = Number(cfg.unitInclGstCents) || 0;
    return { description: it.materialName, quantity: it.quantity, unitInclGstCents: unit, lineInclGstCents: unit * it.quantity };
  });
}

async function linkOrderByToken(token: string): Promise<{ order: PrintOrder; meta: LinkMeta } | null> {
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  const order = await storage.getPrintOrderByMagicLink(token);
  if (!order || order.organizationId !== UP_ORG_ID) return null;
  const [ev] = await db.select().from(printOrderEvents)
    .where(and(eq(printOrderEvents.orderId, order.id), eq(printOrderEvents.eventType, LINK_EVENT)))
    .orderBy(desc(printOrderEvents.createdAt)).limit(1);
  if (!ev) return null;
  return { order, meta: (ev.metadataJson as any) ?? { mode: "card" } };
}

async function staffName(req: Request): Promise<string> {
  try {
    const u: any = await storage.getUser(req.session.userId!);
    return [u?.firstName, u?.lastName].filter(Boolean).join(" ") || u?.name || u?.email || "A staff member";
  } catch { return "A staff member"; }
}

export function registerPrintPaymentLinkRoutes(app: Express) {
  const tab = requireTab("payment-links");

  // ═══════════════════════════ ADMIN ════════════════════════════════════════
  app.get("/api/admin/print-payment-links", requireAuth, tab, async (req, res) => {
    try {
      if (!(await isUpWorkspace(req))) return res.status(404).json({ message: "Not found" });
      const evs = await db.select().from(printOrderEvents)
        .innerJoin(printOrders, eq(printOrders.id, printOrderEvents.orderId))
        .where(and(eq(printOrderEvents.eventType, LINK_EVENT), eq(printOrders.organizationId, UP_ORG_ID)))
        .orderBy(desc(printOrders.createdAt)).limit(500);
      const ids = Array.from(new Set(evs.map((e) => e.print_orders.id)));
      const items = ids.length ? await db.select().from(printOrderItems).where(inArray(printOrderItems.orderId, ids)).orderBy(printOrderItems.id) : [];
      const paidEvents = ids.length ? await db.select().from(printOrderEvents)
        .where(and(inArray(printOrderEvents.orderId, ids), inArray(printOrderEvents.eventType, ["paid", "cancelled"]))) : [];
      const seen = new Set<number>();
      const links = [];
      for (const e of evs) {
        const o = e.print_orders;
        if (seen.has(o.id)) continue;
        seen.add(o.id);
        const meta = (e.print_order_events.metadataJson as any) ?? {};
        const state = linkState(o);
        const settled = paidEvents.filter((p) => p.orderId === o.id).sort((a, b) => +b.createdAt - +a.createdAt)[0];
        links.push({
          id: o.id,
          orderNumber: o.orderNumber,
          title: o.title,
          customerName: o.customerName,
          customerEmail: o.customerEmail,
          customerPhone: o.customerPhone,
          customerCompany: o.customerCompany,
          totalCents: o.totalCents,
          gstCents: o.gstCents,
          paidCents: o.paidCents,
          status: o.status,
          state,
          mode: meta.mode === "xero" ? "xero" : "card",
          url: meta.mode === "xero" ? null : paymentLinkUrl(o.magicLinkToken!),
          createdAt: o.createdAt,
          createdByName: meta.byName ?? null,
          emailedAt: meta.emailedAt ?? null,
          xeroRequestedAt: meta.xeroRequestedAt ?? null,
          settledAt: settled?.createdAt ?? null,
          settledNote: settled?.notes ?? null,
          items: items.filter((it) => it.orderId === o.id).map((it) => {
            const unit = Number((it.configJson as any)?.unitInclGstCents) || 0;
            return { description: it.materialName, quantity: it.quantity, unitInclGstCents: unit, lineInclGstCents: unit * it.quantity };
          }),
        });
      }
      res.json({ links });
    } catch (e: any) {
      console.error("[payment-links] list failed:", e);
      res.status(500).json({ message: "Couldn't load payment links." });
    }
  });

  app.post("/api/admin/print-payment-links", requireAuth, tab, async (req, res) => {
    try {
      if (!(await isUpWorkspace(req))) return res.status(404).json({ message: "Not found" });
      const b = req.body ?? {};
      const mode: PaymentLinkMode = b.mode === "xero" ? "xero" : "card";
      const cleaned = cleanPaymentLinkLines(b.items);
      if ("error" in cleaned) return res.status(400).json({ message: cleaned.error });
      const price = pricePaymentLink(cleaned.lines);
      if (price.totalCents > PAYMENT_LINK_MAX_TOTAL_CENTS) return res.status(400).json({ message: `That's over ${nzd(PAYMENT_LINK_MAX_TOTAL_CENTS)} — send a Xero invoice for a job this size.` });

      const customerName = str(b.customerName, 120);
      const customerEmail = str(b.customerEmail, 200).toLowerCase();
      const customerPhone = str(b.customerPhone, 40);
      const customerCompany = str(b.customerCompany, 160);
      const title = str(b.title, 160) || (cleaned.lines.length === 1 ? cleaned.lines[0].description.slice(0, 160) : `${cleaned.lines.length} items`);
      const message = str(b.message, 1000) || null;
      const note = str(b.note, 1000) || null;
      const emailCustomer = mode === "card" && b.emailCustomer === true;
      if (!customerName) return res.status(400).json({ message: "Add the customer's name." });
      if (customerEmail && !EMAIL_RE.test(customerEmail)) return res.status(400).json({ message: "That email address doesn't look right." });
      if (emailCustomer && !customerEmail) return res.status(400).json({ message: "Add the customer's email to send them the link — or untick 'Email it to them' and copy the link instead." });
      if (mode === "xero" && !customerEmail && !customerCompany) return res.status(400).json({ message: "For a Xero invoice, add the customer's email or company so accounts know who to bill." });

      const byName = await staffName(req);
      const orderNumber = await nextPrintOrderNumber();
      const magicLinkToken = crypto.randomBytes(24).toString("hex");
      const description = price.lines.map((l) => `${l.quantity} × ${l.description} — ${nzd(l.lineInclGstCents)}`).join("\n");

      const order = await storage.createPrintOrder({
        organizationId: UP_ORG_ID,
        orderNumber,
        customerName,
        customerEmail: customerEmail || null,
        customerPhone: customerPhone || null,
        customerCompany: customerCompany || null,
        title,
        description,
        status: "quote_sent",
        amount: (price.totalCents / 100).toFixed(2),
        subtotalCents: price.subtotalExGstCents,
        gstCents: price.gstCents,
        totalCents: price.totalCents,
        paidCents: 0,
        deliveryMethod: "pickup",
        magicLinkToken,
        internalNotes: note,
        notes: mode === "xero" ? `Payment link — Xero invoice requested from accounts by ${byName}` : `Payment link (card) made by ${byName}`,
        createdBy: req.session.userId!,
      } as any);

      for (const l of price.lines) {
        await storage.createPrintOrderItem({
          orderId: order.id,
          materialName: l.description,
          quantity: l.quantity,
          sides: 1,
          configJson: { kind: "payment_link", unitInclGstCents: l.unitInclGstCents, artworkPath: "payment_link" },
          unitPriceCents: l.unitInclGstCents - gstOf(l.unitInclGstCents),
          subtotalCents: l.lineExGstCents,
          breakdownJson: [{ label: `${l.quantity} × ${nzd(l.unitInclGstCents)} incl GST`, cents: l.lineInclGstCents }],
        } as any);
      }

      const meta: LinkMeta = { mode, message, byName, emailedAt: null, xeroRequestedAt: null };
      let emailed = false;
      if (emailCustomer) {
        emailed = await emailPaymentLink(order, paymentLinkUrl(magicLinkToken), price.lines, message);
        if (emailed) meta.emailedAt = new Date().toISOString();
      }
      let xeroSent = false;
      if (mode === "xero") {
        xeroSent = await emailXeroInvoiceRequest(order, price.lines, byName, note);
        if (xeroSent) meta.xeroRequestedAt = new Date().toISOString();
      }

      await storage.createPrintOrderEvent({
        orderId: order.id,
        eventType: LINK_EVENT,
        notes: mode === "xero"
          ? `Xero invoice requested from accounts@cufc.co.nz by ${byName}${xeroSent ? "" : " (email FAILED — tell accounts directly)"}`
          : `Card payment link made by ${byName}${emailCustomer ? (emailed ? `, emailed to ${customerEmail}` : " (email to the customer FAILED — copy the link)") : ""}`,
        metadataJson: meta,
        createdBy: req.session.userId!,
      } as any);

      res.status(201).json({
        id: order.id,
        orderNumber,
        totalCents: price.totalCents,
        url: mode === "card" ? paymentLinkUrl(magicLinkToken) : null,
        emailed,
        xeroSent,
      });
    } catch (e: any) {
      console.error("[payment-links] create failed:", e);
      res.status(500).json({ message: "Couldn't make that payment link." });
    }
  });

  async function loadForAdmin(req: Request) {
    const id = parseInt(String(req.params.id), 10);
    if (!Number.isFinite(id)) return null;
    const [o] = await db.select().from(printOrders).where(and(eq(printOrders.id, id), eq(printOrders.organizationId, UP_ORG_ID)));
    if (!o) return null;
    const [ev] = await db.select().from(printOrderEvents)
      .where(and(eq(printOrderEvents.orderId, id), eq(printOrderEvents.eventType, LINK_EVENT)))
      .orderBy(desc(printOrderEvents.createdAt)).limit(1);
    if (!ev) return null;
    return { order: o, event: ev, meta: ((ev.metadataJson as any) ?? { mode: "card" }) as LinkMeta };
  }

  app.post("/api/admin/print-payment-links/:id/email", requireAuth, tab, async (req, res) => {
    try {
      if (!(await isUpWorkspace(req))) return res.status(404).json({ message: "Not found" });
      const found = await loadForAdmin(req);
      if (!found) return res.status(404).json({ message: "Not found" });
      const { order, event, meta } = found;
      if (meta.mode === "xero") return res.status(409).json({ message: "This one is a Xero invoice — accounts send it, not a card link." });
      if (linkState(order) !== "open") return res.status(409).json({ message: `This link is ${linkState(order)}.` });
      const to = str(req.body?.email, 200).toLowerCase() || order.customerEmail || "";
      if (!EMAIL_RE.test(to)) return res.status(400).json({ message: "Add an email address to send it to." });
      let target = order;
      if (to !== order.customerEmail) {
        await storage.updatePrintOrder(order.id, { customerEmail: to } as any);
        target = { ...order, customerEmail: to };
      }
      const ok = await emailPaymentLink(target, paymentLinkUrl(order.magicLinkToken!), await linesFor(order.id), meta.message);
      if (!ok) return res.status(502).json({ message: "The email didn't go — copy the link and send it another way." });
      await db.update(printOrderEvents).set({ metadataJson: { ...meta, emailedAt: new Date().toISOString() } as any }).where(eq(printOrderEvents.id, event.id));
      await storage.createPrintOrderEvent({ orderId: order.id, eventType: "email_sent", notes: `Payment link emailed to ${to} by ${await staffName(req)}`, metadataJson: {}, createdBy: req.session.userId! } as any);
      res.json({ ok: true, to });
    } catch (e: any) {
      console.error("[payment-links] email failed:", e);
      res.status(500).json({ message: "Couldn't send that email." });
    }
  });

  app.post("/api/admin/print-payment-links/:id/cancel", requireAuth, tab, async (req, res) => {
    try {
      if (!(await isUpWorkspace(req))) return res.status(404).json({ message: "Not found" });
      const found = await loadForAdmin(req);
      if (!found) return res.status(404).json({ message: "Not found" });
      const { order } = found;
      // Stop a card payment that is mid-way first, so nobody can pay a cancelled link.
      if (order.stripePaymentIntentId) {
        const { stripe } = await import("./stripe");
        const pi = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
        if (pi.status === "succeeded") {
          const { handlePrintPaymentSuccess } = await import("./routes");
          await handlePrintPaymentSuccess(order.id, pi.id);
          return res.status(409).json({ message: "They've already paid this one — it can't be cancelled. Refund it from the order instead." });
        }
        if (pi.status !== "canceled") await stripe.paymentIntents.cancel(pi.id).catch(() => {});
      }
      const r: any = await db.execute(sql`UPDATE print_orders SET status = 'cancelled', updated_at = now() WHERE id = ${order.id} AND paid_cents < total_cents RETURNING id`);
      if (!r?.rows?.length) return res.status(409).json({ message: "This link is already paid." });
      await storage.createPrintOrderEvent({ orderId: order.id, eventType: "cancelled", notes: `Payment link cancelled by ${await staffName(req)}`, metadataJson: {}, createdBy: req.session.userId! } as any);
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[payment-links] cancel failed:", e);
      res.status(500).json({ message: "Couldn't cancel that link." });
    }
  });

  app.post("/api/admin/print-payment-links/:id/mark-paid", requireAuth, tab, async (req, res) => {
    try {
      if (!(await isUpWorkspace(req))) return res.status(404).json({ message: "Not found" });
      const found = await loadForAdmin(req);
      if (!found) return res.status(404).json({ message: "Not found" });
      const how = ["xero", "bank", "cash", "eftpos"].includes(req.body?.how) ? String(req.body.how) : "";
      const reference = str(req.body?.reference, 120);
      if (!how) return res.status(400).json({ message: "Say how it was paid." });
      if (!reference) return res.status(400).json({ message: "Add a reference — the Xero invoice number or the bank reference — so accounts can find it." });
      const { order } = found;
      if (order.status === "cancelled") return res.status(409).json({ message: "This link was cancelled." });
      const r: any = await db.execute(sql`UPDATE print_orders SET status = 'paid', paid_cents = total_cents, updated_at = now() WHERE id = ${order.id} AND paid_cents < total_cents RETURNING id`);
      if (!r?.rows?.length) return res.status(409).json({ message: "This link is already paid." });
      const label = { xero: "Xero invoice", bank: "bank transfer", cash: "cash", eftpos: "EFTPOS" }[how];
      await storage.createPrintOrderEvent({
        orderId: order.id, eventType: "paid",
        notes: `Paid by ${label} (${reference}) — marked by ${await staffName(req)}`,
        metadataJson: { how, reference, amountCents: order.totalCents }, createdBy: req.session.userId!,
      } as any);
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[payment-links] mark paid failed:", e);
      res.status(500).json({ message: "Couldn't mark that paid." });
    }
  });

  // ═══════════════════════════ PUBLIC ═══════════════════════════════════════
  function publicView(order: PrintOrder, lines: Awaited<ReturnType<typeof linesFor>>) {
    return {
      orderNumber: order.orderNumber,
      title: order.title,
      firstName: order.customerName.split(" ")[0],
      company: order.customerCompany,
      lines,
      totalCents: order.totalCents,
      gstCents: order.gstCents,
      state: linkState(order),
    };
  }

  app.get("/api/public/unitedprints/pay/:token", async (req, res) => {
    try {
      if (publicPerIp(ipOf(req))) return res.status(429).json({ message: "Too many tries — wait a few minutes." });
      const found = await linkOrderByToken(String(req.params.token));
      if (!found || found.meta.mode === "xero") return res.status(404).json({ message: "We couldn't find that payment link." });
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Robots-Tag", "noindex");
      res.json(publicView(found.order, await linesFor(found.order.id)));
    } catch (e: any) {
      console.error("[payment-links] public view failed:", e);
      res.status(500).json({ message: "Something went wrong — call us on 0800 800 199." });
    }
  });

  app.post("/api/public/unitedprints/pay/:token/intent", async (req, res) => {
    try {
      if (publicPerIp(ipOf(req))) return res.status(429).json({ message: "Too many tries — wait a few minutes." });
      const found = await linkOrderByToken(String(req.params.token));
      if (!found || found.meta.mode === "xero") return res.status(404).json({ message: "We couldn't find that payment link." });
      const { order } = found;
      const state = linkState(order);
      if (state === "paid") return res.json({ paid: true });
      if (state === "cancelled") return res.status(409).json({ message: "This payment link has been cancelled — call us on 0800 800 199." });

      const { stripe } = await import("./stripe");
      // Resume the payment already started, so two tabs never make two charges.
      if (order.stripePaymentIntentId) {
        const pi = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
        if (pi.status === "succeeded") {
          const { handlePrintPaymentSuccess } = await import("./routes");
          await handlePrintPaymentSuccess(order.id, pi.id);
          return res.json({ paid: true });
        }
        if (pi.status === "processing") return res.json({ processing: true });
        if (pi.amount === order.totalCents && ["requires_payment_method", "requires_confirmation", "requires_action"].includes(pi.status)) {
          return res.json({ clientSecret: pi.client_secret, totalCents: order.totalCents });
        }
        if (pi.status !== "canceled") await stripe.paymentIntents.cancel(pi.id).catch(() => {});
      }
      const pi = await stripe.paymentIntents.create({
        amount: order.totalCents,
        currency: "nzd",
        payment_method_types: ["card"],
        receipt_email: order.customerEmail || undefined,
        description: `${order.orderNumber} — ${order.title}`.slice(0, 200),
        metadata: { printOrderId: String(order.id), orderNumber: order.orderNumber || "", organizationId: String(UP_ORG_ID), kind: "print_payment_link" },
      }, { idempotencyKey: `print-paylink-${order.id}-${order.totalCents}-${order.stripePaymentIntentId ?? "first"}` });
      await storage.updatePrintOrder(order.id, { stripePaymentIntentId: pi.id } as any);
      res.json({ clientSecret: pi.client_secret, totalCents: order.totalCents });
    } catch (e: any) {
      console.error("[payment-links] intent failed:", e);
      res.status(500).json({ message: "We couldn't start the card payment — call us on 0800 800 199." });
    }
  });

  app.post("/api/public/unitedprints/pay/:token/confirm", async (req, res) => {
    try {
      if (publicPerIp(ipOf(req))) return res.status(429).json({ message: "Too many tries — wait a few minutes." });
      const found = await linkOrderByToken(String(req.params.token));
      if (!found) return res.status(404).json({ message: "Not found" });
      const { order } = found;
      if (linkState(order) === "paid") return res.json({ state: "paid" });
      if (!order.stripePaymentIntentId) return res.json({ state: linkState(order) });
      const { stripe } = await import("./stripe");
      const pi = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
      if (pi.status === "succeeded" && pi.amount === order.totalCents) {
        const { handlePrintPaymentSuccess } = await import("./routes");
        await handlePrintPaymentSuccess(order.id, pi.id);
        return res.json({ state: "paid" });
      }
      res.json({ state: pi.status === "processing" ? "processing" : linkState(order) });
    } catch (e: any) {
      console.error("[payment-links] confirm failed:", e);
      res.status(500).json({ message: "Couldn't check the payment — if your card was charged, you're fine; we'll confirm by email." });
    }
  });
}
