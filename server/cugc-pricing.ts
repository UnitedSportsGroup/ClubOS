// ─────────────────────────────────────────────────────────────────────────────
// CUGC term pricing — SERVER-AUTHORITATIVE.
// A faithful mirror of apps/cugc-website/src/lib/pricing.ts (the proration
// engine) plus the Term 3 program/option/price data from
// apps/cugc-website/src/site.ts. The enrol endpoint computes the price from
// THIS module — the client-sent price is always ignored.
// ─────────────────────────────────────────────────────────────────────────────

// 🔴 The term list moved to shared/cugc-terms.ts on 2026-09-20 when Term 4
// opened. There is no longer a single `CUGC_TERM` constant, because one
// constant cannot mean both "the term we are selling" and "the term this
// enrolment is for" — see the header of that file for what that cost.
export {
  CUGC_TERMS, termStatus, isSellable, sellableTerms, defaultTerm,
  termById, termByName, resolveTermForSale, termWindowLabel, nzTodayIso,
  type CugcTerm, type CugcTermStatus, type TermResolution,
} from "@shared/cugc-terms";
import { type CugcTerm, termById, defaultTerm, nzTodayIso } from "@shared/cugc-terms";

export type CugcOption = { label: string; price: number; times: string[] }; // full-term price in NZD
export type CugcProgram = {
  slug: string; title: string; ages: string; image: string; // image = path on cugc.co.nz
  annual?: boolean; inviteOnly?: boolean;
  options: CugcOption[];
};

// Mirrors apps/cugc-website/src/site.ts `programs` (slug, title, ages, options[].label/price/times).
// `times` is what the website offers for the term being SOLD; it is checked
// against `optionTimes()` in shared/cugc-classes.ts by `check:cugc-terms`, and
// the enrol endpoint accepts only a choice that runs in the term being bought.
//
// Term 4 2026 (club email, 22 Sep): GymPlay gains Mon/Tue/Thu/Fri and loses
// Saturday 10:30; GymBasics (now 5–7 only) gains Thursday; the Friday 8+ class
// becomes its own programme, GymSkills 8+. Prices unchanged ("Prices are the
// same as this term"). 🔴 Option LABELS are a contract with stored rows — the
// roll finds a child's classes by them — so none was reworded.
export const CUGC_PROGRAMS: CugcProgram[] = [
  // Term 1 2027 (Daniel, 14 Dec 2026): four age bands + Toddlers.
  //   GymFun 3–4 + GymPlay 5–6 — $179 all-access, any session Mon/Wed/Sat/Sun
  //   GymBasics 7–9 (Wed 5–6pm) + GymSkills 10–14+ (Fri 5–6pm) — $199
  //   Toddlers (Wed 10:30–11am) — $149
  // Slugs follow the NAMES, so gymplay/gymbasics/gymskills keep their
  // Term 3–4 rows (older age bands) and only the old options stop selling;
  // their keys stay in CUGC_OPTION_CLASSES for those terms' rolls.
  {
    slug: "toddlers", title: "Toddlers", ages: "Toddlers", image: "/img/program-1.jpg",
    options: [{ label: "Once a week", price: 149, times: ["Wednesday 10:30–11:00am"] }],
  },
  {
    slug: "gymfun", title: "GymFun", ages: "3–4 years", image: "/img/program-1.jpg",
    options: [{ label: "All access · unlimited sessions", price: 179, times: ["Any session · Monday, Wednesday, Saturday + Sunday"] }],
  },
  {
    slug: "gymplay", title: "GymPlay", ages: "5–6 years", image: "/img/program-2.jpg",
    options: [{ label: "All access · unlimited sessions", price: 179, times: ["Any session · Monday, Wednesday, Saturday + Sunday"] }],
  },
  {
    slug: "gymbasics", title: "GymBasics", ages: "7–9 years", image: "/img/program-2.jpg",
    options: [{ label: "Once a week", price: 199, times: ["Wednesday 5:00–6:00pm"] }],
  },
  {
    slug: "gymskills", title: "GymSkills", ages: "10–14+ years", image: "/img/club.jpg",
    options: [{ label: "Once a week", price: 199, times: ["Friday 5:00–6:00pm"] }],
  },
  {
    slug: "competitive",
    title: "Competitive Stream — Level 1",
    ages: "By invitation",
    image: "/img/program-3.jpg",
    annual: true,
    inviteOnly: true,
    options: [
      { label: "1× per week (2 hours)", price: 295, times: ["Thursday"] },
      { label: "2× per week (4.5 hours)", price: 565, times: ["Tuesday or Thursday, + Saturday"] },
    ],
  },
];

