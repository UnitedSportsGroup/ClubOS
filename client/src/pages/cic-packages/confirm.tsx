// The page a team sees the moment it presses Submit on packages.cicyouth.com
// (walkthrough with Legacy Sport, 2 Dec 2026, section 10a). Everything comes
// from ONE server description of the booking (/booking/:token/confirmation),
// the same one the team's email and Legacy Sport's handover are built from.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Building2, Check, CheckCircle2, Copy, Mail, MessageCircle, Phone, Plane } from "lucide-react";
import { Button, Card, Loading, Notice, TeampayShell } from "../teampay/shell";
import { API, Row, api, brand, money } from "./common";

const ink2 = (brand as any).accentInk as string;

function CopyLine({ url, label }: { url: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ } };
  return (
    <div className="mt-2">
      {label && <div className="text-[12px] font-semibold" style={{ color: brand.mute }}>{label}</div>}
      <div className="mt-1 break-all rounded-xl px-3 py-3 text-[13px]" style={{ background: brand.bg, border: `1px solid ${brand.line}` }}>{url}</div>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <Button brand={brand} className="flex-1" onClick={copy}><Copy size={15} className="mr-2" />{copied ? "Copied" : "Copy link"}</Button>
        <a href={`https://wa.me/?text=${encodeURIComponent(`CIC 2027: parents travelling to watch can join our package here: ${url}`)}`} target="_blank" rel="noreferrer" className="flex-1">
          <Button brand={brand} variant="ghost" className="w-full"><MessageCircle size={15} className="mr-2" />Share on WhatsApp</Button>
        </a>
      </div>
    </div>
  );
}

