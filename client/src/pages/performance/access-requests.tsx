import { useState } from "react";
import { FormError, Pick, Panel, Pill, TableWrap, control, niceDay, send, td, th, usePerfQuery, useSaver } from "./ui";

// Players who asked for a check-in login on join.southislandunited.com/athlete.
// Approving puts them on the current SIU squad, makes the login and emails the link.
const ROLE_WORD: Record<string, string> = { coach: "Coach", physio: "Physio", performance: "Performance" };
interface Req { kind: "player" | "staff"; staffRole: string | null; id: number; name: string; email: string; phone: string | null; status: "pending" | "approved" | "declined"; held: boolean; createdAt: string; decidedAt: string | null; decidedBy: string | null }

export function AccessRequestsPanel({ demo }: { demo?: boolean }) {
  const q = usePerfQuery<{ requests: Req[] }>("access-requests", "/access-requests", !demo);
  const save = useSaver();
  const [roles, setRoles] = useState<Record<number, string>>({});
  const rows = q.data?.requests ?? [];
  const pending = rows.filter((r) => r.status === "pending");
  const recent = rows.filter((r) => r.status !== "pending").slice(0, 10);
  if (demo || q.isLoading || (!pending.length && !recent.length)) return null;
  const act = (r: Req, what: "approve" | "decline") => save.run(async () => {
    const res = await send("POST", `/access-requests/${r.id}/${what}`, r.kind === "staff" ? { staffRole: roles[r.id] ?? r.staffRole ?? "performance" } : {});
    if (what === "decline") return `${r.name}: declined.`;
    if (r.kind === "staff") return `${r.name} has a staff login and can sign in now with the password they chose. They'll be told when a player reports something.`;
    return res.needsNothing ? `${r.name} is on the squad and can sign in now with the password they chose.`
      : res.emailed ? `${r.name} is on the squad and has been emailed a link to set a password.` : `${r.name} is on the squad. They can use "Forgot your password? Email me a link" to set one.`;
  });
  return (
    <Panel title={`Access requests${pending.length ? ` (${pending.length} waiting)` : ""}`}
      note="People who asked for a login on the check-in page. Approving a player adds them to the current SIU squad; approving staff gives them the squad view and report alerts. Either way they sign in straight away with the password they chose. Only approve people you know.">
      {pending.length === 0 ? <p className="text-sm text-muted-foreground">No one is waiting.</p> : (
        <TableWrap>
          <table className="w-full" data-testid="perf-access-requests">
            <thead><tr>{["Name", "Asking as", "Email", "Mobile", "Asked", ""].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {pending.map((r) => (
                <tr key={r.id}>
                  <td className={td}><div className="font-medium">{r.name}</div>{r.held && <Pill tone="amber">Looks automated</Pill>}</td>
                  <td className={td}>{r.kind === "staff"
                    ? <Pick value={roles[r.id] ?? r.staffRole ?? "performance"} onChange={(v) => setRoles((m) => ({ ...m, [r.id]: v }))}
                        options={Object.entries(ROLE_WORD).map(([value, l]) => ({ value, label: `${l} (staff)` }))} className="w-44" />
                    : <Pill tone="green">Player</Pill>}</td>
                  <td className={td}><span className="break-all">{r.email}</span></td>
                  <td className={td}>{r.phone ?? <span className="text-xs text-muted-foreground">—</span>}</td>
                  <td className={td}><span className="text-xs text-muted-foreground">{niceDay(String(r.createdAt).slice(0, 10), true)}</span></td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={save.busy} onClick={() => act(r, "approve")} data-testid="perf-access-approve"
                        className={`${control} px-3 rounded-md bg-primary text-primary-foreground text-sm disabled:opacity-50`}>Approve</button>
                      <button type="button" disabled={save.busy} onClick={() => act(r, "decline")}
                        className={`${control} px-3 rounded-md border border-border text-sm disabled:opacity-50`}>Decline</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {save.done && <p className="mt-3 text-sm text-green-700" role="status">{save.done}</p>}
      <FormError error={save.error} />
      {recent.length > 0 && (
        <div className="mt-4">
          <div className="text-xs text-muted-foreground mb-1">Last 30 days</div>
          <ul className="text-sm divide-y divide-border/60">
            {recent.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>{r.name} <span className="text-xs text-muted-foreground">{r.email}</span></span>
                <span className="text-xs text-muted-foreground">{r.kind === "staff" ? "Staff · " : ""}{r.status === "approved" ? "Approved" : "Declined"}{r.decidedBy ? ` by ${r.decidedBy}` : ""}{r.decidedAt ? ` · ${niceDay(String(r.decidedAt).slice(0, 10), true)}` : ""}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
