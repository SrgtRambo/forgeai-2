import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CATEGORIES, CategoryDashboard } from "@/components/studio/category-dashboard";
import { ConnectionsPanel } from "@/components/studio/connections-panel";
import { WorkflowPanel } from "@/components/studio/workflow-panel";
import { Button } from "@/components/ui/button";
import { WebsiteBuilder } from "@/components/studio/website-builder";
import { WorkflowBuilder } from "@/components/studio/workflow-builder";
import { ProductBuilder } from "@/components/studio/product-builder";
import { getAnyProject, type ProductCategory, type ProductPlan } from "@/lib/api";
import { emptyWorkflow, type WorkflowPlan, type WorkflowRequest } from "@/lib/workflow-spec";
import type { SitePlan } from "@/lib/site-plan";
import { useAuthSession } from "@/lib/auth-store";
import { clearPendingAttempt, clearBriefDraft, loadBriefDraft, saveBriefDraft } from "@/lib/draft-recovery";
import { IMPORT_KEY } from "@/lib/google-client";
import { TEXT_LIMITS, emptyRequest, requestFromBrief, type WebsiteRequest } from "@/lib/website-request";

export const Route = createFileRoute("/_authenticated/studio")({
  validateSearch: (search: Record<string, unknown>): { project?: string } =>
    typeof search["project"] === "string" ? { project: search["project"] } : {},
  head: () => ({
    meta: [
      { title: "Studio — Forge AI" },
      {
        name: "description",
        content:
          "Choose what to build: a website draft you preview at every screen size, or a workflow automation specification you review, edit, download and save.",
      },
    ],
  }),
  component: StudioPage,
});

