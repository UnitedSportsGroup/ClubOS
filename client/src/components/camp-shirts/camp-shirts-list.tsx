// Shop Orders → SIU Camps: every child getting a camp shirt, one row each, read live from paid
// bookings (a new booking appears here on the next load; nothing is copied). Filter by camp, size
// or a search, and export exactly what is filtered to Excel, CSV or PDF.
import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { Download, FileSpreadsheet, Printer, Search, ExternalLink } from "lucide-react";
import { workspaceFetch, apiRequest, queryClient } from "@/lib/queryClient";
import { Input } from "@/components/ui/input";
import { SyncStamp } from "./sync-stamp";

interface Row {
  group: string; run: string; childId: number; child: string; size: string; sizeLabel: string; dob: string | null;
  camps: string; parent: string; phone: string; email: string; bookedAt: string | null; campOver: boolean; firstDay: string | null;
}
interface Run { key: string; title: string; firstDay: string | null; lastDay: string | null; campOver: boolean; shirts: number; orderId: number | null; orderNumber: string | null; syncedAt: string | null }

const SIZE_ORDER = (r: Row[]) => {
  const seen: string[] = [];
  for (const x of r) if (!seen.includes(x.sizeLabel)) seen.push(x.sizeLabel);
  return seen;
};
const dmy = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", year: "numeric" }) : "");
const isoDay = (d: string | null) => (d ? d.split("-").reverse().join("/") : "");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function table(rows: Row[]) {
  return rows.map((r) => ({
    "Child": r.child, "Shirt size": r.sizeLabel, "Date of birth": isoDay(r.dob), "Camp": r.camps, "Shirt run": r.run,
    "Parent": r.parent, "Phone": r.phone, "Email": r.email, "Booked": dmy(r.bookedAt),
  }));
}
function fileName(ext: string) {
  return `camp-shirts-${new Date().toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" })}.${ext}`;
}
function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function exportCsv(rows: Row[]) {
  const t = table(rows);
  const head = Object.keys(t[0] || { Child: "" });
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = [head.join(","), ...t.map((r: any) => head.map((h) => cell(String(r[h] ?? ""))).join(","))].join("\r\n");
  download(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }), fileName("csv"));
}
async function exportXlsx(rows: Row[]) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const list = XLSX.utils.json_to_sheet(table(rows));
  list["!cols"] = [{ wch: 24 }, { wch: 22 }, { wch: 12 }, { wch: 30 }, { wch: 28 }, { wch: 22 }, { wch: 16 }, { wch: 28 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, list, "Children");
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.sizeLabel] = (counts[r.sizeLabel] || 0) + 1;
  const bySize = SIZE_ORDER(rows).map((s) => ({ "Shirt size": s, "How many": counts[s] }));
  bySize.push({ "Shirt size": "Total", "How many": rows.length });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bySize), "By size");
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  download(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileName("xlsx"));
}
function exportPdf(rows: Row[], heading: string) {
  const w = window.open("", "_blank", "width=900,height=1000");
  if (!w) return;
  const sections = SIZE_ORDER(rows).map((s) => {
    const rs = rows.filter((r) => r.sizeLabel === s);
    return `<h2>${esc(s)} <span>× ${rs.length}</span></h2><table><tbody>${rs.map((r) =>
      `<tr><td class="c">☐</td><td><b>${esc(r.child)}</b></td><td>${esc(r.camps)}</td><td>${esc(r.parent)}</td><td>${esc(r.phone)}</td></tr>`).join("")}</tbody></table>`;
  }).join("");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(heading)}</title>
