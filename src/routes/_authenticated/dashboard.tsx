import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { listProjects } from "@/lib/api";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — Forge AI" }, { name: "description", content: "An overview of your website drafts." }] }),
  component: DashboardPage,
});

function DashboardPage() {
  const { data: projects, isLoading, error } = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  const list = projects ?? [];
  const sections = list.reduce((n, p) => n + p.plan.sections.length, 0);
  const stats = [
    { label: "Drafts", value: list.length },
    { label: "Sections drafted", value: sections },
  ];
  return (
    <div className="mx-auto max-w-4xl p-6 text-foreground">
      <h1 className="mb-4 text-2xl font-bold">Dashboard</h1>
      {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {error && <p className="text-sm text-destructive" role="alert">{(error as Error).message}</p>}
      <div className="mb-6 grid grid-cols-2 gap-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border p-4 text-center">
            <div className="text-2xl font-bold">{s.value}</div>
            <div className="text-sm text-muted-foreground">{s.label}</div>
          </div>
        ))}
      </div>
      <h2 className="mb-2 font-semibold">Latest drafts</h2>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No drafts yet. <Link to="/studio" className="underline">Start one in the Studio.</Link></p>
      ) : (
        <ul className="space-y-2">
          {list.slice(0, 5).map((p) => (
            <li key={p.id} className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <p className="font-medium">{p.name}</p>
                <p className="text-xs text-muted-foreground">Draft · updated {new Date(p.updated_at).toLocaleDateString()}</p>
              </div>
              <Button asChild size="sm" variant="outline"><Link to="/studio" search={{ project: p.id }}>Open</Link></Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
