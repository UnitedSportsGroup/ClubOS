// CIC 2027 packages — THE pricing engine.
//
// 🔴 This file is BYTE-IDENTICAL in two apps:
//   apps/cicyouth-website/src/packages-core.ts   (the page shows the price)
//   apps/clubos/shared/cic-packages-core.ts      (ClubOS charges the price)
// so what a club sees is what it is charged. Edit the website copy, then run
//   cp apps/cicyouth-website/src/packages-core.ts apps/clubos/shared/cic-packages-core.ts
// and `node apps/cicyouth-website/scripts/check-core.cjs` proves they match.
// No imports, on purpose: both apps must be able to read it.
//
// Sources: CIC meeting 22 Oct 2026 (Daniel, Isaac, Ryan); booking rules from Ryan
// Edwards 5 Nov 2026; the portal walkthrough with Legacy Sport, 2 Dec 2026
// (Ryan, Isaac, Richard Gorrett): no breakfast, check-in/check-out dates per age
// group, rooms and vehicles from partner allotments, vehicle insurance, dinner
// delivery split between teams, no flight prices, no service fee, margins as a
// back-end setting.
//
// Rooms, vehicles, insurance, the delivery fee and the margins are NOT in this
// file: they are a CATALOG kept in ClubOS (CIC → Packages) and passed in, so
// staff change a rate or an allotment without a deploy.
//
// basis:
//   "2026"    — the 2026 fee as invoiced in Xero (GST incl.), until 2027 is set
//   "quoted"  — a partner gave us this figure
//   "meeting" — agreed in the room
//   "est"     — placeholder until the partner quotes; shown as "est."
//   "checked" — a real public price we checked
// A null price means "to come": shown, never chosen, never added to a total.

export type Basis = "2026" | "quoted" | "meeting" | "est" | "checked";
export type Money = { amount: number | null; basis: Basis; note?: string };

export type Origin = "chch" | "south" | "north" | "overseas";
export type PackageId = "entry" | "base" | "legacy";
export type Travel = "fly" | "ferry" | "drive";

export const ORIGINS: { id: Origin; label: string; hint: string }[] = [
  { id: "chch", label: "Christchurch", hint: "You're local: entry plus anything you'd like to add" },
  { id: "south", label: "South Island", hint: "Driving up from elsewhere in the South Island" },
  { id: "north", label: "North Island", hint: "Flying or taking the ferry down" },
  { id: "overseas", label: "Overseas", hint: "Australia, the Pacific and further" },
];

export const TRAVEL: { id: Travel; label: string }[] = [
  { id: "fly", label: "Flying" }, { id: "ferry", label: "Ferry" }, { id: "drive", label: "Driving" },
];

// Which packages each origin can pick. Christchurch clubs get entry + add-ons.
export const PACKAGES_FOR: Record<Origin, PackageId[]> = {
  chch: ["entry"],
  south: ["entry", "base", "legacy"],
  north: ["entry", "base", "legacy"],
  overseas: ["entry", "base", "legacy"],
};
// The one we lead with (never forced).
export const RECOMMENDED: Record<Origin, PackageId> = {
  chch: "entry", south: "base", north: "base", overseas: "legacy",
};

export const LEGACY_PARTNER = "Legacy Sport";

export const PACKAGES: Record<PackageId, {
  name: string; promise: string; summary: string; includes: string[]; notIncluded?: string[];
}> = {
  entry: {
    name: "Entry",
    promise: "Do it yourself",
    summary: "Just the football. You sort your own travel and stay, and can add lunch, a marquee or experiences.",
    includes: [
      "Tournament entry: 6 games over 3 days",
      "Professional referees on every game",
      "Medals, trophies and individual awards",
      "Every game streamed on watch.cicyouth.com",
    ],
    notIncluded: ["Accommodation", "Vehicles", "Flights or ferry"],
  },
  base: {
    name: "Base",
    promise: "Done with you",
    summary: "Entry plus everything a travelling team needs, from our partners at rates only available through this portal.",
    includes: [
      "Tournament entry: 6 games over 3 days, referees, medals and streaming",
      "Partner accommodation for the nights you choose (breakfast with your stay)",
      "Lunch at the ground every game day (Victoria Foods)",
      "Dinner delivered to your accommodation every night (Victoria Foods)",
      "Team marquee in the tournament village, all 3 days (included, compulsory)",
      "Vans or cars from our partners, if you want them",
      "Christchurch experiences you choose",
      "Flights organised by Legacy Sport if you'd like (priced separately)",
    ],
  },
  legacy: {
    name: "Legacy",
    promise: "Done for you",
    summary: "The whole trip run by our travel partner Legacy Sport, flights included, with one person looking after your team from arrival to departure.",
    includes: [
      "Tournament entry: 6 games over 3 days, referees, medals and streaming",
      "Flights booked for you by Legacy Sport at the best group rate",
      "Partner accommodation for the nights you choose (breakfast with your stay)",
      "Lunch at the ground every game day (Victoria Foods)",
      "Dinner delivered to your accommodation every night (Victoria Foods)",
      "Team marquee in the tournament village, all 3 days (included, compulsory)",
      "Vans or cars from our partners, if you want them",
      "Christchurch experiences you choose",
      "One person at Legacy Sport who handles every booking",
    ],
  },
};