<style>body{font:13px/1.4 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111;margin:28px}h1{font-size:20px;margin:0 0 4px}
.m{color:#555;margin-bottom:14px}h2{font-size:15px;margin:18px 0 4px;border-bottom:2px solid #111;padding-bottom:3px}h2 span{color:#555;font-weight:400}
table{width:100%;border-collapse:collapse}td{border-bottom:1px solid #ddd;padding:5px 6px;vertical-align:top}.c{width:22px;font-size:16px}
@media print{body{margin:12mm}h2{break-after:avoid}tr{break-inside:avoid}}</style></head><body>
<h1>${esc(heading)}</h1><div class="m">${rows.length} shirt${rows.length === 1 ? "" : "s"} · printed ${esc(new Date().toLocaleString("en-NZ", { timeZone: "Pacific/Auckland" }))}</div>
${sections}<script>window.onload=()=>{window.print()}</script></body></html>`);
  w.document.close();
}

export function CampShirtsList() {
  const [run, setRun] = useState(() => new URLSearchParams(window.location.search).get("run") || "");
  const [size, setSize] = useState("");
  const [q, setQ] = useState("");
  const { data, isLoading, error } = useQuery<{ runs: Run[]; rows: Row[] }>({
    queryKey: ["shop-orders-camp-shirts"],
    queryFn: async () => {
      const res = await workspaceFetch(`/api/admin/shop-orders/camp-shirts`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.message || `HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 60_000,
  });
  const runs = data?.runs || [];
  const activeRun = runs.find((r) => r.key === run) || (run ? undefined : runs.find((r) => !r.campOver) || runs[0]);
  const runKey = run || activeRun?.key || "";

  const check = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/admin/print-orders/${activeRun!.orderId}/camp-shirts/sync`)).json(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["shop-orders-camp-shirts"] }),
  });

  const inRun = useMemo(() => (data?.rows || []).filter((r) => r.group === runKey), [data, runKey]);
  const sizes = useMemo(() => SIZE_ORDER(inRun).map((s) => ({ s, n: inRun.filter((r) => r.sizeLabel === s).length })), [inRun]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return inRun.filter((r) => (!size || r.sizeLabel === size) &&
      (!t || [r.child, r.parent, r.email, r.phone, r.camps].some((v) => v.toLowerCase().includes(t))));
  }, [inRun, size, q]);
  const chip = (a: boolean) => `h-9 px-3 rounded-full text-sm border whitespace-nowrap inline-flex items-center gap-1.5 ${a ? "bg-blue-600 text-white border-blue-600" : "border-white/15 text-white/70 hover:bg-white/5"}`;
  const heading = `${activeRun?.title || "Camp shirts"}${size ? ` — ${size}` : ""}`;

  if (isLoading) return <div className="text-sm text-white/50 mt-5">Loading camp shirts…</div>;
  if (error) return <div className="text-sm text-red-400 mt-5">Couldn't load camp shirts: {String((error as Error).message)}</div>;
  if (!runs.length) return <div className="rounded-2xl border border-white/10 p-8 text-center mt-5 text-white/60">No holiday camp asks for a shirt size yet.</div>;

  return (
    <div className="mt-4 space-y-3" data-testid="camp-shirts-list">
      {runs.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
          {runs.map((r) => (
            <button key={r.key} className={chip(r.key === runKey)} onClick={() => { setRun(r.key); setSize(""); }}>
              {r.title}<span className="text-xs opacity-70">{r.shirts}</span>{r.campOver && <span className="text-[10px] opacity-60">finished</span>}
            </button>
          ))}
        </div>
      )}
      {activeRun && (
        <SyncStamp syncedAt={activeRun.syncedAt} campOver={activeRun.campOver} onCheck={activeRun.orderId ? () => check.mutate() : undefined} checking={check.isPending} />
      )}
      {activeRun?.orderId && (
        <Link href={`/admin/print-orders/${activeRun.orderId}`} className="inline-flex items-center gap-1.5 text-sm text-blue-500 hover:underline">
          Open the print job {activeRun.orderNumber} to mark shirts done <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      )}

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
        <button className={chip(!size)} onClick={() => setSize("")}>All sizes <span className="text-xs opacity-70">{inRun.length}</span></button>
        {sizes.map(({ s, n }) => (
          <button key={s} className={chip(size === s)} onClick={() => setSize(s)}>{s} <span className="text-xs opacity-70">{n}</span></button>
        ))}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search child, parent, phone, email" className="premium-input pl-9" />
        </div>
        <div className="flex gap-2">
          <button className={chip(false)} disabled={!shown.length} onClick={() => exportXlsx(shown)} data-testid="export-xlsx"><FileSpreadsheet className="w-4 h-4" /> Excel</button>
          <button className={chip(false)} disabled={!shown.length} onClick={() => exportCsv(shown)} data-testid="export-csv"><Download className="w-4 h-4" /> CSV</button>
          <button className={chip(false)} disabled={!shown.length} onClick={() => exportPdf(shown, heading)} data-testid="export-pdf"><Printer className="w-4 h-4" /> PDF</button>
        </div>
      </div>
      <div className="text-xs text-white/50">Exports what is shown: {shown.length} of {inRun.length} children.</div>

      <div className="rounded-2xl border border-white/10 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-white/50 border-b border-white/10">
              <th className="px-3 py-2">Child</th><th className="px-3 py-2">Size</th><th className="px-3 py-2">Camp</th>
              <th className="px-3 py-2">Parent</th><th className="px-3 py-2">Contact</th><th className="px-3 py-2">Booked</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={`${r.group}-${r.childId}`} className="border-b border-white/5 align-top">
                <td className="px-3 py-2 text-white font-medium whitespace-nowrap">
                  <Link href={`/admin/people/child-${r.childId}`} className="hover:underline">{r.child}</Link>
                </td>
                <td className={`px-3 py-2 whitespace-nowrap ${r.size ? "text-white" : "text-amber-500"}`}>{r.sizeLabel}</td>
                <td className="px-3 py-2 text-white/70">{r.camps}</td>
                <td className="px-3 py-2 text-white/80 whitespace-nowrap">{r.parent || "—"}</td>
                <td className="px-3 py-2 text-white/60 text-xs">{r.phone}<div>{r.email}</div></td>
                <td className="px-3 py-2 text-white/60 whitespace-nowrap">{dmy(r.bookedAt)}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={6} className="px-3 py-8 text-center text-white/50">Nobody matches.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
