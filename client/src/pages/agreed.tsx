// Public: "thank you — here is how to pay" (/agreed/:token), shown the moment a
// family signs an agreement that belongs to a programme (the 2027 Academy
// Player Agreement). The token is the signer's own signing token.
//
// 🔴 This page decides nothing about money. Every figure, and which early-bird
// step is in force, comes from GET /api/public/agreed/:token — the same price
// function the checkout charges with. The countdown only DRAWS the server's
// deadline (corrected for this device's clock) and re-asks when it runs out.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRoute } from "wouter";
import { CheckCircle2 } from "lucide-react";
import { ForceDarkSurface } from "@/lib/theme-provider";

interface Quote {
  subtotalCents: number; discountCents: number; totalCents: number;
  discountBps?: number | null; discountUntil?: string | null;
  discountNext?: { bps: number; until: string | null } | null;
}
interface Agreed {
  brand: { orgLabel: string; logoUrl: string; bg: string; panel: string; border: string; accent: string } | null;
  docTitle: string; playerName: string; playerFirstName: string;
  programme: { slug: string; name: string };
  term: { name: string; termNumber: number; year: number; startDate: string } | null;
  option: { id: number; name: string; termPriceCents: number } | null;
  termQuote: Quote | null; yearQuote: Quote | null;
  serverNow: string; paid: boolean;
}

const money = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-NZ", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const NZ = "Pacific/Auckland";
/** "Sunday 17 January, 11:59 pm" in NZ time, whatever the device is set to. */
const deadline = (iso: string) => {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-NZ", { timeZone: NZ, weekday: "long", day: "numeric", month: "long" });
  const time = d.toLocaleTimeString("en-NZ", { timeZone: NZ, hour: "numeric", minute: "2-digit", hour12: true });
  return `${day}, ${time}`;
};

function Countdown({ msLeft, accent }: { msLeft: number; accent: string }) {
  const s = Math.max(0, Math.floor(msLeft / 1000));
  const parts: Array<[number, string]> = [[Math.floor(s / 86400), "days"], [Math.floor((s % 86400) / 3600), "hours"], [Math.floor((s % 3600) / 60), "mins"], [s % 60, "secs"]];
  return (
    <div className="grid grid-cols-4 gap-2" role="timer" aria-label="Time left" data-testid="agreed-countdown">
      {parts.map(([n, label]) => (
        <div key={label} className="rounded-xl py-3 text-center" style={{ background: "rgba(0,0,0,0.28)" }}>
          <div className="text-[26px] leading-none font-bold tabular-nums" style={{ color: accent }}>{String(n).padStart(2, "0")}</div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-white/60 mt-1.5">{label}</div>
        </div>
      ))}
    </div>
  );
}