// Age groups → 2026 entry fee per team (Xero sales invoices, GST incl.), a
// default squad size, and the 2027 playing dates.
export const AGE_GROUPS: { id: string; label: string; entry: Money; squad: number; dates: string; start: string; end: string }[] = [
  { id: "U9", label: "U9", entry: { amount: 1000, basis: "2026" }, squad: 8, dates: "10–12 July", start: "2027-07-10", end: "2027-07-12" },
  { id: "U10", label: "U10", entry: { amount: 1400, basis: "2026" }, squad: 11, dates: "10–12 July", start: "2027-07-10", end: "2027-07-12" },
  { id: "U11", label: "U11", entry: { amount: 1400, basis: "2026" }, squad: 11, dates: "10–12 July", start: "2027-07-10", end: "2027-07-12" },
  { id: "U12", label: "U12", entry: { amount: 1700, basis: "2026" }, squad: 13, dates: "13–15 July", start: "2027-07-13", end: "2027-07-15" },
  { id: "U13", label: "U13", entry: { amount: 1700, basis: "2026" }, squad: 13, dates: "13–15 July", start: "2027-07-13", end: "2027-07-15" },
  { id: "U14", label: "U14", entry: { amount: 2000, basis: "2026" }, squad: 16, dates: "4–6 July", start: "2027-07-04", end: "2027-07-06" },
  { id: "U15", label: "U15", entry: { amount: 2000, basis: "2026" }, squad: 16, dates: "7–9 July", start: "2027-07-07", end: "2027-07-09" },
];

export const TOURNAMENT_DAYS = 3;
export const STAY_SLACK_DAYS = 7;      // arrive up to a week early, leave up to a week late

// Booking rules — Ryan Edwards, 5 Nov 2026; walkthrough 2 Dec 2026.
export const DEPOSIT_RATE = 0.1;       // 10% of what CIC invoices, non-refundable
export const DEPOSIT_DAYS = 14;        // Entry and Base pay the deposit within 14 days
export const QUOTE_HOLD_DAYS = DEPOSIT_DAYS;
export const INSTALMENTS = ["January 2027", "March 2027", "April 2027"];
export const BALANCE_DUE = "30 April 2027";

// Per-person meals (Victoria Foods) and the marquee. Breakfast comes with the
// accommodation, so it is not sold here (walkthrough, 2 Dec 2026).
export const RATES = {
  // Victoria Foods, chef-confirmed (Jon Wild to Ryan, 24 Nov 2026), GST incl. The
  // U12–U15 portion; U9–U11 is in MEALS below. Adults are priced at this portion.
  lunch: { amount: 28, basis: "quoted", note: "Victoria Foods packed lunch, U12–U15 portion, free delivery to the ground." } as Money,
  dinner: { amount: 32.25, basis: "quoted", note: "Victoria Foods dinner, U12–U15 portion (main, side, bread, dessert), delivered to your accommodation." } as Money,
  marquee: { amount: 103, basis: "quoted", note: "Per day in the tournament village (Happy Hire, 2026 rate incl. flooring, delivery and installation; 2027 to confirm)." } as Money,
};

// Victoria Foods by age band (Jon Wild, 24 Nov 2026, chef-confirmed, GST incl).
export const MEALS: { ages: string[]; lunch: Money; dinner: Money }[] = [
  { ages: ["U9", "U10", "U11"],
    lunch: { amount: 23, basis: "quoted", note: "Victoria Foods packed lunch, U9–U11, free delivery to the ground about 12pm." },
    dinner: { amount: 27.5, basis: "quoted", note: "Victoria Foods dinner, U9–U11 (about 120g protein, main, side, dessert)." } },
  { ages: ["U12", "U13", "U14", "U15"], lunch: RATES.lunch, dinner: RATES.dinner },
];
/** A player's lunch and dinner for their age group; adults always get RATES (the larger portion). */
export function mealsFor(age: string): { lunch: Money; dinner: Money } {
  return MEALS.find((m) => m.ages.includes(age)) ?? { lunch: RATES.lunch, dinner: RATES.dinner };
}
/** Children travelling with parents get the smaller portion. */
export const CHILD_MEALS = MEALS[0];

