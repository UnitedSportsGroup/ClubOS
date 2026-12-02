/**
 * CIC 2027 packages — HTTP. Public routes are addressed by a 128-bit token and
 * nothing else; a miss is always 404. Staff routes are the CIC workspace's
 * "Packages" tab and answer 404 to any other workspace.
 */
import type { Express, Request, Response } from "express";
import { requireAuth, requireTab } from "./auth";
import multer from "multer";
import * as pk from "./cic-packages";
import * as team from "./cic-packages-team";
import * as catalog from "./cic-packages-catalog";

const TAB = "cic-packages";
const CIC_SLUG = "christchurch-international-cup";

const SITE_ORIGINS = [
  "https://packages.cicyouth.com", "https://cicyouth.com", "https://www.cicyouth.com",
];
function setCors(req: Request, res: Response) {
  const origin = String(req.headers.origin || "");
  if (SITE_ORIGINS.includes(origin) || /^https:\/\/cic-packages[a-z0-9-]*\.vercel\.app$/.test(origin) || /^http:\/\/localhost:\d+$/.test(origin)) {
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Vary", "Origin");
  }
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type");
}
const ip = (req: Request) => (String(req.headers["x-forwarded-for"] || "").split(",")[0] || req.ip || "?").trim();
const notFound = (res: Response) => res.status(404).json({ message: "We couldn't find that." });
const fail = (res: Response, where: string, e: any) => {
  console.error(`[cic-packages ${where}]`, e?.message || e);
  res.status(500).json({ message: "Something went wrong on our side. Please try again." });
};
function answer(res: Response, r: any) {
  if (r?.error === "not_found") return notFound(res);
  if (r?.error) return res.status(400).json({ message: r.error });
  return res.json(r);
}

