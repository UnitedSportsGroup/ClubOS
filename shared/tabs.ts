/**
 * Canonical tab registry for ClubOS workspaces.
 *
 * Every tab a user can see in the sidebar has a slug here. The slug is what
 * gets stored in `userOrganizations.tabs` to grant access. Slugs are unique
 * per workspace type — the same slug means different things in Venue vs Group.
 *
 * Used by:
 *  - `client/src/components/app-sidebar.tsx` — to filter rendered nav
 *  - `client/src/pages/admin-team.tsx` — to render tab checkboxes per workspace
 *  - `server/middleware/require-tab.ts` — to enforce server-side
 */

export type WorkspaceType =
  | "camps"
  | "venue"
  | "league"
  | "tournament"
  | "gymnastics"
  | "group"
  | "prints"
  | "sandbox";

export interface TabDef {
  slug: string;
  title: string;
  url: string;
  /** Admin-area tab (Team, Domains, Settings). Useful for default permission presets. */
  secondary?: boolean;
}

/** Map an org slug to its workspace type. Default fallback is "camps". */
export const WORKSPACE_TYPE_BY_SLUG: Record<string, WorkspaceType> = {
  "christchurch-united": "camps",
  "south-island-united": "camps",
  "united-sports-centre": "venue",
  "mini-football-leagues": "league",
  "christchurch-international-cup": "tournament",
  "united-gymnastics": "gymnastics",
  "united-sports-group": "group",
  "united-prints": "prints",
  "sandbox": "sandbox",
};

export function workspaceTypeFor(orgSlug: string | undefined | null): WorkspaceType {
  if (!orgSlug) return "camps";
  return WORKSPACE_TYPE_BY_SLUG[orgSlug] || "camps";
}

const campsTabs: TabDef[] = [
  { slug: "dashboard", title: "Dashboard", url: "/admin" },
  // Register (POS) — one register for every brand, every programme, every
  // counter (2026-09-09). NOT super-admin-locked: selling is low blast radius;
  // refunds keep their own per-person flag. Lives in the club, venue, league,
  // tournament and group workspaces; the register sells every brand from any.
  { slug: "pos", title: "POS", url: "/admin/pos" },
  { slug: "links", title: "Links", url: "/admin/links" },
  { slug: "attribution", title: "Attribution", url: "/admin/attribution" },
  { slug: "behavior", title: "Behavior", url: "/admin/behavior" },
  { slug: "camps", title: "Camps", url: "/admin/camps" },
  { slug: "academy", title: "Academy", url: "/admin/academy" },
  { slug: "squads", title: "Squads", url: "/admin/squads" },
  { slug: "registrations", title: "Registrations", url: "/admin/registrations" },
  { slug: "contacts", title: "Contacts", url: "/admin/contacts" },
  { slug: "volunteers", title: "Volunteers", url: "/admin/volunteers" },
  // ONE mailer in this workspace (Daniel, 2026-09-09). A second sender lived
  // here as slug "cufc-mailer" / sidebar "Newsletters" (Play Predictor entrants
  // + guardian contacts) and had sent nothing in two months, while this one had
  // sent every real campaign — including the 3,830-recipient cancellation
  // notice. Two boxes that both say "send an email to families" is a way to
  // send the wrong one. Page + API remain in git history.
  { slug: "mailer", title: "Mailer", url: "/admin/mailer" },
  // Play Predictor — first-team score predictions, leaderboards + prizes.
  { slug: "predictor", title: "Play Predictor", url: "/admin/predictor" },
  // 10 years of Friendly Manager registrations + payments, imported 2026-07-14.
  { slug: "fm-history", title: "History", url: "/admin/fm-history" },
  // 11 years of FM tournaments + social leagues (imported 2026-07-17).
  { slug: "fm-competitions", title: "Competitions", url: "/admin/fm-competitions" },
  // Free open-training requests from cufc.co.nz — the invite-only funnel for
  // U9–U20 (2026-07-21). CUFC-only: filtered out of SIU's sidebar like
  // fm-history; the routes are org-scoped to CUFC regardless.
  { slug: "open-trainings", title: "Open Trainings", url: "/admin/open-trainings" },
  // Ticketed club events — the club dinner, and whatever comes next. Not
  // "events": that slug is SIU's Community Events.
  { slug: "club-events", title: "Events", url: "/admin/club-events" },
  // Sporty / NZ Football NRS — push confirmed registrations into the national
  // register (the Friendly Manager / Club Hub pathway, NZF-approved 2026-07-20).
  { slug: "sporty", title: "Sporty NRS", url: "/admin/sporty" },
  { slug: "football-institute", title: "Football Institute", url: "/admin/football-institute" },
  { slug: "analytics", title: "Analytics", url: "/admin/analytics" },
  { slug: "discounts", title: "Discounts", url: "/admin/discounts" },
  // Marketing Suite — email/SMS marketing, launched dark (SUPER_ADMIN_ONLY_TABS below).
  { slug: "marketing", title: "Marketing", url: "/admin/marketing" },
  { slug: "studio", title: "Studio", url: "/admin/studio", secondary: true },
  { slug: "esign", title: "E-Sign", url: "/admin/esign", secondary: true },
  { slug: "team", title: "Team", url: "/admin/team", secondary: true },
  { slug: "domains", title: "Domains", url: "/admin/domains", secondary: true },
  { slug: "settings", title: "Settings", url: "/admin/settings", secondary: true },
];