export const IMG = "https://packages.cicyouth.com/packages/img";

// Experiences. `child` is a player's (or child's) price, `adult` is staff and adults.
// null = price to come (shown, not totalled).
export type AddOn = {
  id: string; name: string; partner: string; blurb: string; photo: string | null;
  child: Money; adult: Money;
};

export const ADD_ONS: AddOn[] = [
  {
    id: "orana", name: "Orana Wildlife Park", partner: "Orana Wildlife Park", photo: `${IMG}/orana-giraffe.jpg`,
    blurb: "New Zealand's open-range zoo, ten minutes from the ground. Giraffes, tigers, kiwi and more.",
    child: { amount: 10, basis: "quoted", note: "Group price quoted to Isaac (usual $12.50)." },
    adult: { amount: 40, basis: "est", note: "Usual adult price; group adult price to confirm." },
  },
  {
    id: "antarctic", name: "International Antarctic Centre", partner: "International Antarctic Centre", photo: `${IMG}/antarctic.jpg`,
    blurb: "Snow storm room, Hägglund ride and the blue penguins, by the airport.",
    child: { amount: 50, basis: "meeting", note: "Published child price (5–15). Group rate to ask for." },
    adult: { amount: 74, basis: "meeting", note: "Published adult price (16+). Group rate to ask for." },
  },
  {
    id: "willowbank", name: "Willowbank Wildlife Reserve", partner: "Willowbank", photo: `${IMG}/willowbank.jpg`,
    blurb: "Kiwi, native birds and a Māori cultural experience in Northwood. 20% group discount offered.",
    child: { amount: null, basis: "quoted", note: "20% group discount offered; prices to confirm." },
    adult: { amount: null, basis: "quoted" },
  },
  {
    id: "adventure", name: "Christchurch Adventure Park", partner: "Christchurch Adventure Park", photo: `${IMG}/adventure.jpg`,
    blurb: "Chairlift up the Port Hills, a walk, and the zipline for the brave.",
    child: { amount: null, basis: "est" }, adult: { amount: null, basis: "est" },
  },
  {
    id: "stadium", name: "Stadium tour", partner: "Te Kaha, One New Zealand Stadium", photo: null,
    blurb: "Behind the scenes at Christchurch's new stadium, between games.",
    child: { amount: null, basis: "est" }, adult: { amount: null, basis: "est" },
  },
  {
    id: "lonestar", name: "Team dinner at Lone Star", partner: "Lone Star", photo: null,
    blurb: "One evening out together at Lone Star. Still being agreed.",
    child: { amount: null, basis: "est" }, adult: { amount: null, basis: "est" },
  },
  {
    id: "tavernharewood", name: "Team dinner at Tavern Harewood", partner: "Tavern Harewood", photo: null,
    blurb: "One evening out together at Tavern Harewood. Still being agreed.",
    child: { amount: null, basis: "est" }, adult: { amount: null, basis: "est" },
  },
];

// ---------------------------------------------------------------------------
// The CATALOG — kept in ClubOS, passed in. Rates are NZD incl. GST after the
// CIC partner discount. `left` is what is still unbooked, per item per night.
// ---------------------------------------------------------------------------
export type Provider = { id: number; kind: "stay" | "vehicle"; name: string; blurb: string | null; photo: string | null; website: string | null; perks: string[] };
export type Room = { id: number; providerId: number; name: string; sleeps: number; rate: number | null; basis: Basis; note: string | null; photo: string | null };
export type Vehicle = { id: number; providerId: number; name: string; seats: number | null; rate: number | null; basis: Basis; note: string | null; photo: string | null };
export type Insurance = { id: number; providerId: number; name: string; daily: number | null; basis: Basis; excess: string; note: string | null; isDefault: boolean };
export type Catalog = {
  checkedAt: string | null;
  providers: Provider[]; rooms: Room[]; vehicles: Vehicle[]; insurance: Insurance[];
  dinnerDrop: number;                          // $ per dinner delivery to one accommodation
  margins: Record<PackageId, number>;          // % added to supplier items (never the entry fee)
  dinnerTeams: Record<string, number>;         // `${providerId}|${date}` → OTHER teams booked there that night
  left: Record<string, number>;                // `room:${id}|${date}` or `vehicle:${id}|${date}` → units left
  legacy: { name: string; company: string; email: string; phone: string } | null;
};

