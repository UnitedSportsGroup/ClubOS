/**
 * CIC 2027 packages — what happens the moment a team presses Submit
 * (walkthrough with Legacy Sport, 2 Dec 2026, section 10).
 *
 * ONE description of a booking — `confirmation()` — feeds the confirmation
 * page, the team manager's email, the copy to info@cicyouth.com and the
 * handover to Legacy Sport, so the four can never disagree.
 *
 * 🔴 These emails go to an address typed into a public form. They are sent only
 * when the honeypot is clean, at most a few times per address per day, and no
 * text the visitor typed is ever turned into a link.
 */
import { sendEmail } from "./email";
import {
  AGE_GROUPS, PACKAGES, ADD_ONS, INSTALMENTS, BALANCE_DUE, LEGACY_PARTNER, TRAVEL, longDate,
  type Catalog, type QuoteInput,
} from "@shared/cic-packages-core";
import { describeTeam } from "./cic-packages-catalog";

export const PUBLIC_BASE = "https://join.cicyouth.com";
const FROM = "Christchurch International Cup <noreply@cicyouth.com>";
const STAFF_TO = "info@cicyouth.com";
export const BANK = { accountName: "Christchurch United Football Club Incorporated", accountNumber: "01-0635-0374823-00" };
export const REFUND_TERMS = "Your 10% deposit is non-refundable. Everything else you have paid is refunded if your team withdraws.";

const nzd = (cents: number) => "$" + (cents / 100).toLocaleString("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: string) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!));
const nzDay = (d: string | Date | null) => {
  if (!d) return null;
  const iso = typeof d === "string" ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10);
  return longDate(iso);
};
export const bookingRef = (id: number) => `CIC27-${String(id).padStart(4, "0")}`;

export type Confirmation = ReturnType<typeof confirmation>;

/** `rows` are cic_pkg_bookings rows (one team, or every team in a group). */
export function confirmation(rows: any[], cat: Catalog, opts: { dashboardUrl: string; groupToken?: string | null }) {
  const first = rows[0];
  const pkg = first.package_id as keyof typeof PACKAGES;
  const flights = rows.some((b) => b.flights_status === "requested");
  const legacyWaiting = pkg === "legacy" && flights;
  const travel = pkg !== "entry";
  const players = rows.reduce((s, b) => s + b.players, 0);
  const invoice = rows.reduce((s, b) => s + b.invoice_cents, 0);
  const deposit = rows.reduce((s, b) => s + b.deposit_cents, 0);
  const due = rows.map((b) => b.deposit_due_on).filter(Boolean).sort()[0] ?? null;
  const dueText = nzDay(due);
  const ref = bookingRef(first.id);
  const teams = rows.map((b) => {
    const input = b.input as QuoteInput;
    const age = AGE_GROUPS.find((a) => a.id === b.age_group);
    const d = describeTeam(input, cat);
    const exps = ADD_ONS.filter((a) => (input.addOns ?? []).includes(a.id)).map((a) => a.name);
    const included: string[] = [`Tournament entry (${b.age_group}, plays ${age?.dates ?? ""} 2027)`];
    if (travel) {
      included.push(`Accommodation: ${d.rooms.join(", ") || "to arrange"}, ${nzDay(input.checkin)} to ${nzDay(input.checkout)}`);
      included.push("Lunch at the ground every game day and dinner delivered every night (Victoria Foods)");
      if (d.vehicles.length) included.push(`Vehicles: ${d.vehicles.join(", ")}${d.insurance.length ? ` with ${d.insurance.join(", ")} cover` : ""}`);
      included.push("Team marquee in the tournament village, all 3 days");
    } else {
      if (input.entryLunch) included.push("Lunch at the ground every game day (Victoria Foods)");
      if (input.entryMarquee) included.push("Team marquee in the tournament village, all 3 days");
    }
    if (exps.length) included.push(`Experiences: ${exps.join(", ")}`);
    if (b.flights_status !== "none") included.push(`Flights arranged by ${LEGACY_PARTNER}${b.flights_status === "confirmed" ? " (confirmed)" : " (to come)"}`);
    return {
      ageGroup: b.age_group, dates: age?.dates ?? "", players: b.players, staff: b.staff,
      checkin: input.checkin, checkout: input.checkout, included,
      invoiceCents: b.invoice_cents, perPlayerCents: b.per_player_cents,
      teamUrl: `${PUBLIC_BASE}/cic-package/${b.token}`,
      parentsUrl: travel ? `${PUBLIC_BASE}/cic-parents/${b.parents_token}` : null,
    };
  });
  const bal = invoice - deposit;
  const steps: string[] = [];
  if (legacyWaiting) {
    steps.push(`${cat.legacy?.name ?? "Richard"} from ${LEGACY_PARTNER} contacts you about flights.`);
    steps.push("Once your flights are confirmed, pay your 10% deposit by the date we give you then.");
  } else {
    steps.push(`Pay your 10% deposit (${nzd(deposit)}) by ${dueText ?? "the date on your dashboard"} to secure your place.`);
    if (flights) steps.push(`${cat.legacy?.name ?? "Richard"} from ${LEGACY_PARTNER} will be in touch to arrange your flights.`);
  }
  if (travel) steps.push("Send the parent link to your families, so travelling parents can book.");
  steps.push(`Pay the balance by ${BALANCE_DUE}. You can pay it in instalments (${INSTALMENTS.join(", ")}).`);
  steps.push("Player registration forms come in February or March.");
  void bal;
  return {
    ref,
    headline: "Congratulations, your place is confirmed.",
    clubName: first.club_name, managerName: first.manager_name, managerEmail: first.manager_email, managerPhone: first.manager_phone,
    packageId: pkg, packageName: PACKAGES[pkg]?.name ?? pkg,
    travel: TRAVEL.find((t) => t.id === first.travel)?.label ?? null,
    teams, players,
    totalCents: invoice, perPlayerCents: players ? Math.round(invoice / players) : 0,
    depositCents: deposit, depositDue: dueText, depositWaitsOnFlights: legacyWaiting,
    balanceCents: invoice - deposit, balanceDue: BALANCE_DUE, instalments: INSTALMENTS,
    canPayByCard: !legacyWaiting,
    bank: { ...BANK, reference: ref },
    refundTerms: REFUND_TERMS,
    nextSteps: steps,
    flightsRequested: flights,
    legacyContact: flights ? cat.legacy : null,
    dashboardUrl: opts.dashboardUrl,
  };
}

