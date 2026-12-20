/**
 * Who a Mailer campaign goes to, and WHOSE NAMES ride on each address.
 *
 * Zach, 2026-10-05: "are you able to create a personalised tag for Players
 * name on the email template, please. Would be useful for academy
 * invitations etc." An academy invitation is addressed to the player, but it
 * lands in the parent's inbox — so an email address has to know two things:
 * the parent it belongs to ({{first_name}}) and the registered children it
 * stands for ({{player_first_name}}). This module is the ONE place both are
 * decided; the preview count, the live send and the test send all read it.
 *
 * What the data actually looks like (probed on production, 2026-10-06):
 *
 *  • Two registration shapes. A camp booking is a guardian contact plus one
 *    registration_items line per child per day (the child is a `children`
 *    row). An academy/term enrolment's registrant contact IS the player
 *    (`contacts.type = 'player'`) and the parent sits on `guardian_id`.
 *  • 🔴 THE PLAYER ROW USUALLY CARRIES THE PARENT'S EMAIL — and the newest
 *    families carry it on the GUARDIAN row ONLY (reg 2728: player Ryan, email
 *    blank; guardian Kat, email set). The old "By Camp" audience read the
 *    registrant's email alone, so every one of those families was missing
 *    from an academy programme's list. Both rows are read now.
 *  • 🔴 2,773 addresses sit on more than one contact row. The old first-name
 *    lookup took whichever row an unordered scan returned first, so
 *    "Hi {{first_name}}" could print the CHILD's name to the parent. Here the
 *    parent's name comes from the registration's own guardian, then a
 *    guardian-typed contact carrying the address, then a contact_relationships
 *    link — in that order, every time.
 *  • 8% of parents have two or more children in the same programme. One
 *    address is one recipient (the broadcast queue keys on it, and so does
 *    the resume-never-resend guard), so those read "Hi Jack and Lily" rather
 *    than getting two emails.
 *
 * Only REAL registrations are read (@shared/registrations): an unfinished
 * checkout is not a player and never reaches a list.
 */
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "./db";
import {
  campDates,
  children,
  contactRelationships,
  contacts,
  programOptions,
  programs,
  registrationItems,
  registrations,
  terms,
} from "@shared/schema";
import { REAL_REGISTRATION_STATUSES } from "@shared/registrations";
import { ageGradeFor, gradesForOptionName } from "@shared/parent";
import { seriesName } from "@shared/programme-series";
import { nzTodayIso, ageGradeFor as gradeForSeason } from "@shared/academy";
import { gradesInName, parseAudienceGroups, type AudienceCatalogue, type AudienceGroup } from "@shared/mailer-audiences";

export type MailerPlayer = {
  firstName: string;
  lastName: string;
  /** The programme the registration that named them is for ("Pre-Academy"),
   *  stripped of its term/edition. Null only when nothing is known. */
  programme: string | null;
  /** "U9" — from the option they paid for, else from the date of birth. */
  ageGroup: string | null;
  /** Whole years today, from the date of birth. Null without one. */
  age: number | null;
  /** True when the registration that names them has not ended — a term
   *  still running (or yet to start), a camp whose last day is still ahead. */
  current: boolean;
};

/** What a registration says about the child it names — carried on the
 *  player so a preview can say "Jack · U9 · Pre-Academy" (Daniel,
 *  2026-10-25: "write the program they're in, like under 9; if they're not
 *  in a program, just write their age"). */
type PlayerInfo = { programme: string | null; optionName: string | null; dob: string | null; current: boolean };

function ageYears(dob: string | null, todayIso: string): number | null {
  if (!dob || dob.length < 10) return null;
  const [y, m, d] = dob.slice(0, 10).split("-").map(Number);
  const [ty, tm, td] = todayIso.split("-").map(Number);
  if (!y || !ty) return null;
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age--;
  return age >= 0 && age < 120 ? age : null;
}

function describePlayer(info: PlayerInfo | undefined, todayIso: string): Pick<MailerPlayer, "programme" | "ageGroup" | "age" | "current"> {
  if (!info) return { programme: null, ageGroup: null, age: null, current: false };
  // The option they PAID for names the grade when it names exactly one
  // ("U9"); a pair ("U9–U10") says nothing a birth year does not say better.
  const span = gradesForOptionName(info.optionName);
  const fromOption = span && span[0] === span[1] ? span[0] : null;
  const grade = fromOption ?? ageGradeFor(info.dob, todayIso);
  return {
    programme: info.programme ? seriesName(info.programme) : null,
    ageGroup: grade ? `U${grade}` : null,
    age: ageYears(info.dob, todayIso),
    current: info.current,
  };
}

