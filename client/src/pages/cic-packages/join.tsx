// A player joins their team's CIC 2027 package: join.cicyouth.com/cic-join/<token>.
// One link for the whole squad. A family whose player the manager already
// listed picks the name; anyone else takes a free place. Registering gives each
// player their OWN page (cic-player/<token>), where the steps carry on: proof
// of birth, the add-ons, then paying their share.
import { useState } from "react";
import { useRoute } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { DobInput } from "@/components/ui/dob-input";
import { Button, Card, Field, Loading, NotFoundPage, Notice, TeampayShell, inputStyle } from "../teampay/shell";
import { API, api, brand, money } from "./common";

export type Details = { firstName: string; lastName: string; dateOfBirth: string; guardianName: string; guardianEmail: string; guardianPhone: string; medical: string };
export const emptyDetails: Details = { firstName: "", lastName: "", dateOfBirth: "", guardianName: "", guardianEmail: "", guardianPhone: "", medical: "" };

/** The player's details. Used on the squad link and on a listed player's own link. */
export function DetailsForm({ initial, submitLabel, onSubmit }: { initial?: Partial<Details>; submitLabel: string; onSubmit: (f: Details) => Promise<void> }) {
  const [f, setF] = useState<Details>({ ...emptyDetails, ...initial });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof Details) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const ready = f.firstName.trim() && f.lastName.trim() && f.dateOfBirth && f.guardianName.trim() && /.+@.+\..+/.test(f.guardianEmail) && f.guardianPhone.trim().length >= 6;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true); setErr(null);
    try { await onSubmit(f); } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  const inp = inputStyle(brand);
  return (
    <form onSubmit={submit}>
      <Card brand={brand} className="space-y-4 p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field brand={brand} label="Player's first name"><input style={inp} value={f.firstName} onChange={set("firstName")} autoComplete="off" required /></Field>
          <Field brand={brand} label="Player's last name"><input style={inp} value={f.lastName} onChange={set("lastName")} autoComplete="off" required /></Field>
        </div>
        <Field brand={brand} label="Player's date of birth" hint="As it reads on their birth certificate or passport.">
          <DobInput value={f.dateOfBirth} onChange={set("dateOfBirth")} tone="light" unstyled inputStyle={inp} labelStyle={{ color: brand.mute, fontSize: 12 }} />
        </Field>
        <Field brand={brand} label="Parent or guardian"><input style={inp} value={f.guardianName} onChange={set("guardianName")} autoComplete="name" required /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field brand={brand} label="Their email"><input style={inp} type="email" inputMode="email" value={f.guardianEmail} onChange={set("guardianEmail")} autoComplete="email" required /></Field>
          <Field brand={brand} label="Their mobile"><input style={inp} type="tel" inputMode="tel" value={f.guardianPhone} onChange={set("guardianPhone")} autoComplete="tel" required /></Field>
        </div>
        <Field brand={brand} label="Allergies or medical notes" hint="Optional. Shared only with the team manager and tournament staff.">
          <textarea style={{ ...inp, minHeight: 88 }} value={f.medical} onChange={set("medical")} />
        </Field>
        {err && <Notice brand={brand} tone="error">{err}</Notice>}
        <Button brand={brand} type="submit" className="w-full" disabled={!ready || busy}>
          {busy && <Loader2 size={16} className="mr-2 animate-spin" />} {submitLabel}
        </Button>
        <p className="text-center text-[12px]" style={{ color: brand.mute }}>Next: proof of birth, then your add-ons.</p>
      </Card>
    </form>
  );
}

export default function CicPackageJoinPage() {
  const [, params] = useRoute("/cic-join/:token");
  const token = params?.token || "";
  const { data, isLoading, error } = useQuery<any>({
    queryKey: ["cic-pkg-join", token], queryFn: () => api(`${API}/join/${token}`), retry: false,
  });
  // undefined = not asked yet · null = "not on the list" · number = a listed player
  const [claim, setClaim] = useState<number | null | undefined>(undefined);

  if (isLoading) return <TeampayShell brand={brand}><Loading brand={brand} /></TeampayShell>;
  if ((error as any)?.notFound || !data) return <NotFoundPage brand={brand} />;
  const j = data;
  const listed = j.listed as { id: number; label: string }[];
  const asking = listed.length > 0 && claim === undefined;
  const picked = listed.find((l) => l.id === claim);
  const noRoom = j.spotsLeft === 0 && (listed.length === 0 || claim === null);

  const submit = async (f: any) => {
    const r = await api(`${API}/join/${token}`, { method: "POST", body: JSON.stringify({ ...f, claimId: typeof claim === "number" ? claim : undefined }) });
    window.location.href = r.url;
  };

  return (
    <TeampayShell brand={brand} eyebrow={`CIC 2027 · ${j.ageGroup} · ${j.dates}`} title={`Join ${j.teamName || j.clubName}`}>
      <div className="space-y-5">
        <Card brand={brand} className="p-5 text-[14px] leading-relaxed" style={{ color: brand.mute }}>
          Your team is booked for the Christchurch International Cup ({j.packageName}). It takes about three minutes: your player's details, a photo of their birth certificate or passport, then your share
          {j.playerShareCents > 0 ? ` (${money(j.playerShareCents)})` : ""} and any add-ons.
        </Card>

        {asking && (
          <Card brand={brand} className="p-5 sm:p-6">
            <div className="text-[18px] font-semibold">Who are you registering?</div>
            <p className="mt-1 text-[13px]" style={{ color: brand.mute }}>Your team manager has listed these players.</p>
            <div className="mt-4 space-y-2">
              {listed.map((l) => (
                <button key={l.id} type="button" onClick={() => setClaim(l.id)} data-testid="claim-player"
                  className="flex w-full items-center rounded-xl px-4 text-left text-[15px] font-semibold" style={{ minHeight: 52, border: `1px solid ${brand.line}` }}>{l.label}</button>
              ))}
              <button type="button" onClick={() => setClaim(null)}
                className="flex w-full items-center rounded-xl px-4 text-left text-[14px]" style={{ minHeight: 52, border: `1px dashed ${brand.line}`, color: brand.mute }}>My player isn't on this list</button>
            </div>
          </Card>
        )}

        {!asking && noRoom && (
          <Notice brand={brand} tone="warn">Every place in this squad is taken. Ask your team manager.</Notice>
        )}
        {!asking && !noRoom && (
          <>
            {listed.length > 0 && (
              <button type="button" className="inline-flex min-h-[44px] items-center text-[13px] underline" style={{ color: brand.mute }} onClick={() => setClaim(undefined)}>
                ← {picked ? `Not ${picked.label}?` : "Back to the list"}
              </button>
            )}
            <DetailsForm key={String(claim)} submitLabel="Register and continue" onSubmit={submit}
              initial={picked ? { firstName: picked.label.split(" ")[0] } : undefined} />
          </>
        )}
      </div>
    </TeampayShell>
  );
}