const venueTabs: TabDef[] = [
  { slug: "dashboard", title: "Dashboard", url: "/admin" },
  // Register (POS) — one register for every brand, every programme, every
  // counter (2026-09-09). NOT super-admin-locked: selling is low blast radius;
  // refunds keep their own per-person flag. Lives in the club, venue, league,
  // tournament and group workspaces; the register sells every brand from any.
  { slug: "pos", title: "POS", url: "/admin/pos" },
  { slug: "links", title: "Links", url: "/admin/links" },
  { slug: "attribution", title: "Attribution", url: "/admin/attribution" },
  { slug: "behavior", title: "Behavior", url: "/admin/behavior" },
  { slug: "calendar", title: "Bookings Calendar", url: "/admin/calendar" },
  { slug: "bookings", title: "Bookings", url: "/admin/bookings" },
  { slug: "booking-requests", title: "Booking Requests", url: "/admin/booking-requests" },
  { slug: "website", title: "Website", url: "/admin/website" },
  { slug: "analytics", title: "Analytics", url: "/admin/analytics" },
  { slug: "facilities", title: "Facilities", url: "/admin/facilities" },
  { slug: "addons", title: "Add-ons", url: "/admin/addons" },
  // Cleaning/consumable supplies + machines & equipment. NOT super-admin-only —
  // Riley (grounds staff) needs it once ticked for him in Team.
  { slug: "maintenance", title: "Maintenance", url: "/admin/maintenance" },
  // Energy — power, gas and water: every site, bill and payment (2026-09-23).
  // In the venue AND the group workspace: one account pays for both.
  { slug: "energy", title: "Energy", url: "/admin/energy" },
  { slug: "people", title: "People & Access", url: "/admin/people" },
  { slug: "payments", title: "Payments", url: "/admin/payments" },
  { slug: "marketing", title: "Marketing", url: "/admin/marketing" },
  { slug: "studio", title: "Studio", url: "/admin/studio", secondary: true },
  { slug: "esign", title: "E-Sign", url: "/admin/esign", secondary: true },
  { slug: "team", title: "Team", url: "/admin/team", secondary: true },
  { slug: "domains", title: "Domains", url: "/admin/domains", secondary: true },
  { slug: "settings", title: "Settings", url: "/admin/venue-settings", secondary: true },
];

const leagueTabs: TabDef[] = [
  { slug: "dashboard", title: "Dashboard", url: "/admin" },
  // Daniel + Isaac's MFL project board (2026-09-25). SEPARATE from the universal
  // Task Tracker (tt_*): own tables tb_*, own page. Locked below; Isaac by name.
  { slug: "task-board", title: "Task Tracker", url: "/admin/task-board" },
  // Register (POS) — one register for every brand, every programme, every
  // counter (2026-09-09). NOT super-admin-locked: selling is low blast radius;
  // refunds keep their own per-person flag. Lives in the club, venue, league,
  // tournament and group workspaces; the register sells every brand from any.
  { slug: "pos", title: "POS", url: "/admin/pos" },
  { slug: "links", title: "Links", url: "/admin/links" },
  { slug: "attribution", title: "Attribution", url: "/admin/attribution" },
  { slug: "behavior", title: "Behavior", url: "/admin/behavior" },
  { slug: "competitions", title: "Terms", url: "/admin/competitions" },
  { slug: "teams", title: "Teams", url: "/admin/teams" },
  // Individual-signup youth leagues (Ballers). Titled "Youth Leagues" because
  // "Academy" means nothing in this workspace — the slug has to stay `academy`
  // because that is what the route and the permission check key on.
  { slug: "academy", title: "Ballers Youth League", url: "/admin/academy" },
  { slug: "registrations", title: "Registrations", url: "/admin/registrations" },
  // Referee scoring app (mobile) + admin approvals/assignments/live feed.
  // Isaac (the MFL coordinator) needs both, so neither is super-admin-only.
  { slug: "mfl-referees", title: "Referees", url: "/admin/mfl-referees" },
  { slug: "mfl-game-feed", title: "Game Feed", url: "/admin/mfl-game-feed" },
  { slug: "mfl-media", title: "Photos", url: "/admin/mfl-media" },
  // Recruiting referees sits next to managing them. This tab is a BRAND view:
  // it shows only jobs advertised under the "mfl" brand, wherever they are
  // owned (see HIRING_WORKSPACE_BRAND in shared/hiring.ts). The same tab in the
  // group workspace shows every brand.
  { slug: "hiring", title: "Hiring", url: "/admin/hiring" },
  { slug: "payments", title: "Payments", url: "/admin/payments" },
  { slug: "discounts", title: "Discounts", url: "/admin/discounts" },
  { slug: "mailer", title: "Mailer", url: "/admin/mailer" },
  { slug: "inbox", title: "Inbox", url: "/admin/inbox" },
  { slug: "mfl-livechat", title: "Live Chat", url: "/admin/mfl-livechat" },
  { slug: "rewards", title: "Rewards", url: "/admin/rewards" },
  { slug: "loyalty", title: "Loyalty", url: "/admin/loyalty" },
  { slug: "analytics", title: "Analytics", url: "/admin/analytics" },
  { slug: "business-plan", title: "Business Plan", url: "/admin/business-plan" },
  { slug: "store", title: "Store", url: "/admin/store" },
  { slug: "marketing", title: "Marketing", url: "/admin/marketing" },
  { slug: "studio", title: "Studio", url: "/admin/studio", secondary: true },
  { slug: "esign", title: "E-Sign", url: "/admin/esign", secondary: true },
  { slug: "team", title: "Team", url: "/admin/team", secondary: true },
  { slug: "domains", title: "Domains", url: "/admin/domains", secondary: true },
  { slug: "settings", title: "Settings", url: "/admin/league-settings", secondary: true },
];