/** Is a REAL registration still "now"? A term programme by the term the
 *  registration itself carries (never the programme's — that one is flipped
 *  each term and would re-file history); anything else by the programme's
 *  last day. An unrecorded term reads NOT current rather than guessed. */
function registrationIsCurrent(
  r: { scheduleType: string | null; regTermEnd: unknown; programEnd: unknown },
  todayIso: string,
): boolean {
  const iso = (d: unknown) => (d ? String(d).slice(0, 10) : null);
  if (r.scheduleType === "term") {
    const end = iso(r.regTermEnd);
    return !!end && end >= todayIso;
  }
  const end = iso(r.programEnd);
  return !!end && end >= todayIso;
}

export type MailerRecipient = {
  email: string;
  /** The PARENT — the person whose inbox this is. Null when nobody knows. */
  firstName: string | null;
  lastName: string | null;
  /** The registered children this address stands for, within the audience's
   *  scope (a day segment lists only the children booked on that day). */
  players: MailerPlayer[];
  /** current = a paid registration that has not ended · past = paid ones, all
   *  ended · none = no paid registration reaches this address. */
  registered: "current" | "past" | "none";
};

export type MailerAudience = {
  /** Deduplicated, lowercased, in a stable order. */
  emails: string[];
  byEmail: Map<string, MailerRecipient>;
};

/** The same lenient rule the queue and the old resolver used — trimmed,
 *  lowercased, must contain an "@". Stricter validation here would silently
 *  drop addresses the list has always carried. */
export function cleanMailerEmail(raw: unknown): string | null {
  const s = String(raw ?? "").trim().toLowerCase();
  return s.includes("@") ? s : null;
}

/** "Jack" · "Jack and Lily" · "Jack, Lily and Tom" — defined once, in the
 *  renderer that prints it. */
export { joinNames } from "./mailer-render";

type Scope =
  /** orgId set → only registrations in THAT workspace's programmes. */
  | { kind: "all"; orgId?: number }
  | { kind: "program"; programId: number }
  /** A camp's booked days. campDateId null = any day of the camp;
   *  productTypes null = any session. Several types at once is how "there in
   *  the morning" reads: a MORNING booking or a FULL_DAY one. */
  | { kind: "items"; programId: number; campDateId: number | null; productTypes: string[] | null }
  /** "programme" (Zach, 27 Oct 2026: "send to the 4-8s", "all pre academy",
   *  "all u9"): any number of programmes / age groups / camp editions at once,
   *  within the chosen terms (null = any time; camps ignore it — a camp
   *  edition IS its time). */
  | { kind: "groups"; groups: AudienceGroup[]; termIds: number[] | null }
  | { kind: "none" };

const ids = (v: unknown): number[] =>
  Array.isArray(v) ? Array.from(new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))) : [];

function scopeOf(segmentType: string, cfg: any): Scope {
  if (segmentType === "all") return { kind: "all" };
  if (segmentType === "programme") {
    const groups = parseAudienceGroups(cfg?.groups);
    if (!groups.length) return { kind: "none" };
    const termIds = ids(cfg?.termIds);
    return { kind: "groups", groups, termIds: termIds.length ? termIds : null };
  }
  const programId = Number(cfg?.campId);
  if (segmentType === "camp" && programId) return { kind: "program", programId };
  const campDateId = Number(cfg?.campDateId);
  if (segmentType === "day" && programId && campDateId) {
    return { kind: "items", programId, campDateId, productTypes: null };
  }
  // A session pick: one type (`sessionType`, the old shape) or several
  // (`sessionTypes`), on one day or — with no day — across the whole camp.
  const types: string[] = Array.from(new Set(
    (Array.isArray(cfg?.sessionTypes) ? cfg.sessionTypes : cfg?.sessionType ? [cfg.sessionType] : [])
      .map((t: unknown) => String(t).toUpperCase())
      .filter((t: string) => CAMP_SESSION_TYPES.includes(t)),
  ));
  if (segmentType === "session" && programId && types.length) {
    return { kind: "items", programId, campDateId: campDateId || null, productTypes: types };
  }
  return { kind: "none" };
}

/** What a camp day can be booked as. */
const CAMP_SESSION_TYPES = ["MORNING", "AFTERNOON", "FULL_DAY"];

type Acc = MailerRecipient & {
  /** 2 = the registration's own guardian · 1 = a non-player registrant ·
   *  0 = nothing yet. Higher wins; a tie keeps the first. */
  parentRank: number;
  playerKeys: Set<string>;
  /** Per player name key — the newest registration's word on them wins. */
  playerInfo: Map<string, PlayerInfo>;
  /** 0 none · 1 past only · 2 a current registration. Max wins. */
  regState: 0 | 1 | 2;
};

