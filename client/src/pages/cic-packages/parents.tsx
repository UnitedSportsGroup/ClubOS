// Parents and family travelling to watch.
//
//   /cic-parents/<token>  the team's parents link: one question per screen —
//                         who's coming → stay and meals → experiences → your
//                         details. The price on screen is the server's, asked
//                         again every time a choice changes.
//   /cic-parent/<token>   that family's own page afterwards: what they chose,
//                         pay 10% or all of it, add merch.
//
// A parent's trip is their own money. It never reduces the team's balance.
import { useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2 } from "lucide-react";
import { Button, Card, Field, Loading, NotFoundPage, Notice, TeampayShell, inputStyle } from "../teampay/shell";
import { API, CardPay, ExtrasPicker, Row, Stepper, Toggle, api, brand, money, picksBody, picksTotal, useStepParam, type Pick } from "./common";

const STEPS = ["who", "stay", "experiences", "details"] as const;
const PARENT_CATS = ["promo", "merch", "video", "photo", "design"];
const ink2 = (brand as any).accentInk as string;
const cents = (dollars: number | null) => (dollars === null ? null : Math.round(dollars * 100));

export default function CicPackageParentsPage() {
  const [, params] = useRoute("/cic-parents/:token");
  const token = params?.token || "";
  const { data, isLoading, error } = useQuery<any>({
    queryKey: ["cic-pkg-parents", token], queryFn: () => api(`${API}/parents/${token}`), retry: false,
  });
  const [step, setStep] = useStepParam();
  const [ch, setCh] = useState<any>({ adults: 1, children: 0, stay: false, rooms: [], meals: false, addOns: [] });
  const [quote, setQuote] = useState<any>({ lines: [], totalCents: 0, onRequest: [], soldOut: [], beds: 0, bedsShort: 0, people: 1 });
  const [f, setF] = useState({ name: "", email: "", phone: "", playerName: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);

  // Every change is priced again by the server; a slow answer never overwrites a newer one.
  useEffect(() => {
    if (!data) return;
    const mine = ++seq.current;
    const t = setTimeout(() => {
      api(`${API}/parents/${token}/quote`, { method: "POST", body: JSON.stringify({ choices: ch }) })
        .then((r) => { if (mine === seq.current) setQuote(r); }).catch(() => { /* keeps the last price */ });
    }, 200);
    return () => clearTimeout(t);
  }, [ch, data, token]);

  if (isLoading) return <TeampayShell brand={brand}><Loading brand={brand} /></TeampayShell>;
  if ((error as any)?.notFound || !data) return <NotFoundPage brand={brand} />;
  const j = data;
  const current = (STEPS as readonly string[]).includes(step || "") ? (step as (typeof STEPS)[number]) : "who";
  const idx = STEPS.indexOf(current);
  const set = (patch: any) => setCh({ ...ch, ...patch });
  const inp = inputStyle(brand);
  const ready = f.name.trim() && /.+@.+\..+/.test(f.email) && f.phone.trim().length >= 6;
  const people = ch.adults + ch.children;
  const qtyOf = (id: number) => (ch.rooms as any[]).find((r) => r.id === id)?.qty ?? 0;
  const setRoom = (id: number, qty: number) => set({ rooms: [...(ch.rooms as any[]).filter((r) => r.id !== id), ...(qty > 0 ? [{ id, qty }] : [])] });
  const who = `${ch.adults} adult${ch.adults === 1 ? "" : "s"}${ch.children ? ` + ${ch.children} child${ch.children === 1 ? "" : "ren"}` : ""}`;
  const stayShort = ch.stay && quote.bedsShort > 0;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await api(`${API}/parents/${token}`, { method: "POST", body: JSON.stringify({ ...f, choices: ch }) });
      window.location.href = r.url;
    } catch (x: any) { setErr(x.message); setBusy(false); }
  };

  return (
    <TeampayShell brand={brand} eyebrow={`CIC 2027 · ${j.ageGroup} · ${j.dates} · Parents`} title={idx === 0 ? `Come and watch ${j.teamName || j.clubName}` : undefined}>
      <div className="space-y-5 pb-24" data-testid={`parents-${current}`}>
        <div>
          <div className="flex items-center justify-between gap-3">
            {idx > 0
              ? <button type="button" onClick={() => setStep(STEPS[idx - 1])} className="inline-flex min-h-[44px] items-center gap-1 text-[13px]" style={{ color: brand.mute }}><ArrowLeft size={15} /> Back</button>
              : <span />}
            <span className="text-[12px] tabular-nums" style={{ color: brand.mute }}>Step {idx + 1} of {STEPS.length}</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full" style={{ background: brand.line }}>
            <div className="h-full rounded-full" style={{ width: `${((idx + 1) / STEPS.length) * 100}%`, background: brand.accent, transition: "width .3s cubic-bezier(0.16,1,0.3,1)" }} />
          </div>
        </div>

        {current === "who" && (
          <>
            <Card brand={brand} className="p-5 sm:p-6" data-testid="child-place">
              <div className="text-[12px] font-semibold uppercase" style={{ color: ink2, letterSpacing: "0.14em" }}>Your child's place</div>
              <p className="mt-2 text-[15px] leading-relaxed">
                Your child's place costs <b>{money(j.child.perPlayerCents)}</b> through the club ({j.packageName} package) and includes:
              </p>
              <ul className="mt-2 space-y-1.5">
                {(j.child.included as string[]).map((x) => (
                  <li key={x} className="flex gap-2 text-[14px]"><CheckCircle2 size={16} className="mt-0.5 shrink-0" style={{ color: ink2 }} />{x}</li>
                ))}
              </ul>
              <p className="mt-3 text-[13px]" style={{ color: brand.mute }}>You pay that to your club, not here. This page is for the family and friends travelling with you.</p>
            </Card>
            <Card brand={brand} className="p-5 sm:p-6">
              <h2 className="text-[22px]" style={{ fontFamily: brand.fontHeading, fontWeight: 700 }}>Who's travelling with you?</h2>
              <p className="mt-1 text-[13px]" style={{ color: brand.mute }}>Parents, guardians, siblings, family and friends. Not your player: they're already in the team's package.</p>
              <Stepper label="Adults" hint="16 and over" value={ch.adults} min={0} max={12} onChange={(v) => set({ adults: v, ...(v + ch.children === 0 ? { children: 1 } : {}) })} />
              <Stepper label="Children" hint="Under 16" value={ch.children} min={0} max={12} onChange={(v) => set({ children: v, ...(ch.adults + v === 0 ? { adults: 1 } : {}) })} />
              <Field brand={brand} label="Your player's name" hint="So the manager knows who you're with.">
                <input style={inp} value={f.playerName} onChange={(e) => setF({ ...f, playerName: e.target.value })} />
              </Field>
              <p className="mt-3 text-[12px]" style={{ color: brand.mute }}>Children in two age groups? Fill this in once for each child, using each team's own link.</p>
            </Card>
          </>
        )}

        {current === "stay" && (
          <Card brand={brand} className="space-y-3 p-5 sm:p-6">
            <h2 className="text-[22px]" style={{ fontFamily: brand.fontHeading, fontWeight: 700 }}>Join the team's package?</h2>
            <p className="text-[13px]" style={{ color: brand.mute }}>The team stays {j.checkin ? `from ${longDay(j.checkin)} to ${longDay(j.checkout)}` : "near the ground"}. You can stay where they are and eat with them, or sort your own.</p>
            {j.rooms.length > 0 ? (
              <Toggle label="Stay where the team stays" hint={(j.providers as any[]).map((p) => p.name).join(", ")} on={ch.stay} onChange={(v) => set({ stay: v, rooms: v ? ch.rooms : [] })} />
            ) : (
              <Notice brand={brand} tone="info">Rooms for families aren't open at the team's accommodation yet. Email info@cicyouth.com and we'll help.</Notice>
            )}
            {ch.stay && (j.rooms as any[]).map((r) => {
              const left = r.left as number;
              const q = qtyOf(r.id);
              return (
                <div key={r.id} className="flex gap-3 rounded-xl p-3" style={{ border: `1px solid ${q ? brand.accent : brand.line}` }}>
                  {r.photo && <img src={r.photo} alt="" className="h-16 w-20 shrink-0 rounded-lg object-cover" loading="lazy" />}
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-semibold">{r.provider} · {r.name}</div>
                    <div className="text-[12px]" style={{ color: brand.mute }}>Sleeps {r.sleeps} · {money(cents(r.rate))} a night{left <= 0 && !q ? " · Full" : left < 5 ? ` · ${left} left` : ""}</div>
                    <div className="mt-1"><Stepper label="Rooms" value={q} min={0} max={Math.max(q, Math.min(6, left))} onChange={(v) => setRoom(r.id, v)} /></div>
                  </div>
                </div>
              );
            })}
            {stayShort && <Notice brand={brand} tone="warn">Those rooms sleep {quote.beds} and you're {people}. Add another room.</Notice>}
            <Toggle label="Meals with the team" hint={`Victoria Foods lunch at the ground on game days${ch.stay ? " and dinner delivered each night" : ""}`} on={ch.meals} onChange={(v) => set({ meals: v })} />
            <p className="text-[12px]" style={{ color: brand.mute }}>Flights are yours to book. Ask the team manager if Legacy Sport is organising the team's.</p>
          </Card>
        )}

        {current === "experiences" && (
          <Card brand={brand} className="space-y-3 p-5 sm:p-6">
            <h2 className="text-[22px]" style={{ fontFamily: brand.fontHeading, fontWeight: 700 }}>The team's experiences</h2>
            {j.addOns.length === 0 && <p className="text-[14px]" style={{ color: brand.mute }}>The team hasn't booked any experiences. You can skip this step.</p>}
            {(j.addOns as any[]).map((a) => {
              const on = ch.addOns.includes(a.id);
              return (
                <div key={a.id} className="overflow-hidden rounded-xl" style={{ border: `1px solid ${on ? brand.accent : brand.line}` }}>
                  {a.photo && <img src={a.photo} alt="" className="h-32 w-full object-cover" loading="lazy" />}
                  <div className="p-3">
                    <Toggle label={a.name} hint={a.blurb} on={on}
                      onChange={(v) => set({ addOns: v ? [...ch.addOns, a.id] : ch.addOns.filter((x: string) => x !== a.id) })}
                      price={a.adult === null ? "Price on request" : `${money(cents(a.adult))} adult · ${money(cents(a.child))} child`} />
                  </div>
                </div>
              );
            })}
          </Card>
        )}

        {current === "details" && (
          <>
            <Card brand={brand} className="p-5 sm:p-6">
              <h2 className="text-[22px]" style={{ fontFamily: brand.fontHeading, fontWeight: 700 }}>Your trip</h2>
              <div className="mt-2 divide-y" style={{ borderColor: brand.line }}>
                {(quote.lines as any[]).map((l) => (
                  <div key={l.label} className="flex justify-between gap-3 py-2 text-[14px]" style={{ borderColor: brand.line }}>
                    <span className="min-w-0">{l.label}<span className="block text-[12px]" style={{ color: brand.mute }}>{l.detail}</span></span>
                    <span className="shrink-0 tabular-nums">{l.amount === null ? "To come" : money(cents(l.amount))}</span>
                  </div>
                ))}
                {quote.lines.length === 0 && <p className="py-2 text-[14px]" style={{ color: brand.mute }}>Nothing chosen: we'll add you to the team's list as coming to watch.</p>}
              </div>
              <div className="mt-2 border-t pt-2" style={{ borderColor: brand.line }}>
                <Row label={who} value={money(quote.totalCents)} strong />
              </div>
              {quote.onRequest.length > 0 && <p className="mt-2 text-[12px]" style={{ color: brand.mute }}>Not in the price yet (we'll come back to you): {quote.onRequest.join(", ")}.</p>}
            </Card>
            <Card brand={brand} className="space-y-4 p-5 sm:p-6">
              <Field brand={brand} label="Your name"><input style={inp} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field brand={brand} label="Email"><input style={inp} type="email" inputMode="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></Field>
                <Field brand={brand} label="Mobile"><input style={inp} type="tel" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="tel" /></Field>
              </div>
              {err && <Notice brand={brand} tone="error">{err}</Notice>}
              <Button brand={brand} className="w-full" onClick={submit} disabled={!ready || busy || stayShort}>
                {busy && <Loader2 size={16} className="mr-2 animate-spin" />} Add us to the booking
              </Button>
              <p className="text-center text-[12px]" style={{ color: brand.mute }}>Nothing is charged yet. You pay on the next page. Your trip is separate from the club's bill.</p>
            </Card>
          </>
        )}
      </div>

      {current !== "details" && (
        <div className="fixed inset-x-0 bottom-0 z-20" style={{ background: brand.bg, borderTop: `1px solid ${brand.line}`, paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="mx-auto flex items-center justify-between gap-3 px-4 py-3 sm:px-6" style={{ maxWidth: 560 }}>
            <div className="min-w-0">
              <div className="text-[11px] uppercase" style={{ color: brand.mute, letterSpacing: "0.1em" }}>{who} · so far</div>
              <div className="text-[22px] font-bold tabular-nums" data-testid="parents-total">{money(quote.totalCents)}</div>
            </div>
            <Button brand={brand} onClick={() => setStep(STEPS[idx + 1])} disabled={current === "stay" && stayShort}>Next <ArrowRight size={16} className="ml-2" /></Button>
          </div>
        </div>
      )}
    </TeampayShell>
  );
}

const longDay = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });

export function CicPackageParentPage() {
  const [, params] = useRoute("/cic-parent/:token");
  const token = params?.token || "";
  const { data, isLoading, error, refetch } = useQuery<any>({
    queryKey: ["cic-pkg-parent", token], queryFn: () => api(`${API}/parent/${token}`), retry: false,
  });
  const [pay, setPay] = useState<"deposit" | "full" | "none" | null>(null);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [paying, setPaying] = useState<{ clientSecret: string; amountCents: number; paymentId: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (isLoading) return <TeampayShell brand={brand}><Loading brand={brand} /></TeampayShell>;
  if ((error as any)?.notFound || !data) return <NotFoundPage brand={brand} />;
  const p = data;
  const extras = (p.extras as any[]).filter((x) => PARENT_CATS.includes(x.category));
  const extrasTotal = picksTotal(extras, picks);
  const choice = pay ?? (p.owingCents > 0 ? (p.depositCents > 0 ? "deposit" : "full") : "none");
  const trip = choice === "deposit" ? p.depositCents : choice === "full" ? p.owingCents : 0;
  const total = trip + extrasTotal;
  const reset = () => setPaying(null);

  const start = async () => {
    setBusy(true); setErr(null);
    try { setPaying(await api(`${API}/parent/${token}/pay`, { method: "POST", body: JSON.stringify({ pay: choice, items: picksBody(picks) }) })); }
    catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  const option = (id: "deposit" | "full" | "none", label: string, amount: string, sub?: string) => {
    const on = choice === id;
    return (
      <button key={id} type="button" role="radio" aria-checked={on} onClick={() => { setPay(id); reset(); }} data-testid={`pay-${id}`}
        className="flex w-full items-center gap-3 rounded-xl p-3.5 text-left" style={{ minHeight: 56, border: `1px solid ${on ? brand.accent : brand.line}` }}>
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full" style={{ border: `2px solid ${on ? brand.accent : brand.line}` }}>
          {on && <span className="h-2.5 w-2.5 rounded-full" style={{ background: brand.accent }} />}
        </span>
        <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold">{label}</span>{sub && <span className="block text-[12px]" style={{ color: brand.mute }}>{sub}</span>}</span>
        <span className="shrink-0 text-[15px] font-semibold tabular-nums">{amount}</span>
      </button>
    );
  };

  return (
    <TeampayShell brand={brand} eyebrow={`CIC 2027 · ${p.ageGroup} · ${p.dates} · Parents`} title={p.name}>
      <div className="space-y-5" data-testid="parent-home">
        {done
          ? <Notice brand={brand} tone="good">Payment received. A receipt is on its way by email.</Notice>
          : <Notice brand={brand} tone="good"><CheckCircle2 size={16} className="mr-1.5 inline" style={{ color: "#1E8E3E" }} />You're on {p.teamName || p.clubName}'s list. Keep this page's link to come back.</Notice>}

        <Card brand={brand} className="p-5 sm:p-6">
          <div className="text-[15px] font-semibold">Your trip · {p.adults} adult{p.adults === 1 ? "" : "s"}{p.children ? ` + ${p.children} child${p.children === 1 ? "" : "ren"}` : ""}{p.playerName ? ` · family of ${p.playerName}` : ""}</div>
          <div className="mt-2 divide-y" style={{ borderColor: brand.line }}>
            {(p.lines as any[]).map((l) => (
              <div key={l.label} className="flex justify-between gap-3 py-2 text-[14px]" style={{ borderColor: brand.line }}>
                <span className="min-w-0">{l.label}<span className="block text-[12px]" style={{ color: brand.mute }}>{l.detail}</span></span>
                <span className="shrink-0 tabular-nums">{money(l.amountCents)}</span>
              </div>
            ))}
            {p.lines.length === 0 && <p className="py-2 text-[14px]" style={{ color: brand.mute }}>You're coming to watch. Nothing booked through us.</p>}
          </div>
          {p.totalCents > 0 && (
            <div className="mt-2 border-t pt-2" style={{ borderColor: brand.line }}>
              <Row label="Total" value={money(p.totalCents)} strong />
              <Row label="Paid" value={money(p.paidCents)} />
              {p.owingCents > 0 && <Row label="Still to pay" value={money(p.owingCents)} />}
            </div>
          )}
          {p.onRequest.length > 0 && <p className="mt-2 text-[12px]" style={{ color: brand.mute }}>You also asked about: {p.onRequest.join(", ")}. We'll email you a price.</p>}
          <p className="mt-3 text-[12px]" style={{ color: brand.mute }}>Need to change something? Email info@cicyouth.com.</p>
        </Card>

        {p.owingCents > 0 && (
          <Card brand={brand} className="space-y-2 p-5 sm:p-6" style={{ borderColor: brand.accent }}>
            <div className="text-[15px] font-semibold">Pay for your trip</div>
            <div role="radiogroup" className="space-y-2">
              {p.depositCents > 0 && option("deposit", "10% deposit now", money(p.depositCents), "Holds your booking. The rest is due by April 2027.")}
              {option("full", p.paidCents > 0 ? "Pay the rest" : "Pay in full", money(p.owingCents))}
              {extras.length > 0 && option("none", "Not now", money(0), "Just the add-ons below")}
            </div>
          </Card>
        )}
        {p.totalCents > 0 && p.owingCents === 0 && <Notice brand={brand} tone="good">Your trip is paid. Thank you!</Notice>}

        {extras.length > 0 && (
          <Card brand={brand} className="p-5 sm:p-6">
            <div className="text-[15px] font-semibold">Add merch</div>
            <p className="mt-1 text-[13px]" style={{ color: brand.mute }}>Optional.</p>
            <div className="mt-3"><ExtrasPicker items={extras} picks={picks} setPicks={(fn) => { setPicks(fn); reset(); }} /></div>
          </Card>
        )}
        {p.bought?.length > 0 && (
          <Card brand={brand} className="p-5">
            <div className="text-[13px] font-semibold">Already bought</div>
            {(p.bought as any[]).map((it, i) => <Row key={i} label={`${it.qty} × ${it.name}${it.option ? ` (${it.option})` : ""}`} value={money(it.priceCents * it.qty)} />)}
          </Card>
        )}

        {!paying && total > 0 && (
          <Card brand={brand} className="p-5 sm:p-6" style={{ borderColor: brand.accent }}>
            {trip > 0 && <Row label={choice === "deposit" ? "10% deposit" : "Your trip"} value={money(trip)} />}
            {extrasTotal > 0 && <Row label="Add-ons" value={money(extrasTotal)} />}
            <Row label="Total today" value={money(total)} strong />
            {err && <div className="mt-3"><Notice brand={brand} tone="error">{err}</Notice></div>}
            <Button brand={brand} className="mt-4 w-full" onClick={start} disabled={busy}>
              {busy && <Loader2 size={16} className="mr-2 animate-spin" />} Continue to pay {money(total)}
            </Button>
          </Card>
        )}
        {paying && (
          <div>
            <CardPay clientSecret={paying.clientSecret} amountCents={paying.amountCents} paymentId={paying.paymentId}
              confirmUrl={`${API}/parent/${token}/confirm`} onPaid={() => { setPaying(null); setPicks({}); setPay(null); setDone(true); refetch(); }} />
            <div className="mt-2 text-center"><Button brand={brand} variant="quiet" onClick={reset}>Change my order</Button></div>
          </div>
        )}
        <p className="text-center text-[12px]" style={{ color: brand.mute }}>Questions: info@cicyouth.com</p>
      </div>
    </TeampayShell>
  );
}
