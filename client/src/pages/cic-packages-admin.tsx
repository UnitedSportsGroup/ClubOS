// CIC workspace → Packages. Every CIC 2027 package booking from
// packages.cicyouth.com: holds about to lapse, deposits in, balances, who has
// registered, the extras players bought (merch to order, meals, attractions to
// book) and the extras catalogue, editable here with no deploy.
//
// Views live in the URL hash (#bookings, #extras-orders, #catalogue) so Back
// and a shared link land on the same view.
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Clock, ExternalLink, Package, Users, Wallet } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";

const money = (c: number | null | undefined) =>
  c == null ? "—" : "$" + (c / 100).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-NZ", { day: "numeric", month: "short", timeZone: "Pacific/Auckland" }) : "—";

type View = "bookings" | "partners" | "extras-orders" | "catalogue";
const VIEWS: { id: View; label: string }[] = [
  { id: "bookings", label: "Bookings" }, { id: "partners", label: "Partners & rates" },
  { id: "extras-orders", label: "Extras bought" }, { id: "catalogue", label: "Extras catalogue" },
];
const STATUS: Record<string, { label: string; cls: string }> = {
  submitted: { label: "Submitted", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  booked: { label: "Deposit paid", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  paid: { label: "Paid in full", cls: "bg-emerald-500/25 text-emerald-200 border-emerald-500/40" },
  cancelled: { label: "Cancelled", cls: "bg-red-500/15 text-red-300 border-red-500/30" },
};

function useHashView(): [View, (v: View) => void] {
  const read = (): View => {
    const h = window.location.hash.replace("#", "") as View;
    return VIEWS.some((v) => v.id === h) ? h : "bookings";
  };
  const [v, setV] = useState<View>(read);
  useEffect(() => {
    const on = () => setV(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [v, (next) => { window.history.replaceState(null, "", `#${next}`); setV(next); }];
}

function Stat({ label, value, icon: Icon }: { label: string; value: string; icon?: any }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center gap-1.5 text-[12px] text-white/50">{Icon && <Icon className="h-3.5 w-3.5" />}{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-white">{value}</div>
    </div>
  );
}

export default function CicPackagesAdmin() {
  const [view, setView] = useHashView();
  const { data, isLoading, error } = useQuery<any>({ queryKey: ["/api/admin/cic-packages"] });
  const [open, setOpen] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);

  if (isLoading) return <div className="p-8 text-white/50">Loading…</div>;
  if (error) return <div className="p-8 text-red-300">Couldn't load packages: {(error as Error).message}</div>;

  const all: any[] = data?.bookings ?? [];
  const bookings = all.filter((b) => showAll || (!b.quarantined && b.status !== "cancelled"));
  const booked = all.filter((b) => b.status === "booked" || b.status === "paid");
  const held = all.filter((b) => b.status === "submitted" && !b.quarantined);

  return (
    <div className="p-4 sm:p-8">
      <h1 className="text-2xl font-semibold text-white">Packages</h1>
      <p className="mt-1 text-[14px] text-white/50">
        CIC 2027 trips booked on <a href="https://packages.cicyouth.com" target="_blank" rel="noreferrer" className="underline">packages.cicyouth.com</a>.
        A place is confirmed on submit. 10% non-refundable deposit within 14 days (Legacy teams flying: once flights are confirmed), balance by 30 April 2027. Beds and vehicles are held the moment a team submits.
      </p>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Teams booked" value={String(booked.length)} icon={Users} />
        <Stat label="Waiting on deposit" value={String(held.length)} icon={Clock} />
        <Stat label="Paid toward trips" value={money(booked.reduce((s, b) => s + b.paidTowardCents, 0))} icon={Wallet} />
        <Stat label="Extras sold" value={money(all.reduce((s, b) => s + b.extrasPaidCents, 0))} icon={Package} />
      </div>

      <div className="mt-6 flex gap-1 border-b border-white/10">
        {VIEWS.map((v) => (
          <button key={v.id} onClick={() => setView(v.id)}
            className={`min-h-[44px] px-4 text-[14px] ${view === v.id ? "border-b-2 border-amber-400 text-white" : "text-white/45"}`}>{v.label}</button>
        ))}
      </div>

      {view === "bookings" && (
        <div className="mt-4">
          <label className="flex items-center gap-2 text-[13px] text-white/60">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show lapsed, cancelled and flagged
          </label>
          {bookings.length === 0 && <p className="mt-6 text-white/50">No bookings yet. They appear here the moment a club presses Book.</p>}
          <div className="mt-3 divide-y divide-white/10 rounded-xl border border-white/10">
            {bookings.map((b) => (
              <div key={b.id}>
                <button onClick={() => setOpen(open === b.id ? null : b.id)} className="flex w-full items-center gap-3 p-4 text-left hover:bg-white/[0.03]">
                  {open === b.id ? <ChevronDown className="h-4 w-4 text-white/40" /> : <ChevronRight className="h-4 w-4 text-white/40" />}
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-white">{b.clubName}{b.teamName ? ` · ${b.teamName}` : ""} <span className="text-white/45">· {b.ageGroup} · {b.packageName}</span></div>
                    <div className="text-[12px] text-white/45">
                      {b.managerName} · {b.registered}/{b.players} registered · {b.status === "submitted" ? (b.flightsStatus === "requested" && b.packageId === "legacy" ? "deposit waits on Legacy flights" : `deposit due ${day(b.depositDueOn)}${b.depositOverdue ? " · OVERDUE" : ""}`) : `submitted ${day(b.createdAt)}`}
                      {b.flightsStatus === "requested" ? ` · flights asked of Legacy${b.departFrom ? ` from ${b.departFrom}` : ""}` : b.flightsStatus === "confirmed" ? " · Legacy flights confirmed" : ""}
                      {b.checkin ? ` · stays ${b.checkin.slice(5)} to ${b.checkout.slice(5)}` : ""}
                      {b.groupId ? ` · booked with ${all.filter((x) => x.groupId === b.groupId && x.id !== b.id).map((x) => x.ageGroup).join(", ")}, one deposit` : ""}
                      {b.visaSupport === true ? " · NEEDS VISA SUPPORT" : b.visaSupport === false ? " · no visa support needed" : ""}
                      {b.quarantined ? " · flagged as likely spam" : ""}
                    </div>
                  </div>
                  <div className="hidden text-right sm:block">
                    <div className="tabular-nums text-white">{money(b.paidTowardCents)} <span className="text-white/40">/ {money(b.invoiceCents)}</span></div>
                    {b.overpaidCents > 0 && <div className="text-[12px] text-red-300">Overpaid {money(b.overpaidCents)}: refund</div>}
                  </div>
                  <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${STATUS[b.status]?.cls}`}>{STATUS[b.status]?.label}</span>
                </button>
                {open === b.id && <BookingDetail b={b} />}
              </div>
            ))}
          </div>
        </div>
      )}

      {view === "partners" && <Partners />}
      {view === "extras-orders" && <ExtrasOrders rows={data?.extrasOrders ?? []} />}
      {view === "catalogue" && <Catalogue extras={data?.extras ?? []} interest={data?.interest ?? []} />}
    </div>
  );
}

function BookingDetail({ b }: { b: any }) {
  const qc = useQueryClient();
  const { data } = useQuery<any>({ queryKey: [`/api/admin/cic-packages/bookings/${b.id}`] });
  const [notes, setNotes] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (body: any) => apiRequest("POST", `/api/admin/cic-packages/bookings/${b.id}`, body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["/api/admin/cic-packages"] }); qc.invalidateQueries({ queryKey: [`/api/admin/cic-packages/bookings/${b.id}`] }); },
  });
  return (
    <div className="space-y-4 bg-white/[0.02] px-4 pb-5 pt-1 sm:px-11">
      <div className="flex flex-wrap gap-2 text-[13px]">
        <a href={b.teamUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-white/15 px-3 text-white/80">Team dashboard <ExternalLink className="h-3.5 w-3.5" /></a>
        {b.joinUrl && <a href={b.joinUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-white/15 px-3 text-white/80">Players' join link <ExternalLink className="h-3.5 w-3.5" /></a>}
        {data?.parentsUrl && <a href={data.parentsUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-white/15 px-3 text-white/80">Parents' link <ExternalLink className="h-3.5 w-3.5" /></a>}
        <span className="inline-flex min-h-[36px] items-center text-white/50">{b.managerEmail} · {b.managerPhone}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-4 text-[13px]">
        <div><div className="text-white/45">Trip total</div><div className="tabular-nums text-white">{money(b.totalCents)}</div></div>
        <div><div className="text-white/45">Invoice (no flights)</div><div className="tabular-nums text-white">{money(b.invoiceCents)}</div></div>
        <div><div className="text-white/45">Deposit</div><div className="tabular-nums text-white">{money(b.depositCents)} {b.depositPaidAt ? `· paid ${day(b.depositPaidAt)}` : "· not paid"}</div></div>
        <div><div className="text-white/45">Still owing</div><div className="tabular-nums text-white">{money(b.outstandingCents)}</div></div>
      </div>
      {data && (
        <>
          <div>
            <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">Quote (frozen when booked)</div>
            <ul className="mt-1 space-y-1 text-[13px]">
              {(data.booking.lines || []).map((l: any) => (
                <li key={l.label} className="flex justify-between gap-3"><span className="text-white/75">{l.label} <span className="text-white/40">· {l.detail}</span></span><span className="tabular-nums text-white">{l.amount == null ? "TBC" : money(Math.round(l.amount * 100))}</span></li>
              ))}
            </ul>
          </div>
          <SquadTable b={b} squad={data.squad ?? []} />
          <div>
            <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">Team officials ({(data.officials ?? []).length})</div>
            {(data.officials ?? []).length === 0 ? <p className="mt-1 text-[13px] text-white/45">None listed.</p> : (
              <ul className="mt-1 space-y-1 text-[13px] text-white/80">{data.officials.map((o: any) => (
                <li key={o.id}>{o.name} <span className="text-white/45">· {o.role}{o.phone ? ` · ${o.phone}` : ""}{o.email ? ` · ${o.email}` : ""}</span></li>
              ))}</ul>
            )}
          </div>
          <div>
            <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">Parents travelling ({(data.parents ?? []).length})</div>
            {(data.parents ?? []).length === 0 ? <p className="mt-1 text-[13px] text-white/45">No parents have registered.</p> : (
              <ul className="mt-1 space-y-2 text-[13px]">{data.parents.map((p: any) => (
                <li key={p.id} className="rounded-lg border border-white/10 p-2.5 text-white/80">
                  <div className="flex justify-between gap-3"><span>{p.name} <span className="text-white/45">· {p.adults} adult{p.adults === 1 ? "" : "s"}{p.children ? ` + ${p.children} child${p.children === 1 ? "" : "ren"}` : ""}{p.player_name ? ` · family of ${p.player_name}` : ""}</span></span>
                    <span className="tabular-nums">{money(p.paid_cents)} <span className="text-white/40">/ {money(p.total_cents)}</span></span></div>
                  <div className="text-[12px] text-white/45">{p.email} · {p.phone}</div>
                  {(p.lines ?? []).length > 0 && <div className="mt-1 text-[12px] text-white/60">{p.lines.map((l: any) => `${l.label} (${l.detail})`).join(" · ")}</div>}
                  {(p.on_request ?? []).length > 0 && <div className="mt-1 text-[12px] text-amber-300">Asked for, no price yet: {p.on_request.join(", ")}</div>}
                </li>
              ))}</ul>
            )}
          </div>
          <div>
            <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">Payments</div>
            {data.payments.length === 0 ? <p className="mt-1 text-[13px] text-white/45">None yet.</p> : (
              <ul className="mt-1 space-y-1 text-[13px]">{data.payments.map((p: any) => (
                <li key={p.id} className="flex justify-between gap-3 text-white/80"><span>{day(p.paid_at)} · {p.kind}{p.extras_cents ? ` + extras ${money(p.extras_cents)}` : ""}</span><span className="tabular-nums">{money(p.amount_cents + p.extras_cents + (p.parent_cents ?? 0))}</span></li>
              ))}</ul>
            )}
          </div>
        </>
      )}
      {b.status === "submitted" && <FlightsAndDeposit b={b} onSave={(body) => save.mutate(body)} busy={save.isPending} />}
      {save.error && <p className="text-[13px] text-red-300">{(save.error as Error).message}</p>}
      <div>
        <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">Staff notes</div>
        <textarea className="mt-1 w-full rounded-lg border border-white/10 bg-transparent p-2 text-[14px] text-white" rows={2}
          value={notes ?? b.staffNotes ?? ""} onChange={(e) => setNotes(e.target.value)} />
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="min-h-[40px] rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-black disabled:opacity-40" disabled={notes === null || save.isPending}
            onClick={() => save.mutate({ staffNotes: notes })}>Save notes</button>
          {b.status !== "cancelled" && (cancelReason === null ? (
            <button className="min-h-[40px] rounded-lg border border-red-400/40 px-4 text-[13px] text-red-300" onClick={() => setCancelReason("")}>
              Cancel booking
            </button>
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              <input className="min-h-[40px] rounded-lg border border-white/10 bg-transparent px-2 text-[14px] text-white" placeholder="Why? (refunds are done in Stripe)"
                value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              <button className="min-h-[40px] rounded-lg bg-red-500/80 px-4 text-[13px] font-semibold text-white" onClick={() => { save.mutate({ cancel: true, reason: cancelReason }); setCancelReason(null); }}>Confirm cancel</button>
              <button className="min-h-[40px] px-2 text-[13px] text-white/50" onClick={() => setCancelReason(null)}>Keep it</button>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

const PROOF: Record<string, { label: string; cls: string }> = {
  uploaded: { label: "To check", cls: "text-amber-300" },
  verified: { label: "Accepted", cls: "text-emerald-300" },
  rejected: { label: "Asked again", cls: "text-red-300" },
};

// The squad as staff see it: who is listed, who has registered, and each
// player's proof of birth. Opening a document is recorded against your name.
function SquadTable({ b, squad }: { b: any; squad: any[] }) {
  const qc = useQueryClient();
  const [reject, setReject] = useState<{ id: number; note: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: [`/api/admin/cic-packages/bookings/${b.id}`] });
  const openDoc = useMutation({
    mutationFn: async (id: number) => (await apiRequest("POST", `/api/admin/cic-packages/docs/${id}/open`, {})).json(),
    onSuccess: (r: any) => { setErr(null); window.open(r.url, "_blank", "noopener"); },
    onError: (e: any) => setErr(e.message),
  });
  const review = useMutation({
    mutationFn: async ({ id, body }: { id: number; body: any }) => (await apiRequest("POST", `/api/admin/cic-packages/docs/${id}/review`, body)).json(),
    onSuccess: () => { setErr(null); setReject(null); refresh(); },
    onError: (e: any) => setErr(e.message),
  });
  const active = squad.filter((p) => !p.withdrawn_at);
  const registered = active.filter((p) => p.registered_at).length;
  const btn = "min-h-[32px] rounded-md border border-white/15 px-2 text-[12px] text-white/80";
  return (
    <div>
      <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">Squad ({active.length}/{b.players} listed · {registered} registered · {active.filter((p) => p.doc_status === "verified").length} proof accepted)</div>
      {err && <p className="mt-1 text-[13px] text-red-300">{err}</p>}
      {squad.length === 0 ? <p className="mt-1 text-[13px] text-white/45">Nobody listed or registered yet.</p> : (
        <div className="mt-1 overflow-x-auto">
          <table className="w-full min-w-[820px] text-[13px]">
            <thead className="text-left text-white/45"><tr><th className="py-1 pr-3 font-normal">#</th><th className="pr-3 font-normal">Player</th><th className="pr-3 font-normal">Born</th><th className="pr-3 font-normal">Parent</th><th className="pr-3 font-normal">Medical</th><th className="font-normal">Proof of birth</th></tr></thead>
            <tbody>{squad.map((p) => (
              <tr key={p.id} className={`border-t border-white/5 align-top ${p.withdrawn_at ? "text-white/35 line-through" : "text-white/80"}`}>
                <td className="py-1.5 pr-3 tabular-nums">{p.shirt_number ?? "—"}</td>
                <td className="pr-3">{p.first_name} {p.last_name}{!p.registered_at && <div className="text-[11px] text-white/40 no-underline">Listed by manager, not registered</div>}</td>
                <td className="pr-3">{p.dob ?? "—"}{p.over_age && <div className="text-[11px] text-red-300">Older than {b.ageGroup}</div>}</td>
                <td className="pr-3">{p.guardian_name ?? "—"}{p.guardian_email && <div className="text-[11px] text-white/40">{p.guardian_email} · {p.guardian_phone}</div>}</td>
                <td className="pr-3">{p.medical || "—"}</td>
                <td>
                  {!p.doc_id ? <span className="text-white/40">{p.registered_at ? "Not uploaded" : "—"}</span> : (
                    <div>
                      <span className={PROOF[p.doc_status]?.cls}>{p.doc_label} · {PROOF[p.doc_status]?.label}</span>
                      <span className="text-[11px] text-white/40"> · {day(p.doc_uploaded_at)}{p.doc_reviewed_by ? ` · ${p.doc_reviewed_by}` : ""}</span>
                      {p.review_note && <div className="text-[11px] text-white/45">"{p.review_note}"</div>}
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {p.doc_has_file && <button className={btn} disabled={openDoc.isPending} onClick={() => openDoc.mutate(p.doc_id)}>Open</button>}
                        {p.doc_status !== "verified" && <button className={btn} disabled={review.isPending} onClick={() => review.mutate({ id: p.doc_id, body: { status: "verified" } })}>Accept</button>}
                        {p.doc_status !== "rejected" && <button className={btn} onClick={() => setReject({ id: p.doc_id, note: "" })}>Ask again</button>}
                      </div>
                      {reject && reject.id === p.doc_id && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <input className="min-h-[36px] min-w-[220px] flex-1 rounded-md border border-white/10 bg-transparent px-2 text-[13px] text-white" placeholder="What's wrong? The family is emailed this."
                            value={reject.note} onChange={(e) => setReject({ id: p.doc_id, note: e.target.value })} />
                          <button className="min-h-[36px] rounded-md bg-amber-400 px-3 text-[12px] font-semibold text-black disabled:opacity-40" disabled={!reject.note.trim() || review.isPending}
                            onClick={() => review.mutate({ id: p.doc_id, body: { status: "rejected", note: reject.note } })}>Send</button>
                          <button className="min-h-[36px] px-2 text-[12px] text-white/50" onClick={() => setReject(null)}>Cancel</button>
                        </div>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="mt-1 text-[11px] text-white/35">Proof of birth is a child's identity document. Each time one is opened, who opened it is recorded.</p>
    </div>
  );
}

function ExtrasOrders({ rows }: { rows: any[] }) {
  if (!rows.length) return <p className="mt-6 text-white/50">No extras bought yet.</p>;
  const tally = new Map<string, number>();
  rows.forEach((r) => { const k = `${r.item}${r.option ? ` · ${r.option}` : ""}`; tally.set(k, (tally.get(k) ?? 0) + r.qty); });
  return (
    <div className="mt-4 space-y-5">
      <div className="rounded-xl border border-white/10 p-4">
        <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">To order / book</div>
        <ul className="mt-2 grid gap-1 text-[14px] sm:grid-cols-2">{Array.from(tally.entries()).sort().map(([k, n]) => (
          <li key={k} className="flex justify-between gap-3 text-white/85"><span>{k}</span><span className="tabular-nums">{n}</span></li>
        ))}</ul>
      </div>
      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead className="text-left text-white/45"><tr><th className="p-3 font-normal">Paid</th><th className="font-normal">Player</th><th className="font-normal">Team</th><th className="font-normal">Item</th><th className="font-normal">Qty</th><th className="pr-3 text-right font-normal">Amount</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i} className="border-t border-white/5 text-white/80"><td className="p-3">{day(r.paidAt)}</td><td>{r.player}<div className="text-[11px] text-white/40">{r.guardianEmail}</div></td><td>{r.club} {r.ageGroup}</td><td>{r.item}{r.option ? ` (${r.option})` : ""}</td><td>{r.qty}</td><td className="pr-3 text-right tabular-nums">{money(r.priceCents * r.qty)}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

const CATS = [["promo", "Packs & promotions"], ["merch", "Merch"], ["video", "Video"], ["photo", "Photo"], ["design", "Graphic design"], ["meal", "Victoria Foods meals"], ["experience", "Attractions"]] as const;

function Catalogue({ extras, interest }: { extras: any[]; interest: any[] }) {
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async ({ id, body }: { id?: number; body: any }) => {
      const r = await apiRequest("POST", id ? `/api/admin/cic-packages/extras/${id}` : "/api/admin/cic-packages/extras", body);
      return r.json();
    },
    onSuccess: () => { setErr(null); qc.invalidateQueries({ queryKey: ["/api/admin/cic-packages"] }); },
    onError: (e: any) => setErr(e.message),
  });
  return (
    <div className="mt-4 space-y-3">
      <p className="text-[13px] text-white/50">What players are led through after they register. An item with no price is never sold: families see "price to be confirmed" and can ask to be told. Type a price to put it on sale. Changes show straight away.</p>
      {interest.some((i) => i.n > 0) && (
        <div className="rounded-xl border border-white/10 p-4">
          <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">Asked to be told (no price yet)</div>
          <ul className="mt-2 grid gap-1 text-[14px] sm:grid-cols-2">{interest.filter((i) => i.n > 0).map((i) => (
            <li key={i.id} className="flex justify-between gap-3 text-white/85"><span>{i.name}</span><span className="tabular-nums">{i.n} famil{i.n === 1 ? "y" : "ies"}</span></li>
          ))}</ul>
        </div>
      )}
      {err && <p className="text-[13px] text-red-300">{err}</p>}
      {extras.map((x) => <ExtraRow key={x.id} x={x} onSave={(body) => save.mutate({ id: x.id, body })} />)}
      <ExtraRow x={null} onSave={(body) => save.mutate({ body })} />
    </div>
  );
}

function ExtraRow({ x, onSave }: { x: any | null; onSave: (body: any) => void }) {
  const [f, setF] = useState(() => ({
    category: x?.category ?? "experience", name: x?.name ?? "", description: x?.description ?? "", partner: x?.partner ?? "",
    price: x?.price_cents != null ? (x.price_cents / 100).toFixed(2) : "", options: (x?.options ?? []).join(", "),
    sourceNote: x?.source_note ?? "", active: x?.active ?? true, sort: x?.sort ?? 0,
  }));
  const inp = "min-h-[40px] rounded-lg border border-white/10 bg-transparent px-2 text-[14px] text-white";
  return (
    <div className={`rounded-xl border p-3 ${x ? "border-white/10" : "border-dashed border-white/20"}`}>
      <div className="grid gap-2 sm:grid-cols-[140px_1fr_110px_90px]">
        <div className="flex flex-wrap gap-1">
          {CATS.map(([id, label]) => (
            <button key={id} type="button" onClick={() => setF({ ...f, category: id })}
              className={`min-h-[32px] rounded-full border px-2 text-[11px] ${f.category === id ? "border-amber-400 text-white" : "border-white/10 text-white/45"}`}>{label}</button>
          ))}
        </div>
        <input className={inp} placeholder={x ? "Name" : "New item name"} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inp} placeholder="Price $" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
        <label className="flex items-center gap-1.5 text-[13px] text-white/70"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />On sale</label>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <input className={inp} placeholder="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <input className={inp} placeholder="Sizes / options, comma separated" value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} />
        <input className={inp} placeholder="Where the price came from" value={f.sourceNote} onChange={(e) => setF({ ...f, sourceNote: e.target.value })} />
      </div>
      <div className="mt-2 flex justify-end">
        <button className="min-h-[40px] rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-black disabled:opacity-40" disabled={!f.name.trim()}
          onClick={() => onSave({
            category: f.category, name: f.name, description: f.description, partner: f.partner,
            priceCents: f.price.trim() === "" ? null : Math.round(Number(f.price) * 100),
            options: f.options.split(",").map((s: string) => s.trim()).filter(Boolean),
            sourceNote: f.sourceNote, active: f.active, sort: f.sort,
          })}>{x ? "Save" : "Add item"}</button>
      </div>
    </div>
  );
}


// Legacy Sport quotes a team's flights; staff type the price in here and set
// when the deposit is due. The invoice, deposit and per-player price follow.
function FlightsAndDeposit({ b, onSave, busy }: { b: any; onSave: (body: any) => void; busy: boolean }) {
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState(b.depositDueOn ?? "");
  const inp = "min-h-[40px] rounded-lg border border-white/10 bg-transparent px-2 text-[14px] text-white";
  const waiting = b.flightsStatus === "requested";
  return (
    <div className="rounded-lg border border-amber-400/30 p-3">
      <div className="text-[12px] font-semibold uppercase tracking-wide text-white/45">{waiting ? "Legacy Sport flights" : "Deposit due date"}</div>
      {waiting && <p className="mt-1 text-[13px] text-white/60">Once Richard confirms the flights, enter the price here. It is added to the invoice and the per-player price, and the deposit becomes due on the date you set.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {waiting && <input className={inp} inputMode="decimal" placeholder="Flights, NZD incl GST" value={amount} onChange={(e) => setAmount(e.target.value)} />}
        <input className={inp} type="text" placeholder="Deposit due YYYY-MM-DD" value={due} onChange={(e) => setDue(e.target.value)} />
        <button className="min-h-[40px] rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-black disabled:opacity-40"
          disabled={busy || !/^\d{4}-\d{2}-\d{2}$/.test(due) || (waiting && !(Number(amount) >= 0 && amount !== ""))}
          onClick={() => onSave(waiting ? { flights: { amount: Number(amount), depositDueOn: due } } : { depositDueOn: due })}>
          {waiting ? "Confirm flights" : "Save date"}
        </button>
      </div>
    </div>
  );
}

// Partners & rates: accommodation, vehicles, insurance, the dinner delivery
// fee, the margin on each package and who gets Legacy Sport's handover. A blank
// rate shows to teams as "rate to come" and can't be booked.
const BASIS_OPTS = ["quoted", "checked", "2026", "meeting", "est"];
function Partners() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery<any>({ queryKey: ["/api/admin/cic-packages/catalog"] });
  const [msg, setMsg] = useState<string | null>(null);
  const post = useMutation({
    mutationFn: ({ url, body }: { url: string; body: any }) => apiRequest("POST", url, body),
    onSuccess: () => { setMsg("Saved."); qc.invalidateQueries({ queryKey: ["/api/admin/cic-packages/catalog"] }); },
    onError: (e: any) => setMsg(e.message),
  });
  if (isLoading) return <p className="mt-6 text-white/50">Loading…</p>;
  if (error || !data) return <p className="mt-6 text-red-300">Couldn't load the partners.</p>;
  const save = (url: string, body: any) => { setMsg(null); post.mutate({ url, body }); };
  const stays = (data.providers as any[]).filter((p) => p.kind === "stay");
  const fleets = (data.providers as any[]).filter((p) => p.kind === "vehicle");
  return (
    <div className="mt-4 space-y-6">
      {msg && <p className="text-[13px] text-white/70">{msg}</p>}
      <SettingsForm s={data.settings} onSave={(b) => save("/api/admin/cic-packages/settings", b)} />
      <h2 className="text-[16px] font-semibold text-white">Accommodation</h2>
      {stays.map((p) => (
        <ProviderBlock key={p.id} p={p} save={save}
          items={(data.rooms as any[]).filter((r) => r.provider_id === p.id)}
          kind="room" />
      ))}
      <NewProvider kind="stay" save={save} />
      <h2 className="text-[16px] font-semibold text-white">Vehicles</h2>
      {fleets.map((p) => (
        <ProviderBlock key={p.id} p={p} save={save}
          items={(data.vehicles as any[]).filter((v) => v.provider_id === p.id)}
          insurance={(data.insurance as any[]).filter((i) => i.provider_id === p.id)}
          kind="vehicle" />
      ))}
      <NewProvider kind="vehicle" save={save} />
    </div>
  );
}

const inpCls = "min-h-[36px] w-full rounded-lg border border-white/10 bg-transparent px-2 text-[13px] text-white";
const dollars = (c: number | null | undefined) => (c == null ? "" : String(c / 100));

function SettingsForm({ s, onSave }: { s: any; onSave: (b: any) => void }) {
  const [f, setF] = useState({ dinnerDrop: dollars(s.dinnerDropCents), entry: String(s.margins.entry), base: String(s.margins.base), legacy: String(s.margins.legacy), ...s.legacy });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="rounded-xl border border-white/10 p-4">
      <div className="text-[14px] font-semibold text-white">Settings</div>
      <div className="mt-3 grid gap-3 sm:grid-cols-4 text-[12px] text-white/50">
        <label>Dinner delivery, $ per drop<input className={inpCls} value={f.dinnerDrop} onChange={set("dinnerDrop")} /></label>
        <label>Margin on Entry, %<input className={inpCls} value={f.entry} onChange={set("entry")} /></label>
        <label>Margin on Base, %<input className={inpCls} value={f.base} onChange={set("base")} /></label>
        <label>Margin on Legacy, %<input className={inpCls} value={f.legacy} onChange={set("legacy")} /></label>
      </div>
      <p className="mt-1 text-[12px] text-white/40">A margin is added to supplier items (rooms, meals, vehicles, insurance, marquee, experiences), never to the entry fee. The dinner fee is split across every team staying at that place that night.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-4 text-[12px] text-white/50">
        <label>Legacy contact<input className={inpCls} value={f.name} onChange={set("name")} /></label>
        <label>Company<input className={inpCls} value={f.company} onChange={set("company")} /></label>
        <label>Email (gets the handover)<input className={inpCls} value={f.email} onChange={set("email")} /></label>
        <label>Phone<input className={inpCls} value={f.phone} onChange={set("phone")} /></label>
      </div>
      <button className="mt-3 min-h-[40px] rounded-lg bg-amber-400 px-4 text-[13px] font-semibold text-black"
        onClick={() => onSave({ dinnerDrop: f.dinnerDrop, margins: { entry: f.entry, base: f.base, legacy: f.legacy }, legacy: { name: f.name, company: f.company, email: f.email, phone: f.phone } })}>Save settings</button>
    </div>
  );
}

function NewProvider({ kind, save }: { kind: "stay" | "vehicle"; save: (url: string, body: any) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="flex gap-2">
      <input className={inpCls} placeholder={kind === "stay" ? "New accommodation provider" : "New vehicle provider"} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="min-h-[36px] shrink-0 rounded-lg border border-white/15 px-3 text-[13px] text-white/80 disabled:opacity-40" disabled={!name.trim()}
        onClick={() => { save("/api/admin/cic-packages/catalog/provider", { kind, name }); setName(""); }}>Add</button>
    </div>
  );
}

function ProviderBlock({ p, items, insurance, kind, save }: { p: any; items: any[]; insurance?: any[]; kind: "room" | "vehicle"; save: (url: string, body: any) => void }) {
  const [f, setF] = useState({ name: p.name, blurb: p.blurb ?? "", photoUrl: p.photo_url ?? "", website: p.website ?? "", perks: (p.perks ?? []).join("\n"), active: p.active });
  return (
    <div className="rounded-xl border border-white/10 p-4">
      <div className="grid gap-2 sm:grid-cols-3 text-[12px] text-white/50">
        <label>Name<input className={inpCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Photo URL<input className={inpCls} value={f.photoUrl} onChange={(e) => setF({ ...f, photoUrl: e.target.value })} /></label>
        <label>Website<input className={inpCls} value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label>
        <label className="sm:col-span-2">Blurb<input className={inpCls} value={f.blurb} onChange={(e) => setF({ ...f, blurb: e.target.value })} /></label>
        <label>Extras shown to teams (one per line)<textarea rows={2} className={inpCls} value={f.perks} onChange={(e) => setF({ ...f, perks: e.target.value })} /></label>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <label className="flex items-center gap-1.5 text-[12px] text-white/60"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Shown to teams</label>
        <button className="min-h-[36px] rounded-lg border border-white/15 px-3 text-[13px] text-white/80"
          onClick={() => save(`/api/admin/cic-packages/catalog/provider/${p.id}`, { ...f, perks: f.perks.split("\n") })}>Save provider</button>
      </div>
      <div className="mt-3 text-[12px] font-semibold uppercase tracking-wide text-white/45">{kind === "room" ? "Room types" : "Vehicles"}</div>
      {[...items, null].map((it, i) => <ItemRow key={it?.id ?? `new-${i}`} it={it} providerId={p.id} kind={kind} save={save} />)}
      {insurance && (
        <>
          <div className="mt-3 text-[12px] font-semibold uppercase tracking-wide text-white/45">Insurance options</div>
          {[...insurance, null].map((it, i) => <InsuranceRow key={it?.id ?? `new-${i}`} it={it} providerId={p.id} save={save} />)}
        </>
      )}
    </div>
  );
}

function ItemRow({ it, providerId, kind, save }: { it: any | null; providerId: number; kind: "room" | "vehicle"; save: (url: string, body: any) => void }) {
  const room = kind === "room";
  const [f, setF] = useState({
    name: it?.name ?? "", size: String(room ? it?.sleeps ?? "" : it?.seats ?? ""), rate: dollars(it?.rate_cents),
    count: String(room ? it?.allotment ?? 0 : it?.fleet ?? 0), basis: it?.basis ?? "quoted", photoUrl: it?.photo_url ?? "", note: it?.note ?? "", active: it?.active ?? true,
  });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const body = room
    ? { providerId, name: f.name, sleeps: f.size, rate: f.rate, allotment: f.count, basis: f.basis, photoUrl: f.photoUrl, note: f.note, active: f.active }
    : { providerId, name: f.name, seats: f.size, rate: f.rate, fleet: f.count, basis: f.basis, photoUrl: f.photoUrl, note: f.note, active: f.active };
  return (
    <div className="mt-2 grid items-end gap-2 sm:grid-cols-[2fr_0.7fr_0.9fr_0.8fr_0.9fr_2fr_auto] text-[11px] text-white/45">
      <label>{it ? "Name" : room ? "Add a room type" : "Add a vehicle"}<input className={inpCls} value={f.name} onChange={set("name")} /></label>
      <label>{room ? "Sleeps" : "Seats"}<input className={inpCls} value={f.size} onChange={set("size")} /></label>
      <label>{room ? "$ / night" : "$ / day"}<input className={inpCls} placeholder="to come" value={f.rate} onChange={set("rate")} /></label>
      <label>{room ? "Allotment" : "Fleet"}{it ? <span className="text-white/30"> · {it.held_peak} held</span> : null}<input className={inpCls} value={f.count} onChange={set("count")} /></label>
      <label>Source<select className={inpCls} value={f.basis} onChange={set("basis")}>{BASIS_OPTS.map((b) => <option key={b}>{b}</option>)}</select></label>
      <label>Photo URL<input className={inpCls} value={f.photoUrl} onChange={set("photoUrl")} /></label>
      <span className="flex items-center gap-2">
        {it && <label className="flex items-center gap-1"><input type="checkbox" checked={f.active} onChange={set("active")} />On</label>}
        <button className="min-h-[36px] rounded-lg border border-white/15 px-3 text-[12px] text-white/80 disabled:opacity-40" disabled={!f.name.trim()}
          onClick={() => save(`/api/admin/cic-packages/catalog/${kind}${it ? `/${it.id}` : ""}`, body)}>{it ? "Save" : "Add"}</button>
      </span>
    </div>
  );
}

function InsuranceRow({ it, providerId, save }: { it: any | null; providerId: number; save: (url: string, body: any) => void }) {
  const [f, setF] = useState({ name: it?.name ?? "", daily: dollars(it?.daily_cents), excess: it?.excess ?? "", basis: it?.basis ?? "quoted", note: it?.note ?? "", isDefault: !!it?.is_default, active: it?.active ?? true });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <div className="mt-2 grid items-end gap-2 sm:grid-cols-[1.5fr_0.8fr_1.5fr_0.9fr_2fr_auto] text-[11px] text-white/45">
      <label>{it ? "Option" : "Add an option"}<input className={inpCls} value={f.name} onChange={set("name")} /></label>
      <label>$ / vehicle / day<input className={inpCls} placeholder="to come" value={f.daily} onChange={set("daily")} /></label>
      <label>Excess<input className={inpCls} value={f.excess} onChange={set("excess")} /></label>
      <label>Source<select className={inpCls} value={f.basis} onChange={set("basis")}>{BASIS_OPTS.map((b) => <option key={b}>{b}</option>)}</select></label>
      <label>Note<input className={inpCls} value={f.note} onChange={set("note")} /></label>
      <span className="flex items-center gap-2">
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.isDefault} onChange={set("isDefault")} />Default</label>
        {it && <label className="flex items-center gap-1"><input type="checkbox" checked={f.active} onChange={set("active")} />On</label>}
        <button className="min-h-[36px] rounded-lg border border-white/15 px-3 text-[12px] text-white/80 disabled:opacity-40" disabled={!f.name.trim() || !f.excess.trim()}
          onClick={() => save(`/api/admin/cic-packages/catalog/insurance${it ? `/${it.id}` : ""}`, { providerId, ...f })}>{it ? "Save" : "Add"}</button>
      </span>
    </div>
  );
}