function acc(byEmail: Map<string, Acc>, email: string): Acc {
  let a = byEmail.get(email);
  if (!a) {
    a = { email, firstName: null, lastName: null, players: [], registered: "none", parentRank: 0, playerKeys: new Set(), playerInfo: new Map(), regState: 0 };
    byEmail.set(email, a);
  }
  return a;
}

function addPlayer(a: Acc, key: string, firstName: string | null, lastName: string | null, info?: PlayerInfo) {
  const first = (firstName || "").trim();
  if (!first) return;
  const last = (lastName || "").trim();
  const nameKey0 = `n:${first.toLowerCase()} ${last.toLowerCase()}`.trim();
  // Rows arrive oldest registration first, so a later call carries the newer
  // programme — it replaces, and a blank never overwrites a known value.
  if (info) {
    const prev = a.playerInfo.get(nameKey0);
    // A current registration's programme beats an ended one's, whatever order
    // the rows came in — "Jack · U9 · Pre-Academy" must be the one he is IN.
    const takeNew = info.current || !prev?.current;
    a.playerInfo.set(nameKey0, {
      programme: takeNew ? (info.programme ?? prev?.programme ?? null) : (prev?.programme ?? info.programme ?? null),
      optionName: takeNew ? (info.optionName ?? prev?.optionName ?? null) : (prev?.optionName ?? info.optionName ?? null),
      dob: info.dob ?? prev?.dob ?? null,
      current: info.current || !!prev?.current,
    });
  }
  if (a.playerKeys.has(key)) return;
  // 🔴 One child, stored twice (the duplicate-children problem the Families
  // work keeps merging), must not read "Levi, Max and Levi" — the live
  // verifier found exactly that on FUNiño. Two rows with the same name on the
  // same address are the same child.
  const nameKey = `n:${first.toLowerCase()} ${last.toLowerCase()}`.trim();
  if (a.playerKeys.has(nameKey)) {
    a.playerKeys.add(key);
    return;
  }
  a.playerKeys.add(key);
  a.playerKeys.add(nameKey);
  a.players.push({ firstName: first, lastName: last, programme: null, ageGroup: null, age: null, current: false });
}

function setParent(a: Acc, rank: number, firstName: string | null, lastName: string | null) {
  const first = (firstName || "").trim();
  if (!first || rank <= a.parentRank) return;
  a.parentRank = rank;
  a.firstName = first;
  a.lastName = (lastName || "").trim() || null;
}

const REAL = [...REAL_REGISTRATION_STATUSES];

/** Load the registrations a scope covers (optionally only those touching a
 *  set of addresses), with registrant + guardian, and the children on their
 *  items — then fold them into one recipient per address. */