function emailHtml(c: Confirmation, intro: string) {
  const li = (xs: string[]) => xs.map((x) => `<li>${esc(x)}</li>`).join("");
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#141511;max-width:620px">
    <p>Kia ora ${esc(c.managerName.split(" ")[0])},</p>
    <p style="font-size:20px;font-weight:bold;margin:12px 0">${esc(c.headline)}</p>
    <p>${intro}</p>
    <p><b>Your dashboard</b> (keep this link: payments, your teams and the parent link):<br><a href="${c.dashboardUrl}">${c.dashboardUrl}</a></p>
    ${c.teams.map((t) => `<h3 style="margin:18px 0 4px">${esc(t.ageGroup)} · ${esc(c.packageName)} · plays ${esc(t.dates)} 2027</h3><ul>${li(t.included)}</ul>`).join("")}
    <table style="border-collapse:collapse;margin:14px 0">
      <tr><td style="padding:3px 16px 3px 0">Total</td><td><b>${nzd(c.totalCents)}</b></td></tr>
      <tr><td style="padding:3px 16px 3px 0">Per player</td><td><b>${nzd(c.perPlayerCents)}</b> (${c.players} players: what your club collects from each)</td></tr>
      <tr><td style="padding:3px 16px 3px 0">10% deposit</td><td>${nzd(c.depositCents)} · ${c.depositWaitsOnFlights ? "due once your flights are confirmed" : `due by ${esc(c.depositDue ?? "")}`}</td></tr>
      <tr><td style="padding:3px 16px 3px 0">Balance</td><td>${nzd(c.balanceCents)} · by ${esc(c.balanceDue)} (instalments allowed)</td></tr>
    </table>
    <p><b>How to pay</b><br>${c.canPayByCard ? "By card on your dashboard, or by bank transfer:" : "Once your flights are confirmed, pay by card on your dashboard or by bank transfer:"}<br>
      ${esc(c.bank.accountName)}<br>Account ${esc(c.bank.accountNumber)}<br>Reference ${esc(c.bank.reference)}</p>
    <p><b>Refunds</b><br>${esc(c.refundTerms)}</p>
    <p><b>What happens next</b></p><ol>${li(c.nextSteps)}</ol>
    ${c.legacyContact ? `<p><b>Flights</b><br>${esc(c.legacyContact.name)} from ${esc(c.legacyContact.company)} will be in touch to arrange your flights.<br>${esc(c.legacyContact.email)} · ${esc(c.legacyContact.phone)}</p>` : ""}
    ${c.teams.some((t) => t.parentsUrl) ? `<p><b>Send this link to all your players' parents</b><br>${c.teams.filter((t) => t.parentsUrl).map((t) => `${esc(t.ageGroup)}: <a href="${t.parentsUrl}">${t.parentsUrl}</a>`).join("<br>")}<br>Parents who are travelling can join your package (accommodation, meals, experiences) and pay for their own people.</p>` : ""}
    <p>Questions? Just reply to this email.</p>
    <p>Christchurch International Cup<br>Booking reference ${esc(c.ref)}</p></div>`;
}

/** The three emails, sent the moment a team submits. Best effort: a failed email never undoes a booking. */
export async function sendSubmitEmails(c: Confirmation, opts: { test: boolean }) {
  const teams = c.teams.map((t) => t.ageGroup).join(" + ");
  const subject = `Your place is confirmed: CIC 2027 ${teams} (${c.packageName})`;
  const html = emailHtml(c, `Thanks for booking ${esc(c.clubName)} into the Christchurch International Cup 2027. Here's everything you've booked and what to do next.`);
  await sendEmail({ to: c.managerEmail, from: FROM, replyTo: STAFF_TO, subject, html })
    .catch((e: any) => console.error("[cic-packages] manager email:", e?.message || e));
  await sendEmail({ to: opts.test ? "delivered+cic-staff@resend.dev" : STAFF_TO, from: FROM, replyTo: c.managerEmail, subject: `Copy: ${c.clubName} ${teams} (${c.packageName}) · ${nzd(c.totalCents)}`, html })
    .catch((e: any) => console.error("[cic-packages] staff copy:", e?.message || e));
  if (c.flightsRequested && c.legacyContact?.email) {
    await sendLegacyHandover(c, opts).catch((e: any) => console.error("[cic-packages] legacy handover:", e?.message || e));
  }
}

async function sendLegacyHandover(c: Confirmation, opts: { test: boolean }) {
  const lc = c.legacyContact!;
  const rows = c.teams.map((t) => `<tr><td style="padding:3px 12px 3px 0"><b>${esc(t.ageGroup)}</b></td><td>${t.players} players, ${t.staff} staff · plays ${esc(t.dates)} · stay ${esc(nzDay(t.checkin) ?? "")} to ${esc(nzDay(t.checkout) ?? "")}</td></tr>
    <tr><td></td><td style="padding-bottom:8px"><ul style="margin:4px 0">${t.included.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></td></tr>`).join("");
  await sendEmail({
    to: opts.test ? "delivered+cic-legacy@resend.dev" : lc.email, from: FROM, replyTo: STAFF_TO,
    subject: `CIC 2027 flights: ${c.clubName} ${c.teams.map((t) => t.ageGroup).join(" + ")} (${c.packageName})`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#141511;max-width:640px">
      <p>Hi ${esc(lc.name.split(" ")[0])},</p>
      <p>A team has just booked through the CIC 2027 portal and would like ${esc(lc.company)} to organise their flights.</p>
      <p><b>${esc(c.clubName)}</b> · ${esc(c.packageName)} package · booking ${esc(c.ref)}<br>
        Team manager: ${esc(c.managerName)} · ${esc(c.managerEmail)} · ${esc(c.managerPhone)}<br>
        Travelling: ${esc(c.travel ?? "Flying")}</p>
      <table style="border-collapse:collapse">${rows}</table>
      <p>Their CIC invoice so far is ${nzd(c.totalCents)} (no flights in it). ${c.depositWaitsOnFlights ? "Their deposit waits until their flights are confirmed: once you have a price, let us know and we set the deposit date." : "They pay their CIC deposit as normal."}</p>
      <p>Their rooms and vehicles are already held for them.</p>
      <p>Christchurch International Cup · info@cicyouth.com</p></div>`,
  });
}