const tournamentTabs: TabDef[] = [
  { slug: "dashboard", title: "Dashboard", url: "/admin" },
  // Register (POS) — one register for every brand, every programme, every
  // counter (2026-09-09). NOT super-admin-locked: selling is low blast radius;
  // refunds keep their own per-person flag. Lives in the club, venue, league,
  // tournament and group workspaces; the register sells every brand from any.
  { slug: "pos", title: "POS", url: "/admin/pos" },
  { slug: "links", title: "Links", url: "/admin/links" },
  { slug: "attribution", title: "Attribution", url: "/admin/attribution" },
  { slug: "behavior", title: "Behavior", url: "/admin/behavior" },
  { slug: "tournaments", title: "Tournaments", url: "/admin/tournaments" },
  { slug: "clubs", title: "Clubs", url: "/admin/clubs" },
  { slug: "skills-challenge", title: "Skills Challenge", url: "/admin/skills-challenge" },
  { slug: "food-truck", title: "Food Truck", url: "/admin/food-truck" },
  { slug: "vendors", title: "Vendors", url: "/admin/vendors" },
  { slug: "volunteers", title: "Volunteers", url: "/admin/volunteers" },
  { slug: "cic-registrations", title: "Registrations", url: "/admin/cic-registrations" },
  { slug: "cic-livechat", title: "Live Chat", url: "/admin/cic-livechat" },
  { slug: "mailer", title: "Mailer", url: "/admin/mailer" }, // ONE Mailer, every workspace (2026-11-14) — was cic-mailer
  { slug: "cic-push", title: "Notifications", url: "/admin/cic-push" },
  { slug: "cic-logo-consents", title: "Logo Consents", url: "/admin/cic-logo-consents" },
  { slug: "cic-watch", title: "Watch", url: "/admin/cic-watch" },
  // Content Marketplace — live sales + engagement analytics for the CIC photo
  // store (content.cicyouth.com). Read-only dashboard; data in usg-meet.
  { slug: "cic-content-marketplace", title: "Content Marketplace", url: "/admin/cic-content-marketplace" },
  // Referees — approve referee sign-ups + assign them to games. NOT super-admin
  // locked: CIC tournament staff approve refs during the event.
  { slug: "cic-referees", title: "Referees", url: "/admin/cic-referees" },
  // CIC 7's sub-view (toggled via the Youth/7's switcher in the sidebar).
  { slug: "cic7s-registrations", title: "CIC 7's Registrations", url: "/admin/cic7s-registrations" },
  { slug: "ethnic-cup-registrations", title: "Ethnic Cup Registrations", url: "/admin/ethnic-cup-registrations" },
  // Football Fest — the 14-15 Nov festival at USC that shares the Ethnic Cup's
  // weekend. Business expo / food truck enquiries from footballfest.co.nz.
  { slug: "football-fest", title: "Football Fest", url: "/admin/football-fest" },
  // Team Pay — entered teams, their squads, who has paid, and the fill-in pool.
  // NOT super-admin locked: Isaac runs the tournaments and this is his board.
  { slug: "team-entries", title: "Team Entries", url: "/admin/team-entries" },
  // CIC 2027 packages — bookings, deposits, players and extras (packages.cicyouth.com).
  // NOT locked: Isaac and Ryan run it. Shows club manager contacts, no money secrets.
  { slug: "cic-packages", title: "Packages", url: "/admin/cic-packages" },
  { slug: "store", title: "Store", url: "/admin/store" },
  { slug: "media", title: "Media", url: "/admin/media" },
  { slug: "marketing", title: "Marketing", url: "/admin/marketing" },
  { slug: "studio", title: "Studio", url: "/admin/studio", secondary: true },
  { slug: "esign", title: "E-Sign", url: "/admin/esign", secondary: true },
  { slug: "team", title: "Team", url: "/admin/team", secondary: true },
  { slug: "domains", title: "Domains", url: "/admin/domains", secondary: true },
  { slug: "settings", title: "Settings", url: "/admin/tournament-settings", secondary: true },
];

const gymnasticsTabs: TabDef[] = [
  { slug: "dashboard", title: "Dashboard", url: "/admin" },
  { slug: "links", title: "Links", url: "/admin/links" },
  { slug: "attribution", title: "Attribution", url: "/admin/attribution" },
  { slug: "behavior", title: "Behavior", url: "/admin/behavior" },
  { slug: "programs", title: "Programs", url: "/admin/programs" },
  { slug: "cugc-registrations", title: "Registrations", url: "/admin/cugc-registrations" },
  { slug: "cugc-roll", title: "Roll", url: "/admin/cugc-roll" },
  { slug: "cugc-free-sessions", title: "Free Sessions", url: "/admin/cugc-free-sessions" },
  // Holiday camps (GymFun, Dec 2026) run on the ClubOS camp engine and bank
  // with the gym's own Stripe account (shared/camp-money-account.ts).
  { slug: "camps", title: "Holiday Camps", url: "/admin/camps" },
  { slug: "cugc-analytics", title: "Analytics", url: "/admin/cugc-analytics" },
  { slug: "cugc-inbox", title: "Inbox", url: "/admin/cugc-inbox" },
  { slug: "cugc-livechat", title: "Live Chat", url: "/admin/cugc-livechat" },
  { slug: "mailer", title: "Mailer", url: "/admin/mailer" }, // ONE Mailer, every workspace (2026-11-14) — was cugc-mailer
  { slug: "marketing", title: "Marketing", url: "/admin/marketing" },
  { slug: "studio", title: "Studio", url: "/admin/studio", secondary: true },
  { slug: "esign", title: "E-Sign", url: "/admin/esign", secondary: true },
  { slug: "team", title: "Team", url: "/admin/team", secondary: true },
  { slug: "domains", title: "Domains", url: "/admin/domains", secondary: true },
  { slug: "settings", title: "Settings", url: "/admin/gymnastics-settings", secondary: true },
];