export const EMPTY_CATALOG: Catalog = {
  checkedAt: null, providers: [], rooms: [], vehicles: [], insurance: [], dinnerDrop: 60,
  margins: { entry: 0, base: 0, legacy: 0 }, dinnerTeams: {}, left: {}, legacy: null,
};

// ---------------------------------------------------------------------------
// Dates. ISO "YYYY-MM-DD" strings, stepped by whole days at noon UTC so no
// timezone ever moves a date.
// ---------------------------------------------------------------------------
const dayMs = 86_400_000;
const isIso = (s: any) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T12:00:00Z"));
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T12:00:00Z") + n * dayMs).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / dayMs);
/** Every night from check-in up to (not including) check-out. */
export function nightsOf(checkin: string, checkout: string): string[] {
  const n = Math.max(0, daysBetween(checkin, checkout));
  return Array.from({ length: n }, (_, i) => addDays(checkin, i));
}
/** The default stay: the day before the first game to the day after the last. */
export function defaultStay(age: string): { checkin: string; checkout: string } {
  const a = AGE_GROUPS.find((x) => x.id === age) ?? AGE_GROUPS[0];
  return { checkin: addDays(a.start, -1), checkout: addDays(a.end, 1) };
}
export function stayBounds(age: string) {
  const a = AGE_GROUPS.find((x) => x.id === age) ?? AGE_GROUPS[0];
  return { earliestIn: addDays(a.start, -STAY_SLACK_DAYS), latestIn: a.start, earliestOut: a.end, latestOut: addDays(a.end, STAY_SLACK_DAYS) };
}

/** Units left of a room or vehicle across a set of nights: the tightest night wins. */
export function leftFor(cat: Catalog, kind: "room" | "vehicle", id: number, dates: string[]): number {
  if (!dates.length) return 0;
  return Math.min(...dates.map((d) => cat.left[`${kind}:${id}|${d}`] ?? 0));
}

// ---------------------------------------------------------------------------
// One team's choices.
// ---------------------------------------------------------------------------
export type Pick = { id: number; qty: number };
export type InsurancePick = { id: number; providerId: number };
export type QuoteInput = {
  origin: Origin; pkg: PackageId; age: string;
  players: number; staff: number;
  checkin: string; checkout: string;       // travel packages only
  rooms: Pick[];                           // room type × number of rooms
  vehicles: Pick[];                        // vehicle type × number of vehicles
  insurance: InsurancePick[];              // one cover option per vehicle provider
  entryMarquee: boolean;                   // Entry package: hire a village marquee
  entryLunch: boolean;                     // Entry package: lunch at the ground on game days
  addOns: string[];
  travel: Travel | null;                   // how they get to Christchurch
  legacyFlights: boolean;                  // Legacy Sport organises flights (always, for Legacy teams that fly)
};

export type QuoteLine = { label: string; detail: string; amount: number | null; basis: Basis; group: "entry" | "stay" | "meals" | "vehicles" | "village" | "experiences" | "travel" };

export type Quote = {
  lines: QuoteLine[];
  total: number;            // what CIC invoices for the team
  invoiceTotal: number;     // same as total: there are no unpriced extras in it
  flightsTotal: number;     // always 0: flights are quoted by Legacy Sport, never estimated here
  deposit: number;
  instalment: number;
  perPlayer: number;        // the club's cost per player (staff are carried by the players)
  perPlayerInvoice: number;
  nights: number;
  people: number;
  beds: number;             // beds in the rooms chosen
  bedsShort: number;        // people without a bed (0 when the rooms fit)
  seats: number;            // seats in the vehicles chosen
  soldOut: string[];        // chosen items there are not enough of
  onRequest: string[];      // chosen items whose price is still to come
  flightsByLegacy: boolean; // Legacy Sport will be asked to arrange flights
  hasEstimates: boolean;
};

const n = (m: Money) => m.amount ?? 0;
const round2 = (v: number) => Math.round(v * 100) / 100;

