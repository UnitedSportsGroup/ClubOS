// "Up to date as of …" for a camp shirt list. Green while the 5-minute check is keeping up,
// amber once it has gone quiet (the list may be behind the bookings), grey once the camp is over.
import { CheckCircle2, AlertTriangle, Lock } from "lucide-react";

export function agoText(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}
export function clock(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function SyncStamp({ syncedAt, changedAt, campOver, everyMinutes = 5, onCheck, checking }: {
  syncedAt: string | null; changedAt?: string | null; campOver: boolean; everyMinutes?: number; onCheck?: () => void; checking?: boolean;
}) {
  const fresh = !!syncedAt && Date.now() - Date.parse(syncedAt) < 15 * 60 * 1000;
  const tone = campOver ? "border-white/10 bg-white/[0.03]" : fresh ? "border-emerald-500/30 bg-emerald-500/10" : "border-amber-500/40 bg-amber-500/10";
  const Icon = campOver ? Lock : fresh ? CheckCircle2 : AlertTriangle;
  const iconCls = campOver ? "text-white/50" : fresh ? "text-emerald-500" : "text-amber-500";
  return (
    <div className={`rounded-2xl border p-4 flex items-start gap-3 ${tone}`} data-testid="camp-shirt-sync">
      <Icon className={`w-5 h-5 mt-0.5 flex-shrink-0 ${iconCls}`} />
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold text-white">
          {campOver ? "Camp finished: this list is final"
            : fresh ? `Up to date with camp bookings as of ${clock(syncedAt)}`
            : syncedAt ? `Last checked ${agoText(syncedAt)}: may be behind the bookings` : "Not checked against the bookings yet"}
        </div>
        <div className="text-xs text-white/60 mt-0.5">
          {!campOver && <>Checked {syncedAt ? agoText(syncedAt) : "—"} · checks every {everyMinutes} minutes. </>}
          {changedAt && <>List last changed {clock(changedAt)}.</>}
        </div>
      </div>
      {onCheck && !campOver && (
        <button onClick={onCheck} disabled={checking}
          className="h-9 px-3 rounded-lg border border-white/15 text-sm text-white/80 hover:bg-white/5 whitespace-nowrap disabled:opacity-50">
          {checking ? "Checking…" : "Check now"}
        </button>
      )}
    </div>
  );
}
