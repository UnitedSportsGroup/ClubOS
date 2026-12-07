// The camp shirt job's size lines, with how many Dima has done and a note per size.
// Counts are kept per SIZE on the server (never on a line), so the 5-minute sweep rewriting the
// lines never wipes them.
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, Shirt } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { clock } from "./sync-stamp";

export interface CampShirtSize { size: string; label: string; needed: number; names: string[]; done: number; note: string; by: string | null; at: string | null }
export interface CampShirtView {
  groupKey: string; syncedAt: string | null; changedAt: string | null; campOver: boolean; lastDay: string | null;
  sizes: CampShirtSize[]; totalNeeded: number; totalDone: number; everyMinutes: number;
}

function Row({ orderId, s }: { orderId: number; s: CampShirtSize }) {
  const { toast } = useToast();
  const [done, setDone] = useState(s.done);
  const [note, setNote] = useState(s.note);
  const [showNames, setShowNames] = useState(false);
  const saved = useRef({ done: s.done, note: s.note });
  useEffect(() => { setDone(s.done); saved.current.done = s.done; }, [s.done]);
  useEffect(() => { setNote(s.note); saved.current.note = s.note; }, [s.note]);

  const save = async (patch: { done?: number; note?: string }) => {
    try {
      const res = await apiRequest("PATCH", `/api/admin/print-orders/${orderId}/camp-shirts`, { size: s.size, ...patch });
      const view = await res.json();
      if (patch.done !== undefined) saved.current.done = patch.done;
      if (patch.note !== undefined) saved.current.note = patch.note;
      queryClient.setQueryData(["/api/admin/print-orders/detail", orderId], (old: any) => (old ? { ...old, campShirts: view } : old));
    } catch (e: any) {
      toast({ title: "Couldn't save", description: e.message, variant: "destructive" });
    }
  };
  // Debounced count save, so tapping + five times is one write.
  useEffect(() => {
    if (done === saved.current.done) return;
    const t = setTimeout(() => save({ done }), 600);
    return () => clearTimeout(t);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const complete = s.needed > 0 && done >= s.needed;
  const pct = s.needed ? Math.min(100, Math.round((done / s.needed) * 100)) : 0;
  return (
    <div className={`rounded-lg border p-3 ${complete ? "border-emerald-500/30 bg-emerald-500/5" : "border-white/5 bg-white/[0.02]"}`} data-testid={`shirt-row-${s.size || "none"}`}>
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-[160px]">
          <div className="font-semibold text-sm text-white">{s.label}</div>
          <button onClick={() => setShowNames((v) => !v)} className="text-xs text-white/50 hover:text-white">
            {s.needed} needed{s.names.length ? ` · ${showNames ? "hide" : "show"} names` : ""}
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <button aria-label="One fewer done" onClick={() => setDone((d) => Math.max(0, d - 1))}
            className="w-10 h-10 rounded-lg border border-white/15 flex items-center justify-center text-white/80 hover:bg-white/5"><Minus className="w-4 h-4" /></button>
          <input inputMode="numeric" value={String(done)} aria-label={`${s.label} done`}
            onChange={(e) => { const n = parseInt(e.target.value.replace(/\D/g, "") || "0", 10); setDone(Math.min(999, n)); }}
            className="w-14 h-10 rounded-lg border border-white/15 bg-transparent text-center text-white font-semibold" />
          <button aria-label="One more done" onClick={() => setDone((d) => Math.min(999, d + 1))}
            className="w-10 h-10 rounded-lg border border-white/15 flex items-center justify-center text-white/80 hover:bg-white/5"><Plus className="w-4 h-4" /></button>
          <span className="text-sm text-white/60 w-16">of {s.needed}</span>
          <button onClick={() => setDone(s.needed)} disabled={complete}
            className="h-10 px-3 rounded-lg text-sm border border-white/15 text-white/80 hover:bg-white/5 disabled:opacity-40">All done</button>
        </div>
      </div>
      <div className="mt-2 h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div className={`h-full ${complete ? "bg-emerald-500" : "bg-blue-500"}`} style={{ width: `${pct}%` }} />
      </div>
      {done > s.needed && <div className="text-xs text-amber-500 mt-1">{done - s.needed} more done than needed{s.needed === 0 ? " (nobody needs this size any more)" : ""}.</div>}
      {showNames && s.names.length > 0 && <div className="text-xs text-white/60 mt-2">{s.names.join(", ")}</div>}
      <input value={note} placeholder="Note for this size (e.g. 3 short, waiting on stock)" maxLength={300}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => { if (note.trim() !== saved.current.note) save({ note }); }}
        className="mt-2 w-full h-9 rounded-lg border border-white/10 bg-transparent px-3 text-sm text-white placeholder:text-white/30" />
      {s.at && <div className="text-[11px] text-white/40 mt-1">Updated by {s.by || "staff"} · {clock(s.at)}</div>}
    </div>
  );
}

export function ShirtProgress({ orderId, view }: { orderId: number; view: CampShirtView }) {
  const pct = view.totalNeeded ? Math.round((view.totalDone / view.totalNeeded) * 100) : 0;
  return (
    <section className="rounded-2xl border border-white/5 bg-white/[0.02] p-5" data-testid="camp-shirt-progress">
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <h2 className="text-sm font-semibold text-white/70 flex items-center gap-2"><Shirt className="w-4 h-4" /> Shirts by size</h2>
        <div className="text-sm text-white"><b>{view.totalDone}</b> of {view.totalNeeded} done <span className="text-white/50">({pct}%)</span></div>
      </div>
      <div className="h-2 rounded-full bg-white/10 overflow-hidden mb-4">
        <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
      </div>
      <div className="space-y-3">
        {view.sizes.map((s) => <Row key={s.size || "none"} orderId={orderId} s={s} />)}
      </div>
      <div className="text-[11px] text-white/40 mt-3">Every child's name and size is under Shop Orders → SIU Camps, with Excel, CSV and PDF export.</div>
    </section>
  );
}