async function foldRegistrations(
  byEmail: Map<string, Acc>,
  scope: Exclude<Scope, { kind: "none" }>,
  onlyEmails?: Set<string>,
): Promise<void> {
  const guardian = alias(contacts, "mailer_guardian");
  const regTerm = alias(terms, "mailer_reg_term");
  const today = nzTodayIso();

  const itemFilter =
    scope.kind === "items"
      ? and(
          scope.campDateId
            ? eq(registrationItems.campDateId, scope.campDateId)
            : inArray(
                registrationItems.campDateId,
                db.select({ id: campDates.id }).from(campDates).where(eq(campDates.campId, scope.programId)),
              ),
          scope.productTypes ? inArray(registrationItems.productType, scope.productTypes) : undefined,
        )
      : undefined;

  const regWhere = and(
    inArray(registrations.status, REAL),
    // "Everyone" is one workspace's families (Daniel, 2026-11-14), never every
    // registration in ClubOS — 93 Mini Football families were on CUFC's list.
    scope.kind === "all" && scope.orgId ? eq(programs.organizationId, scope.orgId) : undefined,
    scope.kind === "program" || scope.kind === "items" ? eq(registrations.programId, scope.programId) : undefined,
    scope.kind === "groups"
      ? inArray(registrations.programId, Array.from(new Set(scope.groups.map((g) => g.programId))))
      : undefined,
    // A term filter only means something for a term programme: a camp
    // edition is already its own time, and its rows carry no term.
    scope.kind === "groups" && scope.termIds
      ? or(isNull(programs.scheduleType), ne(programs.scheduleType, "term"), inArray(registrations.termId, scope.termIds))
      : undefined,
    scope.kind === "items"
      ? inArray(
          registrations.id,
          db.select({ id: registrationItems.registrationId }).from(registrationItems).where(itemFilter),
        )
      : undefined,
    // 🔴 Never `IN ${array}` inside sql`` — drizzle expands an array to a bare
    // parameter list (the `= ANY()` footgun in CLAUDE.md). inArray() on an
    // expression builds the parenthesised list.
    onlyEmails && onlyEmails.size
      ? or(
          inArray(sql`lower(trim(${contacts.email}))`, Array.from(onlyEmails)),
          inArray(sql`lower(trim(${guardian.email}))`, Array.from(onlyEmails)),
        )
      : undefined,
  );

  const allRows = await db
    .select({
      regId: registrations.id,
      programId: registrations.programId,
      optionId: registrations.programOptionId,
      regTermStart: regTerm.startDate,
      registrantId: contacts.id,
      registrantType: contacts.type,
      registrantFirst: contacts.firstName,
      registrantLast: contacts.lastName,
      registrantEmail: contacts.email,
      guardianFirst: guardian.firstName,
      guardianLast: guardian.lastName,
      guardianEmail: guardian.email,
      registrantDob: contacts.dateOfBirth,
      programmeName: programs.name,
      optionName: programOptions.name,
      scheduleType: programs.scheduleType,
      programEnd: programs.endDate,
      regTermEnd: regTerm.endDate,
    })
    .from(registrations)
    .innerJoin(contacts, eq(registrations.contactId, contacts.id))
    .leftJoin(guardian, eq(registrations.guardianId, guardian.id))
    .leftJoin(programs, eq(registrations.programId, programs.id))
    .leftJoin(programOptions, eq(registrations.programOptionId, programOptions.id))
    .leftJoin(regTerm, eq(registrations.termId, regTerm.id))
    .where(regWhere)
    .orderBy(registrations.id);

  const regRows = scope.kind === "groups" ? await keepByAgeGroup(allRows, scope.groups) : allRows;
  if (regRows.length === 0) return;

  // Which addresses each registration reaches — the children below fan out
  // to the same ones.
  const emailsByReg = new Map<number, string[]>();
  const infoByReg = new Map<number, PlayerInfo>();
  for (const r of regRows) {
    const current = registrationIsCurrent(r, today);
    infoByReg.set(r.regId, { programme: r.programmeName ?? null, optionName: r.optionName ?? null, dob: null, current });
    const emails = Array.from(
      new Set([cleanMailerEmail(r.guardianEmail), cleanMailerEmail(r.registrantEmail)].filter((e): e is string => !!e)),
    );
    if (emails.length === 0) continue;
    emailsByReg.set(r.regId, emails);
    for (const email of emails) {
      const a = acc(byEmail, email);
      a.regState = Math.max(a.regState, current ? 2 : 1) as 0 | 1 | 2;
      if (r.guardianFirst) setParent(a, 2, r.guardianFirst, r.guardianLast);
      else if (r.registrantType !== "player") setParent(a, 1, r.registrantFirst, r.registrantLast);
    }
  }

  // Camp shape: the children on the registration's items. A day/session
  // scope keeps only the children booked on that day/session — "Hi Jack" on
  // a Tuesday-morning email must not name the sister who comes on Thursday.
  const regsWithChildren = new Set<number>();
  const regIds = Array.from(emailsByReg.keys());
  for (let i = 0; i < regIds.length; i += 1000) {
    const chunk = regIds.slice(i, i + 1000);
    const childRows = await db
      .select({
        regId: registrationItems.registrationId,
        childId: children.id,
        firstName: children.firstName,
        lastName: children.lastName,
        dob: children.dateOfBirth,
      })
      .from(registrationItems)
      .innerJoin(children, eq(registrationItems.childId, children.id))
      .where(and(inArray(registrationItems.registrationId, chunk), isNotNull(registrationItems.childId), itemFilter))
      .orderBy(registrationItems.registrationId, children.id);
    for (const c of childRows) {
      regsWithChildren.add(c.regId);
      for (const email of emailsByReg.get(c.regId) ?? []) {
        const base = infoByReg.get(c.regId);
        addPlayer(acc(byEmail, email), `k${c.childId}`, c.firstName, c.lastName,
          { programme: base?.programme ?? null, optionName: base?.optionName ?? null, dob: c.dob ? String(c.dob) : null, current: !!base?.current });
      }
    }
  }

  // Academy shape: the registrant contact IS the player — but only on a
  // registration that carries no child lines. A camp booking whose registrant
  // row happens to be typed 'player' (a parent's mis-typed contact, found live
  // on camp 30) would otherwise put the PARENT's name in {{player_first_name}}
  // beside the children who are actually booked.
  for (const r of regRows) {
    if (r.registrantType !== "player" || regsWithChildren.has(r.regId)) continue;
    for (const email of emailsByReg.get(r.regId) ?? []) {
      addPlayer(acc(byEmail, email), `c${r.registrantId}`, r.registrantFirst, r.registrantLast,
        { programme: r.programmeName ?? null, optionName: r.optionName ?? null, dob: r.registrantDob ? String(r.registrantDob) : null, current: registrationIsCurrent(r, today) });
    }
  }
}

