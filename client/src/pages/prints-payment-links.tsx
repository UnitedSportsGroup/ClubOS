// Payment Links — United Prints.
//
// Dima puts one or more items on a link and either:
//   • sends the customer a CARD payment link (shop.unitedprints.co.nz/print/pay/…)
//   • or asks accounts@cufc.co.nz to raise a XERO invoice instead.
//
// Every link is an ordinary print order underneath (Jobs board → "Awaiting
// payment"), so a card payment lands in Orders exactly like a shop order.
// The total shown here is worked out by shared/print-payment-links.ts — the
// same function the server re-prices with — so the screen and the charge agree.

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Plus, X, Copy, Check, Mail, Ban, CreditCard, FileText, ExternalLink, Trash2, CircleDollarSign,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/ui/money-input";
import { SelectInput } from "@/components/ui/select-input";
import { Checkbox } from "@/components/ui/checkbox";
import { queryClient, workspaceFetch } from "@/lib/queryClient";
import { dollarInputToCents } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { PAYMENT_LINK_MAX_LINES, nzd, pricePaymentLink } from "@shared/print-payment-links";

type LinkItem = { description: string; quantity: number; unitInclGstCents: number; lineInclGstCents: number };
type PaymentLinkRow = {
  id: number;
  orderNumber: string;
  title: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  customerCompany: string | null;
  totalCents: number;
  gstCents: number;
  state: "open" | "paid" | "cancelled";
  mode: "card" | "xero";
  url: string | null;
  createdAt: string;
  createdByName: string | null;
  emailedAt: string | null;
  xeroRequestedAt: string | null;
  settledAt: string | null;
  settledNote: string | null;
  items: LinkItem[];
};

const KEY = "/api/admin/print-payment-links";

async function send(url: string, body: unknown) {
  const r = await workspaceFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.message || `Something went wrong (${r.status})`);
  return j;
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";