export function quote(q: QuoteInput, cat: Catalog): Quote {
  const age = AGE_GROUPS.find((a) => a.id === q.age) ?? AGE_GROUPS[0];
  const players = Math.max(1, q.players);
  const staff = Math.max(0, q.staff);
  const people = players + staff;
  const travel = q.pkg !== "entry";
  const dates = travel ? nightsOf(q.checkin, q.checkout) : [];
  const nights = dates.length;
  const lift = 1 + Math.max(0, cat.margins[q.pkg] ?? 0) / 100;   // never on the entry fee
  const lines: QuoteLine[] = [];
  const onRequest: string[] = [];
  const soldOut: string[] = [];
  let estimates = false;
  let total = 0;
  const add = (l: QuoteLine, supplier = true) => {
    const amount = l.amount === null ? null : round2(l.amount * (supplier ? lift : 1));
    if (l.basis === "est" && amount !== null) estimates = true;
    lines.push({ ...l, amount });
    if (amount !== null) total += amount;
  };

  add({ group: "entry", label: "Tournament entry", detail: `${age.label} team · 6 games, referees, medals, streaming · 2026 fee, 2027 to confirm`, amount: n(age.entry), basis: age.entry.basis }, false);

  const kid = mealsFor(age.id);
  let beds = 0;
  let seats = 0;
  if (travel) {
    // Accommodation: rooms × nights.
    const providersUsed = new Set<number>();
    for (const p of q.rooms) {
      const r = cat.rooms.find((x) => x.id === p.id);
      if (!r || p.qty <= 0) continue;
      const prov = cat.providers.find((x) => x.id === r.providerId);
      providersUsed.add(r.providerId);
      beds += r.sleeps * p.qty;
      if (leftFor(cat, "room", r.id, dates) < p.qty) soldOut.push(`${prov?.name ?? ""} ${r.name}`.trim());
      if (r.rate === null) { onRequest.push(`${prov?.name ?? ""} ${r.name}`.trim()); continue; }
      add({ group: "stay", label: `${prov?.name ?? "Accommodation"} · ${r.name}`, detail: `${p.qty} room${p.qty > 1 ? "s" : ""} × ${nights} night${nights === 1 ? "" : "s"} · sleeps ${r.sleeps} each · breakfast with your stay`, amount: r.rate * p.qty * nights, basis: r.basis });
    }

    // Meals: lunch every game day, dinner every night you stay.
    const lunches = n(kid.lunch) * TOURNAMENT_DAYS * players + n(RATES.lunch) * TOURNAMENT_DAYS * staff;
    add({ group: "meals", label: "Lunch at the ground", detail: `Victoria Foods · ${people} people × ${TOURNAMENT_DAYS} game days · players ${nzd(n(kid.lunch), true)}${staff ? `, staff ${nzd(n(RATES.lunch), true)}` : ""}`, amount: lunches, basis: kid.lunch.basis });
    const dinners = (n(kid.dinner) * players + n(RATES.dinner) * staff) * nights;
    add({ group: "meals", label: "Dinner at your accommodation", detail: `Victoria Foods · ${people} people × ${nights} night${nights === 1 ? "" : "s"} · players ${nzd(n(kid.dinner), true)}${staff ? `, staff ${nzd(n(RATES.dinner), true)}` : ""}`, amount: dinners, basis: kid.dinner.basis });
    // Delivery: one drop per accommodation per night, shared by every team staying there.
    if (nights > 0 && providersUsed.size > 0) {
      let fee = 0;
      const shares: number[] = [];
      for (const pid of Array.from(providersUsed)) for (const d of dates) {
        const teams = 1 + (cat.dinnerTeams[`${pid}|${d}`] ?? 0);
        fee += cat.dinnerDrop / teams;
        shares.push(teams);
      }
      const most = Math.max(...shares), least = Math.min(...shares);
      add({ group: "meals", label: "Dinner delivery", detail: `${nzd(cat.dinnerDrop)} a night, shared with every team staying at your accommodation (${least === most ? `${least} team${least === 1 ? "" : "s"}` : `${least}–${most} teams`} so far)`, amount: fee, basis: "quoted" });
    }

    // Vehicles and insurance: per vehicle per day you hold it.
    const days = Math.max(1, nights);
    for (const p of q.vehicles) {
      const v = cat.vehicles.find((x) => x.id === p.id);
      if (!v || p.qty <= 0) continue;
      const prov = cat.providers.find((x) => x.id === v.providerId);
      if (v.seats) seats += v.seats * p.qty;
      if (leftFor(cat, "vehicle", v.id, dates.length ? dates : [q.checkin]) < p.qty) soldOut.push(`${prov?.name ?? ""} ${v.name}`.trim());
      if (v.rate === null) { onRequest.push(`${prov?.name ?? ""} ${v.name}`.trim()); continue; }
      add({ group: "vehicles", label: `${prov?.name ?? "Vehicle"} · ${v.name}`, detail: `${p.qty} × ${days} day${days === 1 ? "" : "s"} · ${nzd(v.rate)} a day after the CIC discount`, amount: v.rate * p.qty * days, basis: v.basis });
    }
    for (const pid of providersOfVehicles(q, cat)) {
      const vehicles = q.vehicles.reduce((s, p) => s + (cat.vehicles.find((x) => x.id === p.id && x.providerId === pid) ? p.qty : 0), 0);
      if (!vehicles) continue;
      const chosen = q.insurance.find((i) => i.providerId === pid);
      const opt = cat.insurance.find((x) => x.id === chosen?.id && x.providerId === pid)
        ?? cat.insurance.find((x) => x.providerId === pid && x.isDefault);
      if (!opt) continue;
      if (opt.daily === null) { onRequest.push(`${opt.name} insurance`); continue; }
      add({ group: "vehicles", label: `Insurance · ${opt.name}`, detail: `${vehicles} vehicle${vehicles > 1 ? "s" : ""} × ${days} day${days === 1 ? "" : "s"} · excess ${opt.excess}`, amount: opt.daily * vehicles * days, basis: opt.basis });
    }

    // The marquee is part of every travel package.
    add({ group: "village", label: "Team marquee", detail: `Tournament village, ${TOURNAMENT_DAYS} days · included in ${PACKAGES[q.pkg].name}`, amount: n(RATES.marquee) * TOURNAMENT_DAYS, basis: RATES.marquee.basis });
  } else {
    if (q.entryLunch) {
      const lunches = n(kid.lunch) * TOURNAMENT_DAYS * players + n(RATES.lunch) * TOURNAMENT_DAYS * staff;
      add({ group: "meals", label: "Lunch at the ground", detail: `Victoria Foods · ${people} people × ${TOURNAMENT_DAYS} game days`, amount: lunches, basis: kid.lunch.basis });
    }
    if (q.entryMarquee) add({ group: "village", label: "Team marquee", detail: `Tournament village, ${TOURNAMENT_DAYS} days`, amount: n(RATES.marquee) * TOURNAMENT_DAYS, basis: RATES.marquee.basis });
  }

  for (const a of ADD_ONS.filter((x) => q.addOns.includes(x.id))) {
    if (a.child.amount === null || a.adult.amount === null) { onRequest.push(a.name); continue; }
    const basis: Basis = a.child.basis === "est" || a.adult.basis === "est" ? "est" : a.child.basis;
    add({ group: "experiences", label: a.name, detail: `${players} × ${nzd(a.child.amount)}${staff ? ` + ${staff} × ${nzd(a.adult.amount)}` : ""}`, amount: a.child.amount * players + a.adult.amount * staff, basis });
  }

  const flightsByLegacy = q.travel === "fly" && (q.pkg === "legacy" || (q.pkg === "base" && q.legacyFlights));
  if (flightsByLegacy) {
    lines.push({ group: "travel", label: "Flights", detail: `${LEGACY_PARTNER} arranges your flights at the best group rate and confirms the price with you`, amount: null, basis: "quoted" });
  }

  total = round2(total);
  const perPlayer = round2(total / players);
  const deposit = Math.round(total * 100 * DEPOSIT_RATE) / 100;
  return {
    lines, total, invoiceTotal: total, flightsTotal: 0, deposit,
    instalment: round2((total - deposit) / INSTALMENTS.length),
    perPlayer, perPlayerInvoice: perPlayer, nights, people,
    beds, bedsShort: Math.max(0, people - beds), seats,
    soldOut, onRequest, flightsByLegacy, hasEstimates: estimates,
  };
}