type GroupRow = {
  programId: number | null;
  optionId: number | null;
  regTermStart: unknown;
  registrantDob: unknown;
};

/** Keep the registrations an age-group pick covers. A whole-programme pick
 *  keeps every row. An age-group pick keeps the rows on that option — and a
 *  row on a retired PAIRED option ("U9–U10", the shape Pre-Academy sold until
 *  19 Sep 2026) when the child's own NZF grade for the season says they are
 *  that age. A child with no date of birth on a paired option is left out
 *  rather than guessed into the wrong age group; "all Pre-Academy" still
 *  reaches them. */
export async function keepByAgeGroup<T extends GroupRow>(rows: T[], groups: AudienceGroup[]): Promise<T[]> {
  const wanted = new Map<number, Set<number> | null>();
  for (const g of groups) {
    if (!g.optionIds) { wanted.set(g.programId, null); continue; }
    const cur = wanted.get(g.programId);
    if (cur === null) continue;
    const s = cur ?? new Set<number>();
    g.optionIds.forEach((id) => s.add(id));
    wanted.set(g.programId, s);
  }
  const need = new Set<number>();
  wanted.forEach((s) => s && s.forEach((id) => need.add(id)));
  for (const r of rows) if (r.optionId) need.add(r.optionId);
  const opts = need.size
    ? await db.select({ id: programOptions.id, name: programOptions.name }).from(programOptions).where(inArray(programOptions.id, Array.from(need)))
    : [];
  const gradesOf = new Map<number, number[]>(opts.map((o) => [o.id, gradesInName(o.name)] as [number, number[]]));
  const today = nzTodayIso();
  return rows.filter((r) => {
    const want = r.programId == null ? undefined : wanted.get(r.programId);
    if (want === undefined) return false;
    if (want === null) return true;
    if (r.optionId && want.has(r.optionId)) return true;
    const rowGrades = r.optionId ? gradesOf.get(r.optionId) ?? [] : [];
    if (rowGrades.length < 2) return false;
    const seasonYear = Number(String(r.regTermStart ?? today).slice(0, 4));
    const grade = gradeForSeason(r.registrantDob ? String(r.registrantDob) : null, seasonYear);
    if (grade === null || !rowGrades.includes(grade)) return false;
    return Array.from(want).some((id) => {
      const g = gradesOf.get(id) ?? [];
      return g.length === 1 && g[0] === grade;
    });
  });
}

/** What the Mailer's programme picker draws: every programme the workspace
 *  owns with the number of FAMILIES (distinct addresses, the same guardian-
 *  or-registrant rule the send uses) in it — overall and per term, whole
 *  and per age group. One pass over distinct (programme, option, term,
 *  address) rows, aggregated here so any grouping is exact. */