export function Confirmation({ token, onContinue }: { token: string; onContinue: () => void }) {
  const { data: c, isLoading } = useQuery<any>({
    queryKey: ["cic-pkg-confirmation", token], queryFn: () => api(`${API}/booking/${token}/confirmation`), retry: false,
  });
  if (isLoading || !c) return <TeampayShell brand={brand}><Loading brand={brand} /></TeampayShell>;
  const parents = (c.teams as any[]).filter((t) => t.parentsUrl);
  return (
    <TeampayShell brand={brand} eyebrow={`CIC 2027 · ${c.packageName} · ${c.ref}`} title={c.clubName}>
      <div className="space-y-5" data-testid="confirmation">
        <Card brand={brand} className="p-6 text-center">
          <CheckCircle2 size={48} className="mx-auto" style={{ color: "#1E8E3E" }} />
          <div className="mt-3 text-[24px] font-bold leading-tight" style={{ fontFamily: brand.fontHeading }}>{c.headline}</div>
          <p className="mt-2 text-[14px] leading-relaxed" style={{ color: brand.mute }}>
            We've emailed everything below to {c.managerEmail}. Keep that email: it has your dashboard link.
          </p>
        </Card>

        <Card brand={brand} className="p-5 sm:p-6">
          <div className="text-[12px] font-semibold uppercase" style={{ color: ink2, letterSpacing: "0.14em" }}>Your {c.packageName} package</div>
          {(c.teams as any[]).map((t) => (
            <div key={t.ageGroup} className="mt-4">
              <div className="text-[17px] font-bold">{t.ageGroup} · plays {t.dates} 2027 <span className="text-[13px] font-normal" style={{ color: brand.mute }}>· {t.players} players, {t.staff} staff</span></div>
              <ul className="mt-2 space-y-1.5">
                {(t.included as string[]).map((x) => (
                  <li key={x} className="flex gap-2 text-[14px]"><Check size={16} className="mt-0.5 shrink-0" style={{ color: ink2 }} />{x}</li>
                ))}
              </ul>
            </div>
          ))}
        </Card>

        <Card brand={brand} className="p-5 sm:p-6" style={{ borderColor: brand.accent }}>
          <Row label="Total" value={money(c.totalCents)} strong />
          <div className="mt-1 rounded-xl p-3 text-[14px]" style={{ background: brand.bg }}>
            <b className="text-[18px]">{money(c.perPlayerCents)} per player</b>
            <div className="text-[13px]" style={{ color: brand.mute }}>What your club collects from each of your {c.players} players. Staff costs are included in it.</div>
          </div>
          <div className="mt-3 border-t pt-3" style={{ borderColor: brand.line }}>
            <Row label="10% deposit" value={money(c.depositCents)} sub={c.depositWaitsOnFlights ? "Due once your flights are confirmed" : `Due by ${c.depositDue}`} />
            <Row label="Balance" value={money(c.balanceCents)} sub={`By ${c.balanceDue}, in instalments if you like (${(c.instalments as string[]).join(", ")})`} />
          </div>
        </Card>

        <Card brand={brand} className="p-5 sm:p-6">
          <div className="text-[15px] font-semibold">How to pay</div>
          {c.depositWaitsOnFlights ? (
            <p className="mt-1 text-[14px]" style={{ color: brand.mute }}>Your deposit is due once Legacy Sport has confirmed your flights and the full price. Your rooms and vehicles are held for you in the meantime.</p>
          ) : (
            <p className="mt-1 text-[14px]" style={{ color: brand.mute }}>Pay the deposit now by card on your dashboard, or by bank transfer by {c.depositDue}.</p>
          )}
          <div className="mt-3 rounded-xl p-3 text-[14px]" style={{ background: brand.bg }}>
            <div className="flex items-center gap-2 font-semibold"><Building2 size={15} /> Bank transfer</div>
            <div className="mt-1">{c.bank.accountName}</div>
            <div className="tabular-nums">Account {c.bank.accountNumber}</div>
            <div>Reference <b>{c.bank.reference}</b></div>
          </div>
          <div className="mt-3 text-[13px]" style={{ color: brand.mute }}><b style={{ color: brand.ink }}>Refunds.</b> {c.refundTerms}</div>
        </Card>

        {c.legacyContact && (
          <Card brand={brand} className="p-5 sm:p-6">
            <div className="flex items-center gap-2 text-[15px] font-semibold"><Plane size={16} style={{ color: ink2 }} /> Flights</div>
            <p className="mt-1 text-[14px]">{c.legacyContact.name} from {c.legacyContact.company} will be in touch to arrange your flights.</p>
            <div className="mt-2 flex flex-col gap-1 text-[14px]">
              <a className="inline-flex min-h-[44px] items-center gap-2 underline" href={`mailto:${c.legacyContact.email}`}><Mail size={15} />{c.legacyContact.email}</a>
              <a className="inline-flex min-h-[44px] items-center gap-2 underline" href={`tel:${String(c.legacyContact.phone).replace(/\s/g, "")}`}><Phone size={15} />{c.legacyContact.phone}</a>
            </div>
          </Card>
        )}

        <Card brand={brand} className="p-5 sm:p-6">
          <div className="text-[15px] font-semibold">What happens next</div>
          <ol className="mt-3 space-y-3">
            {(c.nextSteps as string[]).map((s, i) => (
              <li key={s} className="flex gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-bold" style={{ background: brand.accent, color: brand.onAccent }}>{i + 1}</span>
                <span className="pt-0.5 text-[14px] leading-relaxed">{s}</span>
              </li>
            ))}
          </ol>
        </Card>

        {parents.length > 0 && (
          <Card brand={brand} className="p-5 sm:p-6">
            <div className="text-[15px] font-semibold">Send this link to all your players' parents</div>
            <p className="mt-1 text-[13px] leading-relaxed" style={{ color: brand.mute }}>
              Parents who are travelling can see what their child already has, then join your accommodation, meals and experiences and pay for their own people. It's separate from your club's bill.
            </p>
            {parents.map((t) => <CopyLine key={t.ageGroup} url={t.parentsUrl} label={parents.length > 1 ? t.ageGroup : undefined} />)}
          </Card>
        )}

        <Button brand={brand} className="w-full" onClick={onContinue}>Go to my dashboard <ArrowRight size={16} className="ml-2" /></Button>
        {(c.teams as any[]).length === 1 && <Notice brand={brand} tone="info">Your dashboard is where you pay, list your squad and team officials, and see which parents have joined.</Notice>}
      </div>
    </TeampayShell>
  );
}
