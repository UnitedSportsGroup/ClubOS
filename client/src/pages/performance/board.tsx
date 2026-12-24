import { useState } from "react";
import { useLocation } from "wouter";
import { formatMetric, metricByKey } from "@shared/performance";
import { BOARD_VALD, pctChange, ktwTone, massTone, signed } from "@shared/perf-squad";
import {
  AvailBadge, BandPill, DateField, Pill, Empty, LevelDot, Loading, LoadError, PageHead, Panel, Pick, ScoreFlag, Stat,
  TableWrap, td, th, niceDay, send, refresh, useOverview, useSaver, FormError, DemoBanner, type BoardPlayer,
} from "./ui";

export function gpsText(p: BoardPlayer): string {
  const d = p.gps.total_distance_m, s = p.gps.top_speed_kmh;
  const bits = [d && formatMetric(d.value, metricByKey("total_distance_m")), s && formatMetric(s.value, metricByKey("top_speed_kmh"))].filter(Boolean);
  return bits.length ? bits.join(" · ") : "—";
}

/** The through-the-week VALD tests for one player: the reading, its day, and the change against the player's OWN average before it. */
function ValdCell({ p, today }: { p: BoardPlayer; today: string }) {
  const rows = BOARD_VALD.map((b) => ({ b, t: p.tests.find((x) => x.key === b.key) })).filter((x) => x.t);
  if (!rows.length) return <span className="text-xs text-muted-foreground">No tests yet</span>;
  const days = Array.from(new Set(rows.map((x) => x.t!.date)));
  return (
    <div className="space-y-0.5 min-w-[11rem]" data-testid="perf-board-vald">
      {rows.map(({ b, t }) => {
        const d = pctChange(t!.value, t!.ownAvg);
        const good = d == null || d === 0 ? null : (d > 0) === t!.higherIsBetter;
        return (
          <div key={b.key} className="text-xs whitespace-nowrap">
            <span className="text-muted-foreground">{b.short}</span> <span className="font-medium tabular-nums text-foreground">{t!.value}{t!.unit ? ` ${t!.unit}` : ""}</span>
            {d != null && d !== 0 && <span className={`ml-1 tabular-nums ${good ? "text-emerald-700" : "text-red-700"}`}>{d > 0 ? "▲" : "▼"} {Math.abs(d)}%</span>}
            {days.length > 1 && <span className="ml-1 text-muted-foreground">{niceDay(t!.date)}</span>}
          </div>
        );
      })}
      {days.length === 1 && <div className="text-[11px] text-muted-foreground">{days[0] === today ? "Tested today" : `Tested ${niceDay(days[0])}`}</div>}
    </div>
  );
}

/** Weights around training and knee to wall for the day looked at (an older reading carries its day). */
function BodyCell({ p, today }: { p: BoardPlayer; today: string }) {
  const b = p.body;
  if (!b.weightPre && !b.weightPost && !b.ktwLeft && !b.ktwRight) return <span className="text-xs text-muted-foreground">Not taken</span>;
  const day = (r: { date: string } | null) => (r && r.date !== today ? <span className="ml-1 text-muted-foreground">{niceDay(r.date)}</span> : null);
  const n = (r: { value: number } | null) => (r ? r.value : "—");
  return (
    <div className="space-y-0.5 min-w-[12rem] text-xs whitespace-nowrap" data-testid="perf-board-body">
      {(b.weightPre || b.weightPost) && (
        <div><span className="text-muted-foreground">Weight</span> <span className="font-medium tabular-nums text-foreground">{n(b.weightPre)} → {n(b.weightPost)} kg</span>
          {b.changePct != null && <span className="ml-1"><Pill tone={massTone(b.changePct) === "amber" ? "amber" : "green"}>{signed(b.changePct, "%")}</Pill></span>}{day(b.weightPost ?? b.weightPre)}</div>
      )}
      {(b.ktwLeft || b.ktwRight) && (
        <div><span className="text-muted-foreground">Knee to wall</span> <span className="font-medium tabular-nums text-foreground">L {n(b.ktwLeft)} · R {n(b.ktwRight)} cm</span>
          {b.ktwDiff != null && <span className="ml-1"><Pill tone={ktwTone(b.ktwDiff) === "amber" ? "amber" : "green"}>{signed(b.ktwDiff, " cm")}</Pill></span>}{day(b.ktwLeft ?? b.ktwRight)}</div>
      )}
    </div>
  );
}