export async function mailerAudienceCatalogue(orgId: number): Promise<AudienceCatalogue> {
  const today = nzTodayIso();
  const progs = await db
    .select({
      id: programs.id, name: programs.name, type: programs.type, scheduleType: programs.scheduleType,
      academySection: programs.academySection, startDate: programs.startDate, endDate: programs.endDate,
      isActive: programs.isActive, ageMin: programs.ageMin,
    })
    .from(programs)
    .where(eq(programs.organizationId, orgId))
    .orderBy(programs.id);
  const progIds = progs.map((p) => p.id);
  const opts = progIds.length
    ? await db.select({ id: programOptions.id, programId: programOptions.programId, name: programOptions.name, isActive: programOptions.isActive })
        .from(programOptions).where(inArray(programOptions.programId, progIds)).orderBy(programOptions.id)
    : [];
  const termRows = await db
    .select({ id: terms.id, name: terms.name, startDate: terms.startDate, endDate: terms.endDate })
    .from(terms).where(eq(terms.organizationId, orgId)).orderBy(terms.startDate);
  const guardian = alias(contacts, "cat_guardian");
  const rows = progIds.length
    ? await db
        .selectDistinct({
          programId: registrations.programId,
          optionId: registrations.programOptionId,
          termId: registrations.termId,
          email: sql<string>`lower(trim(coalesce(nullif(${guardian.email}, ''), ${contacts.email})))`,
        })
        .from(registrations)
        .innerJoin(contacts, eq(registrations.contactId, contacts.id))
        .leftJoin(guardian, eq(registrations.guardianId, guardian.id))
        .where(and(
          inArray(registrations.programId, progIds),
          inArray(registrations.status, REAL),
          sql`coalesce(nullif(${guardian.email}, ''), nullif(${contacts.email}, '')) is not null`,
        ))
    : [];
  const iso = (d: unknown) => (d == null ? null : String(d).slice(0, 10));
  const termList = termRows.map((t) => {
    const s = iso(t.startDate), e = iso(t.endDate);
    const yr = s ? s.slice(0, 4) : "";
    const nm = t.name ?? "Term";
    return { id: t.id, name: yr && !/\d{4}/.test(nm) ? `${nm} ${yr}` : nm, startDate: s, endDate: e, current: !!(s && e && s <= today && today <= e) };
  });
  const currentTermId = termList.find((t) => t.current)?.id ?? null;

  type Tally = { all: Set<string>; byTerm: Map<string, Set<string>> };
  const tally = (): Tally => ({ all: new Set(), byTerm: new Map() });
  const put = (t: Tally, termId: number | null, email: string) => {
    if (!email.includes("@")) return;
    t.all.add(email);
    const k = String(termId ?? "none");
    const s = t.byTerm.get(k) ?? new Set<string>();
    s.add(email);
    t.byTerm.set(k, s);
  };
  const byProg = new Map<number, Tally>();
  const byOpt = new Map<number, Tally>();
  for (const r of rows) {
    if (r.programId == null) continue;
    const p = byProg.get(r.programId) ?? tally();
    put(p, r.termId, r.email);
    byProg.set(r.programId, p);
    if (r.optionId != null) {
      const o = byOpt.get(r.optionId) ?? tally();
      put(o, r.termId, r.email);
      byOpt.set(r.optionId, o);
    }
  }
  const counts = (t: Tally | undefined) => ({
    all: t ? t.all.size : 0,
    byTerm: t ? Object.fromEntries(Array.from(t.byTerm.entries()).map(([k, s]) => [k, s.size])) : {},
  });
  return {
    today,
    currentTermId,
    terms: termList,
    programmes: progs.map((p) => ({
      id: p.id, name: p.name, type: String(p.type), scheduleType: p.scheduleType ?? null, academySection: p.academySection ?? null,
      startDate: iso(p.startDate), endDate: iso(p.endDate), isActive: p.isActive ?? null, ageMin: p.ageMin ?? null,
      options: opts.filter((o) => o.programId === p.id).map((o) => ({ id: o.id, name: o.name, isActive: o.isActive ?? null })),
      families: counts(byProg.get(p.id)),
      optionFamilies: Object.fromEntries(opts.filter((o) => o.programId === p.id && byOpt.has(o.id)).map((o) => [String(o.id), counts(byOpt.get(o.id))])),
    })),
  };
}

/** Parent names for addresses that no registration named: first a
 *  guardian-typed contact carrying the address, then the guardian linked to
 *  one of its players through contact_relationships. Never a player row —
 *  that is the child, and the child is what {{player_first_name}} is for. */
async function fillParentNames(byEmail: Map<string, Acc>): Promise<void> {
  const unnamed = Array.from(byEmail.values()).filter((a) => !a.firstName);
  if (unnamed.length === 0) return;

  const emails = unnamed.map((a) => a.email);
  for (let i = 0; i < emails.length; i += 1000) {
    const chunk = emails.slice(i, i + 1000);
    const rows = await db
      .select({ email: contacts.email, firstName: contacts.firstName, lastName: contacts.lastName, type: contacts.type })
      .from(contacts)
      .where(and(inArray(sql`lower(trim(${contacts.email}))`, chunk), sql`${contacts.type} <> 'player'`))
      .orderBy(sql`CASE WHEN ${contacts.type} = 'guardian' THEN 0 ELSE 1 END`, contacts.id);
    for (const r of rows) {
      const email = cleanMailerEmail(r.email);
      if (!email) continue;
      const a = byEmail.get(email);
      if (a && !a.firstName) setParent(a, 1, r.firstName, r.lastName);
    }
  }

  // Still nameless, but we know a player on the address → their linked guardian.
  const stillUnnamed = Array.from(byEmail.values()).filter((a) => !a.firstName && a.playerKeys.size > 0);
  const playerIdToEmails = new Map<number, string[]>();
  for (const a of stillUnnamed) {
    for (const key of Array.from(a.playerKeys)) {
      if (!key.startsWith("c")) continue; // contact-shaped players only; children have no relationships row
      const id = Number(key.slice(1));
      playerIdToEmails.set(id, [...(playerIdToEmails.get(id) ?? []), a.email]);
    }
  }
  const playerIds = Array.from(playerIdToEmails.keys());
  for (let i = 0; i < playerIds.length; i += 1000) {
    const chunk = playerIds.slice(i, i + 1000);
    const rows = await db
      .select({
        playerId: contactRelationships.playerId,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        primary: contactRelationships.isPrimaryContact,
      })
      .from(contactRelationships)
      .innerJoin(contacts, eq(contactRelationships.guardianId, contacts.id))
      .where(inArray(contactRelationships.playerId, chunk))
      .orderBy(sql`CASE WHEN ${contactRelationships.isPrimaryContact} THEN 0 ELSE 1 END`, contactRelationships.id);
    for (const r of rows) {
      for (const email of playerIdToEmails.get(r.playerId) ?? []) {
        const a = byEmail.get(email);
        if (a && !a.firstName) setParent(a, 1, r.firstName, r.lastName);
      }
    }
  }
}