const groupTabs: TabDef[] = [
  { slug: "dashboard", title: "Dashboard", url: "/admin" },
  // Register (POS) — one register for every brand, every programme, every
  // counter (2026-09-09). NOT super-admin-locked: selling is low blast radius;
  // refunds keep their own per-person flag. Lives in the club, venue, league,
  // tournament and group workspaces; the register sells every brand from any.
  { slug: "pos", title: "POS", url: "/admin/pos" },
  { slug: "links", title: "Links", url: "/admin/links" },
  { slug: "attribution", title: "Attribution", url: "/admin/attribution" },
  { slug: "behavior", title: "Behavior", url: "/admin/behavior" },
  { slug: "calendar", title: "Calendar", url: "/admin/calendar" },
  { slug: "projects", title: "Projects", url: "/admin/projects" },
  { slug: "content", title: "Content", url: "/admin/content" },
  { slug: "hiring", title: "Hiring", url: "/admin/hiring" },
  { slug: "sponsorship", title: "Sponsorship", url: "/admin/sponsorship" },
  { slug: "proposals", title: "Proposals", url: "/admin/proposals" },
  // Same board as CUFC → Academy → Football in Schools (see server/fis-leads-routes.ts).
  { slug: "football-in-schools", title: "Football in Schools", url: "/admin/football-in-schools" },
  { slug: "grants", title: "Grants", url: "/admin/grants" },
  { slug: "invoices", title: "Invoices", url: "/admin/invoices" },
  // Every sales invoice raised in Xero, mirrored nightly. Deliberately NOT the slug "invoices" — that one is the
  // branded payable invoice PAGES (usg_invoices) and is a different thing entirely.
  { slug: "xero-invoices", title: "Xero Invoices", url: "/admin/xero-invoices" },
  // Stripe bulk payouts decoded — which programmes, players and parents are
  // inside each bank deposit. Read-only over the Stripe API + existing rows.
  { slug: "payouts", title: "Payouts", url: "/admin/payouts" },
  { slug: "budget", title: "Budget", url: "/admin/budget" },
  // The club's chart of accounts — Victor Zoubkov's FY2026 coding structure,
  // 882 codes across thirty streams (income 01–20, expenses 21–30). This is the
  // categorisation Xero is being matched to and every transaction mapped
  // against. Locked like Budget: code 21 names eleven staff against their
  // salaries. Victor gets in by name via unlocked_tabs, not by removing the
  // lock — see SUPER_ADMIN_ONLY_TABS.
  { slug: "coding-budget", title: "Coding Budget", url: "/admin/coding-budget" },
  { slug: "cashflow", title: "Cashflow", url: "/admin/cashflow" },
  { slug: "vehicles", title: "Vehicles", url: "/admin/vehicles" },
  // Equipment Register — one responsible person per team, the gear they hold,
  // and the termly count. Locked like Vehicles (see SUPER_ADMIN_ONLY_TABS) and
  // opened to Ryan and Travis individually.
  { slug: "equipment", title: "Equipment", url: "/admin/equipment" },
  // Fines the club owes (parking, traffic, federation) and fines owed to the
  // club (disciplinary), with the notice and the payment confirmation attached
  // to each. Locked like Vehicles — it names people against money — and opened
  // to Travis individually; Daniel reaches it as a super admin.
  { slug: "fines", title: "Fines", url: "/admin/fines" },
  // The residency at 482A Yaldhurst Rd: rooms, who lives in each, what they owe,
  // and the compliance actions still open on it. Moved here from the venue
  // workspace on 2026-08-18 — these are the club's houses, not the sports
  // centre's hireable facilities, and the group workspace is where the other
  // asset registers (vehicles, invoices, budget) already live.
  //
  // 🔴 The slug stays `housing`. It is what requireTab(), the deploy canary and
  // any per-person unlocked_tabs grant key on; renaming a slug to match a UI
  // label silently revokes access. The URL and the title are the parts a human
  // reads, so those are what changed.
  { slug: "housing", title: "Accommodation", url: "/admin/accommodation" },
  { slug: "energy", title: "Energy", url: "/admin/energy" },
  // How much website traffic we send sponsors via tracked /s/{code} redirects,
  // plus a sponsor-site health check. Launched dark (SUPER_ADMIN_ONLY_TABS)
  // while Daniel shapes it.
  { slug: "sponsor-traffic", title: "Sponsor Traffic", url: "/admin/sponsor-traffic" },
  // The in-house Loom: record screen/camera in the browser, share at /v/{token}.
  // NOT super-admin-locked — the whole point is any staff member recording
  // tutorials; grant the tab per-member in Team as usual.
  { slug: "videos", title: "Videos", url: "/admin/videos" },
  // Marketing (2026-09-15, Daniel): every marketing number across the group —
  // websites, forms, ads, social — for the whole organisation, each workspace
  // and each programme. Its own slug because `marketing` is MarketingOS
  // (email/SMS), which is hidden in every sidebar. NOT locked: every figure is
  // an aggregate, with no names, emails or salaries in it.
  { slug: "marketing-hub", title: "Marketing", url: "/admin/marketing-hub" },
  // Social media (2026-11-10, Daniel): every brand's Instagram, Facebook,
  // YouTube, TikTok, X and LinkedIn in one place — accounts, stats, posts and a
  // calendar of everything ever posted. Sits under Marketing in the sidebar.
  // NOT locked: it shows what is already public on each platform, plus reach.
  { slug: "social-media", title: "Social Media", url: "/admin/social-media" },
  // Website analytics (2026-11-10, Daniel): one website in depth — visitors,
  // pages, where people came from, time on page, buttons pressed. Named so it
  // is not mistaken for "Website" (the tab that PUBLISHES news to the sites).
  { slug: "web-analytics", title: "Websites", url: "/admin/web-analytics" },
  // The other marketing channels (2026-11-10, Daniel: "the foundational stuff,
  // all built and mapped out"). REPORT tabs: nothing is sent from them. Email
  // is sent from each workspace's Mailer; these show what happened afterwards.
  // Campaigns (2026-11-10, Daniel): plan a campaign, set a revenue and sign-up
  // goal, link what ClubOS sells, and watch the goal move live; tasks, a
  // timeline, channels and split tests hang off it. Slug is `campaign-planner`
  // because "campaigns" already means email sends in two other places.
  { slug: "campaign-planner", title: "Campaigns", url: "/admin/campaigns" },
  // Ideas (2026-11-12, Daniel): the marketing ideas backlog and the plan. Every
  // idea names the Marketing section it belongs to and also shows on that page.
  { slug: "marketing-ideas", title: "Ideas", url: "/admin/marketing-ideas" },
  { slug: "paid-ads", title: "Paid Ads", url: "/admin/paid-ads" },
  { slug: "email-stats", title: "Email", url: "/admin/email-stats" },
  { slug: "sms-stats", title: "SMS", url: "/admin/sms-stats" },
  { slug: "whatsapp-stats", title: "WhatsApp", url: "/admin/whatsapp-stats" },
  // Offline marketing (2026-11-11, Daniel): registers staff keep. Signage is
  // what the club puts up or prints itself; Billboards is campaigns booked with
  // companies such as Go Media; Traditional Media is TV, radio and news outlets
  // and what has gone out through them. Under Marketing in the sidebar.
  { slug: "signage", title: "Signage", url: "/admin/signage" },
  { slug: "billboards", title: "Billboards", url: "/admin/billboards" },
  { slug: "traditional-media", title: "Traditional Media", url: "/admin/traditional-media" },
  // The rest of the marketing map (2026-11-12, Daniel). Registers staff keep,
  // except Word of Mouth and Offers & Codes, which read what checkouts record.
  // Email also holds "Other people's newsletters" (no tab of its own).
  { slug: "flyers-print", title: "Flyers & Print", url: "/admin/flyers-print" },
  { slug: "events-activations", title: "Events & Activations", url: "/admin/events-activations" },
  { slug: "search-reviews", title: "Search & Reviews", url: "/admin/search-reviews" },
  { slug: "listings", title: "Listings", url: "/admin/listings" },
  { slug: "mobile-apps", title: "Mobile Apps", url: "/admin/mobile-apps" },
  { slug: "partners-ambassadors", title: "Partners & Ambassadors", url: "/admin/partners-ambassadors" },
  { slug: "word-of-mouth", title: "Word of Mouth", url: "/admin/word-of-mouth" },
  { slug: "offers-codes", title: "Offers & Codes", url: "/admin/offers-codes" },
  { slug: "product-quality", title: "Product Quality", url: "/admin/product-quality" },
  // Branding (2026-11-11, Daniel: "branding is different to marketing"): each
  // brand's guidelines site with a working board. Its own item in the sidebar.
  { slug: "branding", title: "Branding", url: "/admin/branding" },
  // Website — every club site in one list (see cufcExtraTabs for the CUFC copy).
  { slug: "sites", title: "Website", url: "/admin/sites" },
  // Financial Insight — the club's cash P&L with what-if levers. NOT locked to super admins: whoever
  // holds the tab sees a PASSWORD screen, and no figure is served until the password is in the session.
  { slug: "finance-insight", title: "Financial Insight", url: "/admin/finance-insight" },
  { slug: "marketing", title: "Marketing", url: "/admin/marketing" },
  { slug: "studio", title: "Studio", url: "/admin/studio", secondary: true },
  { slug: "esign", title: "E-Sign", url: "/admin/esign", secondary: true },
  { slug: "team", title: "Team", url: "/admin/team", secondary: true },
  { slug: "domains", title: "Domains", url: "/admin/domains", secondary: true },
  { slug: "settings", title: "Settings", url: "/admin/settings", secondary: true },
];

