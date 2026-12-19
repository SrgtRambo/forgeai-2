// Foundable-native data access: the signed-in person's own session talks to the website's database,
// which only ever returns their own projects.
import { backend } from "@/lib/backend";
import { cleanPlan, type SitePlan } from "@/lib/site-plan";
import { cleanWorkflowPlan, type WorkflowPlan } from "@/lib/workflow-spec";
import { isMissingTableError, SHARING_MIGRATION_MESSAGE } from "@/lib/db-errors";

export interface ApiUser { id: string; name: string | null; email: string | null }
export interface ApiProject {
  id: string; name: string; brief: string; stage: string; plan: SitePlan; created_at: string; updated_at: string;
}

const COLS = "id,name,brief,stage,plan,created_at,updated_at";

export async function getCurrentUser(): Promise<ApiUser> {
  const { data } = await backend.auth.getUser();
  const u = data.user;
  if (!u) throw new Error("Not signed in");
  const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
  return { id: u.id, email: u.email ?? null, name: typeof meta.name === "string" ? meta.name : null };
}

export async function updateUserName(name: string): Promise<void> {
  const { error } = await backend.auth.updateUser({ data: { name } });
  if (error) throw new Error(error.message);
}

export async function listProjects(): Promise<ApiProject[]> {
  const { data, error } = await backend.from("forge_projects").select(COLS).eq("category", "website").order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as ApiProject[];
}

// ── Every saved project, website drafts and workflow specifications alike ──
export interface ProductPlan {
  kind: "product";
  productKind: "software" | "spreadsheet" | "social" | "dashboards";
  request: {
    name: string;
    description: string;
    audience: string;
    goals: string;
    constraints: string;
  };
  product: Record<string, unknown>;
}
export type ProductCategory = ProductPlan["productKind"];
export type AnyProject =
  | (ApiProject & { category: "website" })
  | (Omit<ApiProject, "plan"> & { category: "workflow"; plan: WorkflowPlan })
  | (Omit<ApiProject, "plan"> & {
      category: ProductCategory;
      plan: ProductPlan;
    });

const ALL_COLS = `${COLS},category`;
function asAny(row: Record<string, unknown>): AnyProject | null {
  if (row.category === "workflow") {
    const plan = cleanWorkflowPlan(row.plan);
    return plan ? ({ ...(row as unknown as ApiProject), category: "workflow", plan }) : null;
  }
  if (["software", "spreadsheet", "social", "dashboards"].includes(String(row.category))) {
    const raw = row.plan as Record<string, unknown> | null;
    if (
      !raw ||
      raw.kind !== "product" ||
      raw.productKind !== row.category ||
      !raw.request ||
      typeof raw.request !== "object" ||
      !raw.product ||
      typeof raw.product !== "object"
    )
      return null;
    return {
      ...(row as unknown as ApiProject),
      category: row.category as ProductCategory,
      plan: raw as unknown as ProductPlan,
    };
  }
  const plan = cleanPlan(row.plan);
  return plan ? { ...(row as unknown as ApiProject), category: "website", plan } : null;
}

export async function listAllProjects(): Promise<AnyProject[]> {
  const { data, error } = await backend.from("forge_projects").select(ALL_COLS).order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(asAny).filter((p): p is AnyProject => !!p);
}