function finish(byEmail: Map<string, Acc>, order: string[]): MailerAudience {
  const out = new Map<string, MailerRecipient>();
  const emails: string[] = [];
  const today = nzTodayIso();
  for (const email of order) {
    if (out.has(email)) continue;
    const a = byEmail.get(email);
    const players = (a?.players ?? []).map((p) => ({
      ...p,
      ...describePlayer(a?.playerInfo.get(`n:${p.firstName.toLowerCase()} ${p.lastName.toLowerCase()}`.trim()), today),
    }));
    out.set(email, {
      email,
      firstName: a?.firstName ?? null,
      lastName: a?.lastName ?? null,
      players,
      registered: a?.regState === 2 ? "current" : a?.regState === 1 ? "past" : "none",
    });
    emails.push(email);
  }
  return { emails, byEmail: out };
}

/** Names for a handful of addresses with no segment behind them (a custom
 *  list, or a test send): everything REAL they are the guardian or registrant
 *  of, across every programme. */
async function resolveForEmails(emails: string[]): Promise<MailerAudience> {
  const wanted = Array.from(new Set(emails.map(cleanMailerEmail).filter((e): e is string => !!e)));
  const byEmail = new Map<string, Acc>();
  for (const e of wanted) acc(byEmail, e);
  if (wanted.length) {
    await foldRegistrations(byEmail, { kind: "all" }, new Set(wanted));
    await fillParentNames(byEmail);
  }
  return finish(byEmail, wanted);
}

/**
 * The audience for a Mailer segment, plus any addresses typed in by hand.
 *
 *   all      — every guardian contact with an address, plus every address a
 *              REAL registration reaches (the old list read guardian rows
 *              alone, so a family whose address lives on the player row was
 *              never on it).
 *   camp     — everyone with a REAL registration on the programme.
 *   day /    — everyone with a REAL registration carrying a line on that camp
 *   session    day (and session).
 *   custom   — the typed list only.
 *
 * `manualEmails` on a non-custom segment are ADDED; on `custom` they are the
 * list (the page sends them both ways).
 */