const printsTabs: TabDef[] = [
  { slug: "dashboard", title: "Dashboard", url: "/admin" },
  // The planning workspace (projects/board/table/calendar/Gantt) — the
  // Monday-style layer ABOVE the production pipeline (Jobs). NOT
  // super-admin-locked: grant to Dima via Team like Quotes/Maintenance.
  { slug: "management", title: "Management", url: "/admin/print-management" },
  { slug: "links", title: "Links", url: "/admin/links" },
  { slug: "attribution", title: "Attribution", url: "/admin/attribution" },
  { slug: "behavior", title: "Behavior", url: "/admin/behavior" },
  { slug: "jobs", title: "Jobs", url: "/admin/print-jobs" },
  // Internal print requests from club staff → Dima approves into a job.
  // Deliberately NOT super-admin-locked: the point is that other staff (Travis
  // first) get this tab and nothing else in the workspace. Approving is gated
  // separately on the workspace role, not on the tab.
  { slug: "requests", title: "Requests", url: "/admin/print-requests" },
  { slug: "quotes", title: "Quotes", url: "/admin/print-quotes" },
  // Payment links — Dima puts items on a link and the customer pays by card,
  // or he asks accounts for a Xero invoice. Not locked: it is Dima's tool.
  { slug: "payment-links", title: "Payment Links", url: "/admin/print-payment-links" },
  // The FAQs on unitedprints.co.nz + inside the live-chat widget. Not
  // super-admin-locked — Dima owns this content.
  { slug: "faqs", title: "FAQs", url: "/admin/print-faqs" },
  // Every purchase the print shop makes, with its invoice PDF attached.
  { slug: "expenses", title: "Expenses", url: "/admin/print-expenses" },
  { slug: "orders", title: "Orders", url: "/admin/print-orders" },
  { slug: "materials", title: "Materials", url: "/admin/print-materials" },
  { slug: "crm", title: "CRM", url: "/admin/print-crm" },
  { slug: "sales", title: "Sales", url: "/admin/print-sales" },
  { slug: "print-livechat", title: "Live Chat", url: "/admin/print-livechat" },
  { slug: "projects", title: "Projects", url: "/admin/print-projects" },
  { slug: "analytics", title: "Analytics", url: "/admin/print-analytics" },
  { slug: "landing", title: "Landing Pages", url: "/admin/print-landing" },
  { slug: "email", title: "Mailer", url: "/admin/print-email" },
  // Every club shop's paid orders (CUFC, SIU, MFL, CIC) in one list for the
  // warehouse to pack, post or hand over — the shops left Shopify for ClubOS.
  { slug: "shop-orders", title: "Shop Orders", url: "/admin/shop-orders" },
  { slug: "warehouse", title: "Warehouse", url: "/admin/warehouse" },
  { slug: "marketing", title: "Marketing", url: "/admin/marketing" },
  { slug: "integrations", title: "Integrations", url: "/admin/integrations", secondary: true },
  { slug: "studio", title: "Studio", url: "/admin/studio", secondary: true },
  { slug: "esign", title: "E-Sign", url: "/admin/esign", secondary: true },
  { slug: "team", title: "Team", url: "/admin/team", secondary: true },
  { slug: "domains", title: "Domains", url: "/admin/domains", secondary: true },
  { slug: "settings", title: "Settings", url: "/admin/settings", secondary: true },
];