function StudioPage() {
  const { project: projectId } = Route.useSearch();
  const navigate = useNavigate();
  const [category, setCategory] = useState("website");
  const [building, setBuilding] = useState(false);
  const [request, setRequest] = useState<WebsiteRequest>(emptyRequest);
  const [plan, setPlan] = useState<SitePlan | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState(0);
  const [wfRequest, setWfRequest] = useState<WorkflowRequest>(emptyWorkflow);
  const [wfPlan, setWfPlan] = useState<WorkflowPlan | null>(null);
  const [productPlan, setProductPlan] = useState<ProductPlan | null>(null);

  useEffect(() => {
    if (!projectId) return;
    if (projectId === savedId) return;
    setLoadError(null);
    setLoading(true);
    getAnyProject(projectId)
      .then((p) => {
        if (!p) {
          setLoadError("That project was not found in your account.");
          return;
        }
        if (p.category === "workflow") {
          setWfRequest(p.plan.request);
          setWfPlan(p.plan);
          setSavedId(p.id);
          setCategory("workflow");
          setBuilding(true);
          setSession((n) => n + 1);
          return;
        }
        if (
          p.category === "software" ||
          p.category === "spreadsheet" ||
          p.category === "social" ||
          p.category === "dashboards"
        ) {
          setProductPlan(p.plan);
          setSavedId(p.id);
          setCategory(p.category);
          setBuilding(true);
          setSession((n) => n + 1);
          return;
        }
        if (p.category === "website") {
          setRequest(
            p.plan.request ?? requestFromBrief(p.name, p.brief || p.plan.tagline || p.name),
          );
          setPlan(p.plan);
          setSavedId(p.id);
          setCategory("website");
          setBuilding(true);
          setSession((n) => n + 1);
          return;
        }
        setLoadError("That project could not be opened.");
      })
      .catch((e: Error) => setLoadError(e.message))
      .finally(() => setLoading(false));
  }, [projectId, savedId]);

  // Browser-tab brief recovery, bound to the signed-in account. Restoring only
  // refills the brief; it never generates or spends anything.
  const { session: authSession } = useAuthSession();
  const userId = authSession?.user.id ?? null;
  const [recoverable, setRecoverable] = useState<WebsiteRequest | null>(null);
  useEffect(() => {
    if (!userId || projectId || building) { setRecoverable(null); return; }
    setRecoverable(loadBriefDraft(userId));
  }, [userId, projectId, building]);
  useEffect(() => {
    if (!userId || !building || category !== "website") return;
    if (savedId) { clearBriefDraft(); return; }
    const t = window.setTimeout(() => saveBriefDraft(userId, request), 400);
    return () => window.clearTimeout(t);
  }, [userId, building, category, savedId, request]);
  function restoreDraft() {
    if (!recoverable) return;
    setRequest(recoverable); setPlan(null); setSavedId(null); setCategory("website"); setBuilding(true); setSession((n) => n + 1);
    setRecoverable(null);
  }
  function discardDraft() { clearBriefDraft(); clearPendingAttempt(); setRecoverable(null); }

  // A Google Doc the owner reviewed on Connections arrives here as the brief's description.
  useEffect(() => {
    if (projectId) return;
    const raw = sessionStorage.getItem(IMPORT_KEY);
    if (!raw) return;
    sessionStorage.removeItem(IMPORT_KEY);
    try {
      const { text } = JSON.parse(raw) as { text?: string };
      if (text?.trim()) {
        setRequest({ ...emptyRequest(), description: text.trim().slice(0, TEXT_LIMITS.description) });
        setPlan(null); setSavedId(null); setCategory("website"); setBuilding(true); setSession((n) => n + 1);
      }
    } catch { /* ignore a damaged import */ }
  }, [projectId]);

  // Number keys 1–6 pick a category on the dashboard.
  useEffect(() => {
    if (building) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= CATEGORIES.length) setCategory(CATEGORIES[n - 1]!.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [building]);

  function newProject() {
    clearBriefDraft(); clearPendingAttempt();
    setRequest(emptyRequest());
    setPlan(null);
    setWfRequest(emptyWorkflow());
    setWfPlan(null);
    setProductPlan(null);
    setSavedId(null);
    setBuilding(false);
    setSession((n) => n + 1);
    if (projectId) void navigate({ to: "/studio", search: {}, replace: true });
  }

  function detachSavedProject() {
    setSavedId(null);
    setSession((n) => n + 1);
    if (projectId) void navigate({ to: "/studio", search: {}, replace: true });
  }


  const stage = !building || (category === "website" && !plan && !savedId) || (category === "workflow" && !wfPlan) ? 0 : savedId ? 2 : 1;
  const next = !building ? "Start a brief" : stage === 0 ? "Finish the brief, then generate a draft" : stage === 1 ? "Review the draft, then save it" : "Preview, download or deploy below";
  const steps = ["Brief", "Draft", "Preview / Export"];
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-12">
      <div className="mb-8 flex flex-col gap-3 border-y border-border py-3 sm:flex-row sm:items-center sm:justify-between" aria-label="Project progress">
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          {steps.map((label, i) => (
            <li key={label} className="flex items-center gap-2" aria-current={i === stage ? "step" : undefined}>
              {i > 0 && <span aria-hidden className="text-muted-foreground">→</span>}
              <span className={i === stage ? "font-semibold text-primary" : i < stage ? "text-foreground" : "text-muted-foreground"}>
                {label}{i === stage ? " (current)" : i < stage ? " (done)" : ""}
              </span>
            </li>
          ))}
        </ol>
        <p className="text-sm"><span className="text-muted-foreground">Next:</span> <span className="font-medium">{next}</span></p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Studio</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
            {building
              ? category === "workflow"
                ? "Workflow Automation"
                : category === "website"
                  ? "Website Builder"
                  : (CATEGORIES.find((c) => c.id === category)?.name ?? "Product Builder")
              : "What would you like to build today?"}
          </h1>
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">
            {building && category === "workflow"
              ? "Describe a trigger, conditions and actions, review them, then save a runnable workflow — run it by hand and watch the run log, or keep the Markdown specification as well."
              : building && category === "website"
                ? "Answer a short brief, review it, then preview and save a private draft. Nothing is published."
                : building
                  ? "Describe the outcome you need. Forge AI will generate a specialized product draft and an exportable starter artifact."
                  : "Pick a category to see what it makes. Website Builder walks you through a guided brief so the draft fits your business."}
          </p>
        </div>
        {building && (
          <Button
            type="button"
            variant="outline"
            onClick={newProject}
            className="self-start sm:self-auto"
          >
            Start a new project
          </Button>
        )}
      </div>
      {loadError && (
        <p className="mt-4 text-sm text-destructive" role="alert">
          {loadError}
        </p>
      )}
      {loading && (
        <p className="mt-4 text-sm text-muted-foreground" role="status">
          Opening your draft…
        </p>
      )}

      {recoverable && !building && (
        <section className="mt-6 rounded-lg border border-border bg-card p-4" role="region" aria-label="Unfinished brief">
          <p className="text-sm font-medium">You have an unfinished website brief{recoverable.name ? ` for “${recoverable.name}”` : ""} from this browser tab.</p>
          <p className="mt-1 text-xs text-muted-foreground">Restoring puts your answers back in the form. Nothing is generated or charged until you press Generate.</p>
          <div className="mt-3 flex gap-2">
            <Button type="button" size="sm" onClick={restoreDraft}>Restore brief</Button>
            <Button type="button" size="sm" variant="outline" onClick={discardDraft}>Discard</Button>
          </div>
        </section>
      )}

      <div className="mt-8">
        {!building ? (
          <div className="flex flex-col gap-10">
            <CategoryDashboard
              selected={category}
              onSelect={setCategory}
              onStart={() => setBuilding(true)}
            />
            <section aria-label="Connections and runnable workflows">
              <h2 className="text-xl font-bold tracking-tight">
                Connections &amp; runnable workflows
              </h2>
              <p className="mt-1 max-w-prose text-sm text-muted-foreground">
                Connect the apps your workflows and generated sites can act on, then build workflows
                that really run.
              </p>
              <div className="mt-5 grid items-start gap-6 lg:grid-cols-2">
                <ConnectionsPanel />
                <WorkflowPanel />
              </div>
            </section>
          </div>
        ) : category === "workflow" ? (
          <WorkflowBuilder
            key={session}
            request={wfRequest}
            setRequest={setWfRequest}
            plan={wfPlan}
            setPlan={setWfPlan}
            savedId={savedId}
            onSaved={(id) => {
              setSavedId(id);
              void navigate({ to: "/studio", search: { project: id }, replace: true });
            }}
            onBack={() => setBuilding(false)}
          />
        ) : category === "website" ? (
          <WebsiteBuilder
            key={session}
            userId={userId}
            request={request}
            setRequest={setRequest}
            plan={plan}
            setPlan={setPlan}
            savedId={savedId}
            onSaved={(id) => {
              setSavedId(id);
              void navigate({ to: "/studio", search: { project: id }, replace: true });
            }}
            onBack={() => setBuilding(false)}
            onDetachSaved={detachSavedProject}
          />
        ) : (
          <ProductBuilder
            key={`${session}-${category}`}
            kind={category as ProductCategory}
            initialPlan={productPlan}
            savedId={savedId}
            onSaved={(id) => {
              setSavedId(id);
              void navigate({ to: "/studio", search: { project: id }, replace: true });
            }}
            onBack={() => setBuilding(false)}
          />
        )}
      </div>
    </div>
  );
}