export async function resolveMailerAudience(
  segmentType: string,
  segmentConfig?: any,
  manualEmails?: string[] | null,
  /** The workspace sending (2026-11-14). orgId narrows "Everyone" to that
   *  workspace's families and refuses another workspace's programmes;
   *  includeUntied keeps guardians with no ClubOS registration at all — the
   *  Friendly Manager history, which is CUFC's alone. Omitted = the old
   *  every-workspace behaviour (kept only for callers that predate this). */
  ws?: { orgId: number; includeUntied: boolean },
): Promise<MailerAudience> {
  const cfg = segmentConfig
    ? typeof segmentConfig === "string"
      ? JSON.parse(segmentConfig)
      : segmentConfig
    : {};
  let scope = scopeOf(segmentType, cfg);
  if (ws && scope.kind === "all") scope = { kind: "all", orgId: ws.orgId };
  if (ws && scope.kind !== "all" && scope.kind !== "none") {
    // A programme id from another workspace is refused, not widened.
    const wanted = scope.kind === "groups" ? scope.groups.map((g) => g.programId) : [scope.programId];
    const mine = await db.select({ id: programs.id }).from(programs)
      .where(and(eq(programs.organizationId, ws.orgId), inArray(programs.id, Array.from(new Set(wanted)))));
    const ok = new Set(mine.map((r) => r.id));
    if (scope.kind === "groups") {
      const groups = scope.groups.filter((g) => ok.has(g.programId));
      scope = groups.length ? { ...scope, groups } : { kind: "none" };
    } else if (!ok.has(scope.programId)) scope = { kind: "none" };
  }

  const typed: string[] = Array.from(
    new Set(
      [...(Array.isArray(cfg?.emails) ? cfg.emails : []), ...(Array.isArray(manualEmails) ? manualEmails : [])]
        .map(cleanMailerEmail)
        .filter((e): e is string => !!e),
    ),
  );

  if (segmentType === "custom" || scope.kind === "none") {
    return resolveForEmails(segmentType === "custom" ? typed : []);
  }

  const byEmail = new Map<string, Acc>();
  const order: string[] = [];
  const seen = new Set<string>();
  const push = (e: string | null) => {
    if (e && !seen.has(e)) {
      seen.add(e);
      order.push(e);
    }
  };

  if (scope.kind === "all") {
    // The list the segment has always had, in the order it always came —
    // each address gets its record HERE, named from its own guardian row.
    // (The first cut only noted the address and left naming to the pass at
    // the end, which walks records that exist: 3,200 parents read "Hi there".)
    // A guardian belongs to a workspace through a REAL registration in its
    // programmes; one with no registration anywhere is Friendly Manager
    // history and belongs to CUFC alone (ws.includeUntied).
    const tie = (orgFilter: ReturnType<typeof sql> | null) => sql`EXISTS (
      SELECT 1 FROM registrations tr JOIN programs tp ON tp.id = tr.program_id
       WHERE ${contacts.id} IN (tr.contact_id, tr.guardian_id)
         AND tr.status IN (${sql.join(REAL.map((st) => sql`${st}`), sql`, `)})
         ${orgFilter ? sql`AND ${orgFilter}` : sql``})`;
    const wsFilter = ws
      ? (ws.includeUntied
          ? sql`(${tie(sql`tp.organization_id = ${ws.orgId}`)} OR NOT ${tie(null)})`
          : tie(sql`tp.organization_id = ${ws.orgId}`))
      : undefined;
    const rows = await db
      .select({ email: contacts.email, firstName: contacts.firstName, lastName: contacts.lastName })
      .from(contacts)
      .where(and(eq(contacts.type, "guardian"), sql`${contacts.email} IS NOT NULL AND ${contacts.email} != ''`, wsFilter))
      .orderBy(contacts.id);
    for (const r of rows) {
      const email = cleanMailerEmail(r.email);
      if (!email) continue;
      push(email);
      setParent(acc(byEmail, email), 1, r.firstName, r.lastName);
    }
  }

  await foldRegistrations(byEmail, scope);
  for (const email of Array.from(byEmail.keys())) push(email);

  // Typed extras ride on the end, named from everything they are tied to.
  const extras = typed.filter((e) => !seen.has(e));
  if (extras.length) {
    const named = await resolveForEmails(extras);
    for (const e of named.emails) {
      const r = named.byEmail.get(e)!;
      const a = acc(byEmail, e);
      a.firstName = r.firstName;
      a.lastName = r.lastName;
      a.parentRank = r.firstName ? 1 : 0;
      for (const p of r.players) {
        addPlayer(a, `x${e}:${p.firstName} ${p.lastName}`, p.firstName, p.lastName);
        // Already described (programme, age group, age) by the inner resolve.
        const nk = `n:${p.firstName.toLowerCase()} ${p.lastName.toLowerCase()}`.trim();
        if (!a.playerInfo.has(nk)) a.playerInfo.set(nk, { programme: p.programme, optionName: p.ageGroup, dob: null, current: p.current });
        const last = a.players[a.players.length - 1];
        if (last && last.firstName === p.firstName && last.lastName === p.lastName) Object.assign(last, { programme: p.programme, ageGroup: p.ageGroup, age: p.age, current: p.current });
      }
      a.regState = Math.max(a.regState, r.registered === "current" ? 2 : r.registered === "past" ? 1 : 0) as 0 | 1 | 2;
      push(e);
    }
  }

  await fillParentNames(byEmail);
  return finish(byEmail, order);
}

/** One address, every programme — what a test send uses, so the person
 *  pressing Send sees their own children's names where a family would. */
export async function lookupMailerRecipient(email: string): Promise<MailerRecipient> {
  const clean = cleanMailerEmail(email);
  if (!clean) return { email: String(email ?? ""), firstName: null, lastName: null, players: [], registered: "none" };
  const aud = await resolveForEmails([clean]);
  return aud.byEmail.get(clean) ?? { email: clean, firstName: null, lastName: null, players: [], registered: "none" };
}