// Sandbox — shown as "Canterbury Sport" since 2026-11-11 (Daniel: "keep the stuff inside of the sandbox one but just
// rename and rebrand it to canterbury sport workspace"). The SLUG stays "sandbox" — code switches on it; the name and
// the ram logo are the organizations row. Home of the land company's numbers (United Sports Group Ltd, formerly
// Canterbury Sport Ltd); the earlier experiments (Club Dossier, Market Research) stay here.
const sandboxTabs: TabDef[] = [
  // Locked below AND limited to named people (shared/canterbury-sport.ts).
  { slug: "canterbury-sport", title: "Land Company", url: "/admin/canterbury-sport" },
  { slug: "club-dossier", title: "Club Dossier", url: "/admin/club-dossier" },
  { slug: "market-research", title: "Market Research", url: "/admin/market-research" },
  { slug: "team", title: "Team", url: "/admin/team", secondary: true },
];

export const TABS_BY_WORKSPACE_TYPE: Record<WorkspaceType, TabDef[]> = {
  camps: campsTabs,
  venue: venueTabs,
  league: leagueTabs,
  tournament: tournamentTabs,
  gymnastics: gymnasticsTabs,
  group: groupTabs,
  prints: printsTabs,
  sandbox: sandboxTabs,
};

// SIU shares the "camps" workspace type with CUFC, but has its own club-building
// tools that must NOT appear for CUFC. Appended to SIU's tab set by slug.
const siuExtraTabs: TabDef[] = [
  { slug: "licensing", title: "OFC Licensing", url: "/admin/licensing" },
  { slug: "declarations", title: "Declarations", url: "/admin/declarations" },
  { slug: "events", title: "Community Events", url: "/admin/events" },
  { slug: "membership", title: "Membership", url: "/admin/membership" },
  // SIU's native retail shop (2026-09) — the fourth brand on the shop_*
  // engine after MFL, CIC and CUFC. campsTabs itself carries no "store" slug
  // (see cufcExtraTabs above for CUFC's own copy of this same tab).
  { slug: "store", title: "Store", url: "/admin/store" },
  // Performance Hub (2026-11-14): wellness, load, GPS, availability, testing,
  // video — every source in one store. LOCKED below: it holds player health data.
  { slug: "performance", title: "Performance", url: "/admin/performance" },
  // Southern Front (2026-12): the supporters' group's free membership list,
  // read live from the group's own database. SIU workspace only.
  { slug: "southern-front", title: "Southern Front", url: "/admin/southern-front" },
];

