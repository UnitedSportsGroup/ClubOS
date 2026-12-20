import { useState, useRef, useCallback, useMemo, useEffect, Fragment, lazy, Suspense } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient, workspaceFetch } from "@/lib/queryClient";
import { RecipientSearch, type PersonHit } from "@/components/mailer/recipient-search";
import { ProgrammePicker } from "@/components/mailer/programme-picker";
import { audienceLabel, termIdsFor, type AudienceCatalogue, type AudienceGroup, type AudienceTerm } from "@shared/mailer-audiences";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  Mail, Send, ChevronRight, ChevronLeft, Users, Trash2, Plus, X,
  Bold, Italic, Underline, AlignLeft, AlignCenter, AlignRight,
  List, ListOrdered, Link as LinkIcon, Image, Type, Palette,
  Eye, Loader2, CheckCircle2, AlertCircle, Upload, Heading1,
  Heading2, Minus, RotateCcw, Search,
  Paperclip, PenLine, LayoutTemplate, ArrowLeftRight,
} from "lucide-react";

import { useWorkspace } from "@/lib/workspace-context";
import { SelectInput } from "@/components/ui/select-input";
import { mailerSendersFor, defaultSenderFor, senderFrom, senderReplyTo } from "@shared/mailer-senders";
import { GroupPicker } from "@/components/mailer/group-picker";
import { settleGroupChoice, groupChoiceLabel, type GroupCatalogue, type GroupChoice } from "@shared/mailer-audiences";
import { SimpleCompose } from "@/components/mailer/simple-compose";
import { compileSimpleEmail, isSimpleDoc, signatureFor, simpleTextOf, simpleToMjml, stripSignOff, type SimpleDoc } from "@/components/mailer/simple-email";
import { LETTERHEADS } from "@/components/marketing/grapes/letterheads";
import { cleanPastedHtml } from "@/components/marketing/grapes/clean-paste";
import { AbTestCard, EMPTY_TEST, PreviewAsPicker, type PreviewRendered, type TestState } from "@/components/mailer/send-extras";
import { replaceLinkText, type MailerVariant } from "@shared/mailer-tests";

// The visual builder is a ~725KB GrapesJS bundle. Lazy so the Mailer's Setup
// and Send steps stay light and it only streams in when you reach Content.
const EmailBuilder = lazy(() => import("@/components/marketing/EmailBuilder"));

// Which brand the canvas and the starter templates dress themselves in. The
// keys are brand-themes.ts's; an unknown workspace gets the neutral theme
// rather than another club's colours.
const BRAND_BY_SLUG: Record<string, string> = {
  "christchurch-united": "cufc",
  "south-island-united": "siu",
  "mini-football-leagues": "mfl",
  "united-gymnastics": "cugc",
  "united-sports-centre": "usc",
  "christchurch-international-cup": "cic",
  "united-sports-group": "usg",
  "united-prints": "prints",
};

type Campaign = {
  id: number;
  subject: string;
  fromEmail: string;
  segmentType: string;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  status: string;
  sentAt: string | null;
  createdAt: string;
};

// The full row, fetched only when a past send is opened — this one carries the
// HTML that actually went out.
type CampaignDetail = Campaign & {
  body: string;
  /** The editable design, when the email was built in the builder. */
  bodyDoc?: unknown | null;
  replyTo: string | null;
  segmentConfig: string | null;
};

const STEPS = ["Setup", "Content", "Send"];

type SavedTemplate = { id: number; name: string; subject: string | null; updatedAt: string; createdBy: string | null };

/** An email that has not been sent yet, kept in THIS browser so a reload, a
 *  closed tab or a builder hiccup never costs someone their work. */
