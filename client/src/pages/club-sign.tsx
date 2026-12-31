// Public: a one-off link for a named staff member to sign an agreement FOR THE
// CLUB on their phone, with no ClubOS login (/club-sign/:token). One screen:
// name, signature, tick, sign. It works once. Afterwards it shows the link the
// families use, where every copy opens already signed by this person.
// Server: /api/public/club-sign/:token.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRoute } from "wouter";
import { ForceDarkSurface } from "@/lib/theme-provider";
import { SignaturePad } from "@/components/signature-pad";

interface Info {
  docTitle: string; signerName: string; firstName: string;
  state: "open" | "signed" | "expired"; familyUrl: string | null; signedBy: string | null;
  brand: { orgLabel?: string; logoUrl?: string; bg?: string; panel?: string; border?: string; accent?: string } | null;
}

export default function ClubSignPage() {
  const [, params] = useRoute("/club-sign/:token");
  const token = params?.token ?? "";
  const { data, isLoading, error } = useQuery<Info>({
    queryKey: ["club-sign", token],
    queryFn: async () => {
      const r = await fetch(`/api/public/club-sign/${encodeURIComponent(token)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || "This link isn't valid.");
      return j;
    },
    retry: false,
  });
  const [name, setName] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState<{ familyUrl: string; signedBy: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const typed = name ?? data?.signerName ?? "";
  const sign = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(`/api/public/club-sign/${encodeURIComponent(token)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signatureName: typed, signatureImage: sig, consent }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || "Something went wrong. Try again.");
      setDone({ familyUrl: j.familyUrl, signedBy: j.signedBy });
      window.scrollTo(0, 0);
    } catch (e: any) { setMsg(e.message); }
    setBusy(false);
  };

  const b = data?.brand;
  const bg = b?.bg ?? "#0b1330", accent = b?.accent ?? "#C9A43E", panel = b?.panel ?? "#121c40", border = b?.border ?? "rgba(255,255,255,0.12)";
  const finished = done ?? (data?.state === "signed" && data.familyUrl ? { familyUrl: data.familyUrl, signedBy: data.signedBy ?? "" } : null);
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the link is on screen to copy by hand */ } };
  const canShare = typeof navigator !== "undefined" && typeof (navigator as any).share === "function";

  return (
    <div className="min-h-screen flex flex-col" style={{ background: bg, color: "#fff", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <ForceDarkSurface />
      <header className="px-5 py-5 flex items-center gap-3 max-w-xl w-full mx-auto">
        {b?.logoUrl && <img src={b.logoUrl} alt="" className="h-10 w-auto" />}
        <span className="text-[13px] tracking-wide text-white/70">{b?.orgLabel ?? ""}</span>
      </header>
      <main className="flex-1 px-4 pb-10 max-w-xl w-full mx-auto min-w-0">
        {isLoading ? <div className="text-white/40 text-center py-20">Loading…</div> : error || !data ? (
          <div className="rounded-2xl p-6 text-center" style={{ background: panel }} data-testid="club-sign-closed">
            <div className="text-lg font-semibold">This link isn't valid</div>
            <p className="text-white/60 text-sm mt-2">{(error as Error)?.message || "Ask Daniel for a new one."}</p>
          </div>
        ) : finished ? (
          <div className="rounded-2xl p-6 space-y-5" style={{ background: panel, border: `1px solid ${border}` }} data-testid="club-sign-done">
            <div>
              <div className="text-[11px] uppercase tracking-[0.18em]" style={{ color: accent }}>Signed</div>
              <h1 className="text-2xl font-semibold mt-1 leading-tight">Thank you{data.firstName ? `, ${data.firstName}` : ""}. That's it.</h1>
              <p className="text-white/70 text-[14px] mt-2">Your signature is now on every family's copy of the {data.docTitle}. You don't need to sign again.</p>
            </div>
            <div className="space-y-2">
              <div className="text-[13px] text-white/70">This is the link families use to sign and pay:</div>
              <div className="rounded-xl px-4 py-3 text-[14px] break-all bg-white text-black" data-testid="club-sign-family-url">{finished.familyUrl}</div>
              <div className="flex gap-2 flex-col sm:flex-row">
                <button onClick={() => copy(finished.familyUrl)} className="h-[52px] shrink-0 w-full sm:w-auto sm:flex-1 rounded-xl font-semibold text-[16px]" style={{ background: accent, color: "#111" }} data-testid="club-sign-copy">{copied ? "Copied" : "Copy link"}</button>
                {canShare && <button onClick={() => (navigator as any).share({ url: finished.familyUrl }).catch(() => {})} className="h-[52px] shrink-0 w-full sm:w-auto sm:flex-1 rounded-xl font-semibold text-[16px]" style={{ border: `1px solid ${border}`, color: "#fff" }}>Share</button>}
              </div>
            </div>
          </div>
        ) : data.state === "expired" ? (
          <div className="rounded-2xl p-6 text-center" style={{ background: panel }} data-testid="club-sign-expired">
            <div className="text-lg font-semibold">This link has expired</div>
            <p className="text-white/60 text-sm mt-2">Ask Daniel for a new one.</p>
          </div>
        ) : data.state === "signed" ? (
          <div className="rounded-2xl p-6 text-center" style={{ background: panel }} data-testid="club-sign-used">
            <div className="text-lg font-semibold">Already signed</div>
            <p className="text-white/60 text-sm mt-2">This link has been used. Nothing more to do.</p>
          </div>
        ) : (
          <div className="rounded-2xl p-6 space-y-5" style={{ background: panel, border: `1px solid ${border}` }} data-testid="club-sign-form">
            <div>
              <div className="text-[11px] uppercase tracking-[0.18em]" style={{ color: accent }}>Sign for the club</div>
              <h1 className="text-2xl font-semibold mt-1 leading-tight">{data.docTitle}</h1>
              <p className="text-white/70 text-[14px] mt-2">{data.firstName ? `${data.firstName}, sign` : "Sign"} once here. Your signature is added to every family's copy, so you never sign them one by one.</p>
            </div>
            <label className="block space-y-1.5">
              <span className="text-[13px] text-white/70">Your full name</span>
              <input value={typed} onChange={(e) => setName(e.target.value)} autoComplete="name" className="w-full h-12 rounded-xl px-4 text-[16px] text-black bg-white outline-none" data-testid="club-sign-name" />
            </label>
            <div className="space-y-1.5">
              <span className="text-[13px] text-white/70">Draw your signature</span>
              <div className="rounded-xl bg-white p-1" data-testid="club-sign-pad"><SignaturePad onChange={setSig} height={170} /></div>
            </div>
            <label className="flex items-start gap-3 text-[14px] text-white/80 min-h-[44px]">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="w-6 h-6 mt-0.5 shrink-0" data-testid="club-sign-consent" />
              <span>I'm authorised to sign for the club, and I agree that this signature is applied to every agreement made from the family link.</span>
            </label>
            {msg && <p className="text-[13px] text-red-300" role="alert">{msg}</p>}
            <button onClick={sign} disabled={busy || typed.trim().length < 2 || !sig || !consent}
              className="w-full h-[52px] rounded-xl font-semibold text-[16px] disabled:opacity-40" style={{ background: accent, color: "#111" }} data-testid="club-sign-submit">
              {busy ? "Signing…" : "Sign for the club"}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
