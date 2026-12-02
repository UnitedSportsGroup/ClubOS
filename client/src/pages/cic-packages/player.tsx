// A player's own CIC 2027 page: join.cicyouth.com/cic-player/<token>.
//
// One thing per screen, in order: details (only if the manager listed the
// player and the family hasn't registered) → proof of birth (birth certificate
// or passport) → the add-ons, a screen each (merch, video, photo, graphic
// design, meals, Christchurch experiences) → pay. The step lives in ?step= so
// the phone's Back button steps back. With no step, a player who has done the
// paperwork lands on their summary.
//
// The server prices everything; this page only names what was chosen.
import { useEffect, useMemo, useRef, useState } from "react";
import { useRoute } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, Camera, Check, CheckCircle2, FileText, Loader2, Upload } from "lucide-react";
import { Button, Card, Loading, NotFoundPage, Notice, TeampayShell } from "../teampay/shell";
import { API, CardPay, ExtrasPicker, Row, api, brand, money, picksBody, picksTotal, useStepParam, type CatalogueItem, type Pick } from "./common";
import { DetailsForm } from "./join";

const UPSELLS: { id: string; cats: string[]; title: string; blurb: string }[] = [
  { id: "merch", cats: ["promo", "merch"], title: "Tournament merch", blurb: "CIC gear for your player." },
  { id: "video", cats: ["video"], title: "Video package", blurb: "Keep the games." },
  { id: "photo", cats: ["photo"], title: "Photo package", blurb: "Photos of your player at the tournament." },
  { id: "design", cats: ["design"], title: "Graphic design package", blurb: "Your player, designed." },
  { id: "meal", cats: ["meal"], title: "Extra meals", blurb: "More Victoria Foods meals at the ground." },
  { id: "experience", cats: ["experience"], title: "Christchurch experiences", blurb: "We book attractions with your team on a free day around your games." },
];
const GREEN = "#1E8E3E";