function providersOfVehicles(q: QuoteInput, cat: Catalog): number[] {
  const ids = new Set<number>();
  for (const p of q.vehicles) {
    const v = cat.vehicles.find((x) => x.id === p.id);
    if (v && p.qty > 0) ids.add(v.providerId);
  }
  return Array.from(ids);
}

/** The catalog as the NEXT team in the same booking sees it: this team's rooms
 *  and vehicles are taken, and it shares the dinner delivery where it stays. */
export function withTeam(cat: Catalog, q: QuoteInput): Catalog {
  if (q.pkg === "entry") return cat;
  const left = { ...cat.left };
  const dinnerTeams = { ...cat.dinnerTeams };
  const dates = nightsOf(q.checkin, q.checkout);
  const provs = new Set<number>();
  for (const p of q.rooms) {
    const r = cat.rooms.find((x) => x.id === p.id);
    if (!r) continue;
    provs.add(r.providerId);
    for (const d of dates) left[`room:${r.id}|${d}`] = (left[`room:${r.id}|${d}`] ?? 0) - p.qty;
  }
  for (const p of q.vehicles) for (const d of dates) left[`vehicle:${p.id}|${d}`] = (left[`vehicle:${p.id}|${d}`] ?? 0) - p.qty;
  for (const pid of Array.from(provs)) for (const d of dates) dinnerTeams[`${pid}|${d}`] = (dinnerTeams[`${pid}|${d}`] ?? 0) + 1;
  return { ...cat, left, dinnerTeams };
}

