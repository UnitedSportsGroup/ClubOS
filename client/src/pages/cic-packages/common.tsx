// Shared bits for the CIC 2027 package pages on join.cicyouth.com: the brand,
// a fetch helper, and the embedded card form. Paid state is ALWAYS asked of our
// server, which asks Stripe — the browser saying "it worked" is not evidence.
import { useEffect, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { Check, Copy, Loader2, Lock, Lock as LockIcon, MessageCircle, Minus, Plus } from "lucide-react";
import { brandFor } from "@shared/teampay";
import { Button, Card, Notice, Select } from "../teampay/shell";

// The light CIC look for the package pages: bone ground, white cards, CIC gold
// for fills (ink on gold), a deeper gold for gold TEXT so it stays readable.
export const brand = {
  ...brandFor("cic"),
  bg: "#F4F2EA", ink: "#141511", card: "#FFFFFF", line: "#E2DED0", mute: "#5E5D55",
  accent: "#C9A43E", onAccent: "#141511", accentInk: "#8A6A12",
};
/** $1,700.00 — with the thousands comma (Team Pay's money() has none). */
export const money = (cents: number | null | undefined) =>
  cents == null ? "—" : "$" + (cents / 100).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const STRIPE_PK = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || "";
const stripePromise = STRIPE_PK ? loadStripe(STRIPE_PK) : null;

export const API = "/api/public/cic/packages";

export async function api(url: string, init?: RequestInit) {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  if (r.status === 404) { const e: any = new Error("not_found"); e.notFound = true; throw e; }
  if (!r.ok) throw new Error(body?.message || "Something went wrong.");
  return body;
}

export const nzDate = (iso: string | null | undefined, withTime = false) =>
  iso ? new Date(iso).toLocaleString("en-NZ", {
    weekday: "short", day: "numeric", month: "long", timeZone: "Pacific/Auckland",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }) : "";

/** Card form for a payment the server has already created and priced. */
export function CardPay({ clientSecret, amountCents, confirmUrl, paymentId, onPaid, label }: {
  clientSecret: string; amountCents: number; confirmUrl: string; paymentId: number; onPaid: () => void; label?: string;
}) {
  if (!stripePromise) return <Notice brand={brand} tone="error">Card payments aren't switched on here. Email info@cicyouth.com.</Notice>;
  return (
    <Elements stripe={stripePromise} options={{
      clientSecret,
      appearance: {
        theme: "stripe",
        variables: {
          colorPrimary: brand.accent, colorBackground: brand.bg, colorText: brand.ink,
          colorTextPlaceholder: brand.mute, colorDanger: "#C62828",
          fontFamily: "Inter, system-ui, sans-serif", borderRadius: "10px",
        },
      },
    }}>
      <PayForm amountCents={amountCents} confirmUrl={confirmUrl} paymentId={paymentId} onPaid={onPaid} label={label} />
    </Elements>
  );
}

function PayForm({ amountCents, confirmUrl, paymentId, onPaid, label }: {
  amountCents: number; confirmUrl: string; paymentId: number; onPaid: () => void; label?: string;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!stripe || !elements) return;
    setBusy(true); setError(null);
    const { error: err } = await stripe.confirmPayment({ elements, redirect: "if_required", confirmParams: { return_url: window.location.href } });
    if (err) { setError(err.message || "That card was declined. Try another one."); setBusy(false); return; }
    try {
      const r = await api(confirmUrl, { method: "POST", body: JSON.stringify({ paymentId }) });
      if (r.paid) onPaid();
      else setError("Your bank is still processing that. Give it a moment and refresh.");
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  return (
    <Card brand={brand} className="p-5 sm:p-6">
      <PaymentElement options={{ layout: "tabs" }} />
      {error && <div className="mt-4"><Notice brand={brand} tone="error">{error}</Notice></div>}
      <div className="mt-5">
        <Button brand={brand} onClick={submit} disabled={!stripe || busy} className="w-full">
          {busy ? <Loader2 size={17} className="mr-2 animate-spin" /> : <Lock size={15} className="mr-2" />}
          {label ?? "Pay"} {money(amountCents)}
        </Button>
      </div>
      <p className="mt-3 text-center text-[12px]" style={{ color: brand.mute }}>Card details go straight to Stripe. We never see or store them.</p>
    </Card>
  );
}

export function Row({ label, value, strong, sub }: { label: string; value: string; strong?: boolean; sub?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <span className="min-w-0 text-[14px]" style={{ color: strong ? brand.ink : brand.mute }}>
        {label}{sub && <span className="block text-[12px]" style={{ color: brand.mute }}>{sub}</span>}
      </span>
      <span className="shrink-0 tabular-nums" style={{ color: strong ? brand.accent : brand.ink, fontWeight: strong ? 700 : 500, fontSize: strong ? 18 : 14 }}>{value}</span>
    </div>
  );
}

// ── shared by the dashboard, the player's steps and the parents' pages ──────

/** A view that lives in the URL hash, so Back and a shared link land on it. */
export function useHashTab<T extends string>(tabs: readonly T[], fallback: T): [T, (t: T) => void] {
  const read = (): T => {
    const h = window.location.hash.replace("#", "") as T;
    return tabs.includes(h) ? h : fallback;
  };
  const [tab, setTab] = useState<T>(read);
  useEffect(() => {
    const on = () => setTab(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [tab, (t) => { window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${t}`); setTab(t); }];
}

/** A step that lives in ?step=, pushed so the phone's Back button steps back. */
export function useStepParam(): [string | null, (s: string | null, replace?: boolean) => void] {
  const read = () => new URLSearchParams(window.location.search).get("step");
  const [step, setStep] = useState<string | null>(read);
  useEffect(() => {
    const on = () => setStep(read());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  return [step, (s, replace) => {
    const u = new URL(window.location.href);
    if (s) u.searchParams.set("step", s); else u.searchParams.delete("step");
    window.history[replace ? "replaceState" : "pushState"](null, "", u.pathname + u.search + u.hash);
    setStep(s);
    window.scrollTo(0, 0);
  }];
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly { id: T; label: string; badge?: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="-mx-1 flex gap-1 overflow-x-auto pb-1" role="tablist">
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <button key={t.id} type="button" role="tab" aria-selected={on} onClick={() => onChange(t.id)}
            className="shrink-0 rounded-full px-4 text-[14px] font-semibold" data-testid={`tab-${t.id}`}
            style={{ minHeight: 44, background: on ? brand.accent : "transparent", color: on ? brand.onAccent : brand.ink, border: `1px solid ${on ? brand.accent : brand.line}` }}>
            {t.label}{t.badge ? <span className="ml-1.5 font-normal opacity-70">{t.badge}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** A link to send out: the address, Copy, and WhatsApp with the words already written. */
export function ShareLink({ url, message, locked }: { url: string | null; message: string; locked?: string }) {
  const [copied, setCopied] = useState(false);
  if (!url) {
    return (
      <div className="mt-3 flex items-start gap-2 rounded-xl px-3 py-3 text-[13px]" style={{ background: brand.bg, border: `1px dashed ${brand.line}`, color: brand.mute }}>
        <LockIcon size={15} className="mt-0.5 shrink-0" style={{ color: brand.accent }} />
        <span>{locked ?? "This link switches on when your deposit is paid."}</span>
      </div>
    );
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ }
  };
  return (
    <>
      <div className="mt-3 break-all rounded-xl px-3 py-3 text-[13px]" style={{ background: brand.bg, border: `1px solid ${brand.line}` }}>{url}</div>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Button brand={brand} className="flex-1" onClick={copy}><Copy size={15} className="mr-2" />{copied ? "Copied" : "Copy link"}</Button>
        <a href={`https://wa.me/?text=${encodeURIComponent(`${message} ${url}`)}`} target="_blank" rel="noreferrer" className="flex-1">
          <Button brand={brand} variant="ghost" className="w-full"><MessageCircle size={15} className="mr-2" />Share on WhatsApp</Button>
        </a>
      </div>
    </>
  );
}

export function Stepper({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const btn = "grid h-11 w-11 place-items-center rounded-full disabled:opacity-30";
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <div className="text-[15px] font-semibold">{label}</div>
        {hint && <div className="mt-0.5 text-[12px]" style={{ color: brand.mute }}>{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))} className={btn} style={{ border: `1px solid ${brand.line}` }}><Minus size={15} /></button>
        <span className="w-9 text-center text-[18px] font-semibold tabular-nums">{value}</span>
        <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} className={btn} style={{ border: `1px solid ${brand.line}` }}><Plus size={15} /></button>
      </div>
    </div>
  );
}

export function Toggle({ label, hint, on, onChange, price }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void; price?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)}
      className="flex w-full items-center gap-3 rounded-xl p-3.5 text-left" style={{ minHeight: 56, border: `1px solid ${on ? brand.accent : brand.line}`, background: on ? "rgba(201,164,62,0.06)" : "transparent" }}>
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md" style={{ background: on ? brand.accent : "transparent", border: `1px solid ${on ? brand.accent : brand.line}`, color: brand.onAccent }}>
        {on && <Check size={15} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold">{label}</span>
        {hint && <span className="mt-0.5 block text-[12px] leading-relaxed" style={{ color: brand.mute }}>{hint}</span>}
      </span>
      {price && <span className="shrink-0 text-right text-[12px]" style={{ color: brand.mute }}>{price}</span>}
    </button>
  );
}

export type Pick = { qty: number; option: string };
export type CatalogueItem = { id: number; category: string; name: string; description: string | null; priceCents: number | null; options: string[] };

/** Priced items take a quantity (and a size); an item with no price yet takes "tell me when it's ready". */
export function ExtrasPicker({ items, picks, setPicks, interested, toggleInterest }: {
  items: CatalogueItem[]; picks: Record<number, Pick>; setPicks: (fn: (p: Record<number, Pick>) => Record<number, Pick>) => void;
  interested?: number[]; toggleInterest?: (id: number) => void;
}) {
  const setQty = (x: CatalogueItem, qty: number) => setPicks((prev) => {
    const next = { ...prev };
    if (qty <= 0) delete next[x.id]; else next[x.id] = { qty: Math.min(10, qty), option: prev[x.id]?.option ?? "" };
    return next;
  });
  return (
    <div className="space-y-2">
      {items.map((x) => {
        const pick = picks[x.id];
        if (x.priceCents === null) {
          if (!toggleInterest) return null;
          const on = (interested ?? []).includes(x.id);
          return (
            <div key={x.id} className="rounded-xl p-3.5" style={{ border: `1px solid ${on ? brand.accent : brand.line}` }}>
              <div className="text-[15px] font-semibold">{x.name}</div>
              {x.description && <div className="mt-0.5 text-[13px] leading-relaxed" style={{ color: brand.mute }}>{x.description}</div>}
              <div className="mt-1 text-[13px]" style={{ color: brand.mute }}>Price to be confirmed. Nothing to pay now.</div>
              <div className="mt-3"><Toggle label="Tell me when it's ready" on={on} onChange={() => toggleInterest(x.id)} /></div>
            </div>
          );
        }
        return (
          <div key={x.id} className="rounded-xl p-3.5" style={{ border: `1px solid ${pick ? brand.accent : brand.line}` }} data-testid={`extra-${x.id}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[15px] font-semibold">{x.name}</div>
                {x.description && <div className="mt-0.5 text-[13px] leading-relaxed" style={{ color: brand.mute }}>{x.description}</div>}
                <div className="mt-1 text-[14px] tabular-nums">{money(x.priceCents)}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" aria-label={`Fewer ${x.name}`} disabled={!pick} onClick={() => setQty(x, (pick?.qty ?? 0) - 1)}
                  className="grid h-11 w-11 place-items-center rounded-full disabled:opacity-30" style={{ border: `1px solid ${brand.line}` }}><Minus size={15} /></button>
                <span className="w-6 text-center tabular-nums">{pick?.qty ?? 0}</span>
                <button type="button" aria-label={`More ${x.name}`} onClick={() => setQty(x, (pick?.qty ?? 0) + 1)}
                  className="grid h-11 w-11 place-items-center rounded-full" style={{ border: `1px solid ${brand.line}` }}><Plus size={15} /></button>
              </div>
            </div>
            {pick && x.options.length > 0 && (
              <div className="mt-3">
                <Select brand={brand} value={pick.option} onChange={(v) => setPicks((prev) => ({ ...prev, [x.id]: { qty: prev[x.id]?.qty ?? 1, option: v } }))} options={x.options} placeholder="Choose a size" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export const picksTotal = (items: CatalogueItem[], picks: Record<number, Pick>) =>
  items.reduce((s, x) => s + (picks[x.id]?.qty ?? 0) * (x.priceCents ?? 0), 0);
export const picksBody = (picks: Record<number, Pick>) =>
  Object.entries(picks).map(([id, v]) => ({ extraId: Number(id), qty: v.qty, option: v.option }));
