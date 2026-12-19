import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { getSharedProject } from "@/lib/api";
import { ForgeLogo } from "@/components/forge-logo";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/share/$token")({
  head: () => ({
    meta: [
      { title: "Shared project — Forge AI" },
      { name: "description", content: "A read-only project preview shared from Forge AI." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: SharedProjectPage,
});

function SharedProjectPage() {
  const { token } = Route.useParams();
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["shared-project", token],
    queryFn: () => getSharedProject(token),
    retry: false,
    // A revoked link must stop rendering as soon as it is revoked:
    // no stale cache (R45). The query refetches on every visit.
    staleTime: 0,
  });

  return (
    <main className="min-h-screen bg-background px-5 py-8 text-foreground">
      <div className="mx-auto max-w-4xl">
        <div className="mb-10 flex items-center justify-between gap-4">
          <ForgeLogo />
          <Badge variant="outline">Read-only shared preview</Badge>
        </div>
        {isLoading ? (
          <div className="rounded-2xl border bg-card p-8 text-sm text-muted-foreground" role="status">
            <h1 className="sr-only">Shared project</h1>
            Loading shared project…
          </div>
        ) : error ? (
          <section className="rounded-2xl border bg-card p-8" role="alert">
            <h1 className="text-2xl font-semibold">We couldn't load this shared project</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              The link itself may be fine — the service didn't answer. Check your connection and try again.
            </p>
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              className="mt-6 inline-block rounded-md border px-4 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            >
              {isFetching ? "Trying again…" : "Try again"}
            </button>
          </section>
        ) : !data ? (
          <section className="rounded-2xl border bg-card p-8">
            <h1 className="text-2xl font-semibold">This share link is unavailable</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              It may have expired, been revoked, or the project may have been deleted. Ask the owner
              for a new link.
            </p>
            <Link to="/" className="mt-6 inline-block text-sm underline underline-offset-4">
              Visit Forge AI
            </Link>
          </section>
        ) : (
          <>
            <section className="rounded-2xl border bg-card p-7 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{labelFor(data.category)}</Badge>
                <span className="text-xs text-muted-foreground">
                  Shared {new Date(data.shared_at).toLocaleDateString()}
                </span>
              </div>
              <h1 className="mt-4 text-3xl font-semibold tracking-tight">{data.name}</h1>
              <p className="mt-3 max-w-3xl whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
                {data.brief || "No project brief was provided."}
              </p>
            </section>
            <section className="mt-6 rounded-2xl border bg-card p-7">
              <h2 className="text-lg font-semibold">Project overview</h2>
              <ProjectSummary category={data.category} plan={data.plan} />
              <p className="mt-8 border-t pt-4 text-xs text-muted-foreground">
                This is a read-only preview. Editing, customer data and connected services remain
                with the project owner.
              </p>
            </section>
          </>
        )}
        <footer className="mt-10 text-center text-xs text-muted-foreground">
          Built and shared with Forge AI
        </footer>
      </div>
    </main>
  );
}

function labelFor(category: string) {
  return (
    (
      {
        website: "Website",
        workflow: "Workflow",
        software: "Custom software",
        spreadsheet: "Spreadsheet",
        social: "Social media kit",
        dashboards: "Work management",
      } as Record<string, string>
    )[category] ?? "Project"
  );
}

function ProjectSummary({ category, plan }: { category: string; plan: Record<string, unknown> }) {
  const request =
    plan.request && typeof plan.request === "object"
      ? (plan.request as Record<string, unknown>)
      : {};
  const title =
    typeof plan.businessName === "string"
      ? plan.businessName
      : typeof request.name === "string"
        ? request.name
        : "Generated project";
  const description =
    typeof request.description === "string"
      ? request.description
      : typeof request.goals === "string"
        ? request.goals
        : "A generated business deliverable.";
  const pages = Array.isArray(plan.pages) ? plan.pages : [];
  const sections = Array.isArray(plan.sections) ? plan.sections : [];
  const product =
    plan.product && typeof plan.product === "object"
      ? (plan.product as Record<string, unknown>)
      : {};
  const keys = Object.keys(product)
    .filter((key) => !["html", "css", "js", "source", "code"].includes(key.toLowerCase()))
    .slice(0, 12);

  return (
    <div className="mt-5 space-y-5">
      <div>
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Product
        </p>
        <p className="mt-1 text-xl font-semibold">{title}</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {category === "website" && (
        <div>
          <p className="text-sm font-medium">Pages and content</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {(pages.length ? pages : [{ label: "Home", sections }])
              .slice(0, 12)
              .map((page, index) => {
                const p = page as Record<string, unknown>;
                return (
                  <Badge key={index} variant="outline">
                    {String(p.label ?? p.key ?? `Page ${index + 1}`)}
                  </Badge>
                );
              })}
          </div>
        </div>
      )}
      {category === "workflow" && (
        <p className="text-sm text-muted-foreground">
          Workflow specification preview. Detailed trigger and action configuration remains in the
          owner's Forge AI workspace.
        </p>
      )}
      {category !== "website" && category !== "workflow" && (
        <div>
          <p className="text-sm font-medium">Included components</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {(keys.length ? keys : ["Product brief", "Requirements", "Generated structure"]).map(
              (key) => (
                <Badge key={key} variant="outline">
                  {key.replace(/[_-]/g, " ")}
                </Badge>
              ),
            )}
          </div>
        </div>
      )}
    </div>
  );
}