type LocalDraft = {
  subject: string; bodyDoc: unknown; bodyHtml: string; savedAt: string;
  /** The typed recipient list and audience ride with the email (2026-10-26) —
   *  thirty addresses typed by hand are as much work as the words. */
  recipients?: string[]; segmentType?: string;
  /** The programme pick (28 Oct 2026) — the groups and the term. */
  audience?: { groups: AudienceGroup[]; term: AudienceTerm };
};
const draftKey = (slug: string) => `clubos-mailer-draft:${slug || "default"}`;
const readDraft = (slug: string): LocalDraft | null => {
  try {
    const raw = localStorage.getItem(draftKey(slug));
    const d = raw ? JSON.parse(raw) : null;
    return d && typeof d.bodyHtml === "string" && d.bodyHtml.trim() ? d : null;
  } catch { return null; }
};
const writeDraft = (slug: string, d: LocalDraft | null) => {
  try { d ? localStorage.setItem(draftKey(slug), JSON.stringify(d)) : localStorage.removeItem(draftKey(slug)); } catch { /* private mode / full */ }
};
const niceTime = (iso: string) => new Date(iso).toLocaleString("en-NZ", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
/** The first words of an unsent email, for a draft with no subject yet — so
 *  the banner says WHAT it is, not only that it exists. An untouched template
 *  reads "Matchday. …", a blank page reads its own placeholder. */
const draftBlurb = (html: string) => {
  const words = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html)
    .replace(/<(style|script|head|title)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return words.length > 72 ? `${words.slice(0, 72).replace(/\s+\S*$/, "")}…` : words;
};
const HISTORY_PAGE = 10;

// "cic_youth_custom" → "CIC youth custom". Segment types are namespaced by the
// mailer that sent them, which is what tells CIC sends apart from camp sends.
function segmentLabel(segmentType: string) {
  const pretty = String(segmentType || "").replace(/_/g, " ").trim();
  if (!pretty) return "—";
  return pretty.replace(/^(cic|cufc|mfl|siu)\b/i, (m) => m.toUpperCase());
}

/** A sent campaign's audience as a person would say it: the programme pick's
 *  own label ("Pre-Academy: U9 · Term 4 2026") when it carries one, else the
 *  segment type prettied. */
function campaignAudience(c: { segmentType: string; segmentConfig?: unknown }): string {
  if (c.segmentType === "programme" || c.segmentType === "group") {
    try {
      const cfg: any = typeof c.segmentConfig === "string" ? JSON.parse(c.segmentConfig) : c.segmentConfig;
      if (cfg?.label) return String(cfg.label);
    } catch { /* fall through to the plain label */ }
  }
  return segmentLabel(c.segmentType);
}

function formatSentAt(c: { sentAt: string | null; createdAt: string }) {
  const stamp = c.sentAt || c.createdAt;
  return new Date(stamp).toLocaleDateString("en-NZ", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export default function AdminMailer() {
  const { toast } = useToast();
  const [step, setStep] = useState(0);
  // Custom List is the default: an email meant for a few must never go to
  // everyone because nobody changed the first card (Zach, Oct 2026).
  const [segmentType, setSegmentType] = useState("custom");
  // ONE Mailer, every workspace (2026-11-14). The workspace decides where its
  // people live: "programmes" (CUFC, SIU — the programme picker) or "groups"
  // (Gymnastics, MFL, CIC — rows of choices the server describes).
  const { currentOrg: wsOrg } = useWorkspace();
  const wsSlug = wsOrg?.slug ?? "";
  const { data: wsInfo } = useQuery<{ slug: string; kind: "programmes" | "groups"; defaultFrom: string; defaultReplyTo: string }>({
    queryKey: ["/api/admin/mailer/workspace", wsSlug],
    queryFn: async () => (await workspaceFetch("/api/admin/mailer/workspace")).json(),
    enabled: !!wsSlug,
    staleTime: 5 * 60_000,
  });
  const usesGroups = wsInfo?.kind === "groups";
  const SENDERS = mailerSendersFor(wsSlug);
  const [groupChoice, setGroupChoice] = useState<GroupChoice>({});
  // Sending to every contact needs a deliberate tick on the Send step.
  const [confirmAll, setConfirmAll] = useState(false);
  // By programme (Zach, 27 Oct 2026: "send to the 4-8s"): any mix of
  // programmes, age groups and camp editions, within a term (null = the one
  // running now) or any time.
  const [audGroups, setAudGroups] = useState<AudienceGroup[]>([]);
  const [audTerm, setAudTerm] = useState<AudienceTerm>(null);
  const { data: catalogue, isLoading: catalogueLoading } = useQuery<AudienceCatalogue>({
    queryKey: ["/api/admin/mailer/audiences", wsSlug],
    // 🔴 An explicit queryFn, never the default one: the default fetcher JOINS
    // the key into the URL, so adding wsSlug to the key (14 Nov) made this ask
    // /api/admin/mailer/audiences/christchurch-united → 404, and By Programme
    // read "Programmes could not be loaded" on CUFC for a day (Travis, Paul).
    queryFn: async () => {
      const r = await workspaceFetch("/api/admin/mailer/audiences");
      if (!r.ok) throw new Error(`${r.status}`);
      return r.json();
    },
    enabled: segmentType === "programme" && !!wsSlug,
    staleTime: 60_000,
  });
  const { data: groupCatalogue, isLoading: groupCatalogueLoading } = useQuery<GroupCatalogue>({
    queryKey: ["/api/admin/mailer/audiences", wsSlug, "groups"],
    queryFn: async () => (await workspaceFetch("/api/admin/mailer/audiences")).json(),
    enabled: segmentType === "group" && !!wsSlug,
    staleTime: 60_000,
  });
  const [manualEmails, setManualEmails] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  // Sender details (Daniel, 2026-10-25): ONE "From" dropdown that shows the
  // whole identity, and a SEPARATE "Replies go to" — an email can come from
  // Daniel while replies land with the office. Pre-selected from the person
  // signed in (Zach → grassroots@, Olga → accounts@); "Custom…" on either
  // opens a typed field.
  const [senderId, setSenderId] = useState<string>(SENDERS[0].id);
  const [customFromName, setCustomFromName] = useState(SENDERS[0].fromName);
  const [customFromEmail, setCustomFromEmail] = useState("");
  // "same" (the From address) | a sender id | "custom"
  const [replyMode, setReplyMode] = useState<string>("same");
  const [customReplyTo, setCustomReplyTo] = useState("");
  const senderTouched = useRef(false);
  const { data: me } = useQuery<{ id?: number }>({ queryKey: ["/api/auth/me"] });
  useEffect(() => {
    if (senderTouched.current || me?.id == null) return;
    setSenderId(defaultSenderFor(me.id, SENDERS).id);
    setCustomFromName(SENDERS[0].fromName);
  }, [me?.id, wsSlug]);
  const fromSender = SENDERS.find((x) => x.id === senderId) ?? null;
  const fromAddress = fromSender ? fromSender.email : customFromEmail.trim().toLowerCase();
  const fromEmail = fromSender
    ? senderFrom(fromSender)
    : (customFromName.trim() ? `${customFromName.trim()} <${fromAddress}>` : fromAddress);
  const replySender = SENDERS.find((x) => x.id === replyMode) ?? null;
  // "Same as From" means that sender's own reply inbox — a noreply@ brand
  // address answers to the brand's real inbox, never to noreply.
  const replyTo = replyMode === "same" ? (fromSender ? senderReplyTo(fromSender) : fromAddress) : replySender ? senderReplyTo(replySender) : customReplyTo.trim().toLowerCase();
  const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  const senderValid = looksLikeEmail(fromAddress) && looksLikeEmail(replyTo);

  // Attachments — the same files go to every recipient, so the total is capped
  // (server/mailer-attachments.ts says why). Read to base64 in the browser;
  // the server re-checks type and size.
  type Attachment = { filename: string; contentType: string; content: string; bytes: number };
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ATTACH_MAX_BYTES = 7 * 1024 * 1024;
  const attachedBytes = attachments.reduce((n, a) => n + a.bytes, 0);
  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const next = [...attachments];
    for (const f of Array.from(files)) {
      if (next.length >= 5) { toast({ title: "Up to 5 attachments", variant: "destructive" }); break; }
      if (next.reduce((n, a) => n + a.bytes, 0) + f.size > ATTACH_MAX_BYTES) {
        toast({ title: `"${f.name}" is too big`, description: "Attachments are capped at 7 MB in total, because every recipient gets a copy. Link to a bigger file instead.", variant: "destructive" });
        continue;
      }
      const content = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
        r.onerror = () => reject(r.error);
        r.readAsDataURL(f);
      });
      next.push({ filename: f.name, contentType: f.type || "application/octet-stream", content, bytes: f.size });
    }
    setAttachments(next);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };
  const attachmentPayload = attachments.length
    ? attachments.map(({ filename, contentType, content }) => ({ filename, contentType, content }))
    : undefined;
  const [hasEditorContent, setHasEditorContent] = useState(false);
  const { currentOrg } = useWorkspace();
  const brandKey = BRAND_BY_SLUG[currentOrg?.slug ?? ""] ?? "";

  const [bodyHtml, setBodyHtml] = useState("");
  // The editable design behind the HTML. Kept beside `bodyHtml` rather than
  // instead of it: the send only ever reads the compiled HTML, so a design that
  // fails to load can never stop an email going out.
  const [bodyDoc, setBodyDoc] = useState<unknown | null>(null);
  const [designSavedAt, setDesignSavedAt] = useState<Date | null>(null);
  // Bumped to remount the builder with a different design (a template, a past
  // email, a recovered draft) — the builder reads its starting design once.
  const [builderKey, setBuilderKey] = useState(0);
  // Two ways to make an email (Daniel, 2026-10-25): WRITE it like a Gmail, or
  // DESIGN it in the builder. "choose" is the two-card screen a fresh email
  // opens on; a loaded design decides its own mode from how it was made.
  type EditorMode = "choose" | "simple" | "design";
  const [mode, setMode] = useState<EditorMode>("choose");
  const [simpleHtml, setSimpleHtml] = useState("");
  // Remounts the compose box with a different seed (a template, a past email).
  const [simpleKey, setSimpleKey] = useState(0);
  const [simpleLetterhead, setSimpleLetterhead] = useState<string>("none");
  const letterheadTouched = useRef(false);
  // The workspace's own crest on top by default; "none" where it has no letterhead.
  useEffect(() => {
    if (letterheadTouched.current) return;
    setSimpleLetterhead(LETTERHEADS.some((l) => l.id === brandKey) ? brandKey : "none");
  }, [brandKey]);
  const orgSlug = currentOrg?.slug ?? "";
  const [recoverable, setRecoverable] = useState<LocalDraft | null>(null);
  useEffect(() => { setRecoverable(readDraft(orgSlug)); }, [orgSlug]);
  // The Mailer is often open in two tabs. A draft discarded in one must not
  // keep being offered in the other, and one saved there is offered here —
  // the browser fires `storage` in every OTHER tab when the key changes.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === draftKey(orgSlug)) setRecoverable(readDraft(orgSlug)); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [orgSlug]);
  const [textColor, setTextColor] = useState("#333333");
  const [bgColor, setBgColor] = useState("#ffffff");
  const textColorRef = useRef<HTMLInputElement>(null);
  const bgColorRef = useRef<HTMLInputElement>(null);

  // Send history — search + paging + the opened campaign.
  const [historySearch, setHistorySearch] = useState("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE);
  // ?reuse=<id> (the History page's Reuse link) opens that send, ready to copy.
  const [openCampaignId, setOpenCampaignId] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    const n = Number(new URLSearchParams(window.location.search).get("reuse"));
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  // ?to=<person keys> — the "Email" button on a profile or a Contacts row
  // (Daniel, 2026-11-03). The keys are resolved by the SERVER into the same
  // rows the recipient search returns (own address, else each parent's, named),
  // so a child with no email of their own lands as "Abbas Ahmadi · via Sumaya
  // Ahmadi". Read once, on mount: a link names people, it does not keep naming
  // them on every render.
  const [toKeys] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    const raw = new URLSearchParams(window.location.search).get("to") ?? "";
    return raw.split(",").map((k) => k.trim()).filter(Boolean);
  });
  const { data: seedPeople } = useQuery<{ people: PersonHit[] }>({
    queryKey: ["/api/admin/mailer/people", toKeys.join(",")],
    enabled: toKeys.length > 0,
    staleTime: Infinity,
    queryFn: async () => {
      const res = await workspaceFetch(`/api/admin/mailer/people?keys=${encodeURIComponent(toKeys.join(","))}`);
      if (!res.ok) throw new Error("Couldn't look that person up");
      return res.json();
    },
  });
  // A link that names people means the Custom List, whatever was chosen last.
  useEffect(() => {
    if (toKeys.length) { setSegmentType("custom"); setConfirmAll(false); }
  }, [toKeys]);
  const onSeeded = useCallback((added: PersonHit[], unreachable: PersonHit[]) => {
    // The link has done its job: drop it from the URL so a refresh, or Back,
    // does not put the same person back after they were taken off the list.
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("to");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch { /* nothing to tidy */ }
    if (unreachable.length) {
      const names = unreachable.map((p) => p.name || p.key).join(", ");
      toast({
        title: unreachable.length === 1 ? `Can't email ${names}` : `Can't email ${unreachable.length} people`,
        description: unreachable.map((p) => `${p.name || p.key}: ${p.unreachable ?? "no email on file"}`).join(" · "),
        variant: "destructive",
      });
    }
    if (added.some((p) => p.emailOwner)) {
      const via = added.filter((p) => p.emailOwner).map((p) => `${p.name} → ${p.emailOwner}`).join(" · ");
      toast({ title: "Going to the parent", description: via });
    }
  }, [toast]);

  // Debounced so typing doesn't fire a query per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setHistoryQuery(historySearch.trim());
      setHistoryLimit(HISTORY_PAGE);
    }, 250);
    return () => clearTimeout(t);
  }, [historySearch]);

  const { data: history, isFetching: historyLoading } = useQuery<{ campaigns: Campaign[]; total: number }>({
    queryKey: ["/api/admin/mailer/campaigns", historyQuery, historyLimit],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/admin/mailer/campaigns?q=${encodeURIComponent(historyQuery)}&limit=${historyLimit}`,
      );
      return res.json();
    },
    placeholderData: (prev) => prev,
  });
  const campaigns = history?.campaigns ?? [];
  const historyTotal = history?.total ?? 0;

  const { data: openCampaign, isFetching: openCampaignLoading } = useQuery<CampaignDetail>({
    queryKey: ["/api/admin/mailer/campaigns", "detail", openCampaignId],
    enabled: openCampaignId !== null,
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/admin/mailer/campaigns/${openCampaignId}`);
      return res.json();
    },
  });

  const segmentConfig = useMemo(() => {
    if (segmentType === "custom") return { emails: manualEmails };
    if (segmentType === "programme") {
      return { groups: audGroups, termIds: termIdsFor(catalogue, audTerm), label: audienceLabel(catalogue, audGroups, audTerm) };
    }
    if (segmentType === "group") {
      const choice = groupCatalogue ? settleGroupChoice(groupCatalogue, groupChoice) : groupChoice;
      return { choice, label: groupChoiceLabel(groupCatalogue, choice) };
    }
    return {};
  }, [segmentType, manualEmails, audGroups, audTerm, catalogue, groupCatalogue, groupChoice]);
  // The live count beside a group choice — the same endpoint, decider and
  // opt-out filter as the send.
  const { data: groupCount } = useQuery<{ willSend: number }>({
    queryKey: ["/api/admin/mailer/preview-recipients", "group-count", wsSlug, JSON.stringify(segmentConfig)],
    enabled: segmentType === "group" && !!groupCatalogue,
    queryFn: async () => (await apiRequest("POST", "/api/admin/mailer/preview-recipients", { segmentType, segmentConfig })).json(),
  });

  // Preview = the actual list (Daniel, 2026-10-25: a toast saying "1 recipient
  // found" is not a preview). The server reads the same audience + opt-out
  // filter the send does, and flags any address whose domain takes no mail.
  type PreviewRow = {
    email: string; firstName: string | null; lastName: string | null;
    players: { firstName: string; lastName: string; programme: string | null; ageGroup: string | null; age: number | null; current: boolean }[];
    registered: "current" | "past" | "none";
    unsubscribed: boolean;
    deliverability: { status: string; reason: string | null; suggestion: string | null };
    bounce: { kind: string; label: string; dead: boolean } | null;
  };
  type Preview = { count: number; willSend: number; unsubscribedCount: number; undeliverableCount: number; shown: number; recipients: PreviewRow[] };
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/admin/mailer/preview-recipients", { segmentType, segmentConfig }),
    onSuccess: async (res) => setPreview(await res.json()),
    onError: (e: any) => toast({ title: "Couldn't build the list", description: e?.message, variant: "destructive" }),
  });

  // ── The Send step's extras (2026-10-27) ──────────────────────────────────
  // The list is counted the moment the Send step opens — it feeds "Seen by"
  // (preview as one real person) and the test's plan ("A to 380 and B to
  // 380 now…"). Same decider as the send, so the number is the number.
  const { data: audienceList, isFetching: audienceLoading } = useQuery<Preview>({
    queryKey: ["/api/admin/mailer/preview-recipients", "send-step", segmentType, JSON.stringify(segmentConfig)],
    enabled: step === 2,
    staleTime: 60_000,
    queryFn: async () => (await apiRequest("POST", "/api/admin/mailer/preview-recipients", { segmentType, segmentConfig })).json(),
  });
  const audienceCount = audienceList ? Math.max(0, audienceList.willSend - audienceList.undeliverableCount) : null;
  const [test, setTest] = useState<TestState>(EMPTY_TEST);
  const testValid = !test.on || (
    test.b.trim().length > 0 && (
      test.kind === "subject" ? test.b.trim() !== subject.trim() : (test.target.length > 0 && test.target !== test.b.trim())
    )
  );
  const testPayload = test.on
    ? { kind: test.kind, b: test.b.trim(), target: test.kind === "link" ? test.target : undefined, samplePct: test.samplePct, waitMinutes: test.waitMinutes }
    : undefined;
  // Which real person the review shows, and which version (A or B).
  const [previewAs, setPreviewAs] = useState("");
  const [previewVariant, setPreviewVariant] = useState<MailerVariant>("A");
  const [previewRendered, setPreviewRendered] = useState<PreviewRendered | null>(null);
  const previewAsMutation = useMutation({
    mutationFn: (args: { email: string; variant: MailerVariant }) =>
      apiRequest("POST", "/api/admin/mailer/preview-as", {
        email: args.email, subject, body: bodyHtml, variant: args.variant,
        test: test.on && testValid ? { kind: test.kind, variantA: test.kind === "subject" ? subject : test.target, variantB: test.b.trim() } : undefined,
      }),
    onSuccess: async (res) => setPreviewRendered(await res.json()),
    onError: (e: any) => toast({ title: "Couldn't render that person's email", description: e?.message, variant: "destructive" }),
  });
  const previewAsKey = `${previewAs}|${previewVariant}|${test.on ? `${test.kind}|${test.target}|${test.b}` : ""}|${subject}`;
  useEffect(() => {
    if (step !== 2) return;
    if (!previewAs) { setPreviewRendered(null); return; }
    const t = setTimeout(() => previewAsMutation.mutate({ email: previewAs, variant: previewVariant }), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewAsKey, step]);
  // With nobody picked the review still shows version B locally: a subject
  // test swaps the subject line, a link test rewords the button.
  const reviewSubject = previewRendered?.subject
    ?? (test.on && test.kind === "subject" && previewVariant === "B" && test.b.trim() ? test.b.trim() : subject);
  const reviewHtml = previewRendered?.html
    ?? (test.on && test.kind === "link" && previewVariant === "B" && test.target && test.b.trim() ? replaceLinkText(bodyHtml, test.target, test.b.trim()).html : bodyHtml);

  // Subject merge tags go in AT THE CURSOR, not on the end (Daniel, 2026-10-25:
  // "I put my cursor there, and then I click the button, and it still comes
  // up at the end"). The buttons swallow mousedown so the input keeps its
  // selection; the caret is put back after the tag.
  const subjectRef = useRef<HTMLInputElement | null>(null);
  const insertSubjectTag = (tag: string) => {
    const el = subjectRef.current;
    const cur = subject;
    const start = el?.selectionStart ?? cur.length;
    const end = el?.selectionEnd ?? cur.length;
    const before = cur.slice(0, start);
    const after = cur.slice(end);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const trail = after && !/^\s/.test(after) ? " " : "";
    setSubject(`${before}${lead}${tag}${trail}${after}`);
    const caret = (before + lead + tag + trail).length;
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(caret, caret); });
  };

  // The builder hands back the doc, the compiled email-safe HTML and a plain-text
  // version in one go. `hasEditorContent` gates the Next button, so it tracks the
  // TEXT: a design of nothing but a spacer is not something to email 3,800 people.
  // The newest of everything the draft is made of, readable from any closure —
  // the save handler, the unmount flush, the tab-close flush. Assigned each
  // render below, once every piece exists.
  const latestDraft = useRef<{
    orgSlug: string; subject: string; bodyDoc: unknown; bodyHtml: string; mode: "choose" | "simple" | "design";
    simpleDoc: SimpleDoc | null; brandKey: string; recipients: string[]; segmentType: string; audience: LocalDraft["audience"];
  }>({ orgSlug: "", subject: "", bodyDoc: null, bodyHtml: "", mode: "choose", simpleDoc: null, brandKey: "", recipients: [], segmentType: "custom", audience: undefined });
  const handleDesignSave = useCallback((result: { doc: unknown; html: string; text: string }) => {
    setBodyHtml(result.html);
    setBodyDoc(result.doc);
    setHasEditorContent((result.text || "").trim().length > 0);
    setDesignSavedAt(new Date());
    // 🔴 Written to this browser NOW, not through React state: a save that
    // lands after the page has unmounted (the builder flushing on the way out)
    // still reaches the draft, where a setState would be dropped on the floor.
    const d = latestDraft.current;
    writeDraft(d.orgSlug, { subject: d.subject, bodyDoc: result.doc, bodyHtml: result.html, recipients: d.recipients, segmentType: d.segmentType, audience: d.audience, savedAt: new Date().toISOString() });
  }, []);

  // ── Loading a design: a template, a past email, a recovered draft ─────────
  const loadDesign = useCallback((d: { bodyDoc: unknown; bodyHtml: string; subject?: string | null }) => {
    setBodyDoc(d.bodyDoc ?? null);
    setBodyHtml(d.bodyHtml || "");
    setHasEditorContent((d.bodyHtml || "").replace(/<[^>]+>/g, " ").trim().length > 0);
    if (d.subject) setSubject((cur) => cur.trim() ? cur : d.subject!);
    setDesignSavedAt(new Date());
    setBuilderKey((k) => k + 1);
    // A written email opens back in the compose box; anything else (a builder
    // design, or plain HTML from before the builder) opens in the designer.
    if (isSimpleDoc(d.bodyDoc)) {
      setSimpleHtml(d.bodyDoc.html);
      setSimpleLetterhead(d.bodyDoc.letterhead ?? "none");
      letterheadTouched.current = true;
      setSimpleKey((k) => k + 1);
      setMode("simple");
    } else {
      setMode("design");
    }
  }, []);
  const hasDesign = bodyHtml.trim().length > 0;

  // ── Written email: the sign-off, the live preview, and saving as you type ──
  // The sign-off is READ off the From chosen in Setup, never typed twice: pick
  // Travis there and the email signs as Travis; change it and the sign-off
  // follows. The From itself is what the inbox shows, so they can't disagree.
  const signature = useMemo(
    () => signatureFor(fromSender ? fromSender.fromName : customFromName),
    [fromSender, customFromName],
  );
  const simpleDoc = useMemo<SimpleDoc>(
    () => ({ engine: "simple", html: simpleHtml, letterhead: simpleLetterhead === "none" ? null : simpleLetterhead, signature }),
    [simpleHtml, simpleLetterhead, signature],
  );
  const simplePreview = useMemo(
    () => (mode === "simple" && simpleTextOf(simpleHtml) ? compileSimpleEmail(simpleDoc, brandKey) : ""),
    [mode, simpleDoc, simpleHtml, brandKey],
  );
  latestDraft.current = { orgSlug, subject, bodyDoc, bodyHtml, mode, simpleDoc, brandKey, recipients: manualEmails, segmentType, audience: segmentType === "programme" ? { groups: audGroups, term: audTerm } : undefined };

  // 🔴 Nothing typed is lost to a click (Daniel, 2026-10-26: Friendly Manager
  // "if you accidentally clicked another page you lost all your writing …
  // needs to auto save as you go"). The debounced write below drops its timer
  // when the page unmounts, and a written email's last half-second of typing
  // sits uncompiled in the box. So on the way out — a sidebar click, Back, a
  // closed tab, a refresh — the draft is written from the newest state,
  // compiling the written email on the spot.
  useEffect(() => {
    const flush = () => {
      const d = latestDraft.current;
      let { bodyDoc, bodyHtml } = d;
      if (d.mode === "simple" && d.simpleDoc) {
        const text = simpleTextOf(d.simpleDoc.html);
        if (text) { bodyDoc = d.simpleDoc; bodyHtml = compileSimpleEmail(d.simpleDoc, d.brandKey); } else { bodyDoc = null; bodyHtml = ""; }
      }
      if (!bodyHtml.trim() && !d.subject.trim()) return;
      writeDraft(d.orgSlug, { subject: d.subject, bodyDoc, bodyHtml, recipients: d.recipients, segmentType: d.segmentType, audience: d.audience, savedAt: new Date().toISOString() });
    };
    window.addEventListener("pagehide", flush);
    return () => { window.removeEventListener("pagehide", flush); flush(); };
  }, []);
  // Compiles and records the email half a second after the last keystroke —
  // the same save the builder makes, so Next, the draft copy, templates and
  // the send all read one thing. An emptied box empties the email, so a blank
  // can never be sent on the strength of a stale copy.
  useEffect(() => {
    if (mode !== "simple") return;
    const text = simpleTextOf(simpleDoc.html);
    if (!text) {
      setBodyHtml("");
      setBodyDoc(null);
      setHasEditorContent(false);
      return;
    }
    const t = setTimeout(() => {
      handleDesignSave({ doc: simpleDoc, html: compileSimpleEmail(simpleDoc, brandKey), text });
    }, 500);
    return () => clearTimeout(t);
  }, [mode, simpleDoc, brandKey, handleDesignSave]);

  const startSimple = () => {
    setSimpleHtml((cur) => (cur.trim() ? cur : "Hi {{first_name}},<div><br></div><div><br></div>"));
    setSimpleKey((k) => k + 1);
    setDesignSavedAt(null);
    setMode("simple");
  };
  const startDesign = () => {
    setBuilderKey((k) => k + 1);
    setMode("design");
  };
  // Written → designer: every word travels, as a text block under the same
  // letterhead. The sendable HTML it already has stays valid until the builder
  // saves its own, so Next is not held up by a save that never comes.
  const switchToDesign = () => {
    const text = simpleTextOf(simpleHtml);
    if (text && !window.confirm("Open this email in the designer? Every word comes with you — you lay it out from there.")) return;
    if (text) {
      setBodyDoc({ engine: "grapesjs-mjml", version: 1, mjml: simpleToMjml(simpleDoc, brandKey) });
    } else {
      setBodyDoc(null);
      setBodyHtml("");
    }
    setBuilderKey((k) => k + 1);
    setMode("design");
  };
  // Designer → written: the layout is dropped and the words are kept, rebuilt
  // the way a paste is (bold, links and lists survive; tables and pictures do
  // not). The footer the designer carries is left behind — the server puts
  // one on every written email anyway.
  const switchToSimple = () => {
    if (hasDesign && !window.confirm("Switch to a written email? The layout is dropped and the words are kept.")) return;
    const words = hasDesign
      ? stripSignOff(
          cleanPastedHtml(bodyHtml)
            .replace(/<a href="\{\{unsubscribe_url\}\}"[^>]*>[^<]*<\/a>/gi, "")
            .replace(/You(?:'|&#39;|’)re receiving this because[^<]*/gi, "")
            .replace(/(<br>\s*)+$/i, ""),
          signature,
        )
      : "";
    setSimpleHtml(words);
    setSimpleKey((k) => k + 1);
    setDesignSavedAt(null);
    setMode("simple");
  };
  const confirmReplace = () =>
    !hasDesign || window.confirm("Replace the email you're working on? It can't be brought back.");

  // Keep the unsent email in this browser — every design save, subject edit
  // and change to the recipient list. (The unmount flush above catches the
  // write this timer would otherwise drop.)
  useEffect(() => {
    if (!bodyHtml.trim() && !subject.trim()) return;
    const t = setTimeout(() => {
      writeDraft(orgSlug, { subject, bodyDoc, bodyHtml, recipients: manualEmails, segmentType, audience: segmentType === "programme" ? { groups: audGroups, term: audTerm } : undefined, savedAt: new Date().toISOString() });
    }, 400);
    return () => clearTimeout(t);
  }, [orgSlug, subject, bodyDoc, bodyHtml, manualEmails, segmentType, audGroups, audTerm]);

  // ── Saved templates (this workspace) ──────────────────────────────────────
  const { data: templateList } = useQuery<{ templates: SavedTemplate[] }>({
    queryKey: ["/api/admin/mailer/templates"],
  });
  const templates = templateList?.templates ?? [];
  const [templateName, setTemplateName] = useState("");
  const [namingTemplate, setNamingTemplate] = useState(false);
  const saveTemplate = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/mailer/templates", {
        name: templateName.trim(), subject, bodyDoc, bodyHtml,
      });
      return res.json();
    },
    onSuccess: (r: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/mailer/templates"] });
      toast({ title: r.updated ? "Template updated" : "Template saved", description: `"${templateName.trim()}" is ready to reuse.` });
      setNamingTemplate(false);
    },
    onError: (e: any) => toast({ title: "Couldn't save the template", description: e?.message, variant: "destructive" }),
  });
  const openTemplate = async (id: number) => {
    if (!confirmReplace()) return;
    try {
      const res = await apiRequest("GET", `/api/admin/mailer/templates/${id}`);
      const t = await res.json();
      loadDesign({ bodyDoc: t.bodyDoc, bodyHtml: t.bodyHtml, subject: t.subject });
      setTemplateName(t.name);
      toast({ title: `Started from "${t.name}"`, description: "Edit away — the template itself is unchanged." });
    } catch (e: any) {
      toast({ title: "Couldn't open that template", description: e?.message, variant: "destructive" });
    }
  };
  const removeTemplate = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/admin/mailer/templates/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/admin/mailer/templates"] }),
  });

  // 🔴 Nothing in this page had ever called /test-send, so there was no way to
  // see your own email before 3,800 people did. It posts the real subject and
  // design through the same renderer as the live send, so what arrives is what
  // they get — unsubscribe footer and all.
  const [testEmail, setTestEmail] = useState("");
  const testMutation = useMutation({
    mutationFn: () =>
      apiRequest("POST", "/api/admin/mailer/test-send", {
        to: testEmail.trim(),
        subject,
        body: bodyHtml,
        fromEmail,
        replyTo,
        attachments: attachmentPayload,
      }),
    onSuccess: () =>
      toast({
        title: "Test sent",
        description: `Check ${testEmail.trim()} — it is the real email, marked [TEST].`,
      }),
    onError: (e: any) =>
      toast({ title: "Test failed", description: e?.message || "Could not send the test.", variant: "destructive" }),
  });

  const sendMutation = useMutation({
    mutationFn: () =>
      apiRequest("POST", "/api/admin/mailer/send", {
        subject,
        body: bodyHtml,
        bodyDoc,
        fromEmail,
        replyTo,
        segmentType,
        segmentConfig,
        manualEmails: manualEmails.length > 0 ? manualEmails : undefined,
        attachments: attachmentPayload,
        test: testPayload,
      }),
    onSuccess: async (res) => {
      const data = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/admin/mailer/campaigns"] });
      setTest(EMPTY_TEST);
      setPreviewAs("");
      setPreviewRendered(null);
      setPreviewVariant("A");
      // The send is a QUEUE now, not a burst that finishes inside the request —
      // it paces at ~1.5/s to stay under Resend's 10/s limit, so 3,861 people
      // takes about 40 minutes. Claiming "sent!" the instant the button is
      // pressed is exactly how nobody noticed 75% were being rejected.
      const skipped: string[] = [];
      if (data.suppressedCount > 0) skipped.push(`${data.suppressedCount} unsubscribed`);
      if (data.undeliverableCount > 0) skipped.push(`${data.undeliverableCount} at ${data.undeliverableCount === 1 ? "an address" : "addresses"} that can't receive mail`);
      toast({
        title: data.test ? "A/B test started" : "Sending started",
        description: data.test
          ? `${data.test.plan} Results are on the History page.${skipped.length ? ` Skipped ${skipped.join(" and ")}.` : ""}`
          : `${data.recipientCount} ${data.recipientCount === 1 ? "person" : "people"} queued. It sends steadily — watch the count on this page climb.${skipped.length ? ` Skipped ${skipped.join(" and ")}.` : ""}`,
      });
      setStep(0);
      setSubject("");
      setBodyHtml("");
      setBodyDoc(null);
      setDesignSavedAt(null);
      setAttachments([]);
      // Sent — the local copy has done its job.
      writeDraft(orgSlug, null);
      setRecoverable(null);
      setBuilderKey((k) => k + 1);
      setHasEditorContent(false);
      setMode("choose");
      setSimpleHtml("");
      setSimpleKey((k) => k + 1);
      setManualEmails([]);
      setSegmentType("custom");
      setConfirmAll(false);
      setAudGroups([]);
      setAudTerm(null);
    },
    onError: (error: any) => {
      toast({ title: "Send failed", description: error.message, variant: "destructive" });
    },
  });


  const removeManualEmail = useCallback((email: string) => {
    setManualEmails(prev => prev.filter(e => e !== email));
  }, []);


  const canProceedSetup = senderValid && (segmentType === "all" ||
    (segmentType === "programme" && audGroups.length > 0) ||
    (segmentType === "group" && !!groupCatalogue) ||
    (segmentType === "custom" && manualEmails.length > 0));

  // 🔴 Never move on with an older copy of the design: while a change is still
  // being saved (designSavedAt is cleared on every edit and set by the save),
  // Next waits — otherwise the email that goes out is missing the last edits.
  const designSettled = !!designSavedAt || bodyHtml.trim().length === 0;
  const canSend = subject.trim() && (hasEditorContent || bodyHtml.trim().length > 0) && designSettled;

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white/90" data-testid="text-mailer-title">Mailer</h1>
          <p className="text-sm text-white/40 mt-1">Build and send email campaigns to your contacts</p>
        </div>
      </div>

      <div className="flex items-center gap-2 mb-6">
        {STEPS.map((label, i) => (
          <Fragment key={label}>
            {i > 0 && <ChevronRight className="w-4 h-4 text-white/20" />}
            <button
              onClick={() => i <= step ? setStep(i) : undefined}
              // min-h-11 on a phone: these three pills are how you move between
              // steps, and 38px is under the size a thumb hits reliably.
              className={`flex items-center gap-2 px-4 py-2 min-h-11 md:min-h-0 rounded-xl text-sm font-medium transition-all ${
                i === step
                  ? "bg-blue-500/15 text-blue-400 border border-blue-500/25"
                  : i < step
                  ? "bg-white/5 text-white/60 border border-white/10 cursor-pointer hover:bg-white/10"
                  : "bg-white/[0.02] text-white/20 border border-white/5 cursor-default"
              }`}
              data-testid={`button-step-${label.toLowerCase()}`}
            >
              <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs ${
                i < step ? "bg-green-500/20 text-green-400" : i === step ? "bg-blue-500/20 text-blue-400" : "bg-white/5 text-white/20"
              }`}>
                {i < step ? "✓" : i + 1}
              </span>
              {label}
            </button>
          </Fragment>
        ))}
      </div>

      {/* An email that was never sent, kept in this browser. Offered back rather
          than silently restored — it may be a week old and no longer wanted.
          🔴 Both buttons must be SEEN to work (Daniel, 2026-10-26: "carry on
          with it and discard doesn't actually work"). Carry on used to load the
          email into memory and leave you on Setup — nothing visible, and the
          draft was re-stamped, so the banner was back on the next visit. It
          opens the Content step with the email in the box now; Discard says so. */}
      {recoverable && !hasDesign && (
        <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 border border-amber-500/25" data-testid="mailer-draft-recover">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white/85">You have an email you didn't send</p>
            <p className="text-xs text-white/45 mt-0.5 truncate">
              {recoverable.subject ? `"${recoverable.subject}"` : `"${draftBlurb(recoverable.bodyHtml)}"`} · last changed {niceTime(recoverable.savedAt)}
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              className="h-11 md:h-9 bg-blue-600 hover:bg-blue-700 text-white"
              onClick={() => {
                loadDesign(recoverable);
                // The list typed last time comes back too — unless one has
                // already been started here, which is the newer intention.
                if (recoverable.recipients?.length && manualEmails.length === 0) setManualEmails(recoverable.recipients);
                if (recoverable.segmentType && manualEmails.length === 0) { setSegmentType(recoverable.segmentType); setConfirmAll(false); }
                if (recoverable.audience && audGroups.length === 0) { setAudGroups(recoverable.audience.groups ?? []); setAudTerm(recoverable.audience.term ?? null); }
                setRecoverable(null);
                setStep(1);
              }}
              data-testid="button-draft-continue"
            >
              Carry on with it
            </Button>
            <Button
              variant="outline"
              className="h-11 md:h-9 border-white/10 text-white/60 hover:bg-white/5"
              onClick={() => {
                writeDraft(orgSlug, null);
                setRecoverable(null);
                toast({ title: "Discarded", description: "That unsent email is gone." });
              }}
              data-testid="button-draft-discard"
            >
              Discard
            </Button>
          </div>
        </div>
      )}

      {step === 0 && (
        <div className="space-y-6">
          <div className="glass-card rounded-2xl p-6 space-y-5">
            <h2 className="text-sm font-semibold text-white/70 uppercase tracking-wider">Recipients</h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-3xl">
              {[
                { key: "custom", label: "Custom List", desc: "Only the people you add" },
                usesGroups
                  ? { key: "group", label: "By Programme", desc: wsSlug === "christchurch-international-cup" ? "An event, who in it, an age group or an edition" : wsSlug === "mini-football-leagues" ? "Captains or players, by term and league — or the schools list" : "Confirmed families or free trialists by term and programme — or holiday camp families by camp, day and session" }
                  : { key: "programme", label: "By Programme", desc: "A programme, an age group or a camp — e.g. all U4–U8, all Pre-Academy, just U9" },
                { key: "all", label: "All Contacts", desc: `Everyone on ${wsOrg?.name ?? "this workspace"}'s list` },
              ].map(seg => (
                <button
                  key={seg.key}
                  onClick={() => { setSegmentType(seg.key); setConfirmAll(false); }}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    segmentType === seg.key
                      ? "bg-blue-500/10 border-blue-500/30 shadow-[0_0_12px_rgba(59,130,246,0.1)]"
                      : "bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.04]"
                  }`}
                  data-testid={`button-segment-${seg.key}`}
                >
                  <div className={`text-sm font-medium ${segmentType === seg.key ? "text-blue-400" : "text-white/70"}`}>{seg.label}</div>
                  <div className="text-xs text-white/30 mt-1">{seg.desc}</div>
                </button>
              ))}
            </div>

            {segmentType === "custom" && (
              <div className="space-y-3">
                <RecipientSearch
                  emails={manualEmails}
                  onAdd={(e) => setManualEmails(prev => prev.includes(e) ? prev : [...prev, e])}
                  onRemove={removeManualEmail}
                  label="Recipients"
                  seed={seedPeople?.people ?? null}
                  onSeeded={onSeeded}
                />
              </div>
            )}

            {segmentType === "programme" && (
              <div className="space-y-3">
                <ProgrammePicker
                  data={catalogue}
                  loading={catalogueLoading}
                  groups={audGroups}
                  onGroups={setAudGroups}
                  term={audTerm}
                  onTerm={setAudTerm}
                />
                {audGroups.length > 0 && (
                  <div className="text-sm text-white/70 px-1" data-testid="audience-summary">
                    Sending to <span className="text-blue-300 font-medium">{audienceLabel(catalogue, audGroups, audTerm)}</span>
                  </div>
                )}
              </div>
            )}

            {segmentType === "group" && (
              <GroupPicker
                data={groupCatalogue}
                loading={groupCatalogueLoading}
                choice={groupChoice}
                onChoice={setGroupChoice}
                count={groupCount?.willSend}
              />
            )}

            {segmentType !== "custom" && (
              <div className="space-y-3">
                <RecipientSearch
                  emails={manualEmails}
                  onAdd={(e) => setManualEmails(prev => prev.includes(e) ? prev : [...prev, e])}
                  onRemove={removeManualEmail}
                  label="Add anyone else (optional)"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button
                onClick={() => previewMutation.mutate()}
                variant="outline"
                className="border-white/10 text-white/60 hover:bg-white/5"
                disabled={!canProceedSetup || previewMutation.isPending}
                data-testid="button-preview-recipients"
              >
                {previewMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Users className="w-4 h-4 mr-2" />}
                Preview Recipients
              </Button>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-white/70 uppercase tracking-wider">Sender Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs text-white/40 block">From</label>
                <SelectInput
                  value={senderId}
                  onChange={(e) => { senderTouched.current = true; setSenderId(e.target.value); }}
                  className="premium-input h-11 w-full rounded-md border border-white/10 px-3"
                  data-testid="select-sender"
                >
                  {SENDERS.map((s) => <option key={s.id} value={s.id}>{senderFrom(s)}</option>)}
                  <option value="custom">Custom…</option>
                </SelectInput>
                {!fromSender && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Input value={customFromName} onChange={e => setCustomFromName(e.target.value)} placeholder="Name the inbox shows" className="premium-input text-white/80" data-testid="input-from-name" />
                    <Input value={customFromEmail} onChange={e => setCustomFromEmail(e.target.value)} placeholder="someone@cufc.co.nz" className="premium-input text-white/80" data-testid="input-from-email" />
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <label className="text-xs text-white/40 block">Replies go to</label>
                <SelectInput
                  value={replyMode}
                  onChange={(e) => setReplyMode(e.target.value)}
                  className="premium-input h-11 w-full rounded-md border border-white/10 px-3"
                  data-testid="select-reply-to"
                >
                  <option value="same">Same as From{(fromSender ? senderReplyTo(fromSender) : fromAddress) ? ` (${fromSender ? senderReplyTo(fromSender) : fromAddress})` : ""}</option>
                  {SENDERS.map((s) => <option key={s.id} value={s.id}>{senderReplyTo(s)}</option>)}
                  <option value="custom">Custom…</option>
                </SelectInput>
                {replyMode === "custom" && (
                  <Input value={customReplyTo} onChange={e => setCustomReplyTo(e.target.value)} placeholder="replies@cufc.co.nz" className="premium-input text-white/80" data-testid="input-reply-to" />
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <p className="text-xs text-white/35" data-testid="text-sender-summary">
                {senderValid
                  ? <>Sends from <span className="text-white/60">{fromEmail}</span>{replyTo !== fromAddress && <> · replies to <span className="text-white/60">{replyTo}</span></>}</>
                  : "Enter a valid From and reply address to continue."}
              </p>
              <Button
                onClick={() => setStep(1)}
                disabled={!canProceedSetup}
                className="h-11 md:h-9 bg-blue-600 hover:bg-blue-700 text-white"
                data-testid="button-next-content"
              >
                Next: Content
                <ChevronRight className="w-4 h-4 ml-2" />
              </Button>
            </div>
          </div>

          {/* Send history lives on its own page — sidebar Mailer → History
              (Daniel, 2026-10-14: removed from here, link and all). */}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          {/* Subject — one row, the quick tags beside the line (Daniel,
              2026-10-25: "move the insert name stuff next to the subject line,
              just up top, so it doesn't take as much space"). */}
          <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="mailer-subject-card">
            <label htmlFor="mailer-subject" className="text-xs font-semibold text-white/50 uppercase tracking-wider shrink-0">Subject</label>
            <Input
              id="mailer-subject"
              ref={subjectRef}
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder="What's this email about?"
              className="premium-input text-white/80 text-base h-11 flex-1 min-w-[240px]"
              data-testid="input-subject"
            />
            <div className="flex flex-wrap items-center gap-1.5" data-testid="subject-merge-hint">
              <span className="text-xs text-white/40">Insert</span>
              {([
                ["First name", "{{first_name}}"],
                ["Player first name", "{{player_first_name}}"],
              ] as const).map(([label, tag]) => (
                <button
                  key={tag}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertSubjectTag(tag)}
                  className="rounded-full border border-white/10 px-3 min-h-11 md:min-h-9 text-xs font-medium text-white/70 hover:bg-white/5"
                  title={`Adds ${tag} — swapped for each recipient at send`}
                  data-testid={`button-subject-tag-${tag.replace(/[{}]/g, "")}`}
                >
                  + {label}
                </button>
              ))}
            </div>
          </div>

          {/* Two ways to make the email (Daniel, 2026-10-25): write it like a
              Gmail, or design it. Most office comms are the first; the second
              is for the email that has to look like the club. */}
          {mode === "choose" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="mailer-mode-chooser">
              <button
                type="button"
                onClick={startSimple}
                className="glass-card rounded-2xl p-5 text-left border border-transparent hover:border-blue-500/40 transition-colors"
                data-testid="button-mode-simple"
              >
                <div className="flex items-start gap-3">
                  <span className="w-10 h-10 rounded-xl bg-blue-500/15 text-blue-400 flex items-center justify-center shrink-0"><PenLine className="w-5 h-5" /></span>
                  <div className="min-w-0">
                    <div className="text-base font-semibold text-white/90">Write an email</div>
                    <div className="text-xs text-white/45 mt-1 leading-relaxed">Like Gmail. Type it, bold a line, add a link. It goes out on the club letterhead with your sign-off.</div>
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={startDesign}
                className="glass-card rounded-2xl p-5 text-left border border-transparent hover:border-blue-500/40 transition-colors"
                data-testid="button-mode-design"
              >
                <div className="flex items-start gap-3">
                  <span className="w-10 h-10 rounded-xl bg-violet-500/15 text-violet-400 flex items-center justify-center shrink-0"><LayoutTemplate className="w-5 h-5" /></span>
                  <div className="min-w-0">
                    <div className="text-base font-semibold text-white/90">Design an email</div>
                    <div className="text-xs text-white/45 mt-1 leading-relaxed">Sections, pictures, buttons and columns. Start from a template or a blank page.<span className="md:hidden"> Best on a laptop.</span></div>
                  </div>
                </div>
              </button>
            </div>
          )}

          {mode !== "choose" && (
            <div className="glass-card rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm text-white/70 min-w-0">
                  {mode === "simple"
                    ? <PenLine className="w-4 h-4 text-blue-400" />
                    : <LayoutTemplate className="w-4 h-4 text-violet-400" />}
                  <span className="font-medium" data-testid="text-editor-mode">{mode === "simple" ? "Written email" : "Designed email"}</span>
                  {designSavedAt && (
                    <span
                      className="text-xs text-emerald-400/80 flex items-center gap-1.5 ml-2"
                      data-testid="text-design-saved"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Saved {designSavedAt.toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" })}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={mode === "simple" ? switchToDesign : switchToSimple}
                  className="inline-flex items-center gap-1.5 text-xs text-white/50 hover:text-white/85 min-h-11 md:min-h-8 px-2 rounded-md hover:bg-white/5"
                  data-testid="button-switch-mode"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  {mode === "simple" ? "Open in the designer instead" : "Switch to a written email"}
                </button>
              </div>

              {mode === "simple" ? (
                <SimpleCompose
                  key={simpleKey}
                  initialHtml={simpleHtml}
                  onChange={(h) => { setSimpleHtml(h); setDesignSavedAt(null); }}
                  letterhead={simpleLetterhead}
                  onLetterhead={(id) => { letterheadTouched.current = true; setSimpleLetterhead(id); setDesignSavedAt(null); }}
                  signature={signature}
                  previewHtml={simplePreview}
                />
              ) : (
                /* A definite height, but ONLY from md up. The three-pane shell
                   (palette · canvas · inspector) collapses to nothing inside an
                   auto-height parent, so on a laptop it gets 78vh — tall enough to
                   work in, short enough to leave Back/Next on screen.
                   🔴 Below 768px the builder swaps itself for the plain-HTML
                   fallback, which is ~950px of notice + editor + preview: inside a
                   fixed box with overflow-hidden the preview was cut off entirely
                   and could not be scrolled to. Height and clipping are therefore
                   desktop-only, and `md` here MUST stay in step with
                   useIsNarrow(767) in EmailBuilder — they are the same boundary.
                   🔴 A fixed box the builder FILLS (fillParent), clipped so the
                   browser can never scroll it to chase the caret — the Save bar
                   sliding off the top on paste (Zach, 2026-09-30) was this box
                   scrolling itself. The builder's canvas scrolls; this does not. */
                <div
                  className="rounded-xl border border-white/10 bg-white md:overflow-hidden md:[overflow:clip] md:h-[78vh] md:min-h-[600px]"
                  data-testid="email-builder"
                  onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop) el.scrollTop = 0; }}
                >
                  <Suspense
                    fallback={
                      <div className="h-full flex items-center justify-center gap-2 text-sm text-gray-500">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Loading the builder…
                      </div>
                    }
                  >
                    <EmailBuilder
                      key={builderKey}
                      fillParent
                      autoSave
                      workspaceId={currentOrg?.id ?? 1}
                      brandKey={brandKey}
                      initialDoc={bodyDoc}
                      initialHtml={bodyHtml}
                      openOnGallery={!bodyDoc}
                      onSave={handleDesignSave}
                      onDirty={() => setDesignSavedAt(null)}
                    />
                  </Suspense>
                </div>
              )}

              {!designSavedAt && bodyHtml.trim().length > 0 && (
                <p className="text-xs text-amber-400/70 flex items-center gap-1.5" data-testid="text-design-unsaved">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {mode === "simple"
                    ? "Saving…"
                    : "Saving your changes… (finish the text you're editing — click anywhere outside it)"}
                </p>
              )}

              {/* Attachments — at the foot of the email, where Gmail keeps the
                  paperclip. PDFs, images, documents; the same files to everyone. */}
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]" data-testid="mailer-attachments-bar">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.ics"
                  className="hidden"
                  onChange={(e) => addFiles(e.target.files)}
                  data-testid="input-attachments"
                />
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-11 md:h-9 text-white/70 hover:bg-white/5 px-2"
                  data-testid="button-add-attachment"
                >
                  <Paperclip className="w-4 h-4 mr-1.5" />
                  Attach a file
                </Button>
                {attachments.length === 0 ? (
                  <span className="text-xs text-white/30">PDFs, images, Word, Excel — up to 7 MB in total.</span>
                ) : (
                  <>
                    {attachments.map((a, i) => (
                      <span key={`${a.filename}-${i}`} className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.03] pl-3 text-xs text-white/80" data-testid={`attachment-${i}`}>
                        {a.filename}
                        <span className="ml-1.5 text-white/40">{a.bytes >= 1048576 ? `${(a.bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(a.bytes / 1024))} KB`}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${a.filename}`}
                          onClick={() => setAttachments((xs) => xs.filter((_, j) => j !== i))}
                          className="px-2.5 min-h-11 md:min-h-9 text-white/30 hover:text-red-400"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <span className="text-xs text-white/40">{(attachedBytes / 1048576).toFixed(1)} of 7 MB</span>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Templates — their own section (Daniel, 2026-10-25: "that needs just
              a separate section"). Start from one, or keep this email as one.
              A template opens in the mode it was made in. */}
          <div className="glass-card rounded-2xl p-4 space-y-2" data-testid="mailer-templates-bar">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-white/50 uppercase tracking-wider">Templates</h2>
              <div className="flex items-center gap-2">
                {namingTemplate ? (
                  <form
                    className="flex items-center gap-2"
                    onSubmit={(e) => { e.preventDefault(); if (templateName.trim()) saveTemplate.mutate(); }}
                  >
                    <Input
                      autoFocus
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                      placeholder="e.g. Term 4 welcome"
                      maxLength={120}
                      className="premium-input h-11 md:h-9 w-48 text-sm"
                      data-testid="input-template-name"
                    />
                    <Button type="submit" disabled={!templateName.trim() || saveTemplate.isPending || !designSettled}
                            className="h-11 md:h-9 bg-blue-600 hover:bg-blue-700 text-white" data-testid="button-template-save">
                      {saveTemplate.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
                    </Button>
                    <Button type="button" variant="ghost" className="h-11 md:h-9 text-white/50" onClick={() => setNamingTemplate(false)}>Cancel</Button>
                  </form>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!hasDesign || !designSettled}
                    onClick={() => setNamingTemplate(true)}
                    className="h-11 md:h-9 border-white/10 text-white/70 hover:bg-white/5"
                    title={!hasDesign ? "Write or design an email first" : !designSettled ? "Saving your changes…" : "Keep this email to reuse"}
                    data-testid="button-save-as-template"
                  >
                    Save this email as a template
                  </Button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {templates.length === 0 ? (
                <span className="text-xs text-white/30">None yet — write or design an email, then keep it as one.</span>
              ) : (
                templates.slice(0, 12).map((t) => (
                  <span key={t.id} className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.03]">
                    <button
                      type="button"
                      onClick={() => openTemplate(t.id)}
                      className="px-3 min-h-11 md:min-h-9 text-xs font-medium text-white/80 hover:text-white"
                      title={`Start from "${t.name}"${t.createdBy ? ` — saved by ${t.createdBy}` : ""}`}
                      data-testid={`button-template-${t.id}`}
                    >
                      {t.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove template ${t.name}`}
                      onClick={() => { if (window.confirm(`Remove the template "${t.name}"? Emails already sent are not affected.`)) removeTemplate.mutate(t.id); }}
                      className="pr-3 pl-1 min-h-11 md:min-h-9 min-w-9 text-white/30 hover:text-red-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))
              )}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <Button
              onClick={() => setStep(0)}
              variant="outline"
              className="h-11 md:h-9 border-white/10 text-white/60 hover:bg-white/5"
              data-testid="button-back-setup"
            >
              <ChevronLeft className="w-4 h-4 mr-2" />
              Back
            </Button>
            <Button
              onClick={() => setStep(2)}
              disabled={!canSend}
              className="h-11 md:h-9 bg-blue-600 hover:bg-blue-700 text-white"
              data-testid="button-next-send"
            >
              Next: Review & Send
              <ChevronRight className="w-4 h-4 ml-2" />
            </Button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="glass-card rounded-2xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-white/70 uppercase tracking-wider">Review Campaign</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="text-xs text-white/40 mb-1">
                  Subject{test.on && test.kind === "subject" && test.b.trim() ? ` — version ${previewVariant}` : ""}{previewRendered ? " — as this person sees it" : ""}
                </div>
                <div className="text-sm text-white/80" data-testid="text-review-subject">{reviewSubject}</div>
              </div>
              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="text-xs text-white/40 mb-1">From</div>
                <div className="text-sm text-white/80" data-testid="text-review-from">{fromEmail}</div>
              </div>
              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="text-xs text-white/40 mb-1">Segment</div>
                <div className="text-sm text-white/80 capitalize" data-testid="text-review-segment">
                  {segmentType === "all" ? "All contacts" :
                   segmentType === "programme" ? audienceLabel(catalogue, audGroups, audTerm) : segmentType === "group" ? groupChoiceLabel(groupCatalogue, groupChoice) :
                   `Custom (${manualEmails.length} emails)`}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="text-xs text-white/40 mb-1">Reply To</div>
                <div className="text-sm text-white/80" data-testid="text-review-reply">{replyTo}</div>
              </div>
              {attachments.length > 0 && (
                <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                  <div className="text-xs text-white/40 mb-1">Attachments</div>
                  <div className="text-sm text-white/80" data-testid="text-review-attachments">{attachments.map((a) => a.filename).join(", ")}</div>
                </div>
              )}
            </div>

            {/* The review as ONE person's inbox (Daniel, 2026-10-27: "send-time
                preview per recipient"): pick anyone on the list and the greeting,
                the player tag and the subject become theirs. */}
            <PreviewAsPicker
              people={audienceList?.recipients ?? null}
              loading={audienceLoading && !audienceList}
              value={previewAs}
              onChange={setPreviewAs}
              rendered={previewRendered}
              variant={previewVariant}
              onVariant={setPreviewVariant}
              hasTest={test.on && testValid}
              rendering={previewAsMutation.isPending}
            />

            <div className="rounded-xl border border-white/10 overflow-hidden">
              <div className="bg-gray-50 p-4">
                {/* An iframe, not a div. The builder compiles a COMPLETE email
                    document; dropping one into a div makes the browser discard
                    its html/head/body and leaks the email's CSS into the admin,
                    so the review would not show what the recipient gets. */}
                <iframe
                  title="Email preview"
                  srcDoc={reviewHtml}
                  sandbox=""
                  className="w-full max-w-[640px] mx-auto block bg-white rounded-lg shadow-sm border border-gray-100"
                  style={{ height: 560 }}
                  data-testid="iframe-review-preview"
                />
              </div>
            </div>
          </div>

          <AbTestCard subject={subject} bodyHtml={bodyHtml} test={test} onChange={setTest} audienceCount={audienceCount} />

          <div className="glass-card rounded-2xl p-4 space-y-2">
            <h2 className="text-sm font-semibold text-white/70 uppercase tracking-wider">Send yourself a test first</h2>
            <p className="text-xs text-white/35">
              The same email the list gets, subject prefixed with [TEST]. Worth doing every time —
              it is the only place a broken image or an ugly line break shows up before it is too late.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Input
                type="email"
                value={testEmail}
                onChange={(e) => setTestEmail(e.target.value)}
                placeholder="you@cufc.co.nz"
                className="premium-input text-white/80 flex-1 min-w-[220px]"
                data-testid="input-test-email"
              />
              <Button
                variant="outline"
                onClick={() => testMutation.mutate()}
                disabled={!testEmail.includes("@") || !bodyHtml.trim() || testMutation.isPending}
                className="h-11 md:h-9 border-white/10 text-white/70 hover:bg-white/5"
                data-testid="button-send-test"
              >
                {testMutation.isPending ? (
                  <><Loader2 className="w-4 h-4 animate-spin mr-2" />Sending…</>
                ) : (
                  <><Eye className="w-4 h-4 mr-2" />Send test</>
                )}
              </Button>
            </div>
          </div>

          {segmentType === "all" && (
            <label className="flex items-start gap-3 p-4 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] cursor-pointer" data-testid="confirm-send-all">
              <input
                type="checkbox"
                checked={confirmAll}
                onChange={(e) => setConfirmAll(e.target.checked)}
                className="mt-0.5 w-5 h-5 accent-amber-600"
                data-testid="checkbox-confirm-all"
              />
              <span className="text-sm text-white/80">
                <strong>This goes to every contact</strong>, not a few people. Tick to confirm that's what you mean.
                To email only some people, go back to Setup and choose Custom List.
              </span>
            </label>
          )}

          <div className="flex items-center justify-between">
            <Button
              onClick={() => setStep(1)}
              variant="outline"
              className="h-11 md:h-9 border-white/10 text-white/60 hover:bg-white/5"
              data-testid="button-back-content"
            >
              <ChevronLeft className="w-4 h-4 mr-2" />
              Back
            </Button>
            <Button
              onClick={() => sendMutation.mutate()}
              disabled={sendMutation.isPending || (segmentType === "all" && !confirmAll) || !testValid}
              title={!testValid ? "Finish the test's second version, or untick it" : undefined}
              className="h-11 md:h-9 bg-gradient-to-r from-green-600 to-green-700 hover:from-green-700 hover:to-green-800 text-white px-6"
              data-testid="button-send-campaign"
            >
              {sendMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  Sending...
                </>
              ) : (
                <>
                  <Send className="w-4 h-4 mr-2" />
                  {test.on ? "Send A/B test" : "Send Campaign"}
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      <Dialog open={preview !== null} onOpenChange={o => { if (!o) setPreview(null); }}>
        <DialogContent className="max-w-2xl p-0 overflow-hidden" data-testid="dialog-preview-recipients">
          {preview && (
            <div className="flex flex-col max-h-[80vh] min-w-0">
              <div className="px-5 pt-5 pb-3 border-b border-white/[0.06]">
                <DialogTitle className="text-base font-semibold text-white/90">
                  {/* Honest headcount: nobody at a dead domain "gets" anything. */}
                  {(() => { const n = Math.max(0, preview.willSend - preview.undeliverableCount); return n === 1 ? "1 person will get this email" : `${n.toLocaleString()} people will get this email`; })()}
                </DialogTitle>
                <div className="text-xs text-white/45 mt-1 flex flex-wrap gap-x-3 gap-y-1">
                  {preview.unsubscribedCount > 0 && <span className="text-amber-300/80">{preview.unsubscribedCount} unsubscribed — skipped</span>}
                  {preview.undeliverableCount > 0 && <span className="text-red-300/80">{preview.undeliverableCount} {preview.undeliverableCount === 1 ? "address" : "addresses"} can't receive mail</span>}
                  {preview.count > preview.shown && <span>Showing the first {preview.shown} of {preview.count.toLocaleString()}</span>}
                  {preview.unsubscribedCount === 0 && preview.undeliverableCount === 0 && preview.count <= preview.shown && <span>Names come from the family's registration; children are who {"{{player_first_name}}"} will say.</span>}
                </div>
              </div>
              <div className="overflow-y-auto overflow-x-hidden min-w-0">
                {preview.recipients.map((r) => {
                  const name = [r.firstName, r.lastName].filter(Boolean).join(" ");
                  const bad = r.deliverability.status === "no_domain" || r.deliverability.status === "bad_syntax" || !!r.bounce?.dead;
                  const typo = r.deliverability.status === "typo";
                  return (
                    <div key={r.email} className={`px-5 py-2 border-b border-white/[0.04] last:border-0 min-w-0 ${r.unsubscribed || bad ? "opacity-60" : ""}`} data-testid={`preview-row-${r.email}`}>
                      <div className="flex items-center gap-2 min-w-0 overflow-hidden whitespace-nowrap h-5">
                        <span className="text-[13px] text-white/90 truncate min-w-[4rem]">{name || <span className="text-white/35">No name on file</span>}</span>
                        {/* Registered now · past only · nothing on file. */}
                        {r.registered === "current" && <span className="text-[10px] px-1.5 h-4 rounded-full bg-emerald-500/10 text-emerald-300 flex items-center shrink-0">Registered</span>}
                        {r.registered === "past" && <span className="text-[10px] px-1.5 h-4 rounded-full bg-white/[0.06] text-white/45 flex items-center shrink-0">Not currently registered</span>}
                        {r.registered === "none" && <span className="text-[10px] px-1.5 h-4 rounded-full bg-white/[0.06] text-white/35 flex items-center shrink-0">No registrations</span>}
                        {r.players.length > 0 && (
                          <span className="flex items-center gap-1 min-w-0 overflow-hidden">
                            {/* In a programme now → the age group and the programme; otherwise their age. */}
                            {r.players.slice(0, 3).map((p) => (
                              <span key={`${p.firstName} ${p.lastName}`} className="text-[10px] px-1.5 h-4 rounded-full bg-white/[0.06] text-white/60 flex items-center gap-1 shrink-0">
                                {p.firstName} {p.lastName}
                                {p.current && p.ageGroup && <span className="text-emerald-300/90">{p.ageGroup}</span>}
                                {p.current && p.programme && <span className="text-white/40">{p.programme}</span>}
                                {!p.current && p.age != null && <span className="text-white/40">{p.age} yrs</span>}
                                {!p.current && p.age == null && p.ageGroup && <span className="text-white/40">{p.ageGroup}</span>}
                              </span>
                            ))}
                            {r.players.length > 3 && <span className="text-[10px] px-1.5 h-4 rounded-full bg-white/[0.06] text-white/45 flex items-center shrink-0">+{r.players.length - 3}</span>}
                          </span>
                        )}
                        {r.unsubscribed && <span className="text-[10px] px-1.5 h-4 rounded-full bg-amber-500/10 text-amber-300 flex items-center shrink-0">Unsubscribed</span>}
                        {bad && <span className="text-[10px] px-1.5 h-4 rounded-full bg-red-500/10 text-red-300 flex items-center shrink-0">{r.bounce?.dead ? "Bounced before" : "Can't receive mail"}</span>}
                        {!bad && r.bounce && <span className="text-[10px] px-1.5 h-4 rounded-full bg-amber-500/10 text-amber-300 flex items-center shrink-0">Bounced before</span>}
                        {typo && <span className="text-[10px] px-1.5 h-4 rounded-full bg-amber-500/10 text-amber-300 flex items-center shrink-0">{r.deliverability.reason}</span>}
                      </div>
                      <div className="text-[11px] mt-0.5 truncate">
                        <span className="text-blue-300/70">{r.email}</span>
                        {bad && r.deliverability.reason && <span className="text-white/35"> · {r.deliverability.reason}</span>}
                        {r.bounce && <span className="text-white/35"> · {r.bounce.label}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="px-5 py-3 border-t border-white/[0.06] flex justify-end">
                <Button variant="outline" className="border-white/10 text-white/60 hover:bg-white/5" onClick={() => setPreview(null)} data-testid="button-close-preview">Close</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={openCampaignId !== null} onOpenChange={o => { if (!o) setOpenCampaignId(null); }}>
        <DialogContent className="max-w-3xl bg-[#0a0f1a] border border-white/10 text-white/90 max-h-[85vh] overflow-y-auto">
          <DialogTitle className="text-base font-semibold text-white/90 pr-8 leading-snug min-w-0 break-words" data-testid="text-campaign-detail-subject">
            {openCampaign?.subject || (openCampaignLoading ? "Loading..." : "Campaign")}
          </DialogTitle>

          {openCampaignLoading && !openCampaign ? (
            <div className="py-16 flex items-center justify-center text-white/30">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : openCampaign ? (
            // min-w-0 all the way down: a sent email is built on fixed-width
            // tables (600px is the email standard), and without this its
            // min-content width drags the whole dialog wider than the phone.
            <div className="space-y-4 min-w-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <DetailField label="Sent" value={formatSentAt(openCampaign)} />
                <DetailField
                  label="Delivered"
                  value={`${openCampaign.sentCount} of ${openCampaign.recipientCount}${openCampaign.failedCount > 0 ? ` — ${openCampaign.failedCount} failed` : ""}`}
                />
                <DetailField label="From" value={openCampaign.fromEmail} />
                <DetailField label="Reply-to" value={openCampaign.replyTo || "—"} />
                <DetailField label="Audience" value={campaignAudience(openCampaign)} />
                <DetailField label="Status" value={openCampaign.status} />
              </div>

              {recipientList(openCampaign.segmentConfig).length > 0 && (
                <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                  <div className="text-xs text-white/40 mb-2">Sent to these addresses</div>
                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                    {recipientList(openCampaign.segmentConfig).map(email => (
                      <Badge key={email} variant="outline" className="border-white/10 text-white/50 bg-white/[0.02] text-[11px] font-normal">
                        {email}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    if (!confirmReplace()) return;
                    const designed = openCampaign.bodyDoc && typeof openCampaign.bodyDoc === "object";
                    loadDesign({
                      bodyDoc: designed ? openCampaign.bodyDoc : { engine: "html", html: openCampaign.body },
                      bodyHtml: openCampaign.body,
                      subject: openCampaign.subject,
                    });
                    setOpenCampaignId(null);
                    setStep(1);
                    toast({
                      title: "Copied into a new email",
                      description: designed
                        ? "Edit it and choose who it goes to. The one that was sent is unchanged."
                        : "This one was written before the builder, so it opens as plain HTML.",
                    });
                  }}
                  className="h-11 md:h-9 bg-blue-600 hover:bg-blue-700 text-white"
                  data-testid="button-reuse-campaign"
                >
                  Use as a starting point
                </Button>
              </div>

              <div className="min-w-0">
                <div className="text-xs text-white/40 mb-2">What was sent</div>
                <div className="rounded-xl border border-white/10 overflow-hidden min-w-0">
                  {/* The email scrolls sideways inside this box rather than
                      pushing the dialog off the screen. */}
                  <div className="bg-gray-50 p-4 overflow-x-auto">
                    <div className="max-w-[600px] mx-auto bg-white rounded-lg shadow-sm p-6 border border-gray-100">
                      <div
                        className="prose prose-sm max-w-none [&_img]:max-w-full [&_img]:h-auto"
                        style={{ color: "#333", lineHeight: "1.6" }}
                        dangerouslySetInnerHTML={{ __html: openCampaign.body }}
                        data-testid="html-campaign-body"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-10 text-center text-sm text-white/40">Couldn't load that campaign.</div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.06] min-w-0">
      <div className="text-xs text-white/40 mb-1">{label}</div>
      <div className="text-sm text-white/80 break-words">{value}</div>
    </div>
  );
}

// Custom sends record the exact address list they went to in segmentConfig.
// Segment sends don't (the audience was a query), so this returns nothing.
function recipientList(segmentConfig: string | null): string[] {
  if (!segmentConfig) return [];
  try {
    const parsed = JSON.parse(segmentConfig);
    const emails = parsed?.emails;
    return Array.isArray(emails) ? emails.filter((e: unknown) => typeof e === "string") : [];
  } catch {
    return [];
  }
}

function ToolBtn({ icon: Icon, label, onClick }: { icon: any; cmd?: string; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="h-8 w-8 rounded-lg flex items-center justify-center text-white/40 hover:text-white/70 hover:bg-white/[0.06] transition-all"
      title={label}
    >
      <Icon className="w-3.5 h-3.5" />
    </button>
  );
}
