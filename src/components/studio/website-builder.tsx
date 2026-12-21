import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { attemptOutcome, clearPendingAttempt, loadPendingAttempt, savePendingAttempt } from "@/lib/draft-recovery";
import { ArrowLeft, ArrowRight, Check, CircleAlert, Download, ExternalLink, Inbox, Loader2, Monitor, Pencil, Rocket, Smartphone, Tablet, Wand2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SitePreview } from "@/components/site-preview";
import { EditChat } from "@/components/studio/edit-chat";
import { ProfilePrefill, prefillWebsite } from "@/components/studio/profile-prefill";
import { savePreviewDraft } from "@/lib/preview-draft";
import { backend } from "@/lib/backend";
import { approveProject, connectCalendar, connectGmail, deployProject, disconnectCalendar, disconnectGmail, downloadProjectZip, getCalendarConnectionState, getGmailConnectionState, getProjectAnalyticsState, getProjectDeployState, getProjectNotifyState, getProjectPaymentsState, saveProject, setCalendarWatching, updateProjectAnalytics, updateProjectDraft, updateProjectNotifyEmail, updateProjectStripeKey, type CalendarConnectionState, type GmailConnectionState } from "@/lib/api";
import { isValidEmailAddress } from "@/lib/site-submissions";
import { validateGa4MeasurementId, validateGoogleSiteVerification } from "@/lib/site-analytics";
import { cleanPlan, type SitePlan } from "@/lib/site-plan";
import {
  COLOR_OPTIONS, FEATURE_OPTIONS, GOALS, PAGE_OPTIONS, PERSONALITIES, STYLE_OPTIONS, TEXT_LIMITS, emptyRequest, findClarifications, requestToMessage, mergeSampleWebsite, type Clarification, type WebsiteRequest,
  reconcile,
} from "@/lib/website-request";

const STEPS = ["Your business", "Pages & features", "Look & feel", "Review & build"] as const;
// Plain-language line under the stepper: where you are, and what comes next.
const STEP_GUIDE: { doing: string; next: string }[] = [
  { doing: "Tell Forge about the business.", next: "Next: pick the pages and features." },
  { doing: "Pick what the site needs to do.", next: "Next: choose how it should look." },
  { doing: "Choose the look and feel.", next: "Next: check everything, then build it." },
  { doing: "Check everything, then build the draft.", next: "After this: preview it, save it, then put it live." },
];
// 10 minutes: the worst-case chain is three slow provider attempts at the
// 120s server cap each (360s), and the client must outlive the server or
// it aborts mid-run and reports a mystery "timed out" with no
// diagnostics. The Stop button still lets the user bail out sooner.
const GENERATION_TIMEOUT_MS = 600_000;
const SIGN_IN_MESSAGE = "Please sign in again to generate a draft.";
// Shown under the error sentence when a generation fails and the server gave
// no per-provider reason. Silence here looks exactly like the diagnostics fix
// never shipped, so say so explicitly instead of showing nothing.
const NO_DETAILS_NOTE = "The server reported no per-provider details for this failure.";
const NO_DIAGNOSTICS_TIMEOUT = "The request timed out before the server reported why — no provider diagnostics were returned.";
const NO_DIAGNOSTICS_CLOSED = "The connection closed before the server reported why — no provider diagnostics were returned.";
const NO_DIAGNOSTICS_UNREACHABLE = "The request never reached the server, so no provider was tried.";
const NO_DIAGNOSTICS_FAILED = "The request failed before the server reported why — no provider diagnostics were returned.";
type Stage = { id: string; label: string; detail?: string; state: "done" | "active" | "warn" };

type SiteAnalysisResult = {
  url: string; businessName: string; title: string | null; description: string | null;
  headings: string[]; nav: string[]; text: string; textLength: number;
  imageCount: number; imagesWithAlt: number;
  contact: { emails: string[]; phones: string[]; addresses: string[] };
  hasCta: boolean; hasReviews: boolean; hasPrices: boolean;
  improvements: string[]; facts: string;
};