export function registerCicPackagesRoutes(app: Express) {
  app.use("/api/public/cic/packages", (req, res, next) => {
    setCors(req, res);
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  // The page books; ClubOS prices it again.
  app.post("/api/public/cic/packages/book", async (req, res) => {
    if (pk.rateLimited(`book:${ip(req)}`, 12)) {
      return res.status(429).json({ message: "That's a few bookings in a short time. Try again shortly, or email info@cicyouth.com." });
    }
    try { answer(res, await pk.createBooking(req.body)); } catch (e) { fail(res, "book", e); }
  });

  // Several age groups, one booking, one deposit.
  app.post("/api/public/cic/packages/book-group", async (req, res) => {
    if (pk.rateLimited(`book:${ip(req)}`, 12)) {
      return res.status(429).json({ message: "That's a few bookings in a short time. Try again shortly, or email info@cicyouth.com." });
    }
    try { answer(res, await pk.createGroupBooking(req.body)); } catch (e) { fail(res, "book group", e); }
  });
  app.get("/api/public/cic/packages/group/:token", async (req, res) => {
    try { const g = await pk.getGroup(String(req.params.token)); g ? res.json(g) : notFound(res); } catch (e) { fail(res, "group", e); }
  });
  app.post("/api/public/cic/packages/group/:token/pay", async (req, res) => {
    try { answer(res, await pk.startGroupDeposit(String(req.params.token))); } catch (e) { fail(res, "group pay", e); }
  });
  app.post("/api/public/cic/packages/group/:token/confirm", async (req, res) => {
    try { answer(res, await pk.confirmGroupPayment(String(req.params.token), Number(req.body?.paymentId))); } catch (e) { fail(res, "group confirm", e); }
  });

  // The partner catalogue the page prices from: rooms, vehicles, insurance, what is left.
  app.get("/api/public/cic/packages/catalog", async (_req, res) => {
    try { res.set("Cache-Control", "no-store"); res.json(await catalog.loadCatalog(pk.CIC_ORG_ID)); } catch (e) { fail(res, "catalog", e); }
  });
  // The server's own price for a set of choices (several teams priced in order).
  app.post("/api/public/cic/packages/quote", async (req, res) => {
    try {
      const { cleanInput, quoteAll } = await import("@shared/cic-packages-core");
      const cat = await catalog.loadCatalog(pk.CIC_ORG_ID);
      const raws = Array.isArray(req.body?.inputs) ? req.body.inputs.slice(0, 8) : [req.body?.input];
      const inputs = raws.map((r: any) => cleanInput(r, cat));
      if (inputs.some((i: any) => !i)) return res.status(400).json({ message: "Bad input." });
      res.json({ quotes: quoteAll(inputs as any, cat) });
    } catch (e) { fail(res, "quote", e); }
  });
  // The confirmation page (a team token; a grouped team answers for its whole group).
  app.get("/api/public/cic/packages/booking/:token/confirmation", async (req, res) => {
    try { const c = await pk.getConfirmation(String(req.params.token)); c ? res.json(c) : notFound(res); } catch (e) { fail(res, "confirmation", e); }
  });

  // ── the manager ──
  app.get("/api/public/cic/packages/booking/:token", async (req, res) => {
    try { const b = await team.getDashboard(String(req.params.token)); b ? res.json(b) : notFound(res); } catch (e) { fail(res, "booking", e); }
  });
  // The manager's squad list and team officials. The booking token is the authentication.
  app.post("/api/public/cic/packages/booking/:token/squad", async (req, res) => {
    try { answer(res, await team.addSquadPlayer(String(req.params.token), req.body)); } catch (e) { fail(res, "squad add", e); }
  });
  app.post("/api/public/cic/packages/booking/:token/squad/:id", async (req, res) => {
    try { answer(res, await team.updateSquadPlayer(String(req.params.token), Number(req.params.id), req.body)); } catch (e) { fail(res, "squad update", e); }
  });
  app.post("/api/public/cic/packages/booking/:token/squad/:id/remove", async (req, res) => {
    try { answer(res, await team.removeSquadPlayer(String(req.params.token), Number(req.params.id))); } catch (e) { fail(res, "squad remove", e); }
  });
  app.post("/api/public/cic/packages/booking/:token/officials", async (req, res) => {
    try { answer(res, await team.addOfficial(String(req.params.token), req.body)); } catch (e) { fail(res, "official add", e); }
  });
  app.post("/api/public/cic/packages/booking/:token/officials/:id/remove", async (req, res) => {
    try { answer(res, await team.removeOfficial(String(req.params.token), Number(req.params.id))); } catch (e) { fail(res, "official remove", e); }
  });
  app.post("/api/public/cic/packages/booking/:token/pay", async (req, res) => {
    const kind = ["deposit", "instalment", "balance"].includes(req.body?.kind) ? req.body.kind : null;
    if (!kind) return res.status(400).json({ message: "Bad payment." });
    try { answer(res, await pk.startManagerPayment(String(req.params.token), kind)); } catch (e) { fail(res, "pay", e); }
  });
  app.post("/api/public/cic/packages/booking/:token/confirm", async (req, res) => {
    try { answer(res, await pk.confirmManagerPayment(String(req.params.token), Number(req.body?.paymentId))); } catch (e) { fail(res, "confirm", e); }
  });

  // ── players ──
  app.get("/api/public/cic/packages/join/:token", async (req, res) => {
    try { const j = await pk.getJoin(String(req.params.token)); j ? res.json(j) : notFound(res); } catch (e) { fail(res, "join", e); }
  });
  app.post("/api/public/cic/packages/join/:token", async (req, res) => {
    if (pk.rateLimited(`join:${ip(req)}`, 40)) return res.status(429).json({ message: "Too many sign-ups from here just now. Try again shortly." });
    try { answer(res, await pk.registerPlayer(String(req.params.token), req.body)); } catch (e) { fail(res, "register", e); }
  });
  app.get("/api/public/cic/packages/player/:token", async (req, res) => {
    try { const p = await team.getPlayerPage(String(req.params.token)); p ? res.json(p) : notFound(res); } catch (e) { fail(res, "player", e); }
  });
  app.post("/api/public/cic/packages/player/:token/register", async (req, res) => {
    if (pk.rateLimited(`join:${ip(req)}`, 40)) return res.status(429).json({ message: "Too many sign-ups from here just now. Try again shortly." });
    try { answer(res, await team.registerListedPlayer(String(req.params.token), req.body)); } catch (e) { fail(res, "player register", e); }
  });
  // Proof of birth: one photo or PDF, held in memory, checked and re-encoded before it is stored.
  const proofUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: team.PROOF_MAX_BYTES, files: 1, fields: 4 } }).single("file");
  app.post("/api/public/cic/packages/player/:token/proof", (req, res) => {
    if (pk.rateLimited(`proof:${String(req.params.token)}`, 12)) return res.status(429).json({ message: "That's a lot of uploads. Try again in an hour, or email info@cicyouth.com." });
    proofUpload(req, res, async (err: any) => {
      if (err) return res.status(400).json({ message: err?.code === "LIMIT_FILE_SIZE" ? "That file is over 12MB. Try a smaller photo." : "We couldn't read that upload. Try again." });
      try { answer(res, await team.uploadProof(String(req.params.token), (req as any).file, req.body?.docType)); } catch (e) { fail(res, "proof", e); }
    });
  });
  app.post("/api/public/cic/packages/player/:token/interest", async (req, res) => {
    try { answer(res, await team.setInterest(String(req.params.token), req.body)); } catch (e) { fail(res, "interest", e); }
  });

  // ── parents: the team's parents link, then each family's own page ──
  app.get("/api/public/cic/packages/parents/:token", async (req, res) => {
    try { const j = await team.getParentsJoin(String(req.params.token)); j ? res.json(j) : notFound(res); } catch (e) { fail(res, "parents", e); }
  });
  app.post("/api/public/cic/packages/parents/:token/quote", async (req, res) => {
    try { answer(res, await team.quoteParents(String(req.params.token), req.body)); } catch (e) { fail(res, "parents quote", e); }
  });
  app.post("/api/public/cic/packages/parents/:token", async (req, res) => {
    if (pk.rateLimited(`parents:${ip(req)}`, 20)) return res.status(429).json({ message: "Too many sign-ups from here just now. Try again shortly." });
    try { answer(res, await team.registerParent(String(req.params.token), req.body)); } catch (e) { fail(res, "parents register", e); }
  });
  app.get("/api/public/cic/packages/parent/:token", async (req, res) => {
    try { const p = await team.getParent(String(req.params.token)); p ? res.json(p) : notFound(res); } catch (e) { fail(res, "parent", e); }
  });
  app.post("/api/public/cic/packages/parent/:token/pay", async (req, res) => {
    try { answer(res, await team.startParentPayment(String(req.params.token), req.body)); } catch (e) { fail(res, "parent pay", e); }
  });
  app.post("/api/public/cic/packages/parent/:token/confirm", async (req, res) => {
    try { answer(res, await team.confirmParentPayment(String(req.params.token), Number(req.body?.paymentId))); } catch (e) { fail(res, "parent confirm", e); }
  });
  app.post("/api/public/cic/packages/player/:token/pay", async (req, res) => {
    try { answer(res, await pk.startPlayerPayment(String(req.params.token), req.body)); } catch (e) { fail(res, "player pay", e); }
  });
  app.post("/api/public/cic/packages/player/:token/confirm", async (req, res) => {
    try { answer(res, await pk.confirmPlayerPayment(String(req.params.token), Number(req.body?.paymentId))); } catch (e) { fail(res, "player confirm", e); }
  });

  // ── staff (CIC workspace → Packages) ──
  const cicOnly = (req: Request, res: Response, next: () => void) => {
    // requireTab lets an admin of ANY workspace through; this board is CIC's.
    if (String(req.headers["x-workspace-slug"] || "") !== CIC_SLUG) return notFound(res);
    next();
  };
  app.get("/api/admin/cic-packages", requireAuth, requireTab(TAB), cicOnly, async (_req, res) => {
    try {
      res.json({
        bookings: await pk.adminList(pk.CIC_ORG_ID),
        extrasOrders: await pk.adminExtrasOrders(pk.CIC_ORG_ID),
        extras: await pk.adminExtras(pk.CIC_ORG_ID),
        interest: await team.adminInterest(pk.CIC_ORG_ID),
      });
    } catch (e) { fail(res, "admin list", e); }
  });
  app.get("/api/admin/cic-packages/bookings/:id", requireAuth, requireTab(TAB), cicOnly, async (req, res) => {
    try {
      const d = await pk.adminDetail(pk.CIC_ORG_ID, Number(req.params.id));
      d ? res.json({ ...d, ...(await team.adminMore(pk.CIC_ORG_ID, Number(req.params.id))) }) : notFound(res);
    } catch (e) { fail(res, "admin detail", e); }
  });
  // Proof of birth: a two-minute link, and who opened it is recorded.
  app.post("/api/admin/cic-packages/docs/:id/open", requireAuth, requireTab(TAB), cicOnly, async (req, res) => {
    try {
      const url = await team.adminDocUrl(pk.CIC_ORG_ID, Number(req.params.id), Number((req.session as any).userId));
      url ? res.json({ url }) : notFound(res);
    } catch (e) { fail(res, "doc open", e); }
  });
  app.post("/api/admin/cic-packages/docs/:id/review", requireAuth, requireTab(TAB), cicOnly, async (req, res) => {
    try { answer(res, await team.adminReviewDoc(pk.CIC_ORG_ID, Number(req.params.id), Number((req.session as any).userId), req.body)); } catch (e) { fail(res, "doc review", e); }
  });
  app.post("/api/admin/cic-packages/bookings/:id", requireAuth, requireTab(TAB), cicOnly, async (req, res) => {
    try { answer(res, await pk.adminUpdateBooking(pk.CIC_ORG_ID, Number(req.params.id), req.body)); } catch (e) { fail(res, "admin update", e); }
  });
  // The partner catalogue and settings.
  app.get("/api/admin/cic-packages/catalog", requireAuth, requireTab(TAB), cicOnly, async (_req, res) => {
    try { res.json(await catalog.adminCatalog(pk.CIC_ORG_ID)); } catch (e) { fail(res, "admin catalog", e); }
  });
  const save = (kind: "provider" | "room" | "vehicle" | "insurance") => async (req: Request, res: Response) => {
    const id = req.params.id ? Number(req.params.id) : undefined;
    const fn = { provider: catalog.adminSaveProvider, room: catalog.adminSaveRoom, vehicle: catalog.adminSaveVehicle, insurance: catalog.adminSaveInsurance }[kind];
    try { answer(res, await fn(pk.CIC_ORG_ID, req.body, id)); } catch (e) { fail(res, `save ${kind}`, e); }
  };
  for (const kind of ["provider", "room", "vehicle", "insurance"] as const) {
    app.post(`/api/admin/cic-packages/catalog/${kind}`, requireAuth, requireTab(TAB), cicOnly, save(kind));
    app.post(`/api/admin/cic-packages/catalog/${kind}/:id`, requireAuth, requireTab(TAB), cicOnly, save(kind));
  }
  app.post("/api/admin/cic-packages/settings", requireAuth, requireTab(TAB), cicOnly, async (req, res) => {
    try { answer(res, await catalog.adminSaveSettings(pk.CIC_ORG_ID, req.body)); } catch (e) { fail(res, "settings", e); }
  });
  app.post("/api/admin/cic-packages/extras", requireAuth, requireTab(TAB), cicOnly, async (req, res) => {
    try { answer(res, await pk.adminSaveExtra(pk.CIC_ORG_ID, req.body)); } catch (e) { fail(res, "extra new", e); }
  });
  app.post("/api/admin/cic-packages/extras/:id", requireAuth, requireTab(TAB), cicOnly, async (req, res) => {
    try { answer(res, await pk.adminSaveExtra(pk.CIC_ORG_ID, req.body, Number(req.params.id))); } catch (e) { fail(res, "extra save", e); }
  });
}