// CUFC's native retail shop (2026-09) — the third brand on the shop_* engine
// after MFL and CIC. CUFC-only: SIU shares the "camps" workspace type but
// must NOT gain this tab (nor must United Gymnastics, a different workspace
// type entirely).
const cufcExtraTabs: TabDef[] = [
  { slug: "store", title: "Store", url: "/admin/store" },
  // Football in Schools outreach pipeline — schools + early learning centres.
  // Its own slug (not "academy") so it can be granted alone, e.g. to Connor.
  { slug: "football-in-schools", title: "Football in Schools", url: "/admin/football-in-schools" },
  // Website (2026-11-01): staff write the club site's news; the site rebuilds
  // from it. Slug `sites`, NOT `website` — that slug is the venue workspace's
  // own booking-site settings page, a different thing. The tab only lets a
  // person into the room: what they can touch is a per-SITE grant
  // (site_members, shared/sites.ts), never their workspace role.
  { slug: "sites", title: "Website", url: "/admin/sites" },
];

export function tabsForOrgSlug(orgSlug: string | undefined | null): TabDef[] {
  const base = TABS_BY_WORKSPACE_TYPE[workspaceTypeFor(orgSlug)];
  if (orgSlug === "south-island-united") {
    const main = base.filter((t) => !t.secondary);
    const secondary = base.filter((t) => t.secondary);
    return [...main, ...siuExtraTabs, ...secondary];
  }
  if (orgSlug === "christchurch-united") {
    const main = base.filter((t) => !t.secondary);
    const secondary = base.filter((t) => t.secondary);
    return [...main, ...cufcExtraTabs, ...secondary];
  }
  return base;
}

/**
 * Tabs that are locked to super_admin ONLY while the feature is under
 * construction. Bypasses the usual admin/manager/tabs-array escalations.
 * When ready to open up, remove the slug here — the rest of the permission
 * system (workspace role + tabs whitelist) takes over.
 */
export const SUPER_ADMIN_ONLY_TABS: ReadonlySet<string> = new Set([
  // SIU Performance — player wellness, load and injury data. Opened per person
  // via unlocked_tabs (Ryan, Adria). Clinical notes need a SECOND grant,
  // "performance-medical", with no super-admin bypass (shared/performance.ts).
  "performance",
  // Daniel + Isaac's MFL project board — "me and isaac's". A workspace admin
  // (Ryan, Natalia) would otherwise get it by role; Isaac holds it by name
  // (grant-unlocked-tab.ts). Justified by Daniel's own scope for it, 2026-09-25.
  "task-board",
  // ── OPENED 2026-09-03 (Daniel) ──────────────────────────────────────────
  // studio · cic-watch · market-research · store · media · sales ·
  // sponsor-traffic were all "launched dark while Daniel shapes it" and every
  // one of their comments said "remove this line to open it". Nobody ever went
  // back. The result: 21 tabs that only the super admin could see, so Daniel
  // would ship a feature, look at it, and no member of staff ever knew it
  // existed. They now follow the ordinary permission system — workspace role
  // plus the per-member `tabs` whitelist set in /admin/team.
  //
  // 🔴 What is LEFT here is left ON PURPOSE. `canAccessTab` returns true for
  // EVERY tab once a membership role is admin/manager, so deleting a line does
  // not open a tab to one person — it opens it to every admin of that
  // workspace (eight of them in United Sports Group). Everything below names
  // real people against money, an address, a bank account or a child. Grant an
  // individual with `script/grant-unlocked-tab.ts <email> <tab> <workspace>
  // --commit`; it needs no deploy and takes effect on the next request.
  "budget", // Phase 1 construction — staff salaries visible. Daniel only.
  // Coding Budget — the chart of accounts. Same reason as `budget`, and more
  // specific: code 21-01 lists eleven roles by title against a salary each
  // (Chief Executive $150,000, Academy Director $115,000, Business Development
  // Manager $72,000), and 21-04 does the same for eight contractors. Removing
  // this line would hand the club's payroll to every United Sports Group admin,
  // because a workspace admin bypasses the tabs whitelist entirely. Grant
  // Victor — or anyone else — by name with script/grant-unlocked-tab.ts; it
  // takes effect on the next request and needs no deploy.
  "coding-budget",
  // Sporty / NZF NRS push: sends children's identity data to a national
  // register, and a mis-click during UAT could create real NRS records.
  // Daniel-only until the integration passes UAT and the deeds are signed.
  "sporty",
  // The land company's loans, owners' money and bank balance. Daniel only — and named in shared/canterbury-sport.ts,
  // because a super-admin lock alone also admits Slava (Daniel, 2026-11-11: "only give me access to it for now").
  "canterbury-sport",
  "cashflow", // Club-wide cashflow insight (Xero patterns, wage-level data). Daniel only.
  "projects", // Work Management System v1 — launched dark while Daniel shapes it. Remove to open to admins/managers.
  "business-plan", // MFL business plan + who-opened-it access log — Daniel only for privacy. Remove to open to admins/managers.
  "club-dossier", // Sandbox — first-party people intelligence (PII across all programs). Daniel only.
  "invoices", // Tracked invoices — carries bank details. Daniel only while it's shaped.
  // "payouts" UNLOCKED 2026-07-23 (Daniel): the tab now follows the normal
  // permission system — workspace role + the per-member tabs whitelist set in
  // Team (first grant: Olga, USG team_member with tabs:["payouts"]).
  // Fleet — names a staff member against a licence number, a home address and
  // an FBT private-use position. STAYS LOCKED. Ryan Edwards and Travis Graham
  // were let in individually (2026-08-18) via user_organizations.unlocked_tabs,
  // because deleting this line would also hand it to the other six United
  // Sports Group admins — a workspace admin bypasses the tabs whitelist.
  // Grant the next person with script/grant-unlocked-tab.ts; no deploy needed.
  "vehicles",
  // Equipment Register — carries every coordinator's name, personal email and
  // mobile, and a per-team judgement of whether gear went missing on their
  // watch. Same reasoning as Vehicles: removing this line would hand it to all
  // eight United Sports Group admins, because a workspace admin bypasses the
  // tabs whitelist. Ryan Edwards and Travis Graham were let in individually
  // (2026-08-18) via user_organizations.unlocked_tabs. Grant the next person
  // with script/grant-unlocked-tab.ts; no deploy needed.
  "equipment",
  // Fines — names a person or a vehicle against money owed, and carries the
  // scanned notice. Same class of data as vehicles/housing. Daniel + Travis
  // only (2026-08-21), by name via user_organizations.unlocked_tabs.
  "fines",
  // Accommodation (slug `housing`): occupants' names and emails, what each owes,
  // bond, key codes for every room, and which players are still unverified.
  // Without this lock every *admin* of the group workspace would see it — the
  // tabs whitelist does not restrain a workspace admin. Same class of data as
  // budget/cashflow, plus door codes. Grant an individual with
  // script/grant-unlocked-tab.ts rather than removing this line.
  "housing",
  // Friendly Manager History — 10 years of children's enrolment records and
  // family payment history (imported 2026-07-14). Daniel-only while he shapes
  // it. Remove this line to open it to CUFC admins/managers.
  "fm-history",
  // Competitions history — carries team-manager phones/emails; Daniel-only.
  "fm-competitions",
]);