function StateBadge({ row }: { row: PaymentLinkRow }) {
  const [label, cls] =
    row.state === "paid" ? ["Paid", "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"]
    : row.state === "cancelled" ? ["Cancelled", "bg-white/5 text-white/50 border-white/10"]
    : row.mode === "xero" ? ["Xero invoice requested", "bg-sky-500/15 text-sky-300 border-sky-500/30"]
    : ["Waiting for payment", "bg-amber-500/15 text-amber-300 border-amber-500/30"];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${cls}`}>{label}</span>;
}

function CopyButton({ text, label = "Copy link" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm" variant="outline" className="h-9"
      onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1800); }}
    >
      {done ? <Check className="w-3.5 h-3.5 mr-1.5" /> : <Copy className="w-3.5 h-3.5 mr-1.5" />}
      {done ? "Copied" : label}
    </Button>
  );
}

// ── New link ────────────────────────────────────────────────────────────────
type DraftLine = { description: string; quantity: string; price: string };
const blankLine = (): DraftLine => ({ description: "", quantity: "1", price: "" });

function NewLinkDialog({ onClose, onMade }: { onClose: () => void; onMade: (r: { url: string | null; orderNumber: string; mode: "card" | "xero"; emailed: boolean; xeroSent: boolean; totalCents: number }) => void }) {
  const { toast } = useToast();
  const [customerName, setCustomerName] = useState("");
  const [customerCompany, setCustomerCompany] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [title, setTitle] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]);
  const [mode, setMode] = useState<"card" | "xero">("card");
  const [emailCustomer, setEmailCustomer] = useState(true);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const priced = useMemo(() => {
    const clean = lines
      .map((l) => ({ description: l.description.trim(), quantity: parseInt(l.quantity, 10) || 0, unitInclGstCents: dollarInputToCents(l.price) }))
      .filter((l) => l.description || l.unitInclGstCents);
    return pricePaymentLink(clean.filter((l) => l.quantity > 0 && l.unitInclGstCents > 0));
  }, [lines]);

  const setLine = (i: number, patch: Partial<DraftLine>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  async function submit() {
    setBusy(true);
    try {
      const items = lines
        .filter((l) => l.description.trim() || l.price)
        .map((l) => ({ description: l.description, quantity: parseInt(l.quantity, 10), unitInclGstCents: dollarInputToCents(l.price) }));
      const r = await send(KEY, { customerName, customerCompany, customerEmail, customerPhone, title, items, mode, emailCustomer, message, note });
      queryClient.invalidateQueries({ queryKey: [KEY] });
      onMade({ ...r, mode });
    } catch (e: any) {
      toast({ title: "Not made yet", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  const label = "text-[11px] uppercase tracking-wider text-white/50";
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl rounded-t-2xl sm:rounded-2xl border border-white/10 bg-[#02060E] p-5 sm:p-6 max-h-[92vh] overflow-auto">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-semibold text-white">New payment link</h3>
          <button onClick={onClose} className="text-white/50 hover:text-white p-2 -m-2" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-white/50 mb-5">Add what they're paying for. Prices are each, including GST.</p>

        <div className="space-y-5">
          <section>
            <p className={label}>Customer</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1.5">
              <Input placeholder="Name *" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
              <Input placeholder="Company (optional)" value={customerCompany} onChange={(e) => setCustomerCompany(e.target.value)} />
              <Input placeholder="Email" type="email" inputMode="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} />
              <Input placeholder="Phone (optional)" inputMode="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
            </div>
          </section>

          <section>
            <p className={label}>Items</p>
            <div className="space-y-2 mt-1.5">
              {lines.map((l, i) => (
                <div key={i} className="rounded-xl border border-white/10 p-2.5 space-y-2 sm:space-y-0 sm:flex sm:items-center sm:gap-2">
                  <Input className="sm:flex-1" placeholder="What it is, e.g. 3m × 1m mesh banner, eyelets" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} aria-label={`Item ${i + 1} description`} />
                  <div className="flex items-center gap-2">
                    <Input className="w-20" inputMode="numeric" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value.replace(/\D/g, "") })} aria-label={`Item ${i + 1} quantity`} />
                    <span className="text-white/40 text-sm">×</span>
                    <div className="w-32"><MoneyInput value={l.price} onChange={(v) => setLine(i, { price: v })} aria-label={`Item ${i + 1} price each incl GST`} /></div>
                    <span className="flex-1 sm:flex-none sm:w-24 text-right text-sm text-white/70 tabular-nums">
                      {nzd((parseInt(l.quantity, 10) || 0) * dollarInputToCents(l.price))}
                    </span>
                    <button
                      onClick={() => setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((_, k) => k !== i)))}
                      className="p-2 text-white/40 hover:text-red-300" aria-label={`Remove item ${i + 1}`}
                    ><Trash2 className="w-4 h-4" /></button>
                  </div>
                </div>
              ))}
              {lines.length < PAYMENT_LINK_MAX_LINES && (
                <Button variant="outline" size="sm" className="h-9" onClick={() => setLines((ls) => [...ls, blankLine()])}><Plus className="w-3.5 h-3.5 mr-1.5" />Add another item</Button>
              )}
            </div>
            <div className="mt-3 rounded-xl bg-white/[0.03] border border-white/10 p-3 text-sm">
              <div className="flex justify-between text-white/50"><span>Includes GST</span><span className="tabular-nums">{nzd(priced.gstCents)}</span></div>
              <div className="flex justify-between text-white font-semibold text-base mt-1"><span>Total</span><span className="tabular-nums">{nzd(priced.totalCents)}</span></div>
            </div>
            <Input className="mt-2" placeholder="Job name for the email (optional) — e.g. Hornby Rugby banners" value={title} onChange={(e) => setTitle(e.target.value)} />
          </section>

          <section>
            <p className={label}>How do they pay?</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1.5">
              {([
                ["card", CreditCard, "Card payment link", "They pay online by card. Paid orders land in Orders straight away."],
                ["xero", FileText, "Xero invoice", "Accounts (accounts@cufc.co.nz) get the details and send a Xero invoice."],
              ] as const).map(([m, Icon, t, d]) => (
                <button
                  key={m} onClick={() => setMode(m)}
                  className={`text-left rounded-xl border p-3 transition-colors ${mode === m ? "border-blue-500 bg-blue-500/10" : "border-white/10 hover:border-white/20"}`}
                  aria-pressed={mode === m}
                >
                  <div className="flex items-center gap-2 text-white font-medium text-sm"><Icon className="w-4 h-4" />{t}</div>
                  <p className="text-xs text-white/50 mt-1 leading-relaxed">{d}</p>
                </button>
              ))}
            </div>
            {mode === "card" ? (
              <div className="mt-3 space-y-2">
                <label className="flex items-center gap-2 text-sm text-white/80 min-h-[44px] cursor-pointer">
                  <Checkbox checked={emailCustomer} onCheckedChange={(v) => setEmailCustomer(v === true)} />
                  Email the link to them now
                </label>
                {emailCustomer && (
                  <textarea
                    className="w-full rounded-md border border-white/10 bg-transparent p-2.5 text-sm text-white placeholder:text-white/30 min-h-[72px]"
                    placeholder="A line for the email (optional) — e.g. Thanks Sam, here's the link for the banners we talked about."
                    value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1000}
                  />
                )}
                {!emailCustomer && <p className="text-xs text-white/50">You'll get the link to copy and send by text or WhatsApp.</p>}
              </div>
            ) : (
              <textarea
                className="mt-3 w-full rounded-md border border-white/10 bg-transparent p-2.5 text-sm text-white placeholder:text-white/30 min-h-[72px]"
                placeholder="Anything accounts need to know (optional) — e.g. 50% deposit, PO number 4471, billing address."
                value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000}
              />
            )}
          </section>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 mt-6">
          <Button variant="outline" onClick={onClose} className="h-11">Cancel</Button>
          <Button onClick={submit} disabled={busy || priced.totalCents === 0 || !customerName.trim()} className="h-11">
            {busy ? "Making…" : mode === "card" ? `Make link · ${nzd(priced.totalCents)}` : `Send to accounts · ${nzd(priced.totalCents)}`}
          </Button>
        </div>
      </div>
    </div>
  );
}

function MadeDialog({ made, onClose }: { made: { url: string | null; orderNumber: string; mode: "card" | "xero"; emailed: boolean; xeroSent: boolean; totalCents: number }; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#02060E] p-6">
        <div className="w-10 h-10 rounded-full bg-emerald-500/15 text-emerald-300 flex items-center justify-center mb-3"><Check className="w-5 h-5" /></div>
        <h3 className="text-lg font-semibold text-white">{made.orderNumber} · {nzd(made.totalCents)}</h3>
        {made.mode === "card" ? (
          <>
            <p className="text-sm text-white/60 mt-1">
              {made.emailed ? "Emailed to the customer. You can also copy the link:" : "Copy the link and send it to the customer:"}
            </p>
            <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.03] p-2.5 text-xs text-white/80 break-all">{made.url}</div>
            <div className="flex gap-2 mt-3"><CopyButton text={made.url!} /><a href={made.url!} target="_blank" rel="noreferrer"><Button size="sm" variant="outline" className="h-9"><ExternalLink className="w-3.5 h-3.5 mr-1.5" />Open</Button></a></div>
          </>
        ) : (
          <p className="text-sm text-white/60 mt-1">
            {made.xeroSent ? "Sent to accounts@cufc.co.nz to raise the Xero invoice. When it's paid, press Mark paid on this link." : "Saved, but the email to accounts didn't go — tell them directly."}
          </p>
        )}
        <Button className="w-full mt-5 h-11" onClick={onClose}>Done</Button>
      </div>
    </div>
  );
}

function MarkPaidDialog({ row, onClose }: { row: PaymentLinkRow; onClose: () => void }) {
  const { toast } = useToast();
  const [how, setHow] = useState(row.mode === "xero" ? "xero" : "bank");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#02060E] p-6">
        <h3 className="text-lg font-semibold text-white">Mark {row.orderNumber} paid</h3>
        <p className="text-sm text-white/60 mt-1">For money that came in another way. A card payment through the link marks itself.</p>
        <div className="space-y-2 mt-4">
          <SelectInput value={how} onChange={(e: any) => setHow(e.target.value)}>
            <option value="xero">Xero invoice paid</option>
            <option value="bank">Bank transfer</option>
            <option value="eftpos">EFTPOS</option>
            <option value="cash">Cash</option>
          </SelectInput>
          <Input placeholder={how === "xero" ? "Xero invoice number, e.g. INV-2214" : "Reference"} value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
        <div className="flex gap-2 mt-5">
          <Button variant="outline" className="flex-1 h-11" onClick={onClose}>Cancel</Button>
          <Button className="flex-1 h-11" disabled={busy || !reference.trim()} onClick={async () => {
            setBusy(true);
            try {
              await send(`${KEY}/${row.id}/mark-paid`, { how, reference });
              queryClient.invalidateQueries({ queryKey: [KEY] });
              toast({ title: `${row.orderNumber} marked paid` });
              onClose();
            } catch (e: any) { toast({ title: "Not marked", description: e.message, variant: "destructive" }); }
            finally { setBusy(false); }
          }}>Mark {nzd(row.totalCents)} paid</Button>
        </div>
      </div>
    </div>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────
export default function PrintsPaymentLinks() {
  const { toast } = useToast();
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<Parameters<typeof MadeDialog>[0]["made"] | null>(null);
  const [paying, setPaying] = useState<PaymentLinkRow | null>(null);
  const [filter, setFilter] = useState<"open" | "paid" | "all">("open");
  const { data, isLoading, error } = useQuery<{ links: PaymentLinkRow[] }>({
    queryKey: [KEY],
    queryFn: async () => {
      const r = await workspaceFetch(KEY);
      if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.message || `Couldn't load (${r.status})`);
      return r.json();
    },
  });
  const links = data?.links ?? [];
  const shown = links.filter((l) => filter === "all" || l.state === filter);
  const openTotal = links.filter((l) => l.state === "open").reduce((s, l) => s + l.totalCents, 0);

  async function act(row: PaymentLinkRow, what: "email" | "cancel") {
    if (what === "cancel" && !window.confirm(`Cancel ${row.orderNumber}? The link will stop working.`)) return;
    try {
      const r = await send(`${KEY}/${row.id}/${what}`, {});
      queryClient.invalidateQueries({ queryKey: [KEY] });
      toast({ title: what === "email" ? `Emailed to ${r.to}` : `${row.orderNumber} cancelled` });
    } catch (e: any) { toast({ title: "Didn't work", description: e.message, variant: "destructive" }); }
  }

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto pb-28 md:pb-6">
      <div className="flex items-start justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-semibold text-white">Payment Links</h1>
          <p className="text-sm text-white/50 mt-1">Put items on a link and the customer pays by card — or ask accounts for a Xero invoice.</p>
        </div>
        <Button onClick={() => setCreating(true)} className="h-11 shrink-0"><Plus className="w-4 h-4 mr-1.5" />New link</Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {(["open", "paid", "all"] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`h-9 px-3.5 rounded-full text-sm border ${filter === f ? "bg-blue-600 text-white border-blue-600" : "border-white/10 text-white/70 hover:border-white/20"}`}>
            {f === "open" ? `Waiting (${links.filter((l) => l.state === "open").length})` : f === "paid" ? "Paid" : "All"}
          </button>
        ))}
        {openTotal > 0 && <span className="text-sm text-white/50 ml-auto">{nzd(openTotal)} waiting to be paid</span>}
      </div>

      {isLoading ? (
        <p className="text-white/50 text-sm py-10 text-center">Loading…</p>
      ) : error ? (
        <p className="text-red-300 text-sm py-10 text-center">{(error as Error).message}</p>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 py-14 text-center">
          <CircleDollarSign className="w-8 h-8 mx-auto text-white/30" />
          <p className="text-white/70 mt-3">{links.length === 0 ? "No payment links yet." : "Nothing here."}</p>
          {links.length === 0 && <Button className="mt-4 h-11" onClick={() => setCreating(true)}><Plus className="w-4 h-4 mr-1.5" />Make the first one</Button>}
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map((row) => (
            <div key={row.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-4" data-testid="payment-link-row">
              <div className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-white font-medium">{row.customerCompany || row.customerName}</span>
                    <StateBadge row={row} />
                  </div>
                  <p className="text-sm text-white/60 mt-0.5 truncate">{row.orderNumber} · {row.title}</p>
                  <p className="text-xs text-white/40 mt-1">
                    {row.mode === "xero" ? "Xero invoice" : "Card link"} · made {when(row.createdAt)}{row.createdByName ? ` by ${row.createdByName}` : ""}
                    {row.emailedAt ? ` · emailed ${when(row.emailedAt)}` : ""}
                    {row.settledNote && row.state !== "open" ? ` · ${row.settledNote}` : ""}
                  </p>
                  <ul className="mt-2 text-xs text-white/50 space-y-0.5">
                    {row.items.map((it, k) => <li key={k} className="truncate">{it.quantity} × {it.description} — {nzd(it.lineInclGstCents)}</li>)}
                  </ul>
                </div>
                <div className="text-lg font-semibold text-white tabular-nums sm:text-right">{nzd(row.totalCents)}</div>
              </div>
              {row.state === "open" && (
                <div className="flex flex-wrap gap-2 mt-3">
                  {row.url && <CopyButton text={row.url} />}
                  {row.url && <Button size="sm" variant="outline" className="h-9" onClick={() => act(row, "email")} disabled={!row.customerEmail} title={row.customerEmail ? `Email to ${row.customerEmail}` : "No email on this link"}><Mail className="w-3.5 h-3.5 mr-1.5" />{row.emailedAt ? "Email again" : "Email it"}</Button>}
                  <Button size="sm" variant="outline" className="h-9" onClick={() => setPaying(row)}><Check className="w-3.5 h-3.5 mr-1.5" />Mark paid</Button>
                  <Button size="sm" variant="outline" className="h-9 text-red-300" onClick={() => act(row, "cancel")}><Ban className="w-3.5 h-3.5 mr-1.5" />Cancel</Button>
                </div>
              )}
              {row.state === "paid" && (
                <div className="mt-3"><a href={`/admin/print-orders/${row.id}`}><Button size="sm" variant="outline" className="h-9"><ExternalLink className="w-3.5 h-3.5 mr-1.5" />Open the order</Button></a></div>
              )}
            </div>
          ))}
        </div>
      )}

      {creating && <NewLinkDialog onClose={() => setCreating(false)} onMade={(r) => { setCreating(false); setMade(r); }} />}
      {made && <MadeDialog made={made} onClose={() => setMade(null)} />}
      {paying && <MarkPaidDialog row={paying} onClose={() => setPaying(null)} />}
    </div>
  );
}
