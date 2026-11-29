import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Monitor, Smartphone, Tablet } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SitePreview } from "@/components/site-preview";
import { readPreviewDraft } from "@/lib/preview-draft";
import type { SitePlan } from "@/lib/site-plan";

// Full-page preview of the current Studio draft, opened in its own
// tab from "Open preview". The draft comes from the storage handoff
// (see preview-draft.ts) — no save is required first. Read on mount
// only: the route also renders on the server, where storage does not
// exist, so the first paint is the loading state and the draft fills
// in client-side without a hydration mismatch.
export function DraftPreviewPage() {
  const [plan, setPlan] = useState<SitePlan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [width, setWidth] = useState<"desktop" | "tablet" | "phone">("desktop");

  useEffect(() => {
    setPlan(readPreviewDraft());
    setLoaded(true);
  }, []);

  if (!loaded) {
    return (
      <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-12">
        <p className="text-sm text-muted-foreground" role="status">Loading preview…</p>
      </div>
    );
  }

  if (!plan) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6 lg:py-12">
        <h1 className="text-2xl font-bold tracking-tight">No preview to show</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          This preview opens from the Studio: generate a draft there, then use “Open preview”.
          Drafts are kept in this browser only, so a preview opened in a fresh browser — or
          after the draft was cleared — has nothing to show.
        </p>
        <Button variant="forge" className="mt-6" asChild>
          <Link to="/studio"><ArrowLeft aria-hidden /> Back to Studio</Link>
        </Button>
      </div>
    );
  }

  const frame = width === "phone" ? "max-w-[390px]" : width === "tablet" ? "max-w-[768px]" : "max-w-none";
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-12">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">{plan.businessName}</h1>
            <Badge variant="outline">Preview · not published</Badge>
            {plan.demoMode && <Badge className="border-amber-400/50 bg-amber-400/15 text-amber-900 hover:bg-amber-400/15">Demo mode · fictional content</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{plan.pages.length} {plan.pages.length === 1 ? "page" : "pages"} · {plan.sections.length} sections</p>
        </div>
        <Button variant="outline" asChild>
          <Link to="/studio"><ArrowLeft aria-hidden /> Back to Studio</Link>
        </Button>
      </div>
      <div className="mt-6">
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
    </div>
  );
}
