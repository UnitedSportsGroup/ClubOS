// The team manager's DASHBOARD for a CIC 2027 package booking:
// join.cicyouth.com/cic-package/<token>. Straight after booking it opens on a
// confirmation screen (?welcome=1), then: Overview (deposit, balance, what to
// do next) · Squad (the list, team officials, the players' link) · Parents
// (the parents' link and who is coming) · Trip (the frozen quote).
// The tab lives in the URL hash. A club with several teams sees this same
// dashboard inside its group page (group.tsx), one team at a time.
import { useState } from "react";
import { useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight, CheckCircle2, ChevronDown, ChevronRight, Circle, Clock, Loader2, ShieldCheck, Trash2, UserPlus, Users,
} from "lucide-react";
import { Button, Card, Field, Loading, NotFoundPage, Notice, Progress, Select, TeampayShell, inputStyle } from "../teampay/shell";
import { API, CardPay, Row, ShareLink, Tabs, api, brand, money, nzDate, useHashTab } from "./common";

type Kind = "deposit" | "instalment" | "balance";
const TABS = ["overview", "squad", "parents", "trip"] as const;
type Tab = (typeof TABS)[number];
const GREEN = "#34C759", AMBER = "#FF9F0A", RED = "#FF6961";

/** The screen a manager lands on the moment the form is sent. */
export function Welcome({ name, summary, depositCents, expiresAt, link, onContinue }: {
  name: string; summary: string; depositCents: number; expiresAt: string; link: string; onContinue: () => void;
}) {
  const steps = [
    ["Pay the 10% deposit", `${money(depositCents)} confirms your place. It's held until ${nzDate(expiresAt)}.`],
    ["Set up your squad", "List your players and team officials."],
    ["Send out your links", "One for players (registration, proof of birth, add-ons) and one for parents travelling to watch."],
  ];
  return (
    <TeampayShell brand={brand} eyebrow="CIC 2027" title="Booking received">
      <div className="space-y-5" data-testid="welcome">
        <Card brand={brand} className="p-6 text-center">
          <CheckCircle2 size={44} className="mx-auto" style={{ color: GREEN }} />
          <div className="mt-3 text-[18px] font-semibold">Thanks, {name.split(" ")[0]}.</div>
          <p className="mt-1 text-[14px] leading-relaxed" style={{ color: brand.mute }}>{summary}</p>
        </Card>
        <Card brand={brand} className="p-5 sm:p-6">
          <div className="text-[12px] font-semibold uppercase" style={{ color: brand.accent, letterSpacing: "0.14em" }}>What happens next</div>
          <ol className="mt-3 space-y-4">
            {steps.map(([t, d], i) => (
              <li key={t} className="flex gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-bold" style={{ background: brand.accent, color: brand.onAccent }}>{i + 1}</span>
                <span><span className="block text-[15px] font-semibold">{t}</span><span className="block text-[13px] leading-relaxed" style={{ color: brand.mute }}>{d}</span></span>
              </li>
            ))}
          </ol>
        </Card>
        <Card brand={brand} className="p-5 sm:p-6">
          <div className="text-[15px] font-semibold">Save your dashboard link</div>
          <p className="mt-1 text-[13px] leading-relaxed" style={{ color: brand.mute }}>
            This link is how you get back in. There's no password. We also email it to you once your deposit is paid.
          </p>
          <ShareLink url={link} message="My CIC 2027 team dashboard:" />
        </Card>
        <Button brand={brand} className="w-full" onClick={onContinue}>Go to my dashboard <ArrowRight size={16} className="ml-2" /></Button>
      </div>
    </TeampayShell>
  );
}

export function useWelcome(): [boolean, () => void] {
  const [on, setOn] = useState(() => new URLSearchParams(window.location.search).get("welcome") === "1");
  return [on, () => {
    const u = new URL(window.location.href);
    u.searchParams.delete("welcome");
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    setOn(false);
    window.scrollTo(0, 0);
  }];
}