// ── Discount / test codes for the enrol flow ─────────────────────────────────
// Server-side only (never in the client bundle). Codes are normalised to
// uppercase before lookup. priceCentsOverride REPLACES the computed term price
// for the whole enrolment. Remove test codes once they've served their purpose.
export const CUGC_DISCOUNT_CODES: Record<string, { label: string; priceCentsOverride: number }> = {
  "CUGC-TEST-2741": { label: "Internal $1 end-to-end payment test", priceCentsOverride: 100 },
};

/** Whole days from `a` to `b`, both `YYYY-MM-DD`. Anchored at UTC midnight so
 *  the arithmetic is timezone-free — these are calendar dates, not instants. */
function daysBetween(aIso: string, bIso: string): number {
  return Math.round((Date.parse(`${bIso}T00:00:00Z`) - Date.parse(`${aIso}T00:00:00Z`)) / 86_400_000);
}

export type CugcPricing = {
  status: "upcoming" | "active" | "ended";
  fullPrice: number;
  price: number;
  weeksTotal: number;
  weeksLeft: number;
  discountPct: number;
  prorated: boolean;
};

/**
 * Compute today's price for a term-priced program. Identical logic to the
 * website's proratedTermPrice so the price the family saw matches the charge —
 * the two are kept honest by `npm run check:cugc-terms`, not by good intentions.
 *
 * 🔴 Every boundary is decided on the NZ CALENDAR DATE, compared as a string.
 * It used to compare a UTC instant against a locally-parsed midnight, which on
 * a Fly machine running UTC flips a term up to a day early or late — and a term
 * boundary being a day out is the difference between charging full price and
 * charging a tenth of it. `end` is INCLUSIVE: a class runs on the last day.
 */
export function proratedTermPrice(
  fullPrice: number,
  startIso: string,
  endIso: string,
  weeksTotal: number,
  now: Date = new Date(),
): CugcPricing {
  const today = nzTodayIso(now);
  const base = { fullPrice, weeksTotal, price: fullPrice, weeksLeft: weeksTotal, discountPct: 0, prorated: false };

  if (today < startIso) return { ...base, status: "upcoming" };
  // An ended term still reports its full price, but nothing can BUY it —
  // `isSellable()` refuses first. That ordering is the whole fix for the
  // 26 September hole; this number is for display only.
  if (today > endIso) return { ...base, status: "ended", price: fullPrice, weeksLeft: 0 };

  const weeksElapsed = Math.floor(daysBetween(startIso, today) / 7);
  const weeksLeft = Math.max(1, weeksTotal - weeksElapsed); // always at least 1 week's value
  const price = Math.round((fullPrice * weeksLeft) / weeksTotal);
  const discountPct = Math.round(((fullPrice - price) / fullPrice) * 100);

  return { status: "active", fullPrice, price, weeksTotal, weeksLeft, discountPct, prorated: price < fullPrice };
}

/**
 * Resolve a program + option from the enrol form and price it server-side.
 * Returns null if the program slug or option index is invalid.
 */
export function computeCugcEnrolPrice(
  programSlug: string,
  optionIndex: number,
  term: CugcTerm | string | null = null,
  now: Date = new Date(),
): { program: CugcProgram; option: CugcOption; pricing: CugcPricing; term: CugcTerm } | null {
  const program = CUGC_PROGRAMS.find((p) => p.slug === programSlug);
  if (!program) return null;
  if (!Number.isInteger(optionIndex)) return null;
  const option = program.options[optionIndex];
  if (!option) return null;

  // 🔴 Priced against the term's OWN dates, so Term 4's price is its full price
  // while Term 3 is running out its last fortnight. One shared constant could
  // only ever have priced one of them.
  const resolved = typeof term === "string" ? termById(term) : term;
  const forTerm = resolved ?? defaultTerm(nzTodayIso(now));
  if (!forTerm) return null;

  const pricing = proratedTermPrice(option.price, forTerm.start, forTerm.end, forTerm.weeks, now);
  return { program, option, pricing, term: forTerm };
}