export default function Board() {
  const [date, setDate] = useState("");
  const q = useOverview(date || undefined);
  const [, navigate] = useLocation();
  const link = useSaver();
  const [picks, setPicks] = useState<Record<number, string>>({});

  const d = q.data;
  return (
    <div className="space-y-5 min-w-0">
      <PageHead
        title="Performance"
        blurb="Who is ready to train today: availability, check-in, weight and knee to wall, jump and squeeze tests, effort and load in one place."
        right={<div className="flex items-center gap-2"><a href="/admin/performance/daily" onClick={(e) => { e.preventDefault(); navigate("/admin/performance/daily"); }} className="h-11 md:h-9 inline-flex items-center px-3 rounded-md border border-border text-sm hover:bg-muted/50" data-testid="perf-open-daily">Daily sheet</a><span className="text-xs text-muted-foreground">Looking at</span><DateField value={date || d?.today || ""} onChange={setDate} className="w-48" testId="perf-date" /></div>}
      />
      <DemoBanner />
      {q.isLoading && <Loading />}
      {q.isError && <LoadError error={q.error} onRetry={() => q.refetch()} />}
      {d && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
            <Stat label="Squad" value={String(d.counts.squad)} />
            <Stat label="Available" value={String(d.counts.available)} />
            <Stat label="Modified" value={String(d.counts.modified)} />
            <Stat label="Out" value={String(d.counts.out)} />
            <Stat label="Checked in" value={`${d.counts.checkedIn} of ${d.counts.squad}`} note={niceDay(d.today)} />
            <Stat label="Flagged" value={String(d.counts.flagged)} />
            <Stat label="Check-in accounts" value={String(d.counts.accounts)} note="active players" />
          </div>

          {d.players.length === 0 ? (
            <Empty>No players on the squad yet. Add players to a South Island United squad in the Squads tab and they appear here.</Empty>
          ) : (
            <Panel title="Squad board" note="Tap a player for their full page. Jump and squeeze are each player's latest VALD test up to the day you are looking at; the arrow compares it with their own average before that.">
              <TableWrap>
                <table className="w-full" data-testid="perf-board">
                  <thead><tr>
                    {["Player", "Ready?", "Availability", "Check-in", "Weight and knee to wall", "Jump and squeeze (VALD)", "Effort (RPE)", "Load (7 days)", "ACWR", "GPS"].map((h) => <th key={h} className={th}>{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {d.players.map((p) => (
                      <tr key={p.contactId} className="cursor-pointer hover:bg-muted/50"
                        onClick={() => { if (!d.demo) navigate(`/admin/performance/players/${p.contactId}?from=/admin/performance`); }}>
                        <td className={td}>
                          <div className="font-medium text-foreground">{p.name}</div>
                          <div className="text-xs text-muted-foreground">{[p.position, p.squadNumber != null ? `#${p.squadNumber}` : null].filter(Boolean).join(" · ") || "—"}</div>
                        </td>
                        <td className={td}>
                          <LevelDot level={p.readiness.level} />
                          {p.readiness.reasons.length > 0 && <div className="text-xs text-muted-foreground max-w-[14rem]">{p.readiness.reasons.join(", ")}</div>}
                          {p.readiness.missing.length > 0 && <div className="text-[11px] text-muted-foreground">No data: {p.readiness.missing.join(", ")}</div>}
                        </td>
                        <td className={td}>
                          <AvailBadge state={p.availability.state} />
                          {p.availability.expectedReturn && <div className="text-xs text-muted-foreground">Back {niceDay(p.availability.expectedReturn)}</div>}
                          {p.availability.bodyArea && <div className="text-xs text-muted-foreground">{p.availability.bodyArea}</div>}
                        </td>
                        <td className={td}>
                          {p.checkIn ? (
                            <div className="space-y-0.5 max-w-[16rem]">
                              {p.checkIn.flag ? <Pill tone={p.checkIn.flag}>{p.checkIn.flag === "red" ? "Concern" : "Take care"}</Pill> : <Pill tone="green">Checked in</Pill>}
                              <div className="text-xs text-muted-foreground">{p.checkIn.summary.slice(0, 4).map((x) => `${x.label} ${x.text}`).join(" · ")}</div>
                            </div>
                          ) : p.wellness ? (
                            <>
                              <ScoreFlag score={p.wellness.score} flag={p.wellness.flag} />
                              {p.wellness.reasons.length > 0 && <div className="text-xs text-muted-foreground max-w-[14rem]">{p.wellness.reasons.join(", ")}</div>}
                            </>
                          ) : <span className="text-xs text-muted-foreground">No check-in</span>}
                        </td>
                        <td className={td}><BodyCell p={p} today={d.today} /></td>
                        <td className={td}><ValdCell p={p} today={d.today} /></td>
                        <td className={td}>
                          {p.rpe.length ? p.rpe.map((r, i) => <div key={i} className="text-xs">{niceDay(r.date)} · {r.kind} · <span className="font-medium">{r.rpe}</span>/10{r.minutes ? ` · ${r.minutes} min` : ""}</div>) : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className={`${td} tabular-nums`}>{p.load.acute7 != null ? p.load.acute7 : "—"}</td>
                        <td className={td}>
                          {p.load.acwr != null ? <div className="space-y-0.5"><span className="font-medium tabular-nums">{p.load.acwr}</span><div><BandPill band={p.load.band} /></div></div>
                            : <span className="text-xs text-muted-foreground">{p.load.acwrNote ?? "—"}</span>}
                        </td>
                        <td className={`${td} text-xs`}>{gpsText(p)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Panel>
          )}

          <Panel title="Data to fix" note="GPS and other files name players their own way (for example initials). Link each name to a squad player so their history lands on the right page.">
            {d.unlinked.length === 0 ? <Empty>Nothing to fix. Every name in the imported files is linked to a player.</Empty> : (
              <div className="space-y-2">
                {d.unlinked.map((u) => (
                  <div key={u.id} className="flex flex-col md:flex-row md:items-center gap-2 rounded-md border border-border p-2">
                    <div className="min-w-0 md:w-72">
                      <span className="font-medium">{u.source_name || u.source_athlete_key}</span>
                      <span className="text-xs text-muted-foreground"> from {u.source}{Array.isArray((u as any).source_squads) && (u as any).source_squads.length ? ` (${(u as any).source_squads.join(", ")})` : ""} · {u.readings} reading{u.readings === 1 ? "" : "s"}</span>
                    </div>
                    <Pick className="md:w-64" placeholder="Which player is this?" value={picks[u.id]} onChange={(v) => setPicks({ ...picks, [u.id]: v })}
                      options={d.players.map((p) => ({ value: String(p.contactId), label: p.name }))} />
                    <button type="button" disabled={!picks[u.id] || link.busy}
                      className="h-11 md:h-9 px-3 rounded-md bg-primary text-primary-foreground text-sm disabled:opacity-50"
                      onClick={() => link.run(async () => { await send("POST", `/athletes/${u.id}/link`, { contactId: Number(picks[u.id]) }); await refresh(); })}>
                      Link
                    </button>
                  </div>
                ))}
                <FormError error={link.error} />
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
