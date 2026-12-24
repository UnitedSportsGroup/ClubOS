// Daily sheet — the paper sheet at the training ground, on a tablet or phone.
// One row per player for one day: has the morning check-in come in, knee to wall left and right,
// weight before and after training, and whether a VALD test came through. Staff type the numbers
// here; a player who types their own in the app lands in the same boxes.
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Check } from "lucide-react";
import { BOARD_VALD, PLAYER_MEASURES, parseMeasure, ktwDifference, ktwTone, massChangePct, massTone, signed, type MeasureField } from "@shared/perf-squad";
import { DateField, DemoBanner, Empty, Loading, LoadError, PageHead, Panel, Pill, Stat, TableWrap, td, th, niceDay, send, refresh, useOverview, isDemo, type BoardPlayer } from "./ui";

type Day = { weightPre: number | null; weightPost: number | null; ktwLeft: number | null; ktwRight: number | null };
const NONE: Day = { weightPre: null, weightPost: null, ktwLeft: null, ktwRight: null };
const dayOf = (p: BoardPlayer, date: string): Day => p.body.history.find((h) => h.date === date) ?? NONE;
const unitOf = (f: MeasureField) => PLAYER_MEASURES.find((m) => m.field === f)!.unit;
const labelOf = (f: MeasureField) => PLAYER_MEASURES.find((m) => m.field === f)!.label;

