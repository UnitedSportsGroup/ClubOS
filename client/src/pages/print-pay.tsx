// shop.unitedprints.co.nz/print/pay/:token — a United Prints payment link.
//
// The customer sees what they're paying for and pays by card. The token in the
// URL is the whole authentication (random, 48 hex). The amount comes from the
// server; the page never sends one. "Paid" is read back from Stripe by the
// server — this page only asks.

import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { UpShell, upBtn, upDisplay } from "@/components/up-shell";
import { nzd } from "@shared/print-payment-links";

const stripePromise = loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || "");

type View = {
  orderNumber: string;
  title: string;
  firstName: string;
  company: string | null;
  lines: { description: string; quantity: number; unitInclGstCents: number; lineInclGstCents: number }[];
  totalCents: number;
  gstCents: number;
  state: "open" | "paid" | "cancelled";
};

async function post(url: string) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.message || "Something went wrong — call us on 0800 800 199.");
  return j;
}

function PayForm({ token, totalCents, onDone }: { token: string; totalCents: number; onDone: (s: "paid" | "processing") => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    const { error: err, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${window.location.origin}/print/pay/${token}?back=1` },
      redirect: "if_required",
    });
    if (err) { setError(err.message || "That payment didn't go through. Try again."); setBusy(false); return; }
    if (paymentIntent?.status === "succeeded") {
      const r = await post(`/api/public/unitedprints/pay/${token}/confirm`).catch(() => ({ state: "processing" }));
      onDone(r.state === "paid" ? "paid" : "processing");
    } else if (paymentIntent?.status === "processing") onDone("processing");
    else setBusy(false);
  };
  return (
    <form onSubmit={submit} className="space-y-4" data-testid="pay-link-form">
      <PaymentElement />
      {error && <div className="rounded-xl border border-[#f3b4b4] bg-[#fff1f1] p-3 text-sm text-[#9b1c1c]">{error}</div>}
      <button type="submit" disabled={!stripe || busy} className={`${upBtn.green} w-full disabled:opacity-50`}>
        {busy ? "Paying…" : `Pay ${nzd(totalCents)}`}
      </button>
      <p className="text-center text-[12px] text-[#4a5265]/70">Card payment by Stripe. We never see or keep your card number.</p>
    </form>
  );
}

export default function PrintPayPage() {
  const { token } = useParams<{ token: string }>();
  const [done, setDone] = useState<"paid" | "processing" | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots"; robots.content = "noindex";
    document.head.appendChild(robots);
    document.title = "Payment · United Prints";
    return () => { robots.remove(); };
  }, []);

  const { data, isLoading, error, refetch } = useQuery<View>({
    queryKey: ["print-pay", token],
    queryFn: async () => {
      // Coming back from a bank's card check: ask the server to read Stripe first.
      if (new URLSearchParams(window.location.search).get("back")) {
        await post(`/api/public/unitedprints/pay/${token}/confirm`).catch(() => null);
      }
      const r = await fetch(`/api/public/unitedprints/pay/${token}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.message || "We couldn't find that payment link.");
      return j;
    },
    retry: false,
  });

  useEffect(() => {
    if (!data || data.state !== "open" || secret || done) return;
    post(`/api/public/unitedprints/pay/${token}/intent`)
      .then((r) => {
        if (r.paid) { setDone("paid"); refetch(); }
        else if (r.processing) setDone("processing");
        else setSecret(r.clientSecret);
      })
      .catch((e) => setStartError(e.message));
  }, [data, secret, done, token, refetch]);

  const paid = done === "paid" || data?.state === "paid";

  return (
    <UpShell>
      <div className="mx-auto max-w-xl px-5 pb-10 pt-10 sm:pt-14">
        {isLoading ? (
          <p className="py-20 text-center">Loading…</p>
        ) : error || !data ? (
          <div className="rounded-3xl border border-[#cbd1de] bg-white p-6 text-center">
            <h1 className={`${upDisplay} text-2xl text-[#012583]`}>Link not found</h1>
            <p className="mt-3 text-sm">{(error as Error)?.message || "We couldn't find that payment link."} Call us on <a className="text-[#043bcb] underline" href="tel:0800800199">0800 800 199</a> or email <a className="text-[#043bcb] underline" href="mailto:orders@unitedprints.co.nz">orders@unitedprints.co.nz</a>.</p>
          </div>
        ) : (
          <>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#043bcb]">Payment · {data.orderNumber}</p>
            <h1 className={`${upDisplay} mt-3 text-3xl text-[#012583] sm:text-4xl`}>
              {paid ? `Thanks, ${data.firstName}` : `Hi ${data.firstName}`}
            </h1>
            <p className="mt-3 text-[15px]">
              {paid ? "Your payment is in. We've emailed your receipt, and we'll be in touch about the job."
                : done === "processing" ? "Your payment is being processed. We'll email you as soon as it clears."
                : data.state === "cancelled" ? "This payment link has been cancelled. Call us on 0800 800 199 if you think that's a mistake."
                : <>Here's your payment{data.company ? <> for <strong>{data.company}</strong></> : null}. Check the items, then pay by card below.</>}
            </p>

            <section className="mt-6 rounded-3xl border border-[#cbd1de] bg-white p-5 sm:p-6" data-testid="pay-link-summary">
              <p className="text-sm font-semibold text-[#012583]">{data.title}</p>
              <ul className="mt-3 divide-y divide-[#cbd1de]/70">
                {data.lines.map((l, i) => (
                  <li key={i} className="flex items-start justify-between gap-4 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="text-[#012583] break-words">{l.description}</p>
                      <p className="text-[12px] text-[#4a5265]/80">{l.quantity} × {nzd(l.unitInclGstCents)}</p>
                    </div>
                    <span className="shrink-0 tabular-nums text-[#012583]">{nzd(l.lineInclGstCents)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 space-y-1 border-t border-[#cbd1de] pt-3 text-sm">
                <div className="flex justify-between"><span>Includes GST</span><span className="tabular-nums">{nzd(data.gstCents)}</span></div>
                <div className="flex justify-between text-base font-extrabold text-[#012583]"><span>Total NZD</span><span className="tabular-nums">{nzd(data.totalCents)}</span></div>
              </div>
            </section>

            {data.state === "open" && !paid && done !== "processing" && (
              <section className="mt-4 rounded-3xl border border-[#cbd1de] bg-white p-5 sm:p-6">
                {startError ? (
                  <div className="rounded-xl border border-[#f3b4b4] bg-[#fff1f1] p-3 text-sm text-[#9b1c1c]">{startError}</div>
                ) : !secret ? (
                  <p className="py-6 text-center text-sm">Getting the card form ready…</p>
                ) : (
                  <Elements stripe={stripePromise} options={{ clientSecret: secret, appearance: { theme: "stripe" } }}>
                    <PayForm token={token!} totalCents={data.totalCents} onDone={(s) => { setDone(s); refetch(); }} />
                  </Elements>
                )}
                <p className="mt-4 text-center text-[12px] text-[#4a5265]/70">Rather pay by bank transfer? Email <a className="underline" href="mailto:orders@unitedprints.co.nz">orders@unitedprints.co.nz</a> and we'll send an invoice.</p>
              </section>
            )}
          </>
        )}
      </div>
    </UpShell>
  );
}
