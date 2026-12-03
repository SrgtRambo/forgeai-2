import {
  BarChart3,
  Blocks,
  Globe,
  Megaphone,
  Sheet,
  Workflow,
  ArrowRight,
  Check,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export interface Category {
  id: string;
  name: string;
  icon: LucideIcon;
  text: string;
  examples: string[];
  available: boolean;
}

export const CATEGORIES: Category[] = [
  {
    id: "website",
    name: "Website Builder",
    icon: Globe,
    available: true,
    text: "Professional business websites, landing pages, portfolios and multi-page service sites.",
    examples: ["Service business site", "Portfolio", "Landing page"],
  },
  {
    id: "software",
    name: "Custom Software & Applications",
    icon: Blocks,
    available: true,
    text: "Purpose-built business apps, record systems, customer portals and internal tools.",
    examples: ["CRM", "Job tracker", "Customer portal"],
  },
  {
    id: "spreadsheet",
    name: "Spreadsheet Builder",
    icon: Sheet,
    available: true,
    text: "Multi-sheet Excel workbooks with formulas, sample data, validations and KPI summaries.",
    examples: ["Budget workbook", "Stock tracker", "Quote calculator"],
  },
  {
    id: "social",
    name: "Social Media Studio",
    icon: Megaphone,
    available: true,
    text: "Brand voice, profile copy, platform-specific posts and a practical content calendar.",
    examples: ["30-day calendar", "Caption kit", "Content pillars"],
  },
  {
    id: "workflow",
    name: "Workflow Automation",
    icon: Workflow,
    available: true,
    text: "Runnable workflows with real triggers, conditions and connector actions — save one, run it by hand, and watch the run log. A Markdown specification comes with it.",
    examples: ["Lead follow-up", "Order handling", "Onboarding"],
  },
  {
    id: "dashboards",
    name: "Work Management Systems",
    icon: BarChart3,
    available: true,
    text: "Team workspaces for projects, task ownership, deadlines, statuses, handoffs and reporting.",
    examples: ["Project board", "Team task tracker", "Operations workspace"],
  },
];

export function CategoryDashboard({
  selected,
  onSelect,
  onStart,
}: {
  selected: string;
  onSelect: (id: string) => void;
  onStart: () => void;
}) {
  const current = CATEGORIES.find((c) => c.id === selected);
  return (
    <div>
      <ToggleGroup
        type="single"
        value={selected}
        onValueChange={(v) => v && onSelect(v)}
        aria-label="What would you like to build?"
        className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        {CATEGORIES.map((c, i) => (
          <ToggleGroupItem
            key={c.id}
            value={c.id}
            onDoubleClick={() => c.available && onStart()}
            onKeyDown={(e) => {
              if (e.key === "Enter" && c.available && selected === c.id) {
                e.preventDefault();
                onStart();
              }
            }}
            className="group relative flex h-auto flex-col items-start justify-start gap-0 whitespace-normal rounded-2xl border border-border bg-card/70 p-5 text-left transition-all hover:border-primary/50 hover:bg-card data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:shadow-glow"
          >
            <div className="flex w-full items-start justify-between gap-3">
              <span className="flex size-11 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/25">
                <c.icon className="!size-5" aria-hidden />
              </span>
              <span className="flex items-center gap-2">
                {c.available ? (
                  <Badge className="bg-success/15 text-success hover:bg-success/15">Ready</Badge>
                ) : (
                  <Badge variant="outline" className="text-muted-foreground">
                    Coming later
                  </Badge>
                )}
                <kbd className="hidden rounded border border-border px-1.5 text-[11px] text-muted-foreground sm:inline">
                  {i + 1}
                </kbd>
              </span>
            </div>
            <span className="mt-4 text-base font-semibold text-foreground">{c.name}</span>
            <span className="mt-1.5 text-sm font-normal leading-relaxed text-muted-foreground">
              {c.text}
            </span>
            <span className="mt-4 flex flex-wrap gap-1.5 pr-8">
              {c.examples.map((e) => (
                <span
                  key={e}
                  className="rounded-full bg-muted px-2.5 py-1 text-xs font-normal text-muted-foreground"
                >
                  {e}
                </span>
              ))}
            </span>
            <span className="absolute right-4 bottom-4 hidden size-6 items-center justify-center rounded-full bg-primary text-primary-foreground group-data-[state=on]:flex">
              <Check className="!size-3.5" aria-hidden />
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <div
        className="sticky bottom-3 z-10 mt-6 flex flex-col gap-4 rounded-2xl border border-border bg-card/95 p-5 backdrop-blur sm:static sm:flex-row sm:items-center sm:justify-between sm:bg-card/60"
        aria-live="polite"
      >
        {current?.available ? (
          <p className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">{current.name}</span> selected.{" "}
            {current.id === "workflow"
              ? "Six guided steps, a review, then a runnable workflow you can save, run by hand, and watch in the run log — plus a Markdown specification you can edit and download. Form, manual and webhook triggers run today; schedule needs CRON_SECRET plus an external cron caller; email and record triggers become a manual-start workflow instead."
              : current.id === "website"
                ? "A guided brief in four short steps, then a draft you can preview at phone, tablet and desktop widths and save."
                : "Complete a guided product brief, generate a structured draft and export a usable starter artifact."}
          </p>
        ) : current ? (
          <p className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">{current.name}</span> is not available
            yet, so nothing is generated for it. Website Builder and Workflow Automation are ready
            today.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Choose a category to begin. Use the arrow keys to move between cards, Space to select,
            Enter to start.
          </p>
        )}
        <Button
          type="button"
          variant="forge"
          size="lg"
          className="shrink-0"
          disabled={!current?.available}
          onClick={onStart}
          data-testid="start-building"
        >
          Start building <ArrowRight aria-hidden />
        </Button>
      </div>
    </div>
  );
}