/**
 * Whether a user should see/access a given tab in a workspace.
 * Rules:
 *   - Locked tabs (SUPER_ADMIN_ONLY_TABS) → super_admin, or a person named in
 *     that membership's `unlockedTabs`. A ROLE never opens a locked tab.
 *   - super_admin always sees everything
 *   - admin or manager role → all tabs (full access regardless of tabs column)
 *   - tabs == null → all tabs (legacy default; treat as full access)
 *   - tabs is array → whitelist match
 *
 * 🔴 `membershipUnlockedTabs` is the ONLY way past the lock other than being a
 * super admin, and it is deliberately a separate column from `membershipTabs`.
 * The whitelist is bypassed entirely for an admin/manager membership (see the
 * third rule), so a locked tab granted through it would be granted to every
 * admin in the workspace — which is the whole thing the lock exists to stop.
 * It also has to be a column no other feature writes: Dima's group membership
 * carries tabs = ["budget"] from an old grant, inert only because "budget" is
 * locked, and honouring `tabs` here would have handed him the salary data.
 *
 * Omitting the argument fails CLOSED — a caller that has not been taught about
 * locked-tab grants denies access rather than leaking one.
 */
export function canAccessTab({
  globalRole,
  membershipRole,
  membershipTabs,
  membershipUnlockedTabs,
  tabSlug,
}: {
  globalRole?: string | null;
  membershipRole?: string | null;
  membershipTabs?: string[] | null;
  membershipUnlockedTabs?: string[] | null;
  tabSlug: string;
}): boolean {
  if (SUPER_ADMIN_ONLY_TABS.has(tabSlug)) {
    if (globalRole === "super_admin") return true;
    return Array.isArray(membershipUnlockedTabs) && membershipUnlockedTabs.includes(tabSlug);
  }
  if (globalRole === "super_admin") return true;
  if (membershipRole === "admin" || membershipRole === "manager") return true;
  if (membershipTabs == null) return true;
  return membershipTabs.includes(tabSlug);
}

/**
 * May this person reach a tab from ANY workspace they belong to?
 *
 * For the few tools that are ONE thing for the whole organisation but are
 * still granted per person. First: the POS register (Daniel, 2026-09-21:
 * "it works across multiple things… a system that you can just find there at
 * any time when you need it quickly"). The grant is unchanged — the POS tick
 * in Team — what changed is that the sidebar link and the API honour it from
 * whichever workspace the person is standing in.
 *
 * 🔴 A membership only counts in a workspace whose tab list actually HAS the
 * tab. `canAccessTab` answers true for ANY slug when a membership has no
 * whitelist, so without this an unrestricted member of United Prints — which
 * has no register — would be deemed a seller.
 */
export function canAccessTabAnywhere(
  globalRole: string | null | undefined,
  memberships: { slug: string; userRole?: string | null; userTabs?: string[] | null; userUnlockedTabs?: string[] | null }[],
  tabSlug: string,
): boolean {
  if (globalRole === "super_admin") return true;
  return memberships.some((m) =>
    tabsForOrgSlug(m.slug).some((t) => t.slug === tabSlug) &&
    canAccessTab({
      globalRole,
      membershipRole: m.userRole,
      membershipTabs: m.userTabs,
      membershipUnlockedTabs: m.userUnlockedTabs,
      tabSlug,
    }));
}
