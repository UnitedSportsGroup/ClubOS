/**
 * Southern Front — the supporters' group's free membership list.
 *
 * The group's public site (southernfront.co.nz) writes its "Join free" sign-ups
 * into the group's OWN Supabase project (table `sf_members`). ClubOS does not
 * own that table and must not copy it: this reads it LIVE over Supabase REST
 * (plain fetch, no SDK) with two server env vars, SF_SUPABASE_URL and
 * SF_SUPABASE_SERVICE_ROLE_KEY.
 *
 * 🔴 READ-ONLY in v1. No write routes.
 * 🔴 A failed read is a 503, NEVER an empty list: "no members" and "could not
 *    ask" must never look the same on the page.
 * 🔴 SIU workspace only. requireTab lets an admin/manager of ANY workspace
 *    through (canAccessTab grants every tab to that role), so the workspace in
 *    the header is checked here and anything else is a 404 — the same guard the
 *    Partners and Breweries routes use. user_agent and ip_hash are never selected.
 */
import type { Express, Request, Response } from "express";
import { requireAuth, requireTab } from "./auth";

const TAB = "southern-front";
const SIU_WORKSPACE = "south-island-united";
const SELECT =
  "id,created_at,first_name,last_name,email,phone,region,status,hold_reason,source,unsubscribed_at";
const PAGE = 1000;
const HARD_CAP = 20000;

type Member = {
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
};

class ReadFailed extends Error {}

function config(): { url: string; key: string } | null {
  const url = (process.env.SF_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = (process.env.SF_SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return url && key ? { url, key } : null;
}

/** Pages through Supabase's 1000-row cap, newest first, up to HARD_CAP rows. */
async function readMembers(cfg: { url: string; key: string }): Promise<Member[]> {
  const out: Member[] = [];
  for (let from = 0; from < HARD_CAP; from += PAGE) {
    let r: globalThis.Response;
    try {
      r = await fetch(`${cfg.url}/rest/v1/sf_members?select=${SELECT}&order=created_at.desc`, {
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          Range: `${from}-${from + PAGE - 1}`,
          "Range-Unit": "items",
        },
      });
    } catch {
      throw new ReadFailed("Could not reach the Southern Front database.");
    }
    if (!r.ok) throw new ReadFailed(`The Southern Front database answered ${r.status}.`);
    const rows = (await r.json()) as Member[];
    if (!Array.isArray(rows)) throw new ReadFailed("The Southern Front database sent something unexpected.");
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** The workspace in the header must be SIU, else 404 (never reveal the tab elsewhere). */
function siuOnly(req: Request, res: Response): boolean {
  const slug = String(req.headers["x-workspace-slug"] || "");
  if (slug !== SIU_WORKSPACE) {
    res.status(404).json({ message: "Not found" });
    return false;
  }
  return true;
}

function counts(members: Member[]) {
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  let ok = 0, held = 0, unsubscribed = 0, last7Days = 0;
  for (const m of members) {
    if (m.unsubscribed_at) unsubscribed++;
    else if (m.status === "held") held++;
    else ok++;
    if (new Date(m.created_at).getTime() >= weekAgo) last7Days++;
  }
  return { total: members.length, ok, held, unsubscribed, last7Days };
}

/** CSV cell: quote everything, and defuse spreadsheet formulas. */
function cell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function registerSouthernFrontRoutes(app: Express) {
  app.get("/api/admin/southern-front/members", requireAuth, requireTab(TAB), async (req: Request, res: Response) => {
    if (!siuOnly(req, res)) return;
    const cfg = config();
    if (!cfg) return res.json({ configured: false });
    try {
      const members = await readMembers(cfg);
      res.json({ configured: true, members, counts: counts(members) });
    } catch (e: any) {
      res.status(503).json({ message: e instanceof ReadFailed ? e.message : "Could not read the Southern Front list." });
    }
  });

  app.get("/api/admin/southern-front/members.csv", requireAuth, requireTab(TAB), async (req: Request, res: Response) => {
    if (!siuOnly(req, res)) return;
    const cfg = config();
    if (!cfg) return res.status(503).json({ message: "The Southern Front keys are not set on the server." });
    try {
      const members = await readMembers(cfg);
      const head = ["Created", "First name", "Last name", "Email", "Mobile", "Region", "Status", "Hold reason", "Source", "Unsubscribed"];
      const lines = [head.map(cell).join(",")];
      for (const m of members) {
        lines.push([
          m.created_at, m.first_name, m.last_name, m.email, m.phone, m.region,
          m.unsubscribed_at ? "unsubscribed" : m.status, m.hold_reason, m.source, m.unsubscribed_at,
        ].map(cell).join(","));
      }
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="southern-front-members.csv"');
      res.send("﻿" + lines.join("\r\n") + "\r\n");
    } catch (e: any) {
      res.status(503).json({ message: e instanceof ReadFailed ? e.message : "Could not read the Southern Front list." });
    }
  });
}