export default function CicPackagePlayerPage() {
  const [, params] = useRoute("/cic-player/:token");
  const token = params?.token || "";
  const { data, isLoading, error, refetch } = useQuery<any>({
    queryKey: ["cic-pkg-player", token], queryFn: () => api(`${API}/player/${token}`), retry: false,
  });
  const [step, setStep] = useStepParam();
  const storeKey = `cicpk:${token}`;
  const [picks, setPicksState] = useState<Record<number, Pick>>(() => {
    try { return JSON.parse(sessionStorage.getItem(storeKey) || "{}"); } catch { return {}; }
  });
  const setPicks = (fn: (p: Record<number, Pick>) => Record<number, Pick>) => setPicksState((prev) => {
    const next = fn(prev);
    try { sessionStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  const [interested, setInterested] = useState<number[] | null>(null);
  const [payShare, setPayShare] = useState(true);
  const [paying, setPaying] = useState<{ clientSecret: string; amountCents: number; paymentId: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [justPaid, setJustPaid] = useState(false);

  useEffect(() => { if (data?.interested && interested === null) setInterested(data.interested); }, [data, interested]);

  const catalogue: CatalogueItem[] = data?.catalogue ?? [];
  const upsells = useMemo(() => UPSELLS.map((u) => ({ ...u, items: catalogue.filter((x) => u.cats.includes(x.category)) })).filter((u) => u.items.length), [catalogue]);
  const priced = useMemo(() => catalogue.filter((x) => x.priceCents !== null), [catalogue]);
  const extrasTotal = picksTotal(priced, picks);

  if (isLoading) return <TeampayShell brand={brand}><Loading brand={brand} /></TeampayShell>;
  if ((error as any)?.notFound || !data) return <NotFoundPage brand={brand} />;
  const p = data;
  const eyebrow = `CIC 2027 · ${p.ageGroup} · ${p.dates}`;

  // Listed by the manager; the family registers here.
  if (!p.registered) {
    return (
      <TeampayShell brand={brand} eyebrow={eyebrow} title={`Register ${p.firstName}`}>
        <div className="space-y-5">
          <Card brand={brand} className="p-5 text-[14px] leading-relaxed" style={{ color: brand.mute }}>
            {p.teamName || p.clubName} has a place for {p.firstName} {p.lastName} at the Christchurch International Cup ({p.packageName}). Fill in their details to take it.
          </Card>
          <DetailsForm initial={{ firstName: p.firstName, lastName: p.lastName }} submitLabel="Register and continue"
            onSubmit={async (f) => { await api(`${API}/player/${token}/register`, { method: "POST", body: JSON.stringify(f) }); await refetch(); setStep("proof", true); }} />
        </div>
      </TeampayShell>
    );
  }

  const flow = ["proof", ...upsells.map((u) => u.id), "pay"];
  const proofOk = p.proof && p.proof.status !== "rejected";
  const current = step && flow.includes(step) ? step : (proofOk ? "home" : "proof");
  const idx = flow.indexOf(current);
  const next = () => setStep(flow[Math.min(flow.length - 1, idx + 1)]);
  const back = () => (idx > 0 ? setStep(flow[idx - 1]) : setStep(null));

  const toggleInterest = (id: number) => {
    const list = interested ?? [];
    const nextList = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    setInterested(nextList);
    api(`${API}/player/${token}/interest`, { method: "POST", body: JSON.stringify({ extraIds: nextList }) }).catch(() => { /* asked again on the next tick */ });
  };

  const share = payShare ? p.shareDueCents : 0;
  const total = share + extrasTotal;
  const startPay = async () => {
    setBusy(true); setErr(null);
    try { setPaying(await api(`${API}/player/${token}/pay`, { method: "POST", body: JSON.stringify({ payShare: payShare && p.shareDueCents > 0, items: picksBody(picks) }) })); }
    catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  const onPaid = () => { setPaying(null); setPicks(() => ({})); setJustPaid(true); refetch(); setStep(null); };

  // A plain function, not a component: called inline so it never remounts.
  const stepHead = (title: string, blurb?: string) => (
    <div>
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={back} className="inline-flex min-h-[44px] items-center gap-1 text-[13px]" style={{ color: brand.mute }}><ArrowLeft size={15} /> Back</button>
        <span className="text-[12px] tabular-nums" style={{ color: brand.mute }}>Step {idx + 1} of {flow.length}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full" style={{ background: brand.line }}>
        <div className="h-full rounded-full" style={{ width: `${((idx + 1) / flow.length) * 100}%`, background: brand.accent, transition: "width .3s cubic-bezier(0.16,1,0.3,1)" }} />
      </div>
      <h2 className="mt-5 text-[26px] leading-tight" style={{ fontFamily: brand.fontHeading, fontWeight: 700 }}>{title}</h2>
      {blurb && <p className="mt-1 text-[14px] leading-relaxed" style={{ color: brand.mute }}>{blurb}</p>}
    </div>
  );

  // ── summary ──
  if (current === "home") {
    return (
      <TeampayShell brand={brand} eyebrow={eyebrow} title={`${p.firstName} ${p.lastName}`}>
        <div className="space-y-5" data-testid="player-home">
          {justPaid
            ? <Notice brand={brand} tone="good">Payment received. A receipt is on its way by email.</Notice>
            : <Notice brand={brand} tone="good"><CheckCircle2 size={16} className="mr-1.5 inline" style={{ color: GREEN }} />Registered with {p.teamName || p.clubName}. Keep this page's link to come back.</Notice>}

          <Card brand={brand} className="p-5 sm:p-6">
            <div className="text-[15px] font-semibold">Proof of birth</div>
            <ProofStatus proof={p.proof} />
            {p.proof?.status !== "verified" && (
              <Button brand={brand} variant="ghost" className="mt-3 w-full" onClick={() => setStep("proof")}>{p.proof ? "Upload a different copy" : "Upload now"}</Button>
            )}
          </Card>

          <Card brand={brand} className="p-5 sm:p-6">
            <div className="text-[15px] font-semibold">Your share of the trip</div>
            <Row label="Your share" value={money(p.playerShareCents)} sub="After the 10% deposit your club paid" />
            <Row label="Paid" value={money(p.sharePaidCents)} />
            {p.shareDueCents > 0
              ? <Button brand={brand} className="mt-3 w-full" onClick={() => setStep("pay")}>Pay {money(p.shareDueCents)}</Button>
              : <p className="mt-2 text-[13px]" style={{ color: GREEN }}>{p.teamBalanceCleared && p.sharePaidCents < p.playerShareCents ? "Your club has paid the team balance." : "Your share is paid."}</p>}
          </Card>

          <Card brand={brand} className="p-5 sm:p-6">
            <div className="text-[15px] font-semibold">Add-ons</div>
            {p.bought?.length > 0
              ? (p.bought as any[]).map((it, i) => <Row key={i} label={`${it.qty} × ${it.name}${it.option ? ` (${it.option})` : ""}`} value={money(it.priceCents * it.qty)} />)
              : <p className="mt-1 text-[13px]" style={{ color: brand.mute }}>Nothing added yet.</p>}
            {extrasTotal > 0 && <p className="mt-2 text-[13px]" style={{ color: brand.accent }}>{money(extrasTotal)} of add-ons chosen and not paid yet.</p>}
            {upsells.length > 0 && (
              <Button brand={brand} variant="ghost" className="mt-3 w-full" onClick={() => setStep(extrasTotal > 0 ? "pay" : upsells[0].id)}>
                {extrasTotal > 0 ? "Finish and pay" : "See the add-ons"}
              </Button>
            )}
          </Card>
          <p className="text-center text-[12px]" style={{ color: brand.mute }}>Questions: info@cicyouth.com</p>
        </div>
      </TeampayShell>
    );
  }

  return (
    <TeampayShell brand={brand} eyebrow={`${eyebrow} · ${p.firstName} ${p.lastName}`}>
      <div className="space-y-5" data-testid={`step-${current}`}>
        {current === "proof" && (
          <>
            {stepHead("Proof of birth", `A photo or scan of ${p.firstName}'s birth certificate or passport, so we can confirm the ${p.ageGroup} age group.`)}
            <ProofStep token={token} proof={p.proof} firstName={p.firstName} onDone={async () => { await refetch(); next(); }} onSkip={next} />
          </>
        )}

        {upsells.filter((u) => u.id === current).map((u) => {
          const stepTotal = picksTotal(u.items, picks);
          return (
            <div key={u.id} className="space-y-5">
              {stepHead(u.title, u.blurb)}
              <ExtrasPicker items={u.items} picks={picks} setPicks={setPicks} interested={interested ?? []} toggleInterest={toggleInterest} />
              <div className="sticky bottom-3 z-10">
                <Button brand={brand} className="w-full" onClick={next}>
                  {stepTotal > 0 ? `Add ${money(stepTotal)} and continue` : "No thanks, next"} <ArrowRight size={16} className="ml-2" />
                </Button>
              </div>
            </div>
          );
        })}

        {current === "pay" && (
          <>
            {stepHead("Review and pay")}
            <Card brand={brand} className="p-5 sm:p-6">
              <div className="text-[15px] font-semibold">Your share of the trip</div>
              <Row label="Your share" value={money(p.playerShareCents)} sub="After the 10% deposit your club paid" />
              <Row label="Paid" value={money(p.sharePaidCents)} />
              {p.shareDueCents > 0 ? (
                <button type="button" role="switch" aria-checked={payShare} onClick={() => { setPayShare(!payShare); setPaying(null); }}
                  className="mt-3 flex w-full items-center gap-3 rounded-xl p-3 text-left" style={{ minHeight: 44, border: `1px solid ${payShare ? brand.accent : brand.line}` }}>
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md" style={{ background: payShare ? brand.accent : "transparent", border: `1px solid ${payShare ? brand.accent : brand.line}`, color: brand.onAccent }}>
                    {payShare && <Check size={15} />}
                  </span>
                  <span className="flex-1 text-[14px]">Pay my share now <span style={{ color: brand.mute }}>({money(p.shareDueCents)})</span></span>
                </button>
              ) : (
                <p className="mt-2 text-[13px]" style={{ color: GREEN }}>{p.teamBalanceCleared && p.sharePaidCents < p.playerShareCents ? "Your club has paid the team balance." : "Your share is paid."}</p>
              )}
            </Card>

            {extrasTotal > 0 && (
              <Card brand={brand} className="p-5 sm:p-6">
                <div className="text-[15px] font-semibold">Your add-ons</div>
                {priced.filter((x) => picks[x.id]).map((x) => (
                  <Row key={x.id} label={`${picks[x.id].qty} × ${x.name}${picks[x.id].option ? ` (${picks[x.id].option})` : ""}`} value={money((x.priceCents ?? 0) * picks[x.id].qty)} />
                ))}
                {upsells.length > 0 && <button type="button" className="mt-2 min-h-[44px] text-[13px] underline" style={{ color: brand.mute }} onClick={() => { setPaying(null); setStep(upsells[0].id); }}>Change my add-ons</button>}
              </Card>
            )}

            {!paying && total > 0 && (
              <Card brand={brand} className="p-5 sm:p-6" style={{ borderColor: brand.accent }}>
                {share > 0 && <Row label="Your share" value={money(share)} />}
                {extrasTotal > 0 && <Row label="Add-ons" value={money(extrasTotal)} />}
                <Row label="Total today" value={money(total)} strong />
                {err && <div className="mt-3"><Notice brand={brand} tone="error">{err}</Notice></div>}
                <Button brand={brand} className="mt-4 w-full" onClick={startPay} disabled={busy}>
                  {busy && <Loader2 size={16} className="mr-2 animate-spin" />} Continue to pay {money(total)}
                </Button>
              </Card>
            )}
            {paying && (
              <div>
                <CardPay clientSecret={paying.clientSecret} amountCents={paying.amountCents} paymentId={paying.paymentId}
                  confirmUrl={`${API}/player/${token}/confirm`} onPaid={onPaid} />
                <div className="mt-2 text-center"><Button brand={brand} variant="quiet" onClick={() => setPaying(null)}>Change my order</Button></div>
              </div>
            )}
            {!paying && (
              <Button brand={brand} variant={total > 0 ? "quiet" : "solid"} className="w-full" onClick={() => setStep(null)}>
                {total > 0 ? "I'll pay later" : "Finish"}
              </Button>
            )}
            {total > 0 && !paying && <p className="text-center text-[12px]" style={{ color: brand.mute }}>You can come back to this page any time to pay. Your share is due with your team's instalments.</p>}
          </>
        )}
      </div>
    </TeampayShell>
  );
}

function ProofStatus({ proof }: { proof: any }) {
  if (!proof) return <p className="mt-1 flex items-start gap-2 text-[13px]" style={{ color: "#A85F00" }}><AlertTriangle size={15} className="mt-0.5 shrink-0" /> Not uploaded yet. Your player needs it to take the field.</p>;
  if (proof.status === "verified") return <p className="mt-1 text-[13px]" style={{ color: GREEN }}><CheckCircle2 size={15} className="mr-1 inline" />{proof.label} checked and accepted.</p>;
  if (proof.status === "rejected") return <p className="mt-1 text-[13px]" style={{ color: "#C62828" }}>We couldn't accept the {proof.label.toLowerCase()} you sent{proof.note ? `: ${proof.note}` : "."} Please upload it again.</p>;
  return <p className="mt-1 text-[13px]" style={{ color: GREEN }}><CheckCircle2 size={15} className="mr-1 inline" />{proof.label} uploaded. We'll check it before the tournament.</p>;
}

function ProofStep({ token, proof, firstName, onDone, onSkip }: { token: string; proof: any; firstName: string; onDone: () => Promise<void>; onSkip: () => void }) {
  const [docType, setDocType] = useState<"birth_certificate" | "passport" | "">(proof?.status === "rejected" ? proof.docType : "");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const choose = (f: File | null) => {
    setErr(null);
    if (preview) URL.revokeObjectURL(preview);
    setPreview(null);
    if (!f) { setFile(null); return; }
    if (f.size > 12 * 1024 * 1024) { setErr("That file is over 12MB. Try a smaller photo."); setFile(null); return; }
    setFile(f);
    if (f.type.startsWith("image/")) setPreview(URL.createObjectURL(f));
  };
  const upload = async () => {
    if (!file || !docType || busy) return;
    setBusy(true); setErr(null);
    try {
      const fd = new FormData();
      fd.append("docType", docType);
      fd.append("file", file);
      const r = await fetch(`${API}/player/${token}/proof`, { method: "POST", body: fd });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body?.message || "That didn't upload. Try again.");
      await onDone();
    } catch (x: any) { setErr(x.message); setBusy(false); }
  };

  if (proof?.status === "verified") {
    return (
      <>
        <Card brand={brand} className="p-5 sm:p-6"><ProofStatus proof={proof} /></Card>
        <Button brand={brand} className="w-full" onClick={onSkip}>Next <ArrowRight size={16} className="ml-2" /></Button>
      </>
    );
  }
  const TYPES = [["birth_certificate", "Birth certificate"], ["passport", "Passport"]] as const;
  return (
    <>
      {proof && <Card brand={brand} className="p-5"><ProofStatus proof={proof} /></Card>}
      <Card brand={brand} className="p-5 sm:p-6">
        <div className="text-[15px] font-semibold">Which document?</div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {TYPES.map(([id, label]) => {
            const on = docType === id;
            return (
              <button key={id} type="button" aria-pressed={on} onClick={() => setDocType(id)} data-testid={`doc-${id}`}
                className="rounded-xl px-3 py-4 text-center text-[14px] font-semibold" style={{ minHeight: 72, border: `1px solid ${on ? brand.accent : brand.line}`, background: on ? "rgba(201,164,62,0.08)" : "transparent", color: on ? brand.accent : brand.ink }}>
                <FileText size={20} className="mx-auto mb-1.5" />{label}
              </button>
            );
          })}
        </div>

        {docType && (
          <div className="mt-5">
            <div className="text-[15px] font-semibold">{docType === "passport" ? "The photo page" : "The whole certificate"}</div>
            <p className="mt-1 text-[13px] leading-relaxed" style={{ color: brand.mute }}>
              Take a clear photo with {firstName}'s full name and date of birth readable, or choose a photo or PDF you already have.
            </p>
            {/* The browser's own file control is hidden; ours is the button. */}
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" data-testid="proof-file"
              onChange={(e) => choose(e.target.files?.[0] ?? null)} />
            {preview && <img src={preview} alt="Your document" className="mt-3 max-h-64 w-full rounded-xl object-contain" style={{ background: brand.bg, border: `1px solid ${brand.line}` }} />}
            {file && !preview && <div className="mt-3 flex items-center gap-2 rounded-xl px-3 py-3 text-[13px]" style={{ background: brand.bg, border: `1px solid ${brand.line}` }}><FileText size={15} /> <span className="min-w-0 truncate">{file.name}</span></div>}
            <Button brand={brand} variant="ghost" className="mt-3 w-full" onClick={() => input.current?.click()} disabled={busy}>
              <Camera size={16} className="mr-2" /> {file ? "Choose a different one" : "Take a photo or choose a file"}
            </Button>
          </div>
        )}
        {err && <div className="mt-3"><Notice brand={brand} tone="error">{err}</Notice></div>}
        {file && docType && (
          <Button brand={brand} className="mt-3 w-full" onClick={upload} disabled={busy}>
            {busy ? <Loader2 size={16} className="mr-2 animate-spin" /> : <Upload size={16} className="mr-2" />} Upload and continue
          </Button>
        )}
        <p className="mt-4 text-[12px] leading-relaxed" style={{ color: brand.mute }}>
          Private. Only Christchurch International Cup tournament staff can open it. Your team manager sees that it's uploaded, never the document.
        </p>
      </Card>
      <Button brand={brand} variant="quiet" className="w-full" onClick={onSkip}>{proof ? "Keep the one I sent" : "I'll do this later"}</Button>
    </>
  );
}