const chip = "h-auto min-h-9 rounded-full border border-border bg-background/40 px-3.5 py-1.5 text-sm font-normal text-muted-foreground data-[state=on]:border-primary data-[state=on]:bg-primary/15 data-[state=on]:text-foreground";
const optionCard = "flex h-auto flex-col items-start justify-start gap-0.5 whitespace-normal rounded-xl border border-border bg-background/40 p-4 text-left font-normal data-[state=on]:border-primary data-[state=on]:bg-primary/10";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function WebsiteBuilder(props: {
  request: WebsiteRequest; setRequest: (r: WebsiteRequest) => void;
  plan: SitePlan | null; setPlan: (p: SitePlan | null) => void;
  savedId: string | null; onSaved: (id: string) => void; onBack: () => void; onDetachSaved: () => void;
  initialStep?: number;
  /** Signed-in account id: scopes the saved unresolved attempt id. */
  userId?: string | null;
}) {
  const { request: r, setRequest, plan, setPlan, savedId } = props;
  const [step, setStep] = useState(props.initialStep ?? (plan ? 4 : 0));
  const [busy, setBusy] = useState(false);
  const [stages, setStages] = useState<Stage[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);
  // Per-provider failure summary from the server's 503 body, shown under
  // the generic error sentence and logged to the console (see generate()).
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  // Move keyboard/screen-reader focus to the failure box so the retry button is one Tab away.
  useEffect(() => { if (errorText) document.getElementById("generation-error")?.focus(); }, [errorText]);
  const [report, setReport] = useState<{ checks: string[]; fixes: string[]; model: string; provider: string; qualityScore: number | null } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // Approve & deploy: approval is the project's stage ("approved"); the
  // live URL is recorded on the project by the deploy route. Both load
  // with the saved project, so a fresh visit shows the real state.
  const [approved, setApproved] = useState(false);
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [deployStateLoaded, setDeployStateLoaded] = useState(false);
  const [approving, setApproving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  // Owner email notification (design doc §2B): the address the submit
  // route mails on each new submission. Loaded with the saved project;
  // blank means notifications are off.
  const [notifyEmail, setNotifyEmail] = useState("");
  const [notifyEmailSaved, setNotifyEmailSaved] = useState<string | null>(null);
  const [notifyEmailError, setNotifyEmailError] = useState<string | null>(null);
  const [savingNotifyEmail, setSavingNotifyEmail] = useState(false);

  // Analytics & search (connectors plan §4.1): the owner's GA4
  // measurement id + Google site verification string, baked into the
  // built site. Blank means no tracking.
  const [ga4MeasurementId, setGa4MeasurementId] = useState("");
  const [googleSiteVerification, setGoogleSiteVerification] = useState("");
  const [analyticsSaved, setAnalyticsSaved] = useState<{ ga4MeasurementId: string | null; googleSiteVerification: string | null } | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [savingAnalytics, setSavingAnalytics] = useState(false);

  // Per-site Stripe payments (design doc §2C): the owner's own test key,
  // stored server-side and never shown again. Blank means payments off.
  const [stripeKey, setStripeKey] = useState("");
  const [paymentsConfigured, setPaymentsConfigured] = useState(false);
  const [stripeKeyError, setStripeKeyError] = useState<string | null>(null);
  const [savingStripeKey, setSavingStripeKey] = useState(false);

  // Google Calendar for bookings (connectors plan §4.2): the owner's
  // own Google account, connected per-person (Foundable holds the
  // tokens; nothing is stored in Supabase). Null until loaded.
  const [calendarState, setCalendarState] = useState<CalendarConnectionState | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [calendarBusy, setCalendarBusy] = useState(false);

  // Gmail reply from the inbox (connectors plan §4.3): the owner's
  // own Gmail, connected per-person the same way as the calendar.
  // Null until loaded.
  const [gmailState, setGmailState] = useState<GmailConnectionState | null>(null);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const [gmailBusy, setGmailBusy] = useState(false);

  useEffect(() => {
    if (!savedId) {
      setApproved(false);
      setLiveUrl(null);
      setDeployStateLoaded(true);
      setNotifyEmail("");
      setNotifyEmailSaved(null);
      setGa4MeasurementId("");
      setGoogleSiteVerification("");
      setAnalyticsSaved(null);
      setStripeKey("");
      setPaymentsConfigured(false);
      setCalendarState(null);
      setCalendarError(null);
      setGmailState(null);
      setGmailError(null);
      return;
    }
    let cancelled = false;
    setDeployStateLoaded(false);
    getProjectDeployState(savedId)
      .then((s) => {
        if (cancelled) return;
        setApproved(s.approved);
        setLiveUrl(s.liveUrl);
        setDeployStateLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setDeployStateLoaded(true);
      });
    getProjectNotifyState(savedId)
      .then((s) => {
        if (cancelled) return;
        setNotifyEmail(s.notifyEmail ?? "");
        setNotifyEmailSaved(s.notifyEmail ?? null);
      })
      .catch(() => {
        if (cancelled) return;
      });
    getProjectAnalyticsState(savedId)
      .then((s) => {
        if (cancelled) return;
        setGa4MeasurementId(s.ga4MeasurementId ?? "");
        setGoogleSiteVerification(s.googleSiteVerification ?? "");
        setAnalyticsSaved(s);
      })
      .catch(() => {
        if (cancelled) return;
      });
    getProjectPaymentsState(savedId)
      .then((s) => {
        if (cancelled) return;
        setPaymentsConfigured(s.paymentsConfigured);
      })
      .catch(() => {
        if (cancelled) return;
      });
    getCalendarConnectionState()
      .then((s) => {
        if (cancelled) return;
        setCalendarState(s);
        setCalendarError(null);
      })
      .catch(() => {
        if (cancelled) return;
        setCalendarState(null);
      });
    getGmailConnectionState()
      .then((s) => {
        if (cancelled) return;
        setGmailState(s);
        setGmailError(null);
      })
      .catch(() => {
        if (cancelled) return;
        setGmailState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [savedId]);
  const [reconcileNote, setReconcileNote] = useState<string | null>(null);
  const [sampleNotice, setSampleNotice] = useState<string | null>(null);
  const [dismissedQuestions, setDismissedQuestions] = useState<string[]>([]);
  // "Improve my existing website": the URL the owner pasted, the read
  // result, and whether they approved it as the basis for this draft.
  // The type mirrors src/lib/site-analyze.server.ts (a .server module
  // must never be imported into client code); the values arrive as JSON.
  const [siteUrl, setSiteUrl] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<SiteAnalysisResult | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysisUsed, setAnalysisUsed] = useState(false);
  const [width, setWidth] = useState<"desktop" | "tablet" | "phone">("desktop");
  const abortRef = useRef<AbortController | null>(null);
  const pendingRequestId = useRef<string | null>(null);
  const [retrySame, setRetrySame] = useState(false);
  const [heldAttempt, setHeldAttempt] = useState(() => Boolean(props.userId && loadPendingAttempt(props.userId, props.request)?.held));
  const newRequestIdClient = () => `r-${crypto.randomUUID().replace(/-/g, "")}`;
  // Fields the person has typed in or chosen this session: a profile prefill never overwrites them.
  const touched = useRef(new Set<string>());

  const set = <K extends keyof WebsiteRequest>(k: K, v: WebsiteRequest[K]) => {
    touched.current.add(k);
    setSampleNotice(null);
    if (k === "demoMode" && plan) {
      setDirty(true);
      if (v === true) setPlan({ ...plan, demoMode: true });
    }
    const next = { ...r, [k]: v };
    // Resolve "include X" vs "avoid X" at once, the side just changed winning.
    const fixed = k === "features" || k === "mustAvoid" ? reconcile(next, k === "features" ? "features" : "avoid") : null;
    setReconcileNote(fixed?.notes.join(" ") || null);
    setRequest(fixed ? fixed.request : next);
  };
  const fillTestAnswers = () => {
    const { next, filled, kept } = mergeSampleWebsite(r, touched.current);
    setRequest(next);
    setSampleNotice(`Sample answers filled (${filled} fields). ${kept ? `Kept ${kept} of your own answers. ` : ""}Edit any answer; nothing is generated or saved, and Demo mode stays as you set it.`);
  };
  // "Improve my existing website": read the owner's live site and show
  // what was found before anything is generated. Read-only — the fetch
  // never writes to the site, and the new draft is a fresh Forge site.
  const analyzeSite = async () => {
    const url = siteUrl.trim();
    if (!url) { setAnalyzeError("Paste your website address first."); return; }
    setAnalyzeError(null); setAnalysis(null); setAnalyzing(true);
    try {
      const { data } = await backend.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error(SIGN_IN_MESSAGE);
      const res = await fetch("/api/ai/forge-analyze-site", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ url }),
      });
      const body = await res.json().catch(() => ({})) as { ok?: boolean; analysis?: SiteAnalysisResult; error?: string };
      if (!res.ok || !body.ok || !body.analysis) throw new Error(body.error ?? "That website could not be analyzed. Try again.");
      setAnalysis(body.analysis);
    } catch (e) {
      setAnalyzeError(e instanceof Error ? e.message : "That website could not be analyzed. Try again.");
    } finally {
      setAnalyzing(false);
    }
  };

  // Approve the read: prefill the brief from what the site actually
  // says (never overwriting what the owner already typed) and carry the
  // grounded facts forward as the draft's source. Generation still only
  // happens from the Review step.
  const useAnalysis = () => {
    if (!analysis) return;
    const contactLines = [...analysis.contact.emails, ...analysis.contact.phones];
    const next: WebsiteRequest = {
      ...r,
      name: r.name.trim() ? r.name : analysis.businessName,
      description: r.description.trim()
        ? r.description
        : `${analysis.title ?? analysis.businessName}${analysis.description ? ` — ${analysis.description}` : ""}`.slice(0, TEXT_LIMITS.description),
      facts: contactLines.length
        ? (r.facts.trim() ? `${r.facts.trim()}\n${contactLines.join(", ")}` : contactLines.join(", ")).slice(0, TEXT_LIMITS.facts)
        : r.facts,
      sourceSite: { url: analysis.url, summary: analysis.facts, improvements: analysis.improvements },
    };
    setSampleNotice(null);
    setRequest(next);
    setAnalysisUsed(true);
  };

  const clearSourceSite = () => {
    setRequest({ ...r, sourceSite: undefined });
    setAnalysis(null);
    setAnalysisUsed(false);
  };

  const step1Ok = r.name.trim().length > 0 && r.description.trim().length >= 10;
  const step2Ok = r.pages.length > 0;
  const words = requestToMessage(r).length;
  // Follow-up questions for the Review step: asked before generating, never
  // blocking — a dismissed or unanswered question just means the checker may
  // still leave that section out of the draft.
  const questions = findClarifications(r).filter((q) => !dismissedQuestions.includes(q.id));
  const jumpToField = (q: Clarification) => {
    const target: Record<Clarification["field"], { step: number; id: string }> = {
      facts: { step: 3, id: "w-facts2" },
      mustAvoid: { step: 3, id: "w-avoid" },
      mustInclude: { step: 3, id: "w-inc" },
      audience: { step: 0, id: "w-aud" },
      description: { step: 0, id: "w-desc" },
      features: { step: 1, id: "s2" },
    };
    const t = target[q.field];
    if (t.step !== step) setStep(t.step);
    window.setTimeout(() => {
      const el = document.getElementById(t.id);
      el?.scrollIntoView({ block: "center" });
      (el as HTMLElement | null)?.focus?.();
    }, 80);
  };

  async function generate(newRun = false) {
    // Logical request id: stable across a network retry of the same attempt (the
    // server counts it once), new for every deliberate new run or after any answer.
    if (newRun) { pendingRequestId.current = null; clearPendingAttempt(); setHeldAttempt(false); }
    setRetrySame(false);
    if (!pendingRequestId.current) pendingRequestId.current = loadPendingAttempt(props.userId, r)?.requestId ?? newRequestIdClient();
    const requestId = pendingRequestId.current;
    // Persist before sending: a reload during an unknown outcome retries this same attempt.
    savePendingAttempt(props.userId, requestId, r);
    setErrorText(null); setErrorDetails(null); setBusy(true); setStages([]); setReport(null); setStep(5);
    const ctl = new AbortController(); abortRef.current = ctl;
    const timeout = window.setTimeout(() => {
      if (!ctl.signal.aborted) ctl.abort(new DOMException("Generation timed out.", "TimeoutError"));
    }, GENERATION_TIMEOUT_MS);
    const push = (s: Stage) => setStages((list) => [...list.map((x) => (x.state === "active" ? { ...x, state: "done" as const } : x)), s]);
    // Per-provider failure summary for the error box. Kept in a local until
    // the catch so every failure path can set it — not just the 503 branch —
    // and so a failure with no diagnostics says so explicitly. noteNotNeeded
    // marks failures whose sentence already explains them (sign-in,
    // validation, rate limit) or that are local, not provider, failures.
    let diagnostics: string | null = null;
    let requestSent = false;
    let noteNotNeeded = false;
    try {
      const { data } = await backend.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error(SIGN_IN_MESSAGE);
      const res = await fetch("/api/ai/forge-site-plan", {
        method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ request: r, requestId }),
      });
      requestSent = true;
      let final: { status: number; body: { plan?: unknown; error?: string; diagnostics?: string; checks?: string[]; fixes?: string[]; model?: string; provider?: string; quality?: { score?: number } } } | null = null;
      if ((res.headers.get("content-type") ?? "").includes("ndjson") && res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
            if (!line.trim()) continue;
            let e: Record<string, unknown>;
            try {
              e = JSON.parse(line) as Record<string, unknown>;
            } catch {
              // One unreadable progress line must not kill the run (or surface
              // a raw SyntaxError as the failure): skip it and keep reading.
              // If the stream then ends without a final line, the
              // connection-closed note below covers it.
              console.warn("[ForgeAI] Skipping an unreadable progress line.");
              continue;
            }
            if (e.done) { final = { status: e.status as number, body: e.body as never }; continue; }
            if (e.stage === "provider") {
              const provider = String(e.provider);
              const label = provider === "regolo" ? "Starting with Regolo"
                : provider === "openrouter" ? "Starting with OpenRouter (paid)"
                : provider === "openai" ? "Trying OpenAI"
                : "Trying Groq";
              push({ id: `p-${provider}`, label, detail: String(e.model), state: "done" });
            }
            if (e.stage === "fallback") {
              const provider = String(e.provider);
              const label = provider === "openrouter" ? "Regolo unavailable; trying OpenRouter"
                : provider === "groq" ? "OpenRouter unavailable; trying Groq"
                : provider === "openai" ? "Groq unavailable; trying OpenAI"
                : "Trying another provider";
              push({ id: `fb-${provider}`, label, state: "done" });
            }
            if (e.stage === "drafting") push({ id: `d${e.attempt}`, label: e.retry ? `Writing a corrected draft (attempt ${String(e.attempt)})` : "Planning pages and writing copy", state: "active" });
            if (e.stage === "checking") push({ id: `c${e.attempt}`, label: "Checking against your requirements", state: "active" });
            if (e.stage === "fixed") push({ id: `f${Math.random()}`, label: "Repaired without a new draft", detail: (e.fixes as string[]).join(" · "), state: "done" });
            if (e.stage === "passed") push({ id: "p", label: "Checks complete", detail: (e.checks as string[]).join(" · "), state: "done" });
          }
        }
      } else {
        final = { status: res.status, body: await res.json().catch(() => ({})) };
      }
      const outcome = attemptOutcome(final ? final.status : null, final?.body as never);
      setRetrySame(outcome === "keep" && (final?.body as { state?: unknown } | undefined)?.state === "ledger_unavailable");
      if (outcome === "clear") { pendingRequestId.current = null; clearPendingAttempt(); }
      else if (outcome === "hold") { savePendingAttempt(props.userId, requestId, r, true); setHeldAttempt(true); }
      if (!final) {
        diagnostics = NO_DIAGNOSTICS_CLOSED;
        throw new Error("The connection closed before the draft arrived. Please try again.");
      }
      if (final.status !== 200) {
        // The 503 body carries a per-provider diagnostics summary ("openrouter:
        // http 503; groq: draft failed checks: …") — the only record of why
        // each provider failed. Keep the sentence unchanged, but surface the
        // summary under it. A 503 with no summary says so explicitly; other
        // statuses (auth, validation, rate limit) explain themselves, so no
        // note is added for them.
        diagnostics = (final.body.diagnostics ?? "").trim() || (final.status === 503 ? NO_DETAILS_NOTE : null);
        if (final.status !== 503) noteNotNeeded = true;
        throw new Error(final.body.error ?? "A draft could not be produced. Please try again.");
      }
      const next = cleanPlan(final.body.plan);
      if (!next) {
        // The draft arrived and the failure is local (an unshowable shape),
        // not a provider failure: no diagnostics note.
        noteNotNeeded = true;
        throw new Error("The draft came back in a shape the preview cannot show. Please generate again.");
      }
      setStages((list) => list.map((x) => (x.state === "active" ? { ...x, state: "done" } : x)));
      setPlan(next); setDirty(true);
      setReport({ checks: final.body.checks ?? [], fixes: final.body.fixes ?? [], model: final.body.model ?? "", provider: final.body.provider ?? "", qualityScore: typeof final.body.quality?.score === "number" ? final.body.quality.score : null });
      setStep(4);
      // Live 2026-12-02: the AI edit chat only renders once the draft
      // is saved, and generation never saved — so the chat sat disabled
      // ("Save the draft first") after every generation. Save the fresh
      // draft here, the same save the chat's own edits use; on failure
      // the toast explains it and the chat stays gated until a manual
      // save.
      void save(next);
    } catch (e) {
      const timedOut = ctl.signal.reason instanceof DOMException && ctl.signal.reason.name === "TimeoutError";
      if (ctl.signal.aborted && !timedOut) { setStep(4); setStages([]); return; }
      const message = e instanceof Error ? e.message : "";
      if (diagnostics === null && !noteNotNeeded) {
        diagnostics = timedOut ? NO_DIAGNOSTICS_TIMEOUT
          : !requestSent ? (message === SIGN_IN_MESSAGE ? null : NO_DIAGNOSTICS_UNREACHABLE)
          : NO_DIAGNOSTICS_FAILED;
      }
      setStages((list) => list.map((x) => (x.state === "active" ? { ...x, state: "warn" } : x)));
      setErrorDetails(diagnostics);
      if (diagnostics) console.error("[ForgeAI] Generation failed:", diagnostics);
      setErrorText(timedOut ? "Generation timed out. Please try again." : message || "A draft could not be produced. Please try again.");
    } finally {
      window.clearTimeout(timeout);
      setBusy(false);
    }
  }

  // Open the current draft in its own tab: the draft is handed to the
  // preview page through storage first, so unsaved drafts preview too.
  // A blocked pop-up returns null from window.open — say so instead
  // of silently doing nothing.
  const openPreview = () => {
    if (!plan) return;
    savePreviewDraft(plan);
    const win = window.open("/preview", "_blank", "noopener");
    if (!win) toast.error("Pop-up blocked — allow pop-ups for this site, then try again.");
  };

  // Download the saved draft as a ZIP of the static site. Needs a saved
  // project: the site key is the project id, so unsaved drafts cannot
  // download — the button says so instead of failing silently.
  const downloadZip = async () => {
    if (!savedId) {
      toast.error("Save the draft first — the download needs a saved project.");
      return;
    }
    setDownloading(true);
    try {
      await downloadProjectZip(savedId);
      toast.success("Your site ZIP is downloading.");
    } catch (e) {
      toast.error("Could not download: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setDownloading(false);
    }
  };

  // Approve this saved draft for deploy, then deploy it to Vercel.
  // Approval covers the saved draft only: both actions refuse while
  // there are unsaved changes, and saving a changed draft clears the
  // approval (see save() below and updateProjectDraft in api.ts).
  const approve = async () => {
    if (!savedId || dirty) {
      toast.error("Save your changes first — approval covers the saved draft.");
      return;
    }
    setApproving(true);
    try {
      await approveProject(savedId);
      setApproved(true);
      toast.success("Draft approved — you can deploy it now.");
    } catch (e) {
      toast.error("Could not approve: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setApproving(false);
    }
  };

  const deploy = async () => {
    if (!savedId || !approved || dirty) return;
    setDeploying(true);
    try {
      const out = await deployProject(savedId);
      setLiveUrl(out.url);
      toast.success("Your site is live.");
    } catch (e) {
      toast.error("Could not deploy: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setDeploying(false);
    }
  };

  // Owner email notification (design doc §2B): save the address the
  // submit route mails on each new submission. Blank clears it (off).
  const saveNotifyEmail = async () => {
    if (!savedId) return;
    const trimmed = notifyEmail.trim();
    if (trimmed && !isValidEmailAddress(trimmed)) {
      setNotifyEmailError("Add a valid email address, or leave it blank to turn notifications off.");
      return;
    }
    setNotifyEmailError(null);
    setSavingNotifyEmail(true);
    try {
      await updateProjectNotifyEmail(savedId, trimmed || null);
      setNotifyEmail(trimmed);
      setNotifyEmailSaved(trimmed || null);
      toast.success(trimmed ? "Notification email saved — new submissions will be emailed to you." : "Email notifications turned off.");
    } catch (e) {
      setNotifyEmailError("Could not save that email: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setSavingNotifyEmail(false);
    }
  };

  // Analytics & search (connectors plan §4.1): save the GA4
  // measurement id + Google site verification string. Blank clears
  // them (no tracking). Download or deploy again after saving so the
  // built site carries the tag.
  const saveAnalytics = async () => {
    if (!savedId) return;
    const ga4 = validateGa4MeasurementId(ga4MeasurementId);
    if (!ga4.ok) {
      setAnalyticsError(ga4.error);
      return;
    }
    const ver = validateGoogleSiteVerification(googleSiteVerification);
    if (!ver.ok) {
      setAnalyticsError(ver.error);
      return;
    }
    setAnalyticsError(null);
    setSavingAnalytics(true);
    try {
      const s = await updateProjectAnalytics(savedId, { ga4MeasurementId: ga4.value, googleSiteVerification: ver.value });
      setGa4MeasurementId(s.ga4MeasurementId ?? "");
      setGoogleSiteVerification(s.googleSiteVerification ?? "");
      setAnalyticsSaved(s);
      toast.success(s.ga4MeasurementId ? "Analytics saved — download or deploy again so the site carries the GA4 tag." : "Analytics turned off.");
    } catch (e) {
      setAnalyticsError("Could not save analytics: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setSavingAnalytics(false);
    }
  };

  // Per-site Stripe payments (design doc §2C): save the owner's own
  // TEST secret key (sk_test_…). The key is stored server-side and
  // never shown again — the field is cleared on save, and removing the
  // key turns payments off. Test mode only: no real money moves.
  const saveStripeKey = async () => {
    if (!savedId) return;
    const trimmed = stripeKey.trim();
    if (trimmed && !trimmed.startsWith("sk_test_")) {
      setStripeKeyError("Use a Stripe test key — it starts with sk_test_. Live keys are not accepted yet.");
      return;
    }
    setStripeKeyError(null);
    setSavingStripeKey(true);
    try {
      const s = await updateProjectStripeKey(savedId, trimmed || null);
      setPaymentsConfigured(s.paymentsConfigured);
      setStripeKey("");
      toast.success(trimmed ? "Stripe test key saved — pricing buttons on the site now open Checkout." : "Stripe payments turned off.");
    } catch (e) {
      setStripeKeyError("Could not save that key: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setSavingStripeKey(false);
    }
  };

  // Google Calendar for bookings (connectors plan §4.2): connect the
  // owner's own Google account, disconnect it, and watch it for
  // changes. Each action reloads the connection state afterwards so
  // the card shows the real state.
  const refreshCalendarState = async () => {
    try {
      setCalendarState(await getCalendarConnectionState());
      setCalendarError(null);
    } catch (e) {
      setCalendarError("Could not check the calendar connection: " + (e instanceof Error ? e.message : "try again"));
    }
  };

  const handleConnectCalendar = async () => {
    setCalendarError(null);
    setCalendarBusy(true);
    try {
      const started = await connectCalendar();
      if (!started) {
        setCalendarError("Could not start the Google Calendar connection. Try again.");
        return;
      }
      // The connect finishes in the tab that opened, which comes back
      // to this page; this tab shows the connection once it reloads.
      setCalendarError("Continue in the tab that opened — once Google sends you back here, the connection shows below.");
      await refreshCalendarState();
    } catch (e) {
      setCalendarError("Could not start the Google Calendar connection: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setCalendarBusy(false);
    }
  };

  const handleDisconnectCalendar = async () => {
    setCalendarError(null);
    setCalendarBusy(true);
    try {
      if (!(await disconnectCalendar())) {
        setCalendarError("Could not disconnect Google Calendar. Try again.");
        return;
      }
      await refreshCalendarState();
      toast.success("Google Calendar disconnected.");
    } catch (e) {
      setCalendarError("Could not disconnect Google Calendar: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setCalendarBusy(false);
    }
  };

  const handleCalendarWatching = async (watch: boolean) => {
    setCalendarError(null);
    setCalendarBusy(true);
    try {
      if (!(await setCalendarWatching(watch))) {
        setCalendarError(watch ? "Could not start watching your calendar. Try again." : "Could not stop watching your calendar. Try again.");
        return;
      }
      await refreshCalendarState();
      toast.success(watch ? "Checking availability against your calendar." : "Availability checking turned off.");
    } catch (e) {
      setCalendarError("Could not change the availability check: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setCalendarBusy(false);
    }
  };

  // Gmail reply from the inbox (connectors plan §4.3): connect the
  // owner's own Gmail, and disconnect it. Each action reloads the
  // connection state afterwards so the card shows the real state.
  const refreshGmailState = async () => {
    try {
      setGmailState(await getGmailConnectionState());
      setGmailError(null);
    } catch (e) {
      setGmailError("Could not check the Gmail connection: " + (e instanceof Error ? e.message : "try again"));
    }
  };

  const handleConnectGmail = async () => {
    setGmailError(null);
    setGmailBusy(true);
    try {
      const started = await connectGmail();
      if (!started) {
        setGmailError("Could not start the Gmail connection. Try again.");
        return;
      }
      // The connect finishes in the tab that opened, which comes back
      // to this page; this tab shows the connection once it reloads.
      setGmailError("Continue in the tab that opened — once Google sends you back here, the connection shows below.");
      await refreshGmailState();
    } catch (e) {
      setGmailError("Could not start the Gmail connection: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setGmailBusy(false);
    }
  };

  const handleDisconnectGmail = async () => {
    setGmailError(null);
    setGmailBusy(true);
    try {
      if (!(await disconnectGmail())) {
        setGmailError("Could not disconnect Gmail. Try again.");
        return;
      }
      await refreshGmailState();
      toast.success("Gmail disconnected.");
    } catch (e) {
      setGmailError("Could not disconnect Gmail: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setGmailBusy(false);
    }
  };

  async function save(nextPlan = plan) {
    // nextPlan lets a caller save a plan that is not yet in state —
    // the edit chat applies a patch and saves it in the same breath,
    // so the edit is engrained in the stored draft immediately.
    const target = nextPlan ?? plan;
    if (!target) return;
    setSaving(true);
    try {
      const input = { name: r.name.trim() || target.businessName, brief: r.description.trim(), plan: { ...target, request: r } };
      const saved = savedId ? await updateProjectDraft(savedId, input) : await saveProject(input);
      setDirty(false);
      // A saved change is a new draft: the old approval does not carry
      // over (updateProjectDraft reset the stage to "draft").
      if (savedId) setApproved(false);
      props.onSaved(saved.id);
      toast.success(savedId ? "Draft updated" : "Draft saved to your projects");
    } catch (e) {
      toast.error("Could not save: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setSaving(false);
    }
  }

  const stepper = (
    <div>
      <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Steps">
        {STEPS.map((label, i) => {
          const state = i === Math.min(step, 3) ? "current" : i < step ? "done" : "todo";
          return (
            <li key={label} className="flex items-center gap-2">
              <button type="button" disabled={busy || (i > 0 && !step1Ok) || (i > 1 && !step2Ok)} onClick={() => setStep(i)} aria-current={state === "current" ? "step" : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 transition-colors disabled:opacity-50 ${state === "current" ? "bg-primary/15 text-foreground ring-1 ring-primary/50" : "text-muted-foreground hover:text-foreground"}`}>
                <span className={`flex size-5 items-center justify-center rounded-full text-[11px] font-semibold ${state === "done" ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>
                  {state === "done" ? <Check className="size-3" aria-hidden /> : i + 1}
                </span>
                {label}
              </button>
              {i < STEPS.length - 1 && <span className="h-px w-4 bg-border" aria-hidden />}
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-sm text-muted-foreground" aria-live="polite">
        Step {Math.min(step, 3) + 1} of 4 — {STEP_GUIDE[Math.min(step, 3)]!.doing} {STEP_GUIDE[Math.min(step, 3)]!.next}
      </p>
    </div>
  );

  const nav = (canNext: boolean, next: () => void, nextLabel = "Continue") => (
    <div className="mt-8 flex items-center justify-between gap-3 border-t border-border pt-5">
      <Button variant="ghost" onClick={() => (step === 0 ? props.onBack() : setStep(step - 1))}><ArrowLeft aria-hidden /> {step === 0 ? "All categories" : "Back"}</Button>
      <Button variant="forge" disabled={!canNext} onClick={next}>{nextLabel} <ArrowRight aria-hidden /></Button>
    </div>
  );

  // Step 5: honest progress while the request runs.
  if (step === 5) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card/70 p-6 sm:p-8">
        <h2 className="text-xl font-semibold">Building {r.name}</h2>
        <p className="mt-1 text-sm text-muted-foreground">Each step below appears when that work actually happens on the server.</p>
        <ol className="mt-6 space-y-4" aria-live="polite">
          {stages.length === 0 && busy && (
            <li className="flex items-center gap-3 text-sm"><Loader2 className="size-4 animate-spin text-primary" aria-hidden /> Checking your sign-in, usage limit and AI providers…</li>
          )}
          {stages.map((s) => (
            <li key={s.id} className="flex gap-3 text-sm">
              {s.state === "active" ? <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-primary" aria-hidden />
                : s.state === "warn" ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
                : <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />}
              <div>
                <p className="font-medium">{s.label}</p>
                {s.detail && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{s.detail}</p>}
              </div>
            </li>
          ))}
        </ol>
        {errorText && (
          <div id="generation-error" tabIndex={-1} className="mt-6 rounded-xl border border-destructive/40 bg-destructive/10 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" role="alert">
            <p className="text-sm">{errorText}</p>
            {errorDetails && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Why it failed: {errorDetails}</p>}
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Your brief is kept as you left it. Nothing runs until you press Try again, and a retry starts a fresh draft — it does not resume the one that failed.</p>
            <div className="mt-3 flex gap-2">
              {heldAttempt
                ? <Button size="sm" variant="forge" onClick={() => void generate(true)}>Start a new run (counted separately)</Button>
                : retrySame
                  ? <>
                      <Button size="sm" variant="forge" onClick={() => void generate()}>Retry the same attempt (counted once)</Button>
                      <Button size="sm" variant="outline" onClick={() => void generate(true)}>Start a new run (counted separately)</Button>
                    </>
                  : <Button size="sm" variant="forge" onClick={() => void generate()}>Try again</Button>}
              <Button size="sm" variant="outline" onClick={() => setStep(3)}>Back to review</Button>
            </div>
          </div>
        )}
        {busy && <Button className="mt-6" variant="outline" size="sm" onClick={() => abortRef.current?.abort()}>Stop</Button>}
      </div>
    );
  }

  // Step 4 with a draft: the project workspace.
  if (step === 4 && plan) {
    const frame = width === "phone" ? "max-w-[390px]" : width === "tablet" ? "max-w-[768px]" : "max-w-none";
    // One primary action at a time: save the draft, then approve it,
    // then put it live. The other two publish steps stay visible as
    // quieter buttons, and everything else moves to "More actions",
    // so the next step is never a guessing game.
    const nextStep = !savedId || dirty ? "save" : !approved ? "approve" : "deploy";
    return (
      <div>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">{plan.businessName}</h2>
              {liveUrl
                ? <Badge className="bg-success/15 text-success hover:bg-success/15">Live</Badge>
                : <Badge variant="outline">Preview · not published</Badge>}
              {approved && <Badge className="bg-success/15 text-success hover:bg-success/15">Approved</Badge>}
              {plan.demoMode && <Badge className="border-amber-400/50 bg-amber-400/15 text-amber-900 hover:bg-amber-400/15">Demo mode · fictional content</Badge>}
              {savedId && !dirty ? <Badge className="bg-success/15 text-success hover:bg-success/15">Saved</Badge> : <Badge variant="outline" className="border-amber-400/50 text-amber-700">Unsaved</Badge>}
            </div>
            {plan.genericDraft && (
              <div className="mt-2 flex flex-wrap items-start gap-2 rounded-lg border border-amber-400/50 bg-amber-400/10 p-3 text-sm" role="status">
                <Badge className="border-amber-400/50 bg-amber-400/15 text-amber-900 hover:bg-amber-400/15"><CircleAlert aria-hidden className="mr-1 size-3" />Generic starting draft</Badge>
                <span>This is a generic starting draft that needs editing. Add your services, location and contact details before publishing.</span>
              </div>
            )}
            <p className="mt-1 text-sm text-muted-foreground">{plan.pages.length} {plan.pages.length === 1 ? "page" : "pages"} · {plan.sections.length} sections · {STYLE_OPTIONS.find((s) => s.id === plan.style)?.label}</p>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Next step:</span>
              <Button variant={nextStep === "save" ? "forge" : "outline"} onClick={() => void save()} disabled={saving || (!!savedId && !dirty)}>{saving ? "Saving…" : savedId ? (dirty ? "Save changes" : "Saved") : "Save draft"}</Button>
              <Button variant={nextStep === "approve" ? "forge" : "outline"} onClick={() => void approve()} disabled={!savedId || dirty || approved || approving || !deployStateLoaded}
                title={!savedId ? "Save the draft first — approval covers a saved draft" : dirty ? "Save your changes first — approval covers the saved draft" : approved ? "This draft is approved and can be deployed" : "Approve this draft so it can be deployed to Vercel"}>
                <Check aria-hidden /> {approved ? "Approved" : approving ? "Approving…" : "Approve"}
              </Button>
              <Button variant={nextStep === "deploy" ? "forge" : "outline"} onClick={() => void deploy()} disabled={!savedId || !approved || dirty || deploying || !deployStateLoaded}
                title={!savedId ? "Save the draft first — only a saved draft can be deployed" : dirty ? "Save your changes first — the deploy uses the saved draft" : !approved ? "Approve the draft first — only approved drafts can go live" : "Deploy this approved draft to Vercel"}>
                <Rocket aria-hidden /> {deploying ? "Deploying…" : liveUrl ? "Deploy again" : "Deploy"}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">More actions:</span>
              <Button variant="ghost" size="sm" onClick={() => setStep(3)}><Pencil aria-hidden /> Edit requirements</Button>
              <Button variant="ghost" size="sm" onClick={() => void generate()} disabled={busy}><Wand2 aria-hidden /> Generate again</Button>
              <Button variant="ghost" size="sm" onClick={openPreview}><ExternalLink aria-hidden /> Open preview</Button>
              <Button variant="ghost" size="sm" onClick={() => void downloadZip()} disabled={!savedId || downloading} title={savedId ? "Download this site as a ZIP file" : "Save the draft first — the download needs a saved project"}><Download aria-hidden /> {downloading ? "Preparing…" : "Download ZIP"}</Button>
              {savedId && (
                <Button variant="ghost" size="sm" asChild>
                  <Link to="/inbox/$projectId" params={{ projectId: savedId }}><Inbox aria-hidden /> Inbox</Link>
                </Button>
              )}
            </div>
          </div>
        </div>

        {liveUrl && (
          <div className="mt-4 rounded-xl border border-success/40 bg-success/10 p-4" role="status">
            <p className="text-sm font-semibold">Live on Vercel</p>
            <p className="mt-1 text-sm">
              <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4">{liveUrl}</a>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Forms on the live site send to your Forge AI inbox. Approve a new draft and deploy again to update it.</p>
          </div>
        )}

        {savedId && (
          <div className="mt-6 rounded-xl border border-border bg-card/60 p-4">
            <h3 className="text-sm font-semibold">New-enquiry emails</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Get an email each time a visitor submits the contact or booking form on this site. The email
              replies to the visitor and links to your inbox. Leave it blank to turn notifications off.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
              <div className="flex-1">
                <Label htmlFor="notify-email" className="sr-only">Notification email</Label>
                <Input
                  id="notify-email"
                  type="email"
                  placeholder="you@example.com"
                  value={notifyEmail}
                  onChange={(e) => { setNotifyEmail(e.target.value); setNotifyEmailError(null); }}
                  aria-label="Notification email"
                />
                {notifyEmailError && (
                  <p className="mt-1 text-xs text-destructive" role="alert">{notifyEmailError}</p>
                )}
                {!notifyEmailError && notifyEmailSaved && (
                  <p className="mt-1 text-xs text-muted-foreground" role="status">Notifications on — new submissions are emailed to {notifyEmailSaved}.</p>
                )}
                {!notifyEmailError && !notifyEmailSaved && (
                  <p className="mt-1 text-xs text-muted-foreground">Notifications off.</p>
                )}
              </div>
              <Button variant="outline" size="sm" onClick={() => void saveNotifyEmail()} disabled={savingNotifyEmail || notifyEmail.trim() === (notifyEmailSaved ?? "")}>
                {savingNotifyEmail ? "Saving…" : "Save email"}
              </Button>
            </div>
          </div>
        )}

        {savedId && (
          <div className="mt-6 rounded-xl border border-border bg-card/60 p-4">
            <h3 className="text-sm font-semibold">Visitors &amp; search</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Track visits with your own Google Analytics 4 property — find the id in GA4 → Admin →
              Data Streams. The site verification string is from Google Search Console. Leave both
              blank for no tracking.
            </p>
            <div className="mt-3 flex flex-col gap-2">
              <div>
                <Label htmlFor="ga4-id" className="sr-only">GA4 measurement id</Label>
                <Input
                  id="ga4-id"
                  placeholder="G-XXXXXXXXXX"
                  value={ga4MeasurementId}
                  onChange={(e) => { setGa4MeasurementId(e.target.value); setAnalyticsError(null); }}
                  aria-label="GA4 measurement id"
                />
              </div>
              <div>
                <Label htmlFor="google-site-verification" className="sr-only">Google site verification</Label>
                <Input
                  id="google-site-verification"
                  placeholder="Google site verification string"
                  value={googleSiteVerification}
                  onChange={(e) => { setGoogleSiteVerification(e.target.value); setAnalyticsError(null); }}
                  aria-label="Google site verification"
                />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <div className="flex-1">
                  {analyticsError && (
                    <p className="mt-1 text-xs text-destructive" role="alert">{analyticsError}</p>
                  )}
                  {!analyticsError && analyticsSaved?.ga4MeasurementId && (
                    <p className="mt-1 text-xs text-muted-foreground" role="status">Analytics on — visits are tracked in GA4 ({analyticsSaved.ga4MeasurementId}).</p>
                  )}
                  {!analyticsError && !analyticsSaved?.ga4MeasurementId && (
                    <p className="mt-1 text-xs text-muted-foreground">No tracking — the built site carries no analytics code.</p>
                  )}
                </div>
                <Button variant="outline" size="sm" onClick={() => void saveAnalytics()} disabled={savingAnalytics || (ga4MeasurementId.trim() === (analyticsSaved?.ga4MeasurementId ?? "") && googleSiteVerification.trim() === (analyticsSaved?.googleSiteVerification ?? ""))}>
                  {savingAnalytics ? "Saving…" : "Save analytics"}
                </Button>
              </div>
            </div>
          </div>
        )}

        {savedId && (
          <div className="mt-6 rounded-xl border border-border bg-card/60 p-4">
            <h3 className="text-sm font-semibold">Take payments (test mode)</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Take payments on this site with your own Stripe account. Paste a test secret key
              (sk_test_…) — test mode only for now, so no real money moves. The key is stored
              server-side and never shown again; download or deploy again after saving so the
              site&apos;s pricing buttons open Checkout. Remove the key to turn payments off.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
              <div className="flex-1">
                <Label htmlFor="stripe-key" className="sr-only">Stripe test secret key</Label>
                <Input
                  id="stripe-key"
                  type="password"
                  placeholder="sk_test_…"
                  autoComplete="off"
                  value={stripeKey}
                  onChange={(e) => { setStripeKey(e.target.value); setStripeKeyError(null); }}
                  aria-label="Stripe test secret key"
                />
                {stripeKeyError && (
                  <p className="mt-1 text-xs text-destructive" role="alert">{stripeKeyError}</p>
                )}
                {!stripeKeyError && paymentsConfigured && (
                  <p className="mt-1 text-xs text-muted-foreground" role="status">Payments on (test mode) — pricing buttons on the site open Stripe Checkout.</p>
                )}
                {!stripeKeyError && !paymentsConfigured && (
                  <p className="mt-1 text-xs text-muted-foreground">Payments off — pricing buttons show that payments aren&apos;t set up yet.</p>
                )}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => void saveStripeKey()} disabled={savingStripeKey || (!stripeKey.trim() && !paymentsConfigured)}>
                  {savingStripeKey ? "Saving…" : "Save key"}
                </Button>
                {paymentsConfigured && (
                  <Button variant="outline" size="sm" onClick={() => void saveStripeKey()} disabled={savingStripeKey || !!stripeKey.trim()}>
                    Remove key
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

        {savedId && (
          <div className="mt-6 rounded-xl border border-border bg-card/60 p-4">
            <h3 className="text-sm font-semibold">Your Google apps</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Connect the Google account you run this business on. These connect your own
              accounts; nothing of them is stored here.
            </p>
            <h4 className="mt-4 text-sm font-semibold">Google Calendar</h4>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Connect your Google Calendar so Forge AI can keep busy times fresh and check
              bookings against them — and so you can add a booking to your calendar from
              the inbox.
            </p>
            {calendarError && (
              <p className="mt-2 text-xs text-destructive" role="alert">{calendarError}</p>
            )}
            {!calendarState?.connected && (
              <div className="mt-3">
                <Button variant="outline" size="sm" onClick={() => void handleConnectCalendar()} disabled={calendarBusy}>
                  {calendarBusy ? "Connecting…" : "Connect Google Calendar"}
                </Button>
                {!calendarError && (
                  <p className="mt-2 text-xs text-muted-foreground">No calendar connected.</p>
                )}
              </div>
            )}
            {calendarState?.connected && (
              <div className="mt-3 space-y-3">
                <p className="text-xs text-muted-foreground" role="status">
                  Connected as {calendarState.account ?? "your Google account"}
                  {calendarState.connectedAt ? ` since ${new Date(calendarState.connectedAt).toLocaleDateString()}` : ""}.
                </p>
                <div className="flex items-center gap-3">
                  <Switch
                    checked={calendarState.watchingCalendar}
                    onCheckedChange={(checked) => void handleCalendarWatching(checked)}
                    disabled={calendarBusy}
                    aria-label="Check availability when visitors book"
                  />
                  <span className="text-sm">Check availability when visitors book</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {calendarState.watchingCalendar
                    ? "On — Forge AI watches your calendar for changes and keeps busy times fresh, so a taken slot is turned away with the next free times."
                    : "Off — bookings are accepted without checking your calendar."}
                </p>
                <Button variant="outline" size="sm" onClick={() => void handleDisconnectCalendar()} disabled={calendarBusy}>
                  Disconnect Google Calendar
                </Button>
              </div>
            )}
            <h4 className="mt-5 border-t border-border pt-4 text-sm font-semibold">Gmail</h4>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Connect Gmail to reply to enquiries from the Studio inbox, sending as your
              own Gmail.
            </p>
            {gmailError && (
              <p className="mt-2 text-xs text-destructive" role="alert">{gmailError}</p>
            )}
            {!gmailState?.connected && (
              <div className="mt-3">
                <Button variant="outline" size="sm" onClick={() => void handleConnectGmail()} disabled={gmailBusy}>
                  {gmailBusy ? "Connecting…" : "Connect Gmail"}
                </Button>
                {!gmailError && (
                  <p className="mt-2 text-xs text-muted-foreground">No Gmail connected.</p>
                )}
              </div>
            )}
            {gmailState?.connected && (
              <div className="mt-3 space-y-3">
                <p className="text-xs text-muted-foreground" role="status">
                  Connected as {gmailState.account ?? "your Gmail account"}
                  {gmailState.connectedAt ? ` since ${new Date(gmailState.connectedAt).toLocaleDateString()}` : ""}.
                </p>
                <Button variant="outline" size="sm" onClick={() => void handleDisconnectGmail()} disabled={gmailBusy}>
                  Disconnect Gmail
                </Button>
              </div>
            )}
          </div>
        )}

        <div className="mt-6 rounded-xl border border-border bg-card/60 p-4 sm:flex sm:items-center sm:justify-between sm:gap-4">
          <div>
            <h3 id="website-composition-label" className="text-sm font-semibold">How the pages are laid out</h3>
            <p className="mt-1 text-xs text-muted-foreground">Switch layouts without rewriting or losing your draft.</p>
          </div>
          <ToggleGroup
            type="single"
            value={plan.composition}
            aria-labelledby="website-composition-label"
            onValueChange={(value) => {
              if (value !== "editorial" && value !== "showcase") return;
              setPlan({ ...plan, composition: value });
              setDirty(true);
            }}
            className="mt-3 grid grid-cols-2 sm:mt-0"
          >
            <ToggleGroupItem value="editorial" aria-label="Story-first layout">Story first</ToggleGroupItem>
            <ToggleGroupItem value="showcase" aria-label="Photos-first layout">Photos first</ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_300px]">
          {/* The edit chat is first in the DOM so it is visible on a
              phone without scrolling past the whole preview; explicit
              xl placement keeps the desktop layout identical (chat in
              the right column, preview on the left). */}
          <div className="min-w-0 xl:col-start-2 xl:row-start-1">
            <EditChat
              projectId={savedId}
              disabled={busy || saving}
              onEditApplied={(next) => {
                // Engrained (2026-12-01): a chat edit is saved to the
                // stored draft the moment it is applied — no separate
                // save step, and nothing is lost if the tab closes.
                // Saving clears the approval, as any draft change does.
                setPlan(next);
                setDirty(true);
                void save(next);
              }}
            />
          </div>

          <div className="min-w-0 xl:col-start-1 xl:row-start-1 xl:row-span-2">
            <div className="flex items-center justify-between gap-3 rounded-t-xl border border-b-0 border-border bg-card/80 px-3 py-2">
              <ToggleGroup type="single" value={width} onValueChange={(v) => v && setWidth(v as typeof width)} aria-label="Preview width" size="sm">
                <ToggleGroupItem value="desktop" aria-label="Desktop width"><Monitor aria-hidden /><span className="hidden sm:inline">Desktop</span></ToggleGroupItem>
                <ToggleGroupItem value="tablet" aria-label="Tablet width, 768 pixels"><Tablet aria-hidden /><span className="hidden sm:inline">Tablet</span></ToggleGroupItem>
                <ToggleGroupItem value="phone" aria-label="Phone width, 390 pixels"><Smartphone aria-hidden /><span className="hidden sm:inline">Phone</span></ToggleGroupItem>
              </ToggleGroup>
              <span className="truncate text-xs text-muted-foreground">{plan.seo.title}</span>
            </div>
            <div className="overflow-hidden rounded-b-xl border border-border bg-muted/30 p-0 sm:p-4">
              <div className={`mx-auto overflow-hidden shadow-xl transition-[max-width] duration-300 sm:rounded-lg ${frame}`} data-width={width}>
                <SitePreview key={JSON.stringify(plan.pages.map((p) => p.key))} plan={plan} />
              </div>
            </div>
          </div>

          <aside className="space-y-4 xl:col-start-2 xl:row-start-2">
            <div className="rounded-xl border border-border bg-card/70 p-4">
              <h3 className="text-sm font-semibold">How it will look in search</h3>
              <p className="mt-2 text-sm text-primary">{plan.seo.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{plan.seo.description}</p>
            </div>
            {plan.warnings.length > 0 && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-4" role="status">
                <h3 className="text-sm font-semibold">Not met yet</h3>
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              </div>
            )}
            {report && (
              <div className="rounded-xl border border-border bg-card/70 p-4">
                <h3 className="text-sm font-semibold">Checks on this draft</h3>
                {report.qualityScore !== null && (
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    Draft quality <span className="font-semibold text-foreground">{report.qualityScore}/100</span>
                    {report.qualityScore >= 90 ? " — clears our usual bar of 90." : " — below our usual bar of 90."}
                  </p>
                )}
                <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">
                  {report.checks.map((c) => <li key={c} className="flex gap-2"><Check className="size-3.5 shrink-0 text-success" aria-hidden />{c}</li>)}
                  {report.fixes.map((f) => <li key={f} className="flex gap-2"><Wand2 className="size-3.5 shrink-0 text-primary" aria-hidden />{f}</li>)}
                </ul>
                {report.model && <p className="mt-3 text-[11px] text-muted-foreground">
                  Written by {report.provider === "regolo" ? "Regolo" : report.provider === "openrouter" ? "OpenRouter's paid service" : report.provider === "openai" ? "OpenAI" : "Groq"} ({report.model}).
                </p>}
              </div>
            )}
            <div className="rounded-xl border border-border bg-card/70 p-4 text-xs leading-relaxed text-muted-foreground">
              <h3 className="text-sm font-semibold text-foreground">Pages</h3>
              <ul className="mt-2 space-y-1">{plan.pages.map((p) => <li key={p.key}>{p.label} · {p.sections.length} {p.sections.length === 1 ? "section" : "sections"}</li>)}</ul>
              {savedId && <p className="mt-3">Reopen it any time from <Link to="/projects" className="text-primary underline underline-offset-4">your projects</Link>.</p>}
            </div>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border bg-card/70 p-5 sm:p-8">
      {stepper}

      {step === 0 && (
        <section className="mt-8" aria-labelledby="s1">
          <h2 id="s1" className="text-xl font-semibold">Tell us about the business</h2>
          <p className="mt-1 text-sm text-muted-foreground">The draft is written only from what you give here. Nothing is made up.</p>
          <div className="mt-5 flex flex-col gap-2 rounded-xl border border-border bg-background/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">Not sure what to write? Use a sample brief</p>
              <p className="mt-1 text-xs text-muted-foreground">Fills every step that is still empty with a fictional business. Your own answers are kept. It does not generate or save.</p>
            </div>
            <Button type="button" variant="outline" onClick={fillTestAnswers} className="shrink-0"><Wand2 aria-hidden /> Fill sample answers</Button>
          </div>
          {sampleNotice && <p className="mt-3 text-sm text-muted-foreground" role="status">{sampleNotice}</p>}
          <div className="mt-5 flex flex-col gap-2 rounded-xl border border-border bg-background/40 p-4">
            <div>
              <p className="text-sm font-medium">Already have a website? Improve it</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Paste your site&apos;s address and Forge will read it — what it says, what it offers, how to reach you — then build an improved version as a new draft. Your live site is never changed: this only reads it.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <div className="flex-1">
                <Label htmlFor="w-site-url" className="sr-only">Your current website address</Label>
                <Input
                  id="w-site-url"
                  type="url"
                  placeholder="https://yourbusiness.example"
                  value={siteUrl}
                  onChange={(e) => { setSiteUrl(e.target.value); setAnalyzeError(null); }}
                  aria-label="Your current website address"
                />
                {analyzeError && (
                  <p className="mt-1 text-xs leading-relaxed text-destructive" role="alert">
                    {analyzeError} You can still describe the business below instead.
                  </p>
                )}
              </div>
              <Button type="button" variant="outline" onClick={() => void analyzeSite()} disabled={analyzing || !siteUrl.trim()} className="shrink-0">
                {analyzing ? "Reading your site…" : "Analyze website"}
              </Button>
            </div>
            {analysis && (
              <div className="mt-2 rounded-lg border border-border bg-card/60 p-4" aria-live="polite">
                <p className="text-sm font-semibold">Found: {analysis.businessName}</p>
                {analysis.title && <p className="mt-1 text-xs text-muted-foreground">{analysis.title}</p>}
                {analysis.description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{analysis.description}</p>}
                {analysis.text && (
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">What it says: {analysis.text.slice(0, 300)}{analysis.text.length > 300 ? "…" : ""}</p>
                )}
                <p className="mt-2 text-xs text-muted-foreground">
                  Contact found: {[...analysis.contact.emails, ...analysis.contact.phones].join(", ") || "none on the site"}
                  {analysis.contact.addresses.length > 0 ? ` · ${analysis.contact.addresses.join("; ")}` : ""}
                </p>
                <h4 className="mt-3 text-xs font-semibold">What Forge would improve</h4>
                <ul className="mt-1 space-y-1 text-xs leading-relaxed text-muted-foreground">
                  {analysis.improvements.map((note) => <li key={note}>· {note}</li>)}
                </ul>
                {!analysisUsed ? (
                  <Button type="button" variant="forge" size="sm" className="mt-3" onClick={useAnalysis}>
                    Use this to build my improved site
                  </Button>
                ) : (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <p className="text-xs text-muted-foreground" role="status">Using this site — the draft will be built from what it says. Your live site stays as it is.</p>
                    <Button type="button" variant="ghost" size="sm" onClick={clearSourceSite}>Remove</Button>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="mt-5"><ProfilePrefill onApply={(p) => { const { next, filled } = prefillWebsite(r, p, touched.current); setRequest(next); return filled; }} /></div>
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <Field id="w-name" label="Business name"><Input id="w-name" maxLength={TEXT_LIMITS.name} value={r.name} onChange={(e) => set("name", e.target.value)} placeholder="Northside Bike Works" /></Field>
            <Field id="w-ind" label="Industry"><Input id="w-ind" maxLength={TEXT_LIMITS.industry} value={r.industry} onChange={(e) => set("industry", e.target.value)} placeholder="Bicycle repair" /></Field>
            <div className="md:col-span-2">
              <Field id="w-desc" label="What the business does" hint={`At least 10 characters. ${r.description.length}/${TEXT_LIMITS.description}`}>
                <Textarea id="w-desc" rows={4} maxLength={TEXT_LIMITS.description} value={r.description} onChange={(e) => set("description", e.target.value)} placeholder="Same-day repairs and tune-ups for people who ride to work. Drop off before 9, ride home after 5." />
              </Field>
            </div>
            <div className="md:col-span-2">
              <Field id="w-aud" label="Target customers"><Input id="w-aud" maxLength={TEXT_LIMITS.audience} value={r.audience} onChange={(e) => set("audience", e.target.value)} placeholder="Commuters and e-bike riders in the city centre" /></Field>
            </div>
            <div className="md:col-span-2 space-y-2">
              <Label id="w-pers">Brand personality <span className="font-normal text-muted-foreground">(up to 3)</span></Label>
              <ToggleGroup type="multiple" aria-labelledby="w-pers" value={r.personality} onValueChange={(v) => set("personality", v.slice(0, 3))} className="flex flex-wrap justify-start gap-2">
                {PERSONALITIES.map((p) => <ToggleGroupItem key={p} value={p} className={chip}>{p}</ToggleGroupItem>)}
              </ToggleGroup>
            </div>
            <div className="md:col-span-2">
              <Field id="w-ref" label="Existing website or references (optional)" hint="Kept as a note for context. ForgeAI never opens or copies these links.">
                <Input id="w-ref" maxLength={TEXT_LIMITS.references} value={r.references} onChange={(e) => set("references", e.target.value)} placeholder="northsidebikes.example (current site)" />
              </Field>
            </div>
          </div>
          {nav(step1Ok, () => setStep(1))}
        </section>
      )}

      {step === 1 && (
        <section className="mt-8" aria-labelledby="s2">
          <h2 id="s2" className="text-xl font-semibold">What the website needs to do</h2>
          <div className="mt-6 space-y-7">
            <div className="space-y-2">
              <Label id="w-goal">Main purpose</Label>
              <ToggleGroup type="single" aria-labelledby="w-goal" value={r.goal} onValueChange={(v) => v && set("goal", v)} className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {GOALS.map((g) => <ToggleGroupItem key={g.id} value={g.id} className={optionCard}><span className="font-medium text-foreground">{g.label}</span><span className="text-xs text-muted-foreground">{g.hint}</span></ToggleGroupItem>)}
              </ToggleGroup>
            </div>
            <div className="space-y-2">
              <Label id="w-pages">Pages <span className="font-normal text-muted-foreground">(Home is always included)</span></Label>
              <ToggleGroup type="multiple" aria-labelledby="w-pages" value={r.pages} onValueChange={(v) => set("pages", v)} className="flex flex-wrap justify-start gap-2">
                {PAGE_OPTIONS.map((p) => <ToggleGroupItem key={p.id} value={p.id} className={chip}>{p.label}</ToggleGroupItem>)}
              </ToggleGroup>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Features</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {FEATURE_OPTIONS.map((f) => (
                  <label key={f.id} className="flex items-center gap-3 rounded-lg border border-border bg-background/40 px-3 py-2.5 text-sm">
                    <Checkbox checked={r.features.includes(f.id)} onCheckedChange={(c) => set("features", c ? [...r.features, f.id] : r.features.filter((x) => x !== f.id))} />
                    {f.label}
                  </label>
                ))}
              </div>
              {reconcileNote && <p role="status" className="text-xs text-muted-foreground">{reconcileNote}</p>}
            </fieldset>
            <Field id="w-facts" label="Facts to use exactly (optional)" hint="Contact details, opening hours, prices or customer quotes. Only what you write here can appear on the site.">
              <Textarea id="w-facts" rows={3} maxLength={TEXT_LIMITS.facts} value={r.facts} onChange={(e) => set("facts", e.target.value)} placeholder="Open Mon–Fri 7:30–18:00. Email hello@northsidebikes.example" />
            </Field>
            <label className="flex items-center justify-between gap-4 rounded-lg border border-border bg-background/40 px-4 py-3 text-sm">
              <span><span className="font-medium">No prices anywhere</span><span className="block text-xs text-muted-foreground">Prices are only ever shown from your facts; this removes them all.</span></span>
              <Switch checked={r.noPrices} onCheckedChange={(c) => set("noPrices", c)} aria-label="No prices anywhere" />
            </label>
          </div>
          {nav(step2Ok, () => setStep(2))}
        </section>
      )}

      {step === 2 && (
        <section className="mt-8" aria-labelledby="s3">
          <h2 id="s3" className="text-xl font-semibold">How it should look</h2>
          <div className="mt-6 space-y-7">
            <div className="space-y-2">
              <Label id="w-style">Visual style</Label>
              <ToggleGroup type="single" aria-labelledby="w-style" value={r.style} onValueChange={(v) => v && set("style", v)} className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {STYLE_OPTIONS.map((s) => <ToggleGroupItem key={s.id} value={s.id} className={optionCard}><span className="font-medium text-foreground">{s.label}</span><span className="text-xs text-muted-foreground">{s.hint}</span></ToggleGroupItem>)}
              </ToggleGroup>
            </div>
            <div className="space-y-2">
              <Label id="w-color">Main colour</Label>
              <ToggleGroup type="single" aria-labelledby="w-color" value={r.accent} onValueChange={(v) => v && set("accent", v)} className="flex flex-wrap justify-start gap-2">
                {COLOR_OPTIONS.map((c) => (
                  <ToggleGroupItem key={c.id} value={c.id} className={chip}>
                    {c.hex ? <span className="size-3.5 rounded-full" style={{ background: c.hex }} aria-hidden /> : <Wand2 aria-hidden />}{c.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <div className="grid gap-7 md:grid-cols-2">
              <div className="space-y-2">
                <Label id="w-layout">Layout</Label>
                <ToggleGroup type="single" aria-labelledby="w-layout" value={r.layout} onValueChange={(v) => v && set("layout", v as WebsiteRequest["layout"])} className="grid grid-cols-2 items-stretch gap-3">
                  <ToggleGroupItem value="multi" className={optionCard}><span className="font-medium text-foreground">Multi-page</span><span className="text-xs text-muted-foreground">A page per topic</span></ToggleGroupItem>
                  <ToggleGroupItem value="single" className={optionCard}><span className="font-medium text-foreground">One page</span><span className="text-xs text-muted-foreground">Scrolling sections</span></ToggleGroupItem>
                </ToggleGroup>
              </div>
              <div className="space-y-2">
                <Label id="w-density">Spacing</Label>
                <ToggleGroup type="single" aria-labelledby="w-density" value={r.density} onValueChange={(v) => v && set("density", v as WebsiteRequest["density"])} className="grid grid-cols-2 items-stretch gap-3">
                  <ToggleGroupItem value="spacious" className={optionCard}><span className="font-medium text-foreground">Spacious</span><span className="text-xs text-muted-foreground">Airy, editorial</span></ToggleGroupItem>
                  <ToggleGroupItem value="compact" className={optionCard}><span className="font-medium text-foreground">Compact</span><span className="text-xs text-muted-foreground">More on screen</span></ToggleGroupItem>
                </ToggleGroup>
              </div>
            </div>
            <label className="flex items-center justify-between gap-4 rounded-xl border border-amber-400/30 bg-amber-400/5 px-4 py-3 text-sm">
              <span>
                <span className="font-medium">Demo mode</span>
                <span className="block max-w-2xl text-xs leading-relaxed text-muted-foreground">
                  Allows clearly fictional illustrative details. Any imagery must be app-approved stock; this preview uses placeholders when none are supplied. Fake personal contact details, testimonials, awards, and guarantees stay blocked. The preview is labeled; your exclusions, including No prices, still apply.
                  {plan?.demoMode && " This saved preview stays labeled as a demo until you generate a new non-demo draft."}
                </span>
              </span>
              <Switch checked={r.demoMode} onCheckedChange={(checked) => set("demoMode", checked)} aria-label="Demo mode" />
            </label>
          </div>
          {nav(true, () => setStep(3), "Review")}
        </section>
      )}

      {(step === 3 || (step === 4 && !plan)) && (
        <section className="mt-8" aria-labelledby="s4">
          <h2 id="s4" className="text-xl font-semibold">Check everything, then build it</h2>
          <p className="mt-1 text-sm text-muted-foreground">ForgeAI will create a {r.layout === "multi" ? `${r.pages.length + 1}-page` : "one-page"} website draft for {r.name || "your business"}.</p>
          <dl className="mt-6 grid gap-4 md:grid-cols-3">
            {[
              { t: "Your business", s: 0, v: [r.name, r.industry, r.audience, r.personality.join(", ")].filter(Boolean).join(" · ") + (r.sourceSite ? ` · Improved from ${r.sourceSite.url}` : "") },
              { t: "Pages & features", s: 1, v: `${GOALS.find((g) => g.id === r.goal)?.label} · Home, ${r.pages.map((p) => PAGE_OPTIONS.find((o) => o.id === p)?.label).join(", ")}${r.features.length ? ` · ${r.features.map((f) => FEATURE_OPTIONS.find((o) => o.id === f)?.label).join(", ")}` : ""}${r.noPrices ? " · No prices" : ""}` },
              { t: "Look & feel", s: 2, v: `${STYLE_OPTIONS.find((s) => s.id === r.style)?.label} · ${COLOR_OPTIONS.find((c) => c.id === r.accent)?.label} · ${r.layout === "multi" ? "Multi-page" : "One page"} · ${r.density}${r.demoMode ? " · Demo mode" : ""}` },
            ].map((b) => (
              <div key={b.t} className="rounded-xl border border-border bg-background/40 p-4">
                <dt className="flex items-center justify-between text-sm font-semibold">{b.t}
                  <Button variant="ghost" size="sm" onClick={() => setStep(b.s)} aria-label={`Edit ${b.t}`}><Pencil aria-hidden /> Edit</Button>
                </dt>
                <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{b.v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <Field id="w-desc2" label="What the business does"><Textarea id="w-desc2" rows={3} maxLength={TEXT_LIMITS.description} value={r.description} onChange={(e) => set("description", e.target.value)} /></Field>
            <Field id="w-facts2" label="Facts to use exactly"><Textarea id="w-facts2" rows={3} maxLength={TEXT_LIMITS.facts} value={r.facts} onChange={(e) => set("facts", e.target.value)} placeholder="None: no contact details, hours or prices will be shown." /></Field>
            <Field id="w-inc" label="Must include"><Textarea id="w-inc" rows={2} maxLength={TEXT_LIMITS.mustInclude} value={r.mustInclude} onChange={(e) => set("mustInclude", e.target.value)} placeholder="Mention free safety checks with every tune-up" /></Field>
            <Field id="w-avoid" label="Must avoid" hint="Separate with commas. Each is checked in the draft after it is written."><Textarea id="w-avoid" rows={2} maxLength={TEXT_LIMITS.mustAvoid} value={r.mustAvoid} onChange={(e) => set("mustAvoid", e.target.value)} placeholder="testimonials, jargon" /></Field>
          </div>
          {questions.length > 0 && (
            <div className="mt-6 rounded-xl border border-amber-400/40 bg-amber-400/5 p-4" role="group" aria-label="Questions before generating">
              <h3 className="text-sm font-semibold">A few questions before generating</h3>
              <p className="mt-1 text-xs text-muted-foreground">Answer these so nothing gets guessed or silently left out. You can fix or dismiss each one — generating still works either way, and the draft checks still guard what comes back.</p>
              <ul className="mt-3 space-y-3">
                {questions.map((q) => (
                  <li key={q.id} className="rounded-lg border border-border bg-background/40 p-3">
                    <p className="text-sm font-medium">{q.question}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{q.why}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {q.fix && <Button size="sm" variant="outline" onClick={() => setRequest(q.fix!.apply(r))}>{q.fix.label}</Button>}
                      <Button size="sm" variant="outline" onClick={() => jumpToField(q)}>Answer it</Button>
                      <Button size="sm" variant="ghost" onClick={() => setDismissedQuestions([...dismissedQuestions, q.id])}>Dismiss</Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            Forge tries its AI providers in order until one writes a good draft. The paid ones can cost a little each time. {words}/4000 characters of brief.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <Button variant="ghost" onClick={() => (plan ? setStep(4) : setStep(2))}><ArrowLeft aria-hidden /> {plan ? "Back to preview" : "Back"}</Button>
            <Button variant="forge" size="lg" disabled={!step1Ok || !step2Ok || busy} onClick={() => void generate()}><Wand2 aria-hidden /> {plan ? "Generate new draft" : "Generate website"}</Button>
          </div>
        </section>
      )}
    </div>
  );
}
