import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CATEGORIES, CategoryDashboard } from "@/components/studio/category-dashboard";
import { Button } from "@/components/ui/button";
import { WebsiteBuilder } from "@/components/studio/website-builder";
import { getProject } from "@/lib/api";
import type { SitePlan } from "@/lib/site-plan";
import { emptyRequest, requestFromBrief, type WebsiteRequest } from "@/lib/website-request";

export const Route = createFileRoute("/_authenticated/studio")({
  validateSearch: (search: Record<string, unknown>): { project?: string } =>
    typeof search["project"] === "string" ? { project: search["project"] } : {},
  head: () => ({
    meta: [
      { title: "Studio — Forge AI" },
      { name: "description", content: "Choose what to build, answer a short guided brief, and preview a website draft at every screen size before saving it." },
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

  useEffect(() => {
    if (!projectId) return;
    if (projectId === savedId) return;
    setLoadError(null); setLoading(true);
    getProject(projectId)
      .then((p) => {
        if (!p) { setLoadError("That project was not found in your account."); return; }
        setRequest(p.plan.request ?? requestFromBrief(p.name, p.brief || p.plan.tagline || p.name));
        setPlan(p.plan); setSavedId(p.id); setCategory("website"); setBuilding(true); setSession((n) => n + 1);
      })
      .catch((e: Error) => setLoadError(e.message))
      .finally(() => setLoading(false));
  }, [projectId, savedId]);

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
    setRequest(emptyRequest()); setPlan(null); setSavedId(null); setBuilding(false); setSession((n) => n + 1);
    if (projectId) void navigate({ to: "/studio", search: {}, replace: true });
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Studio</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{building ? "Website Builder" : "What would you like to build today?"}</h1>
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">
            {building
              ? "Answer a short brief, review it, then preview and save a private draft. Nothing is published."
              : "Pick a category to see what it makes. Website Builder walks you through a guided brief so the draft fits your business."}
          </p>
        </div>
        {building && (
          <Button type="button" variant="outline" onClick={newProject} className="self-start sm:self-auto">
            Start a new project
          </Button>
        )}
      </div>
      {loadError && <p className="mt-4 text-sm text-destructive" role="alert">{loadError}</p>}
      {loading && <p className="mt-4 text-sm text-muted-foreground" role="status">Opening your draft…</p>}

      <div className="mt-8">
        {!building ? (
          <CategoryDashboard selected={category} onSelect={setCategory} onStart={() => setBuilding(true)} />
        ) : (
          <WebsiteBuilder
            key={session}
            request={request} setRequest={setRequest}
            plan={plan} setPlan={setPlan}
            savedId={savedId}
            onSaved={(id) => { setSavedId(id); void navigate({ to: "/studio", search: { project: id }, replace: true }); }}
            onBack={() => setBuilding(false)}
          />
        )}
      </div>
    </div>
  );
}