export default function CicPackageTeamPage() {
  const [, params] = useRoute("/cic-package/:token");
  const token = params?.token || "";
  const { data, isLoading, error } = useQuery<any>({
    queryKey: ["cic-pkg-booking", token], queryFn: () => api(`${API}/booking/${token}`), retry: false,
  });
  const [welcome, dismiss] = useWelcome();
  if (isLoading) return <TeampayShell brand={brand}><Loading brand={brand} /></TeampayShell>;
  if ((error as any)?.notFound || !data) return <NotFoundPage brand={brand} />;
  const b = data;
  if (welcome && b.status === "held") {
    return (
      <Welcome name={b.managerName} depositCents={b.depositCents} expiresAt={b.expiresAt} link={b.groupUrl ?? b.dashboardUrl} onContinue={dismiss}
        summary={`${b.clubName}'s ${b.ageGroup} place at the Christchurch International Cup (${b.packageName}, ${b.dates} 2027) is held for 14 days.`} />
    );
  }
  return (
    <TeampayShell brand={brand} eyebrow={`CIC 2027 · ${b.packageName} · ${b.ageGroup} · Team dashboard`} title={b.teamName || b.clubName}>
      {b.groupUrl && (
        <a href={b.groupUrl} className="mb-4 inline-flex min-h-[44px] items-center text-[13px] underline" style={{ color: brand.mute }}>← All your teams</a>
      )}
      <TeamDashboard token={token} />
    </TeampayShell>
  );
}

/** One team's dashboard. `embedded` = inside the club's group page, which owns the deposit. */
export function TeamDashboard({ token, embedded }: { token: string; embedded?: boolean }) {
  const { data, isLoading, refetch } = useQuery<any>({
    queryKey: ["cic-pkg-booking", token], queryFn: () => api(`${API}/booking/${token}`), retry: false,
  });
  const [tab, setTab] = useHashTab<Tab>(TABS, "overview");
  if (isLoading || !data) return <Loading brand={brand} />;
  const b = data;
  const booked = b.status === "booked";
  return (
    <div className="space-y-5">
      {b.status === "cancelled" && <Notice brand={brand} tone="error">This booking was cancelled. If that's a surprise, email info@cicyouth.com.</Notice>}
      {b.status === "expired" && (
        <Notice brand={brand} tone="warn">
          This quote's 14-day hold ended on {nzDate(b.expiresAt)} without a deposit. Build your trip again at{" "}
          <a href="https://packages.cicyouth.com" className="underline">packages.cicyouth.com</a> for today's price.
        </Notice>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "overview", label: "Overview" },
        { id: "squad", label: "Squad", badge: `${b.counts.listed}/${b.players}` },
        { id: "parents", label: "Parents", badge: b.parents.length ? String(b.parents.length) : undefined },
        { id: "trip", label: "Trip" },
      ]} />
      {tab === "overview" && <Overview b={b} token={token} embedded={embedded} refetch={refetch} go={setTab} />}
      {tab === "squad" && <Squad b={b} token={token} refetch={refetch} />}
      {tab === "parents" && <Parents b={b} />}
      {tab === "trip" && <Trip b={b} />}
      {!booked && tab !== "overview" && b.status === "held" && (
        <p className="text-center text-[13px]" style={{ color: brand.mute }}>
          Your links switch on when the deposit is paid. <button type="button" className="underline" onClick={() => setTab("overview")}>Pay the deposit</button>
        </p>
      )}
      <p className="text-center text-[12px]" style={{ color: brand.mute }}>
        Keep this page's link: it's your dashboard. Questions: info@cicyouth.com
      </p>
    </div>
  );
}

