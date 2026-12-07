// Shop Orders → Analytics: how many orders, what they were worth, per store and per month.
// Built for Dima's monthly staff report (Daniel, 2026-12-07). Everything is counted from the same
// paid orders the Shop Orders list shows; an order is dated by the NZ day it was paid.
//   🔴 Cancelled and refunded orders sit beside the totals, never inside them.
//   🔴 Value incl. GST (what customers paid, delivery included) and excl. GST, both shown.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Download } from "lucide-react";
import { workspaceFetch } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type Row = { brand: string; month: string; status: string; orders: number; totalCents: number; gstCents: number; shippingCents: number; units: number };
type Data = { from: string; to: string; source: string; brands: { key: string; name: string }[]; rows: Row[] };

const OUT = new Set(["cancelled", "refunded"]);
const DONE = new Set(["shipped", "completed", "ready_for_pickup"]);
const money = (c: number) => `$${(c / 100).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthName = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString("en-NZ", { month: "long", year: "numeric", timeZone: "UTC" }); };

function nzToday() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland" }).format(new Date()); }
function shift(iso: string, months: number, day?: number) {
  const [y, m] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, day ?? 1));
  return d.toISOString().slice(0, 10);
}
function presets() {
  const t = nzToday(); const first = t.slice(0, 8) + "01";
  return [
    { key: "this-month", label: "This month", from: first, to: t },
    { key: "last-month", label: "Last month", from: shift(first, -1), to: shift(first, 0, 0) },
    { key: "this-year", label: "This year", from: t.slice(0, 4) + "-01-01", to: t },
    { key: "12m", label: "Last 12 months", from: shift(first, -11), to: t },
    { key: "all", label: "All time", from: "", to: "" },
  ];
}

type Sum = { orders: number; done: number; value: number; gst: number; units: number; out: number; outValue: number };
const empty = (): Sum => ({ orders: 0, done: 0, value: 0, gst: 0, units: 0, out: 0, outValue: 0 });
function add(s: Sum, r: Row) {
  if (OUT.has(r.status)) { s.out += r.orders; s.outValue += r.totalCents; return; }
  s.orders += r.orders; s.value += r.totalCents; s.gst += r.gstCents; s.units += r.units;
  if (DONE.has(r.status)) s.done += r.orders;
}

export default function ShopOrdersAnalytics() {
  const { toast } = useToast();
  const p0 = new URLSearchParams(window.location.search);
  const [preset, setPreset] = useState(p0.get("period") || "last-month");
  const [from, setFrom] = useState(p0.get("from") || "");
  const [to, setTo] = useState(p0.get("to") || "");
  const [source, setSource] = useState(p0.get("source") || "all");
  const ps = presets();
  const range = preset === "custom" ? { from, to } : ps.find((x) => x.key === preset) || ps[1];

  const setUrl = (next: Record<string, string>) => {
    const q = new URLSearchParams({ period: preset, source, ...(preset === "custom" ? { from, to } : {}), ...next });
    if (q.get("period") !== "custom") { q.delete("from"); q.delete("to"); }
    window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
  };

  const { data, isLoading, error } = useQuery<Data>({
    queryKey: ["shop-orders-analytics", range.from, range.to, source],
    queryFn: async () => {
      const q = new URLSearchParams({ source });
      if (range.from) q.set("from", range.from);
      if (range.to) q.set("to", range.to);
      const res = await workspaceFetch(`/api/admin/shop-orders/analytics?${q}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.message || `HTTP ${res.status}`);
      return res.json();
    },
  });

  const { total, byBrand, byMonth, months } = useMemo(() => {
    const total = empty(); const byBrand: Record<string, Sum> = {}; const byMonth: Record<string, Record<string, Sum>> = {};
    for (const r of data?.rows || []) {
      add(total, r);
      add((byBrand[r.brand] ||= empty()), r);
      const m = (byMonth[r.month] ||= {});
      add((m[r.brand] ||= empty()), r); add((m._all ||= empty()), r);
    }
    return { total, byBrand, byMonth, months: Object.keys(byMonth).sort().reverse() };
  }, [data]);
  const brands = (data?.brands || []).filter((b) => byBrand[b.key]);
  const nameOf = (k: string) => data?.brands.find((b) => b.key === k)?.name || k;
  const periodLabel = range.from || range.to
    ? `${range.from ? new Date(range.from + "T00:00").toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" }) : "the start"} – ${range.to ? new Date(range.to + "T00:00").toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" }) : "today"}`
    : "All time";
  const srcLabel = source === "online" ? " (online orders only)" : source === "pos" ? " (counter sales only)" : "";

  const reportText = () => [
    `Shop orders — ${periodLabel}${srcLabel}`,
    `Orders: ${total.orders} (${total.done} packed and sent or ready to collect)`,
    `Order value: ${money(total.value)} incl. GST · ${money(total.value - total.gst)} excl. GST`,
    `Items: ${total.units}`,
    ...brands.map((b) => { const s = byBrand[b.key]; return `· ${b.name}: ${s.orders} orders, ${money(s.value)} incl. GST`; }),
    total.out ? `Not counted: ${total.out} cancelled or refunded (${money(total.outValue)})` : "",
  ].filter(Boolean).join("\n");

  const exportCsv = () => {
    const head = ["Month", "Store", "Orders", "Done", "Items", "Value incl GST", "Value excl GST", "Cancelled/refunded"];
    const lines = [head.join(",")];
    for (const m of months) for (const [k, s] of Object.entries(byMonth[m])) {
      if (k === "_all") continue;
      lines.push([monthName(m), `"${nameOf(k)}"`, s.orders, s.done, s.units, (s.value / 100).toFixed(2), ((s.value - s.gst) / 100).toFixed(2), s.out].join(","));
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv" }));
    a.download = `shop-orders-analytics-${range.from || "all"}-${range.to || nzToday()}.csv`; a.click();
  };

  const chip = (a: boolean) => `h-9 px-3 rounded-full text-sm border whitespace-nowrap ${a ? "bg-blue-600 text-white border-blue-600" : "border-white/15 text-white/70 hover:bg-white/5"}`;
  const tiles = [
    { label: "Orders", value: String(total.orders), sub: `${total.done} packed & sent or ready` },
    { label: "Order value", value: money(total.value), sub: `${money(total.value - total.gst)} excl. GST` },
    { label: "Average order", value: total.orders ? money(Math.round(total.value / total.orders)) : "—", sub: "incl. GST" },
    { label: "Items", value: String(total.units), sub: total.out ? `${total.out} cancelled or refunded, not counted` : "nothing cancelled or refunded" },
  ];

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto pb-28 space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-white">Shop Orders · Analytics</h1>
        <p className="text-sm text-white/50 mt-1">Every paid order across the Christchurch United, South Island United, Mini Football and CIC shops, dated by the day it was paid. Handy for the monthly staff report.</p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
        {ps.map((x) => <button key={x.key} className={chip(preset === x.key)} onClick={() => { setPreset(x.key); setUrl({ period: x.key }); }}>{x.label}</button>)}
        <button className={chip(preset === "custom")} onClick={() => { setPreset("custom"); if (!from) { setFrom(range.from); setTo(range.to); } setUrl({ period: "custom", from: from || range.from, to: to || range.to }); }}>Pick dates</button>
      </div>
      {preset === "custom" && (
        <div className="flex flex-wrap items-center gap-2">
          <DatePickerInput value={from} onChange={(e) => { setFrom(e.target.value); setUrl({ from: e.target.value }); }} placeholder="From" className="w-44" />
          <span className="text-white/50 text-sm">to</span>
          <DatePickerInput value={to} onChange={(e) => { setTo(e.target.value); setUrl({ to: e.target.value }); }} placeholder="To" className="w-44" />
        </div>
      )}
      <div className="flex flex-wrap gap-2 items-center">
        {[["all", "All orders"], ["online", "Online orders"], ["pos", "Counter sales"]].map(([k, l]) => (
          <button key={k} className={chip(source === k)} onClick={() => { setSource(k); setUrl({ source: k }); }}>{l}</button>
        ))}
        <div className="flex-1" />
        <button className={chip(false) + " inline-flex items-center gap-1.5"} onClick={() => { navigator.clipboard.writeText(reportText()); toast({ title: "Copied for the staff report" }); }}><Copy className="w-4 h-4" /> Copy for staff report</button>
        <button className={chip(false) + " inline-flex items-center gap-1.5"} onClick={exportCsv}><Download className="w-4 h-4" /> CSV</button>
      </div>

      <div className="text-sm text-white/60">{periodLabel}{srcLabel}</div>
      {isLoading && <div className="text-sm text-white/50">Loading…</div>}
      {error && <div className="text-sm text-red-400">Couldn't load: {String((error as Error).message)}</div>}

      {data && (<>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-2xl border border-white/10 p-4">
              <div className="text-[11px] uppercase tracking-wider text-white/50">{t.label}</div>
              <div className="text-2xl font-semibold text-white mt-1">{t.value}</div>
              <div className="text-xs text-white/50 mt-1">{t.sub}</div>
            </div>
          ))}
        </div>

        <section className="rounded-2xl border border-white/10 overflow-x-auto">
          <div className="px-4 pt-4 pb-2 text-sm font-semibold text-white/80">By store</div>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase tracking-wider text-white/50 border-b border-white/10">
              <th className="px-4 py-2">Store</th><th className="px-4 py-2 text-right">Orders</th><th className="px-4 py-2 text-right">Done</th>
              <th className="px-4 py-2 text-right">Items</th><th className="px-4 py-2 text-right">Value incl. GST</th><th className="px-4 py-2 text-right">Excl. GST</th><th className="px-4 py-2 text-right">Share</th>
            </tr></thead>
            <tbody>
              {brands.map((b) => { const s = byBrand[b.key]; return (
                <tr key={b.key} className="border-b border-white/5">
                  <td className="px-4 py-2 text-white">{b.name}</td>
                  <td className="px-4 py-2 text-right text-white">{s.orders}</td>
                  <td className="px-4 py-2 text-right text-white/70">{s.done}</td>
                  <td className="px-4 py-2 text-right text-white/70">{s.units}</td>
                  <td className="px-4 py-2 text-right text-white">{money(s.value)}</td>
                  <td className="px-4 py-2 text-right text-white/70">{money(s.value - s.gst)}</td>
                  <td className="px-4 py-2 text-right text-white/50">{total.value ? Math.round((s.value / total.value) * 100) : 0}%</td>
                </tr>); })}
              {!brands.length && <tr><td colSpan={7} className="px-4 py-6 text-center text-white/50">No orders in this period.</td></tr>}
              {brands.length > 1 && (
                <tr className="font-semibold"><td className="px-4 py-2 text-white">Total</td><td className="px-4 py-2 text-right text-white">{total.orders}</td>
                  <td className="px-4 py-2 text-right text-white/80">{total.done}</td><td className="px-4 py-2 text-right text-white/80">{total.units}</td>
                  <td className="px-4 py-2 text-right text-white">{money(total.value)}</td><td className="px-4 py-2 text-right text-white/80">{money(total.value - total.gst)}</td><td /></tr>
              )}
            </tbody>
          </table>
        </section>

        {months.length > 0 && (
          <section className="rounded-2xl border border-white/10 overflow-x-auto">
            <div className="px-4 pt-4 pb-2 text-sm font-semibold text-white/80">By month</div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wider text-white/50 border-b border-white/10">
                <th className="px-4 py-2">Month</th>
                {brands.map((b) => <th key={b.key} className="px-4 py-2 text-right">{b.name}</th>)}
                <th className="px-4 py-2 text-right">All stores</th>
              </tr></thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m} className="border-b border-white/5 align-top">
                    <td className="px-4 py-2 text-white whitespace-nowrap">{monthName(m)}</td>
                    {brands.map((b) => { const s = byMonth[m][b.key]; return (
                      <td key={b.key} className="px-4 py-2 text-right whitespace-nowrap">
                        {s && s.orders ? <><div className="text-white">{money(s.value)}</div><div className="text-xs text-white/50">{s.orders} order{s.orders === 1 ? "" : "s"}</div></> : <span className="text-white/30">—</span>}
                      </td>); })}
                    <td className="px-4 py-2 text-right whitespace-nowrap"><div className="text-white font-semibold">{money(byMonth[m]._all.value)}</div><div className="text-xs text-white/50">{byMonth[m]._all.orders} orders</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        <p className="text-xs text-white/40">Value is what customers paid, delivery included. "Done" = packed and sent, collected, or waiting to be collected. Cancelled and refunded orders are not counted.</p>
      </>)}
    </div>
  );
}
