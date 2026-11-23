import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { UserRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import { getBusinessProfile, type BusinessProfile } from "@/lib/api";
import { COLOR_OPTIONS, PERSONALITIES, TEXT_LIMITS, type WebsiteRequest } from "@/lib/website-request";
import { WF_LIMITS, type WorkflowRequest } from "@/lib/workflow-spec";

const cut = (s: string, n: number) => [...s.trim()].slice(0, n).join("");

/** Fills only fields the person has not typed in during this session and that are still empty. */
export function prefillWebsite(r: WebsiteRequest, p: BusinessProfile, touched: Set<string>): { next: WebsiteRequest; filled: string[] } {
  const next = { ...r };
  const filled: string[] = [];
  const put = (k: "name" | "industry" | "description" | "audience" | "references", v: string, label: string) => {
    if (touched.has(k) || next[k].trim() || !v.trim()) return;
    next[k] = cut(v, TEXT_LIMITS[k]); filled.push(label);
  };
  put("name", p.business_name, "name");
  put("industry", p.industry, "industry");
  put("description", [p.description, p.services && `Services: ${p.services}`].filter(Boolean).join(" "), "description");
  put("audience", p.audience, "audience");
  put("references", p.asset_refs, "references");
  if (!touched.has("personality") && next.personality.length === 0) {
    const voice = p.voice.toLowerCase();
    const found = PERSONALITIES.filter((x) => voice.includes(x.toLowerCase())).slice(0, 3);
    if (found.length) { next.personality = [...found]; filled.push("brand personality"); }
  }
  if (!touched.has("accent") && next.accent === "auto") {
    const colors = p.colors.toLowerCase();
    const c = COLOR_OPTIONS.find((o) => o.hex && (colors.includes(o.id) || colors.includes(o.hex)));
    if (c) { next.accent = c.id; filled.push("main colour"); }
  }
  return { next, filled };
}

export function prefillWorkflow(r: WorkflowRequest, p: BusinessProfile, touched: Set<string>): { next: WorkflowRequest; filled: string[] } {
  const next = { ...r };
  const filled: string[] = [];
  if (!touched.has("context") && !next.context.trim()) {
    const ctx = [
      p.business_name && `Business: ${p.business_name}${p.industry ? ` (${p.industry})` : ""}.`,
      p.description, p.services && `Services: ${p.services}.`, p.audience && `Customers: ${p.audience}.`,
      p.goals && `Goals: ${p.goals}.`, p.voice && `Voice for any customer-facing messages: ${p.voice}.`,
    ].filter(Boolean).join(" ");
    if (ctx) { next.context = cut(ctx, WF_LIMITS.context); filled.push("business context"); }
  }
  return { next, filled };
}

export function ProfilePrefill({ onApply }: { onApply: (p: BusinessProfile) => string[] }) {
  const { data: profile, isLoading, error } = useQuery({ queryKey: ["business-profile"], queryFn: getBusinessProfile });
  const [note, setNote] = useState<string | null>(null);
  if (isLoading) return null;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-background/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3 text-sm">
        <UserRound className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        {error ? <p className="text-destructive">Your business profile could not be loaded.</p>
          : profile ? (
            <p className="text-muted-foreground">
              {note ?? <>Fill empty fields from your saved <Link to="/profile" className="text-primary underline underline-offset-4">business profile</Link>. Anything you have typed stays as it is.</>}
            </p>
          ) : (
            <p className="text-muted-foreground">Save a <Link to="/profile" className="text-primary underline underline-offset-4">business profile</Link> once to fill briefs like this in one step.</p>
          )}
      </div>
      {profile && (
        <Button type="button" variant="outline" size="sm" className="shrink-0" data-testid="use-profile"
          onClick={() => { const f = onApply(profile); setNote(f.length ? `Filled from your profile: ${f.join(", ")}.` : "Nothing to fill: every matching field already has your own text."); }}>
          Use my business profile
        </Button>
      )}
    </div>
  );
}