export default function AgreedPage() {
  const [, params] = useRoute("/agreed/:token");
  const token = params?.token ?? "";
  const { data, isLoading, error, refetch } = useQuery<Agreed>({
    queryKey: ["agreed", token],
    queryFn: async () => {
      const r = await fetch(`/api/public/agreed/${encodeURIComponent(token)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || "We couldn't find a signed agreement for this link.");
      return j;
    },
    retry: false,
  });

  // The server's clock, carried on this device: now = Date.now() + skew.
  const [skew, setSkew] = useState(0);
  const [tick, setTick] = useState(Date.now());
  useEffect(() => { if (data?.serverNow) setSkew(Date.parse(data.serverNow) - Date.now()); }, [data?.serverNow]);
  useEffect(() => { const id = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(id); }, []);
  const until = data?.yearQuote?.discountUntil ?? null;
  const msLeft = until ? Date.parse(until) - (tick + skew) : null;
  // The step just ended: ask the server what applies now, never work it out here.
  useEffect(() => { if (msLeft != null && msLeft <= 0) refetch(); }, [msLeft != null && msLeft <= 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data?.docTitle) document.title = `${data.docTitle}: payment`; }, [data?.docTitle]);

  const b = data?.brand;
  const bg = b?.bg ?? "#0b1330", panel = b?.panel ?? "#121c40", border = b?.border ?? "#24305a", accent = b?.accent ?? "#C9A43E";
  const y = data?.yearQuote ?? null, t = data?.termQuote ?? null;
  const bps = y?.discountBps ?? 0;
  const next = y?.discountNext ?? null;
  const link = (plan: "year" | "term") =>
    `/academy/${data?.programme.slug}?agreement=${encodeURIComponent(token)}&plan=${plan}${data?.option ? `&option=${data.option.id}` : ""}`;
  const termLabel = data?.term ? `${data.term.name} ${data.term.year}` : "Term 1";

  return (
    <div className="min-h-screen flex flex-col" style={{ background: bg, color: "#fff", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <ForceDarkSurface />
      <header className="px-5 py-5 flex items-center gap-3 max-w-xl w-full mx-auto">
        <img src={b?.logoUrl ?? "/logos/christchurch-united.png"} alt="" className="h-10 w-auto" />
        <span className="text-[13px] tracking-wide text-white/70">{b?.orgLabel ?? "Christchurch United Football Club"}</span>
      </header>
      <main className="flex-1 px-4 pb-12 max-w-xl w-full mx-auto space-y-4">
        {isLoading ? <div className="text-white/40 text-center py-20">Loading…</div> : error || !data ? (
          <div className="rounded-2xl p-6 text-center" style={{ background: panel }} data-testid="agreed-missing">
            <div className="text-lg font-semibold">We couldn't find that agreement</div>
            <p className="text-white/60 text-sm mt-2">{(error as Error)?.message} Email academy@cufc.co.nz and we'll help.</p>
          </div>
        ) : (
          <>
            <div className="rounded-2xl p-6" style={{ background: panel, border: `1px solid ${border}` }} data-testid="agreed-thanks">
              <CheckCircle2 className="w-10 h-10 text-emerald-400" />
              <h1 className="text-[26px] font-semibold mt-3 leading-tight">Thank you. We've received {data.playerFirstName ? `${data.playerFirstName}'s` : "your"} agreement.</h1>
              <p className="text-white/65 text-[15px] mt-2 leading-relaxed">
                {data.docTitle} is signed, and a copy is on its way to your email.
                {data.paid ? "" : ` One step left: pay for ${data.programme.name} to confirm ${data.playerFirstName || "your player"}'s place.`}
              </p>
            </div>

            {data.paid ? (
              <div className="rounded-2xl p-6" style={{ background: panel, border: `1px solid ${border}` }} data-testid="agreed-paid">
                <div className="text-lg font-semibold">Payment received</div>
                <p className="text-white/65 text-[15px] mt-2">You're all set. Your receipt is in your email. We'll see you at training.</p>
              </div>
            ) : !t && !y ? (
              <div className="rounded-2xl p-6" style={{ background: panel, border: `1px solid ${border}` }} data-testid="agreed-nopay">
                <div className="text-lg font-semibold">Payment isn't open online yet</div>
                <p className="text-white/65 text-[15px] mt-2">The office will be in touch about payment. Questions: academy@cufc.co.nz.</p>
              </div>
            ) : (
              <>
                {y && bps > 0 && until && msLeft != null && msLeft > 0 && (
                  <div className="rounded-2xl p-5" style={{ background: `linear-gradient(135deg, ${panel}, #1a2a6c)`, border: `1px solid ${accent}` }} data-testid="agreed-earlybird">
                    <div className="text-[11px] uppercase tracking-[0.18em]" style={{ color: accent }}>{next && next.bps > 0 ? "Super early bird" : "Early bird"}</div>
                    <div className="text-xl font-semibold mt-1">{bps / 100}% off when you pay the full year</div>
                    <p className="text-white/65 text-[13.5px] mt-1 mb-4">Ends {deadline(until)}.</p>
                    <Countdown msLeft={msLeft} accent={accent} />
                    <p className="text-white/55 text-[12.5px] mt-3">
                      {next && next.bps > 0 && next.until
                        ? `After that it is ${next.bps / 100}% off until ${deadline(next.until)}, then full price.`
                        : "After that the full year is full price."}
                    </p>
                  </div>
                )}

                <h2 className="text-[13px] uppercase tracking-[0.16em] text-white/60 pt-2">Choose how to pay</h2>

                {y && (
                  <a href={link("year")} className="block rounded-2xl p-5 no-underline" style={{ background: panel, border: `1px solid ${bps > 0 ? accent : border}`, color: "#fff" }} data-testid="agreed-pay-year">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="text-lg font-semibold">Full year, up front</div>
                        <div className="text-white/60 text-[13.5px] mt-0.5">All four terms of {data.term?.year ?? "the year"} in one payment.</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-2xl font-bold tabular-nums" style={{ color: bps > 0 ? accent : "#fff" }}>{money(y.totalCents)}</div>
                        {y.discountCents > 0 && <div className="text-white/45 text-[13px] line-through tabular-nums">{money(y.subtotalCents)}</div>}
                      </div>
                    </div>
                    {y.discountCents > 0 && <div className="text-[13.5px] font-semibold mt-2" style={{ color: accent }}>You save {money(y.discountCents)} ({bps / 100}%)</div>}
                    <div className="mt-4 h-[52px] rounded-xl font-semibold text-[16px] flex items-center justify-center" style={{ background: accent, color: "#111" }}>Pay the full year</div>
                  </a>
                )}

                {t && (
                  <a href={link("term")} className="block rounded-2xl p-5 no-underline" style={{ background: panel, border: `1px solid ${border}`, color: "#fff" }} data-testid="agreed-pay-term">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="text-lg font-semibold">{termLabel} only</div>
                        <div className="text-white/60 text-[13.5px] mt-0.5">Pay one term now. Each later term is paid before it starts.</div>
                      </div>
                      <div className="text-2xl font-bold tabular-nums shrink-0">{money(t.totalCents)}</div>
                    </div>
                    <div className="mt-4 h-[52px] rounded-xl font-semibold text-[16px] flex items-center justify-center" style={{ border: `1px solid ${accent}`, color: accent }}>Pay {termLabel}</div>
                  </a>
                )}

                <p className="text-white/50 text-[12.5px] leading-relaxed pt-1">
                  All fees include GST. Next you'll confirm the player's registration details and pay by card. This link is in your email too, so you can come back to it.
                  Questions about fees or payment plans: academy@cufc.co.nz.
                </p>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
