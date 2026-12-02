// Southern Front — the supporters' group's free membership list.
//
// Sign-ups arrive from southernfront.co.nz into the group's OWN database; this
// page reads that list live and never copies it. v1 is the Members view only;
// the sub-section lives in the URL (?view=) so email sends and events can be
// added later without moving anything.
//
// Four distinct states for every number: loading, error, not connected, real.
// A zero is only ever shown when the list really holds zero.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Users, Download, Mail, Phone, ExternalLink, AlertTriangle, PlugZap } from "lucide-react";
import { workspaceFetch } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectInput } from "@/components/ui/select-input";

interface Member {
  id: string;
  created_at: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  region: string | null;
  status: string;
  hold_reason: string | null;
  source: string | null;
  unsubscribed_at: string | null;
}
type Payload =
  | { configured: false }
  | {
      configured: true;
      members: Member[];
      counts: { total: number; ok: number; held: number; unsubscribed: number; last7Days: number };
    };

const ENDPOINT = "/api/admin/southern-front/members";

async function fetchMembers(): Promise<Payload> {
  const res = await workspaceFetch(ENDPOINT);
  if (!res.ok) {
    let msg = `Could not load the list (${res.status}).`;
    try {
      const j = await res.json();
      if (j?.message) msg = String(j.message);
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric", timeZone: "Pacific/Auckland" });
  } catch {
    return iso;
  }
}

function statusOf(m: Member): "unsubscribed" | "held" | "member" {
  if (m.unsubscribed_at) return "unsubscribed";
  if (m.status === "held") return "held";
  return "member";
}

function StatusBadge({ m }: { m: Member }) {
  const s = statusOf(m);
  if (s === "unsubscribed") return <Badge variant="secondary">Unsubscribed</Badge>;
  if (s === "held") {
    return (
      <span className="inline-flex flex-col items-start gap-0.5">
        <Badge variant="outline" className="border-amber-300 text-amber-700">Held</Badge>
        {m.hold_reason && <span className="text-xs text-muted-foreground">{m.hold_reason}</span>}
      </span>
    );
  }
  return <Badge variant="outline" className="border-emerald-300 text-emerald-700">Member</Badge>;
}

function Tile({ label, value, state }: { label: string; value?: number; state: "loading" | "error" | "off" | "ok" }) {
  return (
    <div className="rounded-xl border bg-card p-4" data-testid={`tile-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="mt-1 text-2xl font-semibold">
        {state === "loading" ? <Skeleton className="h-8 w-16" /> : state === "ok" ? (value ?? 0).toLocaleString("en-NZ") : <span className="text-muted-foreground">—</span>}
      </div>
    </div>
  );
}

export default function SouthernFront() {
  // Hooks all live above every early return.
  const view = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("view") || "members" : "members";
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery<Payload>({ queryKey: [ENDPOINT], queryFn: fetchMembers });

  const members = data && data.configured ? data.members : [];
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (statusFilter !== "all" && statusOf(m) !== statusFilter) return false;
      if (!q) return true;
      return `${m.first_name} ${m.last_name}`.toLowerCase().includes(q) || m.email.toLowerCase().includes(q) || (m.phone || "").replace(/\s+/g, "").includes(q.replace(/\s+/g, ""));
    });
  }, [members, search, statusFilter]);

  async function downloadCsv() {
    setDownloading(true);
    setDownloadError(null);
    try {
      const res = await workspaceFetch(`${ENDPOINT}.csv`);
      if (!res.ok) throw new Error(`The download failed (${res.status}).`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "southern-front-members.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setDownloadError(e?.message || "The download failed.");
    } finally {
      setDownloading(false);
    }
  }

  const notConnected = !!data && data.configured === false;
  const tileState: "loading" | "error" | "off" | "ok" = isLoading ? "loading" : error ? "error" : notConnected ? "off" : "ok";
  const counts = data && data.configured ? data.counts : undefined;

  return (
    <div className="p-4 md:p-6 space-y-6" data-testid="page-southern-front">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <Users className="h-6 w-6" />
          Southern Front
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The supporters' group's free membership list, from southernfront.co.nz.
        </p>
        <p className="mt-1 text-sm flex flex-wrap gap-x-4 gap-y-1">
          <a href="https://southernfront.co.nz" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            southernfront.co.nz <ExternalLink className="h-3 w-3" />
          </a>
          <a href="https://southernfront.co.nz/podcast" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            Podcast page <ExternalLink className="h-3 w-3" />
          </a>
        </p>
      </div>

      {view === "members" && (
        <section className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Members" value={counts?.total} state={tileState} />
            <Tile label="Joined in the last 7 days" value={counts?.last7Days} state={tileState} />
            <Tile label="Held for a look" value={counts?.held} state={tileState} />
            <Tile label="Unsubscribed" value={counts?.unsubscribed} state={tileState} />
          </div>

          {error ? (
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" data-testid="state-error">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium">The list could not be loaded.</p>
                <p>{(error as Error).message} This is not an empty list; try again shortly.</p>
              </div>
            </div>
          ) : notConnected ? (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" data-testid="state-not-configured">
              <PlugZap className="mt-0.5 h-4 w-4 shrink-0" />
              <p>Not connected yet: the Southern Front keys are not set on the server.</p>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2 md:flex-row md:items-center">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, email or mobile"
                  className="md:max-w-xs"
                  data-testid="input-search"
                />
                <div className="md:w-48">
                  <SelectInput value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} data-testid="select-status">
                    <option value="all">All statuses</option>
                    <option value="member">Members</option>
                    <option value="held">Held</option>
                    <option value="unsubscribed">Unsubscribed</option>
                  </SelectInput>
                </div>
                <div className="md:ml-auto">
                  <Button variant="outline" onClick={downloadCsv} disabled={downloading || isLoading} data-testid="button-download-csv">
                    <Download className="mr-2 h-4 w-4" />
                    {downloading ? "Preparing…" : "Download CSV"}
                  </Button>
                </div>
              </div>
              {downloadError && <p className="text-sm text-red-700">{downloadError}</p>}

              {isLoading ? (
                <div className="space-y-2">
                  {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
                </div>
              ) : members.length === 0 ? (
                <div className="rounded-xl border py-14 text-center text-sm text-muted-foreground">No one has joined yet.</div>
              ) : shown.length === 0 ? (
                <div className="rounded-xl border py-14 text-center text-sm text-muted-foreground">No one matches that search.</div>
              ) : (
                <>
                  {/* Phone: cards. */}
                  <ul className="space-y-2 md:hidden" data-testid="list-members-mobile">
                    {shown.map((m) => (
                      <li key={m.id} className="rounded-xl border bg-card p-3">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-medium break-words">{m.first_name} {m.last_name}</p>
                          <StatusBadge m={m} />
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">Joined {fmtDate(m.created_at)} · {m.region || "—"}</p>
                        <p className="mt-2 flex items-center gap-1 text-sm break-all"><Mail className="h-3.5 w-3.5 shrink-0" /><a href={`mailto:${m.email}`} className="text-primary hover:underline">{m.email}</a></p>
                        <p className="mt-1 flex items-center gap-1 text-sm">
                          <Phone className="h-3.5 w-3.5 shrink-0" />
                          {m.phone ? <a href={`tel:${m.phone.replace(/\s+/g, "")}`} className="text-primary hover:underline">{m.phone}</a> : "—"}
                        </p>
                      </li>
                    ))}
                  </ul>
                  {/* Desktop: table. */}
                  <div className="hidden md:block overflow-x-auto rounded-xl border" data-testid="table-members">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Joined</th>
                          <th className="px-3 py-2 font-medium">Name</th>
                          <th className="px-3 py-2 font-medium">Email</th>
                          <th className="px-3 py-2 font-medium">Mobile</th>
                          <th className="px-3 py-2 font-medium">Based</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {shown.map((m) => (
                          <tr key={m.id}>
                            <td className="px-3 py-2 whitespace-nowrap">{fmtDate(m.created_at)}</td>
                            <td className="px-3 py-2">{m.first_name} {m.last_name}</td>
                            <td className="px-3 py-2"><a href={`mailto:${m.email}`} className="text-primary hover:underline">{m.email}</a></td>
                            <td className="px-3 py-2 whitespace-nowrap">{m.phone ? <a href={`tel:${m.phone.replace(/\s+/g, "")}`} className="text-primary hover:underline">{m.phone}</a> : "—"}</td>
                            <td className="px-3 py-2">{m.region || "—"}</td>
                            <td className="px-3 py-2"><StatusBadge m={m} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-muted-foreground">Showing {shown.length.toLocaleString("en-NZ")} of {members.length.toLocaleString("en-NZ")}</p>
                </>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
