// A club's CIC 2027 dashboard for SEVERAL age groups:
// join.cicyouth.com/cic-package-group/<token>. Straight after booking it opens
// on the confirmation screen. Then: ONE 10% deposit for every team at the top,
// a chip per team, and that team's own dashboard (squad, parents, payments)
// underneath. The chosen team lives in ?team=, its tab in the hash.
import { useState } from "react";
import { useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Loader2 } from "lucide-react";
import { Button, Card, Loading, NotFoundPage, Notice, TeampayShell } from "../teampay/shell";
import { API, CardPay, Row, api, brand, money, nzDate } from "./common";
import { TeamDashboard, Welcome, useWelcome } from "./team";

export default function CicPackageGroupPage() {
  const [, params] = useRoute("/cic-package-group/:token");
  const token = params?.token || "";
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery<any>({
    queryKey: ["cic-pkg-group", token], queryFn: () => api(`${API}/group/${token}`), retry: false,
  });
  const [paying, setPaying] = useState<{ clientSecret: string; amountCents: number; paymentId: number } | null>(null);
  const [starting, setStarting] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [welcome, dismiss] = useWelcome();
  const [team, setTeamState] = useState(() => new URLSearchParams(window.location.search).get("team") || "");

  if (isLoading) return <TeampayShell brand={brand}><Loading brand={brand} /></TeampayShell>;
  if ((error as any)?.notFound || !data) return <NotFoundPage brand={brand} />;
  const g = data;
  const teams = g.teams as any[];
  const ages = teams.map((t) => t.ageGroup).join(" + ");
  const current = teams.find((t) => t.ageGroup === team) ?? teams[0];
  const setTeam = (age: string) => {
    const u = new URL(window.location.href);
    u.searchParams.set("team", age);
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    setTeamState(age);
  };

  if (welcome && g.status === "held") {
    return (
      <Welcome name={g.managerName} depositCents={g.depositCents} expiresAt={g.expiresAt} link={window.location.origin + window.location.pathname} onContinue={dismiss}
        summary={`${g.clubName}'s ${teams.length} places at the Christchurch International Cup (${ages}) are held for 14 days. One deposit covers them all.`} />
    );
  }

  const start = async () => {
    setStarting(true); setPayError(null);
    try { setPaying(await api(`${API}/group/${token}/pay`, { method: "POST", body: "{}" })); }
    catch (e: any) { setPayError(e.message); }
    setStarting(false);
  };

  return (
    <TeampayShell brand={brand} eyebrow={`CIC 2027 · ${teams.length} teams · Club dashboard`} title={g.clubName}>
      <div className="space-y-5">
        {g.status === "cancelled" && <Notice brand={brand} tone="error">One of these teams was cancelled. Email info@cicyouth.com and we'll sort it.</Notice>}
        {g.status === "expired" && (
          <Notice brand={brand} tone="warn">
            This quote's 14-day hold ended on {nzDate(g.expiresAt)} without a deposit. Build your trip again at{" "}
            <a href="https://packages.cicyouth.com" className="underline">packages.cicyouth.com</a> for today's price.
          </Notice>
        )}

        {g.status === "held" && (
          <Card brand={brand} className="p-5 sm:p-6" style={{ borderColor: brand.accent }}>
            <div className="text-[12px] font-semibold uppercase" style={{ color: brand.accent, letterSpacing: "0.14em" }}>Step 1 · Confirm your places</div>
            <Row label={`10% deposit today, all ${teams.length} teams`} value={money(g.depositCents)} strong sub="Non-refundable, unless CIC cancels the tournament" />
            <Row label={`Our invoice for ${ages}`} value={money(g.invoiceCents)} sub="NZD, GST included" />
            <div className="mt-2 flex items-start gap-2 text-[13px]" style={{ color: brand.mute }}>
              <Clock size={15} className="mt-0.5 shrink-0" style={{ color: brand.accent }} />
              <span>Held until <b style={{ color: brand.ink }}>{nzDate(g.expiresAt, true)}</b>. After that the price can change. Each team's balance is then paid in January, March and April.</span>
            </div>
            {!paying && (
              <div className="mt-5">
                <Button brand={brand} className="w-full" onClick={start} disabled={starting}>
                  {starting && <Loader2 size={16} className="mr-2 animate-spin" />} Pay {money(g.depositCents)} deposit
                </Button>
              </div>
            )}
          </Card>
        )}
        {g.status === "booked" && (
          <Notice brand={brand} tone="good">
            <CheckCircle2 size={16} className="mr-1.5 inline" style={{ color: "#34C759" }} />
            Booked. Deposit paid {nzDate(g.depositPaidAt)}. Pick a team below to set up its squad and send its links.
          </Notice>
        )}
        {payError && <Notice brand={brand} tone="error">{payError}</Notice>}
        {paying && (
          <div>
            <div className="mb-2 text-[13px]" style={{ color: brand.mute }}>10% deposit for {ages} (non-refundable)</div>
            <CardPay clientSecret={paying.clientSecret} amountCents={paying.amountCents} paymentId={paying.paymentId}
              confirmUrl={`${API}/group/${token}/confirm`}
              onPaid={() => { setPaying(null); refetch(); qc.invalidateQueries({ queryKey: ["cic-pkg-booking"] }); }} />
            <div className="mt-2 text-center"><Button brand={brand} variant="quiet" onClick={() => setPaying(null)}>Cancel</Button></div>
          </div>
        )}

        {/* one chip per team */}
        <div>
          <div className="mb-2 text-[12px] font-semibold uppercase" style={{ color: brand.mute, letterSpacing: "0.14em" }}>Your teams</div>
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(teams.length, 3)}, minmax(0, 1fr))` }}>
            {teams.map((t) => {
              const on = t.ageGroup === current.ageGroup;
              return (
                <button key={t.ageGroup} type="button" onClick={() => setTeam(t.ageGroup)} aria-pressed={on} data-testid={`team-${t.ageGroup}`}
                  className="rounded-xl px-3 py-3 text-left" style={{ minHeight: 64, border: `1px solid ${on ? brand.accent : brand.line}`, background: on ? "rgba(201,164,62,0.08)" : brand.card }}>
                  <div className="text-[16px] font-bold" style={{ color: on ? brand.accent : brand.ink }}>{t.ageGroup}</div>
                  <div className="truncate text-[12px]" style={{ color: brand.mute }}>{t.packageName} · {t.dates}</div>
                </button>
              );
            })}
          </div>
        </div>

        <TeamDashboard key={current.token} token={current.token} embedded />
      </div>
    </TeampayShell>
  );
}