// ── Overview ─────────────────────────────────────────────────────────────────
function Overview({ b, token, embedded, refetch, go }: { b: any; token: string; embedded?: boolean; refetch: () => void; go: (t: Tab) => void }) {
  const [paying, setPaying] = useState<{ kind: Kind; clientSecret: string; amountCents: number; paymentId: number } | null>(null);
  const [starting, setStarting] = useState<Kind | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const start = async (kind: Kind) => {
    setStarting(kind); setPayError(null);
    try { setPaying({ kind, ...(await api(`${API}/booking/${token}/pay`, { method: "POST", body: JSON.stringify({ kind }) })) }); }
    catch (e: any) { setPayError(e.message); }
    setStarting(null);
  };
  const pct = b.invoiceCents ? Math.round((b.paidTowardCents / b.invoiceCents) * 100) : 0;
  const booked = b.status === "booked";
  const todo: { done: boolean; label: string; sub: string; tab: Tab }[] = [
    { done: b.counts.listed >= b.players, label: "List your squad", sub: `${b.counts.listed} of ${b.players} players listed`, tab: "squad" },
    { done: b.officials.length > 0, label: "Add your team officials", sub: b.officials.length ? `${b.officials.length} added` : "Coaches, manager, physio", tab: "squad" },
    { done: b.counts.registered >= b.players, label: "Players registered", sub: booked ? `${b.counts.registered} of ${b.players} · send the players' link` : "Send the players' link once the deposit is paid", tab: "squad" },
    { done: b.counts.proof >= b.players, label: "Proof of birth", sub: `${b.counts.proof} of ${b.players} uploaded`, tab: "squad" },
    { done: b.parents.length > 0, label: "Parents travelling", sub: b.parents.length ? `${b.parents.length} famil${b.parents.length > 1 ? "ies" : "y"} added` : booked ? "Send the parents' link" : "Send the parents' link once the deposit is paid", tab: "parents" },
  ];
  return (
    <>
      {b.status === "held" && (
        <Card brand={brand} className="p-5 sm:p-6" style={{ borderColor: brand.accent }}>
          <div className="text-[12px] font-semibold uppercase" style={{ color: brand.accent, letterSpacing: "0.14em" }}>Step 1 · Confirm your place</div>
          <Row label="10% deposit today" value={money(b.depositCents)} strong sub="Non-refundable, unless CIC cancels the tournament" />
          <div className="mt-2 flex items-start gap-2 text-[13px]" style={{ color: brand.mute }}>
            <Clock size={15} className="mt-0.5 shrink-0" style={{ color: brand.accent }} />
            <span>Held until <b style={{ color: brand.ink }}>{nzDate(b.expiresAt, true)}</b>. After that the price can change.</span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {b.schedule.map((s: any, i: number) => (
              <div key={s.label} className="rounded-xl px-2 py-2 text-center" style={{ background: brand.bg }}>
                <div className="text-[11px]" style={{ color: brand.mute }}>{s.label.split(" ")[0]}</div>
                <div className="text-[14px] font-semibold tabular-nums">{money(s.dueCumulativeCents - (i === 0 ? b.depositCents : b.schedule[i - 1].dueCumulativeCents))}</div>
              </div>
            ))}
          </div>
          {b.groupUrl && !embedded && (
            <div className="mt-5">
              <a href={b.groupUrl}><Button brand={brand} className="w-full">Pay the deposit for all your teams</Button></a>
              <p className="mt-2 text-center text-[12px]" style={{ color: brand.mute }}>This team was booked with your other age groups, so one deposit covers them all.</p>
            </div>
          )}
          {b.groupUrl && embedded && <p className="mt-4 text-[13px]" style={{ color: brand.mute }}>One deposit covers all your teams. It's at the top of this page.</p>}
          {!paying && !b.groupUrl && (
            <div className="mt-5">
              <Button brand={brand} className="w-full" onClick={() => start("deposit")} disabled={starting !== null}>
                {starting === "deposit" && <Loader2 size={16} className="mr-2 animate-spin" />} Pay {money(b.depositCents)} deposit
              </Button>
            </div>
          )}
        </Card>
      )}

      {payError && <Notice brand={brand} tone="error">{payError}</Notice>}
      {paying && (
        <div>
          <div className="mb-2 text-[13px]" style={{ color: brand.mute }}>
            {paying.kind === "deposit" ? "10% deposit (non-refundable)" : paying.kind === "balance" ? "The whole balance" : "Next instalment"}
          </div>
          <CardPay clientSecret={paying.clientSecret} amountCents={paying.amountCents} paymentId={paying.paymentId}
            confirmUrl={`${API}/booking/${token}/confirm`} onPaid={() => { setPaying(null); refetch(); }} />
          <div className="mt-2 text-center"><Button brand={brand} variant="quiet" onClick={() => setPaying(null)}>Cancel</Button></div>
        </div>
      )}

      {(b.status === "held" || booked) && (
        <Card brand={brand} className="p-5 sm:p-6">
          <div className="text-[15px] font-semibold">Your to-do list</div>
          <div className="mt-2 divide-y" style={{ borderColor: brand.line }}>
            {todo.map((t) => (
              <button key={t.label} type="button" onClick={() => go(t.tab)} className="flex w-full items-center gap-3 py-3 text-left" style={{ borderColor: brand.line, minHeight: 56 }}>
                {t.done ? <CheckCircle2 size={20} style={{ color: GREEN }} className="shrink-0" /> : <Circle size={20} style={{ color: brand.mute }} className="shrink-0" />}
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold">{t.label}</span>
                  <span className="block text-[12px]" style={{ color: brand.mute }}>{t.sub}</span>
                </span>
                <ChevronRight size={16} style={{ color: brand.mute }} className="shrink-0" />
              </button>
            ))}
          </div>
        </Card>
      )}

      {booked && (
        <Card brand={brand} className="p-5 sm:p-6">
          <div className="flex items-center gap-1.5 text-[13px]" style={{ color: GREEN }}><CheckCircle2 size={15} /> Booked. Deposit paid {nzDate(b.depositPaidAt)}.</div>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-[13px]" style={{ color: brand.mute }}>Paid so far</span>
            <span className="tabular-nums text-[15px]"><b>{money(b.paidTowardCents)}</b> <span style={{ color: brand.mute }}>of {money(b.invoiceCents)}</span></span>
          </div>
          <div className="mt-2"><Progress brand={brand} percent={pct} /></div>
          <div className="mt-4 space-y-1">
            {b.schedule.map((s: any) => <Row key={s.label} label={s.label} value={s.settled ? "Paid" : `${money(s.remainingCents)} to go`} />)}
          </div>
          <p className="mt-2 text-[12px]" style={{ color: brand.mute }}>Whatever your players pay on their own pages ({money(b.playerShareCents)} each) comes off this balance.</p>
          {b.outstandingCents > 0 && !paying && (
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              {b.next && (
                <Button brand={brand} className="flex-1" onClick={() => start("instalment")} disabled={starting !== null}>
                  {starting === "instalment" && <Loader2 size={16} className="mr-2 animate-spin" />} Pay {b.next.label.split(" ")[0]} ({money(b.next.remainingCents)})
                </Button>
              )}
              <Button brand={brand} variant="ghost" className="flex-1" onClick={() => start("balance")} disabled={starting !== null}>
                {starting === "balance" && <Loader2 size={16} className="mr-2 animate-spin" />} Pay the whole {money(b.outstandingCents)}
              </Button>
            </div>
          )}
          {b.outstandingCents === 0 && <div className="mt-3"><Notice brand={brand} tone="good">All paid. Thank you!</Notice></div>}
        </Card>
      )}
    </>
  );
}

// ── Squad ────────────────────────────────────────────────────────────────────
function proofChip(p: any): { label: string; color: string } {
  if (!p.registered) return { label: "Not registered yet", color: brand.mute };
  if (p.proof === "verified") return { label: "Proof checked", color: GREEN };
  if (p.proof === "uploaded") return { label: "Proof uploaded", color: GREEN };
  if (p.proof === "rejected") return { label: "Proof needs redoing", color: RED };
  return { label: "Proof of birth needed", color: AMBER };
}

function Squad({ b, token, refetch }: { b: any; token: string; refetch: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ firstName: "", lastName: "", shirtNumber: "" });
  const [o, setO] = useState({ name: "", role: "", phone: "", email: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const inp = inputStyle(brand);
  const post = async (key: string, url: string, body?: any) => {
    setBusy(key); setErr(null);
    try { await api(url, { method: "POST", body: JSON.stringify(body ?? {}) }); await refetch(); qc.invalidateQueries({ queryKey: ["cic-pkg-group"] }); return true; }
    catch (e: any) { setErr(e.message); return false; }
    finally { setBusy(null); }
  };
  const addPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await post("add", `${API}/booking/${token}/squad`, f)) setF({ firstName: "", lastName: "", shirtNumber: "" });
  };
  const addOfficial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await post("official", `${API}/booking/${token}/officials`, o)) setO({ name: "", role: "", phone: "", email: "" });
  };
  const full = b.counts.listed >= b.players;
  return (
    <>
      <Card brand={brand} className="p-5 sm:p-6">
        <div className="flex items-center gap-2 text-[15px] font-semibold"><Users size={17} style={{ color: brand.accent }} /> Players' registration link</div>
        <p className="mt-1 text-[13px] leading-relaxed" style={{ color: brand.mute }}>
          One link for the whole squad. Each family fills in their player's details, uploads a birth certificate or passport, pays their share ({money(b.playerShareCents)}) and picks any add-ons.
        </p>
        <ShareLink url={b.joinUrl} message={`CIC 2027 (${b.ageGroup}): register your player here, upload proof of birth and pay your share:`} />
      </Card>

      <Card brand={brand} className="p-5 sm:p-6">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-[15px] font-semibold">Your squad</div>
          <div className="text-[13px] tabular-nums" style={{ color: brand.mute }}>{b.counts.listed} of {b.players} places · {b.counts.registered} registered</div>
        </div>
        {b.squad.length === 0 && <p className="mt-3 text-[14px]" style={{ color: brand.mute }}>Nobody listed yet. Add your players below, or just send the link and they'll appear here as they register.</p>}
        <div className="mt-2 divide-y" style={{ borderColor: brand.line }}>
          {(b.squad as any[]).map((p) => {
            const chip = proofChip(p);
            const isOpen = open === p.id;
            return (
              <div key={p.id} style={{ borderColor: brand.line }} data-testid="squad-row">
                <button type="button" onClick={() => setOpen(isOpen ? null : p.id)} className="flex w-full items-center gap-3 py-3 text-left" style={{ minHeight: 56 }} aria-expanded={isOpen}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-bold tabular-nums" style={{ background: brand.bg, border: `1px solid ${brand.line}` }}>{p.shirtNumber ?? "–"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{p.firstName} {p.lastName}</span>
                    <span className="block text-[12px]" style={{ color: chip.color }}>
                      {chip.label}
                      {p.registered && <span style={{ color: p.paidCents >= b.playerShareCents ? GREEN : brand.mute }}> · {p.paidCents >= b.playerShareCents ? "Share paid" : p.paidCents > 0 ? `${money(p.paidCents)} paid` : "Share not paid"}</span>}
                      {p.overAge && <span style={{ color: RED }}> · Check age</span>}
                    </span>
                  </span>
                  {isOpen ? <ChevronDown size={16} style={{ color: brand.mute }} /> : <ChevronRight size={16} style={{ color: brand.mute }} />}
                </button>
                {isOpen && (
                  <div className="pb-4 text-[13px]" style={{ color: brand.mute }}>
                    {p.registered ? (
                      <div className="space-y-1">
                        <div>Born {p.dateOfBirth ? new Date(`${p.dateOfBirth}T12:00:00`).toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric" }) : "—"}{p.overAge && <span style={{ color: RED }}> · older than {b.ageGroup}: talk to us before the tournament</span>}</div>
                        <div>Parent: <span style={{ color: brand.ink }}>{p.guardianName}</span> · <a className="underline" href={`tel:${p.guardianPhone}`}>{p.guardianPhone}</a> · <a className="underline" href={`mailto:${p.guardianEmail}`}>{p.guardianEmail}</a></div>
                        {p.medical && <div>Medical: <span style={{ color: brand.ink }}>{p.medical}</span></div>}
                        {p.proofType && <div>Proof of birth: {p.proofType}. Only tournament staff can open it.</div>}
                        {p.extrasCents > 0 && <div>Add-ons bought: {money(p.extrasCents)}</div>}
                      </div>
                    ) : (
                      <div>Listed by you. Their family still needs to register on the players' link{p.link ? ", or on this player's own link below" : ""}.</div>
                    )}
                    {p.link && <ShareLink url={p.link} message={`CIC 2027: ${p.firstName}'s own page (register, proof of birth, pay):`} />}
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <ShirtNumber key={`${p.id}-${p.shirtNumber}`} value={p.shirtNumber} busy={busy === `num${p.id}`}
                        onSave={(n) => post(`num${p.id}`, `${API}/booking/${token}/squad/${p.id}`, { shirtNumber: n })} />
                      {b.canEdit && (removing === p.id ? (
                        <>
                          <Button brand={brand} variant="ghost" disabled={busy !== null}
                            onClick={async () => { await post(`rm${p.id}`, `${API}/booking/${token}/squad/${p.id}/remove`); setRemoving(null); }}>
                            Yes, remove {p.firstName}
                          </Button>
                          <Button brand={brand} variant="quiet" onClick={() => setRemoving(null)}>Keep</Button>
                        </>
                      ) : (
                        <Button brand={brand} variant="quiet" disabled={busy !== null} onClick={() => setRemoving(p.id)}>
                          <Trash2 size={14} className="mr-1.5" /> Remove
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {err && <div className="mt-3"><Notice brand={brand} tone="error">{err}</Notice></div>}
        {b.canEdit && !full && (
          <form onSubmit={addPlayer} className="mt-4 rounded-xl p-3.5" style={{ border: `1px dashed ${brand.line}` }}>
            <div className="flex items-center gap-2 text-[13px] font-semibold"><UserPlus size={15} style={{ color: brand.accent }} /> Add a player</div>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_90px]">
              <input style={inp} placeholder="First name" aria-label="First name" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} />
              <input style={inp} placeholder="Last name" aria-label="Last name" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />
              <input style={inp} placeholder="No." aria-label="Shirt number" inputMode="numeric" value={f.shirtNumber} onChange={(e) => setF({ ...f, shirtNumber: e.target.value.replace(/\D/g, "").slice(0, 2) })} />
            </div>
            <Button brand={brand} type="submit" className="mt-3 w-full" disabled={!f.firstName.trim() || !f.lastName.trim() || busy !== null}>
              {busy === "add" && <Loader2 size={16} className="mr-2 animate-spin" />} Add to squad
            </Button>
          </form>
        )}
        {full && <p className="mt-3 text-[13px]" style={{ color: brand.mute }}>Your booking is priced for {b.players} players. Need more? Email info@cicyouth.com.</p>}
      </Card>

      <Card brand={brand} className="p-5 sm:p-6">
        <div className="flex items-center gap-2 text-[15px] font-semibold"><ShieldCheck size={17} style={{ color: brand.accent }} /> Team officials</div>
        <p className="mt-1 text-[13px]" style={{ color: brand.mute }}>Coaches, your manager and anyone else on the bench. Your booking covers {b.staff} staff.</p>
        <div className="mt-2 divide-y" style={{ borderColor: brand.line }}>
          {(b.officials as any[]).map((x) => (
            <div key={x.id} className="flex items-center justify-between gap-3 py-2.5" style={{ borderColor: brand.line }}>
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold">{x.name}</span>
                <span className="block truncate text-[12px]" style={{ color: brand.mute }}>{x.role}{x.phone ? ` · ${x.phone}` : ""}{x.email ? ` · ${x.email}` : ""}</span>
              </span>
              {b.canEdit && (
                <button type="button" aria-label={`Remove ${x.name}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-full" style={{ color: brand.mute }}
                  onClick={() => post(`ro${x.id}`, `${API}/booking/${token}/officials/${x.id}/remove`)}><Trash2 size={15} /></button>
              )}
            </div>
          ))}
        </div>
        {b.canEdit && (
          <form onSubmit={addOfficial} className="mt-3 space-y-3 rounded-xl p-3.5" style={{ border: `1px dashed ${brand.line}` }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <input style={inp} placeholder="Full name" aria-label="Official's name" value={o.name} onChange={(e) => setO({ ...o, name: e.target.value })} />
              <Select brand={brand} value={o.role} onChange={(v) => setO({ ...o, role: v })} options={b.roles} placeholder="Role" />
              <input style={inp} placeholder="Mobile (optional)" aria-label="Mobile" type="tel" inputMode="tel" value={o.phone} onChange={(e) => setO({ ...o, phone: e.target.value })} />
              <input style={inp} placeholder="Email (optional)" aria-label="Email" type="email" inputMode="email" value={o.email} onChange={(e) => setO({ ...o, email: e.target.value })} />
            </div>
            <Button brand={brand} type="submit" variant="ghost" className="w-full" disabled={!o.name.trim() || !o.role || busy !== null}>
              {busy === "official" && <Loader2 size={16} className="mr-2 animate-spin" />} Add official
            </Button>
          </form>
        )}
      </Card>
    </>
  );
}

function ShirtNumber({ value, onSave, busy }: { value: number | null; onSave: (n: string) => void; busy: boolean }) {
  const [v, setV] = useState(value == null ? "" : String(value));
  const changed = v !== (value == null ? "" : String(value));
  return (
    <span className="flex items-end gap-2">
      <Field brand={brand} label="Shirt number">
        <input style={{ ...inputStyle(brand), width: 84 }} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, "").slice(0, 2))} />
      </Field>
      {changed && <Button brand={brand} variant="ghost" onClick={() => onSave(v)} disabled={busy}>{busy ? <Loader2 size={15} className="animate-spin" /> : "Save"}</Button>}
    </span>
  );
}

// ── Parents ──────────────────────────────────────────────────────────────────
function Parents({ b }: { b: any }) {
  const adults = (b.parents as any[]).reduce((s, p) => s + p.adults, 0);
  return (
    <>
      <Card brand={brand} className="p-5 sm:p-6">
        <div className="text-[15px] font-semibold">Parents' registration link</div>
        <p className="mt-1 text-[13px] leading-relaxed" style={{ color: brand.mute }}>
          For parents and family travelling to watch. They choose what they want (a stay near the team, meals, Christchurch experiences, merch), see their own price and pay it themselves. It's separate from your team's invoice.
        </p>
        <ShareLink url={b.parentsUrl} message={`CIC 2027 (${b.ageGroup}): parents and family coming to watch, choose your stay, meals and experiences here:`} />
      </Card>
      <Card brand={brand} className="p-5 sm:p-6">
        <div className="flex items-baseline justify-between gap-3">
          <div className="text-[15px] font-semibold">Who's coming</div>
          {b.parents.length > 0 && <div className="text-[13px]" style={{ color: brand.mute }}>{b.parents.length} famil{b.parents.length > 1 ? "ies" : "y"} · {adults} adult{adults === 1 ? "" : "s"}</div>}
        </div>
        {b.parents.length === 0 && <p className="mt-2 text-[14px]" style={{ color: brand.mute }}>No parents have registered yet.</p>}
        <div className="mt-2 divide-y" style={{ borderColor: brand.line }}>
          {(b.parents as any[]).map((p, i) => (
            <div key={i} className="flex items-center justify-between gap-3 py-2.5" style={{ borderColor: brand.line }}>
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold">{p.name}</span>
                <span className="block truncate text-[12px]" style={{ color: brand.mute }}>{p.adults} adult{p.adults > 1 ? "s" : ""}{p.playerName ? ` · family of ${p.playerName}` : ""}</span>
              </span>
              <span className="shrink-0 text-[12px] font-semibold" style={{ color: p.totalCents === 0 ? brand.mute : p.paidCents >= p.totalCents ? GREEN : p.paidCents > 0 ? AMBER : brand.mute }}>
                {p.totalCents === 0 ? "Nothing to pay" : p.paidCents >= p.totalCents ? "Paid" : p.paidCents > 0 ? `${money(p.paidCents)} of ${money(p.totalCents)}` : `${money(p.totalCents)} · not paid`}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

// ── Trip ─────────────────────────────────────────────────────────────────────
function Trip({ b }: { b: any }) {
  return (
    <Card brand={brand} className="p-5 sm:p-6">
      <div className="text-[13px]" style={{ color: brand.mute }}>
        {b.clubName} · {b.origin} · plays {b.dates} 2027 · {b.players} players, {b.staff} staff{b.nights ? ` · ${b.nights} nights` : ""}
      </div>
      <div className="mt-3 divide-y" style={{ borderColor: brand.line }}>
        {(b.lines || []).map((l: any) => (
          <div key={l.label} className="flex justify-between gap-3 py-2 text-[14px]" style={{ borderColor: brand.line }}>
            <span className="min-w-0">{l.label}<span className="block text-[12px]" style={{ color: brand.mute }}>{l.detail}</span></span>
            <span className="shrink-0 tabular-nums">{l.amount === null ? "TBC" : money(Math.round(l.amount * 100))}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 border-t pt-3" style={{ borderColor: brand.line }}>
        <Row label="Per player" value={money(b.perPlayerCents)} />
        {b.flightsCents > 0 && <Row label="Flights (you book these)" value={money(b.flightsCents)} />}
        <Row label="Our invoice" value={money(b.invoiceCents)} strong sub="NZD, GST included" />
      </div>
    </Card>
  );
}