/** Price several teams booked together, each seeing the ones before it. */
export function quoteAll(inputs: QuoteInput[], cat: Catalog): Quote[] {
  const out: Quote[] = [];
  let c = cat;
  for (const q of inputs) { out.push(quote(q, c)); c = withTeam(c, q); }
  return out;
}

/** A sensible starting choice: the cheapest bookable rooms that fit everyone at one place. */
export function suggestRooms(people: number, cat: Catalog, dates: string[]): Pick[] {
  const rooms = cat.rooms.filter((r) => r.rate !== null && leftFor(cat, "room", r.id, dates) > 0)
    .sort((a, b) => (a.rate! / a.sleeps) - (b.rate! / b.sleeps));
  const r = rooms[0];
  if (!r) return [];
  const qty = Math.min(leftFor(cat, "room", r.id, dates), Math.ceil(people / r.sleeps));
  return qty > 0 ? [{ id: r.id, qty }] : [];
}

/** Rebuild a QuoteInput from anything (a URL, a request body), clamped to what
 *  the page itself allows. ClubOS prices ONLY what comes out of this. */
export function cleanInput(raw: any, cat: Catalog): QuoteInput | null {
  if (!raw || typeof raw !== "object") return null;
  const origin = ORIGINS.some((o) => o.id === raw.origin) ? (raw.origin as Origin) : null;
  if (!origin) return null;
  const pkg = PACKAGES_FOR[origin].includes(raw.pkg) ? (raw.pkg as PackageId) : null;
  if (!pkg) return null;
  const ageRow = AGE_GROUPS.find((a) => a.id === raw.age);
  if (!ageRow) return null;
  const int = (v: any, lo: number, hi: number, d: number) => {
    const x = Math.round(Number(v));
    return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d;
  };
  const travel = pkg !== "entry";
  const def = defaultStay(ageRow.id);
  const b = stayBounds(ageRow.id);
  let checkin = isIso(raw.checkin) ? raw.checkin : def.checkin;
  let checkout = isIso(raw.checkout) ? raw.checkout : def.checkout;
  if (checkin < b.earliestIn || checkin > b.latestIn) checkin = def.checkin;
  if (checkout < b.earliestOut || checkout > b.latestOut) checkout = def.checkout;
  const picks = (list: any, valid: (id: number) => boolean, max: number): Pick[] => {
    const out: Pick[] = [];
    for (const p of Array.isArray(list) ? list.slice(0, 30) : []) {
      const id = Math.round(Number(p?.id));
      const qty = int(p?.qty, 0, max, 0);
      if (!valid(id) || qty <= 0 || out.some((o) => o.id === id)) continue;
      out.push({ id, qty });
    }
    return out;
  };
  const rooms = travel ? picks(raw.rooms, (id) => cat.rooms.some((r) => r.id === id && r.rate !== null), 60) : [];
  const vehicles = travel ? picks(raw.vehicles, (id) => cat.vehicles.some((v) => v.id === id && v.rate !== null), 12) : [];
  const insurance: InsurancePick[] = [];
  for (const i of Array.isArray(raw.insurance) ? raw.insurance.slice(0, 10) : []) {
    const opt = cat.insurance.find((x) => x.id === Math.round(Number(i?.id)));
    if (!opt || opt.daily === null) continue;
    if (insurance.some((x) => x.providerId === opt.providerId)) continue;
    insurance.push({ id: opt.id, providerId: opt.providerId });
  }
  const travelMode = TRAVEL.some((t) => t.id === raw.travel) ? (raw.travel as Travel) : null;
  return {
    origin, pkg, age: ageRow.id,
    players: int(raw.players, 5, 25, ageRow.squad),
    staff: int(raw.staff, 0, 6, 2),
    checkin: travel ? checkin : def.checkin,
    checkout: travel ? checkout : def.checkout,
    rooms, vehicles, insurance: travel ? insurance : [],
    entryMarquee: !travel && raw.entryMarquee === true,
    entryLunch: !travel && raw.entryLunch === true,
    addOns: Array.isArray(raw.addOns) ? ADD_ONS.filter((a) => raw.addOns.includes(a.id)).map((a) => a.id) : [],
    travel: travelMode,
    legacyFlights: travelMode === "fly" && (pkg === "legacy" || raw.legacyFlights === true),
  };
}