export async function getAnyProject(id: string): Promise<AnyProject | null> {
  const { data, error } = await backend.from("forge_projects").select(ALL_COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? asAny(data as Record<string, unknown>) : null;
}

export async function saveProductProject(
  id: string | null,
  input: {
    name: string;
    brief: string;
    category: ProductCategory;
    plan: ProductPlan;
  },
): Promise<string> {
  const payload = {
    name: input.name,
    brief: input.brief,
    category: input.category,
    plan: input.plan,
    stage: "draft",
    updated_at: new Date().toISOString(),
  };
  const q = id
    ? backend.from("forge_projects").update(payload).eq("id", id).eq("category", input.category)
    : backend.from("forge_projects").insert(payload);
  const { data, error } = await q.select("id").single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

export async function saveWorkflow(id: string | null, input: { name: string; brief: string; plan: WorkflowPlan }): Promise<string> {
  const q = id
    ? backend.from("forge_projects").update({ ...input, updated_at: new Date().toISOString() }).eq("id", id).eq("category", "workflow")
    : backend.from("forge_projects").insert({ ...input, category: "workflow" });
  const { data, error } = await q.select("id").single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

// ── Read-only, revocable project links ───────────────────────────────────
// Links expire after 14 days by default and show a read-only preview only.
// The share table needs supabase/migrations/20261202_forge_project_sharing.sql
// applied before these calls work; without it they fail with the plain
// migration message below, never the raw database error.
export interface ProjectShare {
  id: string;
  project_id: string;
  token: string;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

function createShareToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createProjectShare(projectId: string, expiresInDays = 14): Promise<string> {
  if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 90) {
    throw new Error("Choose an expiry between 1 and 90 days.");
  }
  const { data: userData, error: userError } = await backend.auth.getUser();
  if (userError || !userData.user) throw new Error("Please sign in again before sharing.");
  const token = createShareToken();
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await backend.from("forge_project_shares").insert({
    project_id: projectId,
    owner_id: userData.user.id,
    token,
    expires_at: expiresAt,
  });
  if (error) throw new Error(isMissingTableError(error) ? SHARING_MIGRATION_MESSAGE : error.message);
  return `${window.location.origin}/share/${token}`;
}

export async function revokeProjectShares(projectId: string): Promise<void> {
  const { error } = await backend
    .from("forge_project_shares")
    .update({ revoked_at: new Date().toISOString() })
    .eq("project_id", projectId)
    .is("revoked_at", null);
  if (error) throw new Error(isMissingTableError(error) ? SHARING_MIGRATION_MESSAGE : error.message);
}

export interface SharedProjectPayload {
  id: string;
  name: string;
  brief: string;
  category: string;
  stage: string;
  plan: Record<string, unknown>;
  created_at: string;
  shared_at: string;
  expires_at: string | null;
}

/**
 * The shared-plan redaction, mirrored in SQL
 * (get_forge_shared_project returns only an allowlisted plan).
 * Strips the owner's raw request facts and design internals from a
 * shared plan; the generated summary — business name, pages, sections,
 * store products — passes through. Applied here too so a live database
 * still running the pre-redaction migration cannot leak the request
 * through this read path; the RPC itself is the real boundary (anyone
 * with the link can call it directly), so the SQL redaction is the
 * fix and this is defence in depth. Pure, so tests can pin it without
 * a database.
 */
export function redactSharedPlan(plan: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!plan || typeof plan !== "object") return {};
  const { request: _request, design: _design, ...rest } = plan as Record<string, unknown>;
  return rest;
}

export async function getSharedProject(token: string): Promise<SharedProjectPayload | null> {
  let res: Response;
  try {
    res = await fetch(`/api/share/${encodeURIComponent(token)}`, { headers: { accept: "application/json" }, cache: "no-store" });
  } catch {
    throw new Error("SHARE_TEMPORARILY_UNAVAILABLE");
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("SHARE_TEMPORARILY_UNAVAILABLE");
  const payload = (await res.json()) as SharedProjectPayload | null;
  if (!payload) return null;
  return { ...payload, plan: redactSharedPlan(payload.plan) };
}

// ── The signed-in person's private business profile: one row, theirs alone ──
export interface BusinessProfile {
  business_name: string; description: string; industry: string; voice: string; audience: string;
  colors: string; services: string; goals: string; asset_refs: string;
}
export const PROFILE_FIELDS = ["business_name", "description", "industry", "voice", "audience", "colors", "services", "goals", "asset_refs"] as const;
export const PROFILE_LIMITS: Record<keyof BusinessProfile, number> = {
  business_name: 80, description: 500, industry: 60, voice: 200, audience: 200, colors: 120, services: 600, goals: 400, asset_refs: 600,
};
export const emptyProfile = (): BusinessProfile => ({ business_name: "", description: "", industry: "", voice: "", audience: "", colors: "", services: "", goals: "", asset_refs: "" });

export async function getBusinessProfile(): Promise<(BusinessProfile & { updated_at: string }) | null> {
  const { data, error } = await backend.from("forge_business_profiles").select(`${PROFILE_FIELDS.join(",")},updated_at`).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as (BusinessProfile & { updated_at: string }) | null) ?? null;
}

export async function saveBusinessProfile(p: BusinessProfile): Promise<void> {
  const { data: u } = await backend.auth.getUser();
  if (!u.user) throw new Error("Please sign in again.");
  const row: Record<string, string> = { updated_at: new Date().toISOString() };
  for (const k of PROFILE_FIELDS) row[k] = [...p[k].trim()].slice(0, PROFILE_LIMITS[k]).join("");
  const { data: changed, error } = await backend.from("forge_business_profiles").update(row).eq("user_id", u.user.id).select("user_id");
  if (error) throw new Error(error.message);
  if (changed && changed.length > 0) return;
  const { error: addError } = await backend.from("forge_business_profiles").insert({ ...row, user_id: u.user.id });
  if (addError) throw new Error(addError.message);
}

export async function deleteBusinessProfile(): Promise<void> {
  const { data: u } = await backend.auth.getUser();
  if (!u.user) throw new Error("Please sign in again.");
  const { error } = await backend.from("forge_business_profiles").delete().eq("user_id", u.user.id);
  if (error) throw new Error(error.message);
}

export async function getProject(id: string): Promise<ApiProject | null> {
  const { data, error } = await backend.from("forge_projects").select(COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as ApiProject | null) ?? null;
}

export async function saveProject(input: { name: string; brief: string; plan: SitePlan }): Promise<ApiProject> {
  const { data, error } = await backend.from("forge_projects").insert(input).select(COLS).single();
  if (error) throw new Error(error.message);
  return data as ApiProject;
}

export async function renameProject(id: string, name: string): Promise<void> {
  const { error } = await backend.from("forge_projects").update({ name, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteProject(id: string): Promise<void> {
  const { error } = await backend.from("forge_projects").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function updateProjectDraft(id: string, input: { name: string; brief: string; plan: SitePlan }): Promise<ApiProject> {
  // Saving a changed draft resets approval: stage "approved" covers the
  // draft as it was when the owner approved it, never a newer edit. The
  // owner approves the new draft again before it can deploy.
  const { data, error } = await backend.from("forge_projects").update({ ...input, stage: "draft", updated_at: new Date().toISOString() }).eq("id", id).select(COLS).single();
  if (error) throw new Error(error.message);
  return data as ApiProject;
}

// ── The site inbox: submissions visitors left on a generated site ──
// These go through the Foundable server routes (service role + ownership
// check), not the browser client: the submissions table has no direct
// grants. The session token follows the same pattern as generate()
// (backend.auth.getSession() → Bearer token).
export interface InboxSubmission {
  id: string; type: "contact" | "booking"; name: string; email: string | null; phone: string | null;
  message: string; bookingDate: string | null; bookingTime: string | null;
  status: "new" | "read" | "archived"; createdAt: string;
  /** True when a reply was sent from the owner's Gmail for this
   *  submission (the server derives it from payload.reply). */
  replied: boolean;
}

async function inboxToken(): Promise<string> {
  const { data } = await backend.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Please sign in again.");
  return token;
}

function inboxError(body: unknown, fallback: string): string {
  const message = (body as { error?: unknown } | null)?.error;
  return typeof message === "string" && message ? message : fallback;
}

export async function listInbox(projectId: string): Promise<InboxSubmission[]> {
  const res = await fetch(`/api/site/inbox?projectId=${encodeURIComponent(projectId)}`, {
    headers: { authorization: `Bearer ${await inboxToken()}` },
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not load the inbox."));
  // The route returns { submissions: [...] }; accept a bare array too.
  const rows = Array.isArray(body) ? body : (body as { submissions?: unknown }).submissions;
  if (!Array.isArray(rows)) throw new Error("Could not load the inbox.");
  return rows as InboxSubmission[];
}

export async function markSubmissionRead(id: string, status: "read" | "archived" = "read"): Promise<void> {
  const res = await fetch("/api/site/inbox", {
    method: "PATCH",
    headers: { "content-type": "application/json", authorization: `Bearer ${await inboxToken()}` },
    body: JSON.stringify({ id, status }),
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => ({}));
    throw new Error(inboxError(body, "Could not update that submission."));
  }
}

// ── Approve & deploy to Vercel ──
// Approval is forge_projects.stage = "approved" (see
// src/lib/site-deploy.server.ts). The deploy route re-checks it
// server-side; these browser-client helpers only ever touch the
// signed-in owner's own rows (RLS), same as saving a draft.
export interface ProjectDeployState {
  approved: boolean; liveUrl: string | null; vercelProjectId: string | null;
}

export async function getProjectDeployState(projectId: string): Promise<ProjectDeployState> {
  const { data, error } = await backend.from("forge_projects").select("stage, live_url, vercel_project_id").eq("id", projectId).maybeSingle();
  if (error) {
    // The deploy columns arrive with the migration; until it is applied,
    // fall back to the stage alone so approval still reads correctly.
    const { data: base, error: baseError } = await backend.from("forge_projects").select("stage").eq("id", projectId).maybeSingle();
    if (baseError || !base) return { approved: false, liveUrl: null, vercelProjectId: null };
    return { approved: (base as { stage: string }).stage === "approved", liveUrl: null, vercelProjectId: null };
  }
  if (!data) return { approved: false, liveUrl: null, vercelProjectId: null };
  const row = data as { stage: string; live_url: string | null; vercel_project_id: string | null };
  return { approved: row.stage === "approved", liveUrl: row.live_url ?? null, vercelProjectId: row.vercel_project_id ?? null };
}

export async function approveProject(projectId: string): Promise<void> {
  const { error } = await backend.from("forge_projects").update({ stage: "approved", updated_at: new Date().toISOString() }).eq("id", projectId);
  if (error) throw new Error(error.message);
}

// ── Per-site owner email notification (design doc §2B) ──
// The owner enters the address in Studio; the submit route mails them on
// each new submission via Foundable's own mailer. Null means off. The
// column arrives with migration supabase/migrations/
// 20261128_forge_site_notify_email.sql; until it is applied the read
// falls back to "off" (same pattern as getProjectDeployState) and a
// save throws the honest database error instead of pretending it saved.
export interface ProjectNotifyState {
  notifyEmail: string | null;
}

export async function getProjectNotifyState(projectId: string): Promise<ProjectNotifyState> {
  const { data, error } = await backend.from("forge_projects").select("notify_email").eq("id", projectId).maybeSingle();
  if (error || !data) return { notifyEmail: null };
  const email = (data as { notify_email: string | null }).notify_email;
  return { notifyEmail: typeof email === "string" && email.trim() ? email.trim() : null };
}

export async function updateProjectNotifyEmail(projectId: string, email: string | null): Promise<void> {
  const { error } = await backend
    .from("forge_projects")
    .update({ notify_email: email, updated_at: new Date().toISOString() })
    .eq("id", projectId);
  if (error) throw new Error(error.message);
}

// ── Per-site analytics + search (connectors plan §4.1) ──
// The owner's GA4 measurement id + Google site verification string,
// set in Studio and baked into the built site by the download/deploy
// routes. Both are public ids, never secrets. The columns arrive with
// migration supabase/migrations/20261128_forge_site_analytics.sql;
// until it is applied the read falls back to "no tracking" (same
// pattern as getProjectNotifyState) and a save throws the honest
// database error instead of pretending it saved.
export interface ProjectAnalyticsState {
  ga4MeasurementId: string | null;
  googleSiteVerification: string | null;
}

function analyticsState(body: unknown): ProjectAnalyticsState {
  const out = body as { ga4MeasurementId?: unknown; googleSiteVerification?: unknown };
  const ga4 = typeof out.ga4MeasurementId === "string" && out.ga4MeasurementId.trim() ? out.ga4MeasurementId.trim() : null;
  const ver = typeof out.googleSiteVerification === "string" && out.googleSiteVerification.trim() ? out.googleSiteVerification.trim() : null;
  return { ga4MeasurementId: ga4, googleSiteVerification: ver };
}

export async function getProjectAnalyticsState(projectId: string): Promise<ProjectAnalyticsState> {
  const blank: ProjectAnalyticsState = { ga4MeasurementId: null, googleSiteVerification: null };
  try {
    const res = await fetch(`/api/site/analytics?projectId=${encodeURIComponent(projectId)}`, {
      headers: { authorization: `Bearer ${await inboxToken()}` },
    });
    const body: unknown = await res.json().catch(() => ({}));
    if (!res.ok) return blank;
    return analyticsState(body);
  } catch {
    return blank;
  }
}

export async function updateProjectAnalytics(
  projectId: string,
  input: { ga4MeasurementId: string | null; googleSiteVerification: string | null },
): Promise<ProjectAnalyticsState> {
  const res = await fetch("/api/site/analytics", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await inboxToken()}` },
    body: JSON.stringify({ projectId, ...input }),
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not save the analytics settings."));
  return analyticsState(body);
}

// ── Per-site Stripe payments (design doc §2C) ──
// The owner's Stripe test key is set and removed through the server
// route (service role); the browser never sees the key — the route
// answers only { paymentsConfigured: boolean }, and no select on
// forge_projects in this file names the key column.
export interface ProjectPaymentsState {
  paymentsConfigured: boolean;
}

export async function getProjectPaymentsState(projectId: string): Promise<ProjectPaymentsState> {
  const res = await fetch(`/api/site/payments-key?projectId=${encodeURIComponent(projectId)}`, {
    headers: { authorization: `Bearer ${await inboxToken()}` },
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not load the payments state."));
  return { paymentsConfigured: (body as { paymentsConfigured?: unknown }).paymentsConfigured === true };
}

export async function updateProjectStripeKey(
  projectId: string,
  key: string | null,
): Promise<ProjectPaymentsState> {
  const res = await fetch("/api/site/payments-key", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await inboxToken()}` },
    body: JSON.stringify(key ? { projectId, key } : { projectId, remove: true }),
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not save the Stripe key."));
  return { paymentsConfigured: (body as { paymentsConfigured?: unknown }).paymentsConfigured === true };
}

// ── Google Calendar for bookings (connectors plan §4.2) ──
// The site owner connects their OWN Google account in Studio
// (per-person connection — Foundable holds the tokens, nothing of
// it is stored in Supabase). Connecting lets Forge AI keep busy
// times fresh so bookings can be checked, and lets the owner add a
// booking to their calendar from the inbox. The session token follows
// the same pattern as the inbox helpers (backend.auth.getSession() →
// Bearer token); the connection calls go through /api/my-connections.
import {
  connectMyAccount,
  disconnectMyAccount,
  finishMyConnect,
  listMyConnections,
  stopWatchingMyAccount,
  watchMyAccount,
} from "@/lib/connections";

export interface CalendarConnectionState {
  connected: boolean;
  account: string | null;
  connectedAt: string | null;
  watchingCalendar: boolean;
  /** True when the check itself failed (service unreachable, signed
   *  out): the state is UNKNOWN, not "not connected". */
  checkFailed?: boolean;
}

const calendarDisconnected: CalendarConnectionState = {
  connected: false,
  account: null,
  connectedAt: null,
  watchingCalendar: false,
};

/** The owner's Google Calendar connection, if any. A check that fails
 *  (signed out, Foundable unreachable) reads as not connected — the
 *  Studio card and the inbox hint degrade to "connect first", never
 *  to an error that blocks the page. Finishes a connect the owner
 *  just came back from before listing, so the state is current. */
export async function getCalendarConnectionState(): Promise<CalendarConnectionState> {
  try {
    const token = await inboxToken();
    // Completes a connect round-trip (null when the page did not just
    // come back from one); the list below then shows the new state.
    await finishMyConnect(token).catch(() => null);
    const connections = await listMyConnections(token);
    if (connections === null) return { ...calendarDisconnected, checkFailed: true };
    const calendar = connections.find((c) => c.app === "google_calendar");
    if (!calendar) return calendarDisconnected;
    return {
      connected: true,
      account: calendar.account,
      connectedAt: calendar.connectedAt,
      watchingCalendar: calendar.watching.includes("calendar_event"),
    };
  } catch {
    return { ...calendarDisconnected, checkFailed: true };
  }
}

/** Opens the owner's own Google Calendar connect in a tab of its own.
 *  False where Foundable could not start it. The connection finishes
 *  when Google sends the tab back to this page (see
 *  getCalendarConnectionState, which completes it on load). */
export async function connectCalendar(): Promise<boolean> {
  return connectMyAccount("google_calendar", await inboxToken());
}

export async function disconnectCalendar(): Promise<boolean> {
  return disconnectMyAccount("google_calendar", await inboxToken());
}

/** Turn the availability watch on/off: while watched, Foundable posts
 *  each calendar change to /api/connection-events and Forge AI
 *  refreshes the project's busy-times cache. */
export async function setCalendarWatching(watch: boolean): Promise<boolean> {
  const token = await inboxToken();
  return watch
    ? watchMyAccount("google_calendar", "calendar_event", token)
    : stopWatchingMyAccount("google_calendar", "calendar_event", token);
}

/** Add one booking submission to the owner's Google Calendar (server
 *  route, owner-checked). The server marks the submission read on
 *  success. Throws with the server's message otherwise — including
 *  "Connect Google Calendar in Studio first." when not connected. */
export async function addBookingToCalendar(submissionId: string): Promise<{ added: boolean }> {
  const res = await fetch("/api/site/inbox/add-to-calendar", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await inboxToken()}` },
    body: JSON.stringify({ submissionId }),
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not add that booking to your calendar."));
  return { added: (body as { added?: unknown }).added === true };
}

// ── Gmail reply from the inbox (connectors plan §4.3) ──
// The site owner connects their OWN Gmail in Studio (per-person
// connection — Foundable holds the tokens, nothing of it is stored
// in Supabase). Connecting lets the owner reply to enquiries from
// the Studio inbox, sending as their own Gmail. Replies are plain
// text, and there is no thread to join: a submission came from a web
// form, not from an email thread.
export interface GmailConnectionState {
  connected: boolean;
  account: string | null;
  connectedAt: string | null;
  /** True when the check itself failed: the state is unknown. */
  checkFailed?: boolean;
}

const gmailDisconnected: GmailConnectionState = {
  connected: false,
  account: null,
  connectedAt: null,
};

/** The owner's Gmail connection, if any. A check that fails
 *  (signed out, Foundable unreachable) reads as not connected — the
 *  Studio card and the inbox hint degrade to "connect first", never
 *  to an error that blocks the page. Finishes a connect the owner
 *  just came back from before listing, so the state is current. */
export async function getGmailConnectionState(): Promise<GmailConnectionState> {
  try {
    const token = await inboxToken();
    // Completes a connect round-trip (null when the page did not just
    // come back from one); the list below then shows the new state.
    await finishMyConnect(token).catch(() => null);
    const connections = await listMyConnections(token);
    if (connections === null) return { ...gmailDisconnected, checkFailed: true };
    const gmail = connections.find((c) => c.app === "gmail");
    if (!gmail) return gmailDisconnected;
    return {
      connected: true,
      account: gmail.account,
      connectedAt: gmail.connectedAt,
    };
  } catch {
    return { ...gmailDisconnected, checkFailed: true };
  }
}

/** Opens the owner's own Gmail connect in a tab of its own.
 *  False where Foundable could not start it. The connection finishes
 *  when Google sends the tab back to this page (see
 *  getGmailConnectionState, which completes it on load). */
export async function connectGmail(): Promise<boolean> {
  return connectMyAccount("gmail", await inboxToken());
}

export async function disconnectGmail(): Promise<boolean> {
  return disconnectMyAccount("gmail", await inboxToken());
}

/** Reply to one inbox submission as the owner's Gmail (server route,
 *  owner-checked). The server marks the submission read and records
 *  the Gmail message id on success. Throws with the server's message
 *  otherwise — including "Connect Gmail in Studio first." when not
 *  connected. */
export async function replyToSubmission(
  submissionId: string,
  text: string,
): Promise<{ replied: boolean; messageId: string | null }> {
  const res = await fetch("/api/site/inbox/reply", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await inboxToken()}` },
    body: JSON.stringify({ submissionId, text }),
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not send that reply."));
  const out = body as { replied?: unknown; messageId?: unknown };
  return {
    replied: out.replied === true,
    messageId: typeof out.messageId === "string" ? out.messageId : null,
  };
}

// ── Connections panel + runnable workflows (Studio) ────────────────
// Added for the Studio connections/workflow panels. The connect-status
// and workflows endpoints are built by the connectors/runner work in
// parallel: every helper below degrades honestly when its endpoint is
// not in the tree yet (null / available: false), so the panels fall
// back to the per-user Gmail/Calendar state above instead of showing
// a fake connected state. The Slack webhook is saved/removed through
// the canonical POST/DELETE /api/connect/slack (forge_connection_secrets).

/** One connector as GET /api/connect/status reports it. */
export interface ConnectStatusEntry {
  id: string;
  lifecycle: "planned" | "configuring" | "available" | "disabled";
  connected: boolean;
  /** Google Workspace only: exactly one of Gmail / Calendar is connected. */
  partial?: boolean;
  /** Google Workspace only: per-half state, the single source for the
   *  panel's Gmail / Calendar badges (R38). */
  gmailConnected?: boolean;
  calendarConnected?: boolean;
  /** Slack only: the owner has a webhook URL saved in Studio. */
  webhookSaved?: boolean;
  /** Slack only: machine-readable state — "connected", a webhook
   *  "saved_unverified", or "not_connected" (R39). */
  slackState?: "connected" | "saved_unverified" | "not_connected";
  account?: string | null;
  message?: string | null;
}

/**
 * The owner's connector status, or null when the endpoint is not
 * available yet (the panels then fall back to the per-user Gmail and
 * Calendar state above). Never throws for a missing endpoint.
 */
export async function getConnectStatus(): Promise<{ connectors: ConnectStatusEntry[] } | null> {
  try {
    const res = await fetch("/api/connect/status", {
      headers: { authorization: `Bearer ${await inboxToken()}` },
    });
    if (!res.ok) return null;
    const body: unknown = await res.json().catch(() => ({}));
    const connectors = (body as { connectors?: unknown }).connectors;
    if (!Array.isArray(connectors)) return null;
    return { connectors: connectors as ConnectStatusEntry[] };
  } catch {
    return null;
  }
}

export interface SlackWebhookState {
  /** A webhook URL is saved (verified by a real post, or not yet). */
  configured: boolean;
  /** A real post through the webhook has succeeded. */
  verified: boolean;
  /** False when the status service did not answer. */
  available: boolean;
  /** The status service's own message for Slack, when it answered. */
  message?: string | null;
}

/**
 * The owner's Slack webhook state from one status entry. Pure, so
 * tests can pin it without a network call. Both facts come from
 * machine-readable fields (R39): webhookSaved says a URL is stored,
 * slackState says whether it has carried a real post. The message is
 * human wording only — no reader may regex it for state.
 *
 * "configured" means a webhook URL is saved in Studio — NOT merely
 * that Slack is connected. A Foundable-only connection must never
 * make the panel offer to remove a webhook that does not exist.
 * "verified" means a real post went out through the saved webhook
 * (so: saved AND the entry connected).
 */
export function slackWebhookStateFromEntry(entry: ConnectStatusEntry | undefined): SlackWebhookState {
  const off: SlackWebhookState = { configured: false, verified: false, available: false };
  if (!entry) return off;
  const message = typeof entry.message === "string" ? entry.message : null;
  const webhookSaved = entry.webhookSaved === true;
  return {
    configured: webhookSaved,
    verified: webhookSaved && entry.connected,
    available: true,
    ...(message ? { message } : {}),
  };
}

/**
 * The owner's Slack webhook state, read from GET /api/connect/status
 * (the canonical store is forge_connection_secrets; the status entry
 * is the only read path — there is no GET on /api/connect/slack).
 * A saved-but-unverified webhook counts as configured, not verified:
 * the entry's slackState says so ("saved_unverified").
 */
export async function getSlackWebhookState(): Promise<SlackWebhookState> {
  const status = await getConnectStatus();
  if (!status) return { configured: false, verified: false, available: false };
  return slackWebhookStateFromEntry(status.connectors.find((c) => c.id === "slack"));
}

/** POST /api/connect/slack { webhookUrl } — canonical save. Answers
 *  { saved: true, verified: false }: a saved URL starts unverified
 *  until a real post succeeds. The URL is never echoed back. */
export async function saveSlackWebhook(webhookUrl: string): Promise<SlackWebhookState> {
  const res = await fetch("/api/connect/slack", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await inboxToken()}` },
    body: JSON.stringify({ webhookUrl }),
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not save that webhook URL."));
  return { configured: true, verified: false, available: true };
}

/** DELETE /api/connect/slack — canonical remove. */
export async function removeSlackWebhook(): Promise<SlackWebhookState> {
  const res = await fetch("/api/connect/slack", {
    method: "DELETE",
    headers: { authorization: `Bearer ${await inboxToken()}` },
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not remove that webhook."));
  return { configured: false, verified: false, available: true };
}

// ── Runnable workflows ──
// A runnable workflow is created in the Studio workflow panel and run
// through GET/POST/PATCH /api/workflows (the runner). Actions are
// chosen from the real connector actions only: send_email,
// create_calendar_event, post_slack — the runner's RunnableAction
// shape ({ id, type, config, dependsOn, onFailure, retries }) with
// the dispatcher's input keys (create_calendar_event takes startIso /
// endIso, post_slack takes channel + text). Every workflow the API
// returns carries `runnable` + `runnableReason`: the panel renders
// those verbatim and never guesses whether a trigger can fire.
// Live today: form, manual, webhook. Schedule only when CRON_SECRET
// is set and an external caller knocks on /api/workflows/cron.
// Email and record triggers are not live yet.
export type RunnableWorkflowActionId = "send_email" | "create_calendar_event" | "post_slack";
export interface RunnableWorkflowAction {
  id: string;
  type: RunnableWorkflowActionId;
  config: Record<string, unknown>;
  dependsOn: string[];
  onFailure: "retry" | "skip" | "stop" | "manual";
  retries: number;
}
export interface RunnableWorkflowCondition {
  field: string;
  op: "equals" | "contains" | "greater_than" | "less_than" | "exists";
  value?: string;
}
export interface RunnableWorkflow {
  id: string;
  name: string;
  /** { kind, config } — e.g. schedule carries { intervalMinutes }. */
  trigger: { kind: string; config: Record<string, unknown> };
  conditions: RunnableWorkflowCondition[];
  actions: RunnableWorkflowAction[];
  enabled: boolean;
  /** Whether this trigger can actually fire in the cloud right now. */
  runnable: boolean;
  /** Plain-language reason, e.g. "Not live yet: …" when unrunnable. */
  runnableReason: string;
  projectId?: string | null;
  /** Creation response only, for webhook triggers: shown once. */
  webhookToken?: string;
  webhookUrl?: string;
}
export interface WorkflowRunStep {
  actionId: string;
  status: "succeeded" | "failed" | "skipped";
  providerId?: string;
  error?: string | null;
  attempts: number;
}
export interface WorkflowRun {
  id: string;
  workflowId: string;
  status: "succeeded" | "failed" | "partial" | "skipped";
  triggerKind: string;
  payloadSummary: string;
  startedAt: string;
  finishedAt: string;
  steps: WorkflowRunStep[];
  needsAttention: boolean;
  note?: string | null;
}

async function workflowsFetch(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`/api/workflows${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await inboxToken()}`,
      ...(init?.headers ?? {}),
    },
  });
  return { res, body: await res.json().catch(() => ({})) };
}

/** The owner's runnable workflows, or null when the workflow service
 *  is not live yet (endpoint missing, or the migration not applied —
 *  the API answers 503 "Workflows are unavailable — the migration has
 *  not been applied yet."). The panel then says so plainly. */
export async function listWorkflows(): Promise<RunnableWorkflow[] | null> {
  const { res, body } = (await workflowsFetch("")) as { res: Response; body: unknown };
  if (res.status === 404) return null;
  if (res.status === 503 && /migration has not been applied/i.test(inboxError(body, ""))) return null;
  if (!res.ok) throw new Error(inboxError(body, "Could not load your workflows."));
  const rows = (body as { workflows?: unknown }).workflows;
  if (!Array.isArray(rows)) throw new Error("Could not load your workflows.");
  return rows as RunnableWorkflow[];
}

export async function createWorkflow(input: {
  name: string;
  trigger: { kind: string; config?: Record<string, unknown> };
  conditions: RunnableWorkflowCondition[];
  actions: RunnableWorkflowAction[];
  projectId?: string;
}): Promise<{ workflow: RunnableWorkflow; webhookToken?: string; webhookUrl?: string }> {
  const { res, body } = (await workflowsFetch("", {
    method: "POST",
    body: JSON.stringify(input),
  })) as { res: Response; body: unknown };
  if (!res.ok) throw new Error(inboxError(body, "Could not create that workflow."));
  const out = body as { workflow?: unknown; webhookToken?: unknown; webhookUrl?: unknown };
  if (!out.workflow || typeof out.workflow !== "object") throw new Error("Could not create that workflow.");
  return {
    workflow: out.workflow as RunnableWorkflow,
    ...(typeof out.webhookToken === "string" ? { webhookToken: out.webhookToken } : {}),
    ...(typeof out.webhookUrl === "string" ? { webhookUrl: out.webhookUrl } : {}),
  };
}

export async function setWorkflowEnabled(id: string, enabled: boolean): Promise<RunnableWorkflow> {
  const { res, body } = (await workflowsFetch(`/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ enabled }),
  })) as { res: Response; body: unknown };
  if (!res.ok) throw new Error(inboxError(body, "Could not change that workflow."));
  const out = body as { workflow?: unknown };
  if (!out.workflow || typeof out.workflow !== "object") throw new Error("Could not change that workflow.");
  return out.workflow as RunnableWorkflow;
}

export async function runWorkflow(id: string, payload?: Record<string, unknown>): Promise<WorkflowRun> {
  const { res, body } = (await workflowsFetch(`/${encodeURIComponent(id)}/run`, {
    method: "POST",
    body: JSON.stringify(payload ? { payload } : {}),
  })) as { res: Response; body: unknown };
  if (!res.ok) throw new Error(inboxError(body, "Could not run that workflow."));
  const out = body as { run?: unknown };
  if (!out.run || typeof out.run !== "object") throw new Error("Could not run that workflow.");
  return out.run as WorkflowRun;
}

export async function listWorkflowRuns(id: string): Promise<WorkflowRun[]> {
  const { res, body } = (await workflowsFetch(`/${encodeURIComponent(id)}/runs`)) as { res: Response; body: unknown };
  if (!res.ok) throw new Error(inboxError(body, "Could not load that workflow's runs."));
  const rows = (body as { runs?: unknown }).runs;
  if (!Array.isArray(rows)) throw new Error("Could not load that workflow's runs.");
  return rows as WorkflowRun[];
}

export async function deployProject(projectId: string): Promise<{ url: string; projectName: string; builtQuality?: { score: number; checks: Array<{ id: string; label: string; passed: boolean; detail: string }> } }> {  const res = await fetch("/api/site/deploy", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await inboxToken()}` },
    body: JSON.stringify({ projectId }),
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(inboxError(body, "Could not deploy the site."));
  const out = body as { url?: unknown; projectName?: unknown; builtQuality?: unknown };
  if (typeof out.url !== "string" || typeof out.projectName !== "string") {
    throw new Error("Could not deploy the site.");
  }
  const builtQuality = out.builtQuality as { score?: unknown; checks?: unknown } | undefined;
  return {
    url: out.url,
    projectName: out.projectName,
    ...(builtQuality && typeof builtQuality.score === "number" && Array.isArray(builtQuality.checks)
      ? { builtQuality: builtQuality as { score: number; checks: Array<{ id: string; label: string; passed: boolean; detail: string }> } }
      : {}),
  };
}

// ── The edit chat: one requested change to a saved draft ──
// Goes through the Foundable server route (service role + ownership
// check), not the browser client. The server merges the patch and returns
// the new plan; it never saves — the Studio's save() does that, which
// resets approval, as an edited draft needs approving again.
export interface EditChatMessage { role: "user" | "assistant"; content: string }
export interface EditDraftResult {
  plan: SitePlan;
  changed: string[];
  fixes: string[];
  score: { score: number; checks: Array<{ id: string; label: string; passed: boolean; detail: string }> };
  provider: string;
  model: string;
  scoreWarning?: string;
}

// An edit failure that carries the server's per-provider diagnostics, so
// the Studio can show why each provider failed instead of a bare sentence
// — the same pattern as generation (website-builder.tsx).
export class EditDraftError extends Error {
  diagnostics?: string;
  constructor(message: string, diagnostics?: string) {
    super(message);
    this.name = "EditDraftError";
    this.diagnostics = diagnostics;
  }
}

/** One stage line from the edit stream (same vocabulary as generation). */
export interface EditProgressEvent {
  stage: string;
  provider?: string;
  model?: string;
  attempt?: number;
  retry?: boolean;
  detail?: string;
}

const ambiguousEdits = new Map<string, string>();

export async function editDraft(
  projectId: string,
  message: string,
  history: EditChatMessage[] = [],
  opts: { signal?: AbortSignal; onProgress?: (e: EditProgressEvent) => void } = {},
): Promise<EditDraftResult> {
  // Logical request id: reused only when the previous identical attempt ended
  // without any server answer (network drop), so the server counts it once.
  const editKey = `${projectId}\n${message}`;
  const requestId = ambiguousEdits.get(editKey) ?? `r-${crypto.randomUUID().replace(/-/g, "")}`;
  ambiguousEdits.set(editKey, requestId);
  const res = await fetch("/api/ai/forge-site-edit", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await inboxToken()}` },
    body: JSON.stringify({ projectId, message, history, requestId }),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  // The edit endpoint streams NDJSON (same shape as generation) while a
  // provider is thinking, and answers plain JSON when it stops before any
  // provider is tried. Read the stream when it is one; the final line
  // carries the status and body. An unreadable progress line must not kill
  // the edit (or surface a raw SyntaxError as the failure): skip it.
  let body: unknown;
  let status = res.status;
  if (!(res.headers.get("content-type") ?? "").includes("ndjson")) {
    // A ledger-unavailable 503 only proves THIS request ran nothing: an earlier ambiguous
    // request with the same id may have reserved, so keep the id (same tab, memory only).
    const hint = (await res.clone().json().catch(() => null)) as { state?: unknown } | null;
    if (hint?.state !== "ledger_unavailable") ambiguousEdits.delete(editKey);
  }
  if ((res.headers.get("content-type") ?? "").includes("ndjson") && res.body) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let final: { status: number; body: unknown } | null = null;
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
          console.warn("[ForgeAI] Skipping an unreadable edit progress line.");
          continue;
        }
        if (e.done) { final = { status: e.status as number, body: e.body }; continue; }
        opts.onProgress?.(e as unknown as EditProgressEvent);
      }
    }
    if (!final) {
      throw new EditDraftError(
        "The connection closed before the edit arrived. Please try again.",
        "The connection closed before the server reported why — no provider diagnostics were returned.",
      );
    }
    ambiguousEdits.delete(editKey);
    status = final.status;
    body = final.body;
  } else {
    body = await res.json().catch(() => ({}));
  }
  if (status !== 200) {
    const b = body as { error?: unknown; diagnostics?: unknown };
    const diagnostics = typeof b.diagnostics === "string" && b.diagnostics.trim() ? b.diagnostics : undefined;
    throw new EditDraftError(inboxError(body, "Could not apply that edit."), diagnostics);
  }
  const out = body as {
    plan?: unknown; changed?: unknown; fixes?: unknown; score?: unknown;
    provider?: unknown; model?: unknown; scoreWarning?: unknown;
  };
  const plan = cleanPlan(out.plan);
  const score = out.score as EditDraftResult["score"] | undefined;
  if (
    !plan || !Array.isArray(out.changed) || !Array.isArray(out.fixes) ||
    !score || typeof score.score !== "number" || !Array.isArray(score.checks) ||
    typeof out.provider !== "string" || typeof out.model !== "string"
  ) {
    throw new EditDraftError("The edit came back in a shape the preview cannot show. Please try again.");
  }
  return {
    plan,
    changed: out.changed as string[],
    fixes: out.fixes as string[],
    score,
    provider: out.provider,
    model: out.model,
    ...(typeof out.scoreWarning === "string" ? { scoreWarning: out.scoreWarning } : {}),
  };
}

// ── The site ZIP: the saved draft as a downloadable static site ──
// Goes through the Foundable server route (service role + ownership
// check), not the browser client. Needs a saved project: the site key
// is the project id.
export async function downloadProjectZip(projectId: string): Promise<void> {
  const res = await fetch(`/api/site/download?projectId=${encodeURIComponent(projectId)}`, {
    headers: { authorization: `Bearer ${await inboxToken()}` },
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => ({}));
    throw new Error(inboxError(body, "Could not download the site."));
  }
  const filename =
    /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ??
    `${projectId}.zip`;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