/** One number box. Saves when you leave it; blank clears the number. */
function Box({ contactId, date, field, value, name }: { contactId: number; date: string; field: MeasureField; value: number | null; name: string }) {
  const start = value == null ? "" : String(value);
  const [text, setText] = useState(start);
  const [state, setState] = useState<"idle" | "saving" | "saved" | string>("idle");
  useEffect(() => { setText(start); }, [start]);
  const demo = isDemo();
  const save = async () => {
    if (text.trim() === start) return;
    const r = parseMeasure(field, text);
    if ("error" in r) { setState(r.error); return; }
    setState("saving");
    try { await send("POST", "/measures", { contactId, date, [field]: text }); await refresh(); setState("saved"); }
    catch (e) { setState(e instanceof Error ? e.message : "Could not save. Try again."); }
  };
  const bad = !["idle", "saving", "saved"].includes(state);
  return (
    <div className="min-w-0">
      <div className="relative">
        <input inputMode="decimal" value={text} disabled={demo} aria-label={`${labelOf(field)}, ${name}`}
          onChange={(e) => { setText(e.target.value); setState("idle"); }} onBlur={save}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
          placeholder={unitOf(field)} data-testid={`daily-${field}-${contactId}`}
          className={`h-11 w-full md:w-24 rounded-md border bg-background pl-3 pr-8 text-base md:text-sm tabular-nums ${bad ? "border-red-500" : "border-border"}`} />
        {state === "saved" && <Check size={16} className="absolute right-2 top-1/2 -translate-y-1/2 text-emerald-700" aria-label="Saved" />}
        {state === "saving" && <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">…</span>}
      </div>
      {bad && <div className="mt-0.5 text-[11px] text-red-700 max-w-[12rem]">{state}</div>}
    </div>
  );
}

const Tick = ({ on, label }: { on: boolean; label: string }) => on
  ? <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white" aria-label={label}><Check size={14} /></span>
  : <span className="inline-block h-6 w-6 rounded-full border border-border" aria-label={`${label}: not yet`} />;

function change(d: Day, date: string) {
  const pct = massChangePct(d.weightPre == null ? null : { value: d.weightPre, date }, d.weightPost == null ? null : { value: d.weightPost, date });
  return pct == null ? <span className="text-muted-foreground">—</span> : <Pill tone={massTone(pct) === "amber" ? "amber" : "green"}>{signed(pct, "%")}</Pill>;
}
function gap(d: Day, date: string) {
  const diff = ktwDifference(d.ktwLeft == null ? null : { value: d.ktwLeft, date }, d.ktwRight == null ? null : { value: d.ktwRight, date });
  return diff == null ? <span className="text-muted-foreground">—</span> : <Pill tone={ktwTone(diff) === "amber" ? "amber" : "green"}>{signed(diff, " cm")}</Pill>;
}
const valdToday = (p: BoardPlayer, date: string) => p.tests.filter((t) => t.key && t.date === date && BOARD_VALD.some((b) => b.key === t.key));
const checkedIn = (p: BoardPlayer) => !!(p.checkIn || p.wellness);

export default function Daily() {
  const [date, setDate] = useState("");
  const q = useOverview(date || undefined);
  const [, navigate] = useLocation();
  const d = q.data;
  const day = d?.today ?? "";
  const open = (p: BoardPlayer) => { if (!d?.demo) navigate(`/admin/performance/players/${p.contactId}?from=/admin/performance/daily`); };
  const count = (f: (p: BoardPlayer) => boolean) => `${d!.players.filter(f).length} of ${d!.players.length}`;
  return (
    <div className="space-y-5 min-w-0">
      <PageHead title="Daily sheet"
        blurb="Each player's jobs for one day: the morning check-in, knee to wall and weight before training, weight after. Type a number and move on; it saves by itself. VALD tests arrive on their own."
        right={<div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">Day</span><DateField value={date || day} onChange={setDate} className="w-48" testId="daily-date" /></div>} />
      <DemoBanner />
      {q.isLoading && <Loading />}
      {q.isError && <LoadError error={q.error} onRetry={() => q.refetch()} />}
      {d && d.players.length === 0 && <Empty>No players on the squad yet.</Empty>}
      {d && d.players.length > 0 && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Stat label="Checked in" value={count(checkedIn)} note={niceDay(day)} />
            <Stat label="Knee to wall" value={count((p) => { const x = dayOf(p, day); return x.ktwLeft != null && x.ktwRight != null; })} />
            <Stat label="Weighed before" value={count((p) => dayOf(p, day).weightPre != null)} />
            <Stat label="Weighed after" value={count((p) => dayOf(p, day).weightPost != null)} />
            <Stat label="VALD tested" value={count((p) => valdToday(p, day).length > 0)} note="arrives by itself" />
          </div>

          <Panel title={niceDay(day, true)} note="Knee to wall is in centimetres, left and right. Weights are in kilograms. The change is after against before on the same day; it turns amber at 2% down. Left and right turn amber when they are 2 cm or more apart. Clear a box to remove a number.">
            {/* laptop and tablet: one row per player */}
            <div className="hidden md:block">
              <TableWrap>
                <table className="w-full" data-testid="daily-table">
                  <thead><tr>{["Player", "Check-in", "Knee to wall L", "Knee to wall R", "L − R", "Weight before", "Weight after", "Change", "VALD"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {d.players.map((p) => { const x = dayOf(p, day); const v = valdToday(p, day); return (
                      <tr key={p.contactId}>
                        <td className={td}><button type="button" className="text-left font-medium text-foreground hover:underline" onClick={() => open(p)}>{p.name}</button>
                          <div className="text-xs text-muted-foreground">{p.position || "—"}</div></td>
                        <td className={td}><Tick on={checkedIn(p)} label="Check-in" /></td>
                        <td className={td}><Box contactId={p.contactId} date={day} field="ktwLeft" value={x.ktwLeft} name={p.name} /></td>
                        <td className={td}><Box contactId={p.contactId} date={day} field="ktwRight" value={x.ktwRight} name={p.name} /></td>
                        <td className={td}>{gap(x, day)}</td>
                        <td className={td}><Box contactId={p.contactId} date={day} field="weightPre" value={x.weightPre} name={p.name} /></td>
                        <td className={td}><Box contactId={p.contactId} date={day} field="weightPost" value={x.weightPost} name={p.name} /></td>
                        <td className={td}>{change(x, day)}</td>
                        <td className={`${td} text-xs`}>{v.length ? <div className="flex items-center gap-2"><Tick on label="VALD tested" /><span className="text-muted-foreground">{v.map((t) => `${BOARD_VALD.find((b) => b.key === t.key)!.short} ${t.value}${t.unit ? ` ${t.unit}` : ""}`).join(" · ")}</span></div> : <Tick on={false} label="VALD tested" />}</td>
                      </tr>
                    ); })}
                  </tbody>
                </table>
              </TableWrap>
            </div>
            {/* phone: one card per player */}
            <div className="md:hidden space-y-3" data-testid="daily-cards">
              {d.players.map((p) => { const x = dayOf(p, day); const v = valdToday(p, day); return (
                <div key={p.contactId} className="rounded-lg border border-border p-3">
                  <div className="flex items-center gap-2">
                    <button type="button" className="min-h-[44px] min-w-0 flex-1 truncate text-left font-medium text-foreground" onClick={() => open(p)}>{p.name}</button>
                    <span className="text-xs text-muted-foreground">Check-in</span><Tick on={checkedIn(p)} label="Check-in" />
                    <span className="text-xs text-muted-foreground">VALD</span><Tick on={v.length > 0} label="VALD tested" />
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {(["ktwLeft", "ktwRight", "weightPre", "weightPost"] as MeasureField[]).map((f) => (
                      <label key={f} className="block text-xs text-muted-foreground">{labelOf(f)}
                        <div className="mt-1"><Box contactId={p.contactId} date={day} field={f} value={x[f]} name={p.name} /></div></label>
                    ))}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Left − right {gap(x, day)} <span className="ml-2">Weight change</span> {change(x, day)}</div>
                </div>
              ); })}
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