// ---------------------------------------------------------------------------
// Parents and family who travel to watch, joining the team's package. They pay
// their own way: their own rooms at the team's accommodation, meals, and the
// same experiences. Delivery rides on the team's drop, so it is not charged again.
// ---------------------------------------------------------------------------
export type ParentInput = { adults: number; children: number; rooms: Pick[]; meals: boolean; addOns: string[] };
export type ParentQuote = { lines: QuoteLine[]; total: number; beds: number; bedsShort: number; soldOut: string[]; onRequest: string[]; people: number };

export function parentQuote(team: { pkg: PackageId; age: string; checkin: string; checkout: string }, p: ParentInput, cat: Catalog): ParentQuote {
  const lift = 1 + Math.max(0, cat.margins[team.pkg] ?? 0) / 100;
  const dates = nightsOf(team.checkin, team.checkout);
  const nights = dates.length;
  const people = p.adults + p.children;
  const lines: QuoteLine[] = [];
  const soldOut: string[] = [];
  const onRequest: string[] = [];
  let total = 0;
  let beds = 0;
  const add = (l: QuoteLine) => { const amount = l.amount === null ? null : round2(l.amount * lift); lines.push({ ...l, amount }); if (amount !== null) total += amount; };
  for (const pk of p.rooms) {
    const r = cat.rooms.find((x) => x.id === pk.id);
    if (!r || pk.qty <= 0) continue;
    const prov = cat.providers.find((x) => x.id === r.providerId);
    beds += r.sleeps * pk.qty;
    if (leftFor(cat, "room", r.id, dates) < pk.qty) soldOut.push(`${prov?.name ?? ""} ${r.name}`.trim());
    if (r.rate === null) { onRequest.push(r.name); continue; }
    add({ group: "stay", label: `${prov?.name ?? "Accommodation"} · ${r.name}`, detail: `${pk.qty} room${pk.qty > 1 ? "s" : ""} × ${nights} night${nights === 1 ? "" : "s"}, near your child's team`, amount: r.rate * pk.qty * nights, basis: r.basis });
  }
  if (p.meals && people > 0) {
    const lunch = (n(RATES.lunch) * p.adults + n(CHILD_MEALS.lunch) * p.children) * TOURNAMENT_DAYS;
    const dinner = (n(RATES.dinner) * p.adults + n(CHILD_MEALS.dinner) * p.children) * nights;
    add({ group: "meals", label: "Lunch at the ground", detail: `Victoria Foods · ${TOURNAMENT_DAYS} game days`, amount: lunch, basis: "quoted" });
    if (nights > 0) add({ group: "meals", label: "Dinner with the team's delivery", detail: `Victoria Foods · ${nights} night${nights === 1 ? "" : "s"}`, amount: dinner, basis: "quoted" });
  }
  for (const a of ADD_ONS.filter((x) => p.addOns.includes(x.id))) {
    if (a.child.amount === null || a.adult.amount === null) { onRequest.push(a.name); continue; }
    add({ group: "experiences", label: a.name, detail: `${p.adults} adult${p.adults === 1 ? "" : "s"}${p.children ? ` + ${p.children} child${p.children === 1 ? "" : "ren"}` : ""}`, amount: a.adult.amount * p.adults + a.child.amount * p.children, basis: a.adult.basis });
  }
  return { lines, total: round2(total), beds, bedsShort: p.rooms.length ? Math.max(0, people - beds) : 0, soldOut, onRequest, people };
}

// ---------------------------------------------------------------------------
export const shortDate = (iso: string) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-NZ", { day: "numeric", month: "short", timeZone: "UTC" });
export const longDate = (iso: string) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });

export const nzd = (v: number, cents = false) =>
  "$" + v.toLocaleString("en-NZ", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
