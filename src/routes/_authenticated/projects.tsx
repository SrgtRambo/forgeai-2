import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { deleteProject, listAllProjects } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/projects")({
  head: () => ({ meta: [{ title: "Projects — Forge AI" }, { name: "description", content: "Your saved website drafts and workflow specifications." }] }),
  component: ProjectsPage,
});

function ProjectsPage() {
  const queryClient = useQueryClient();
  const { data: projects, isLoading, error } = useQuery({ queryKey: ["projects", "all"], queryFn: listAllProjects });
  const [kind, setKind] = useState<"all" | "website" | "workflow">("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"updated" | "name">("updated");

  const filtered = (projects ?? [])
    .filter((p) => kind === "all" || p.category === kind)
    .filter((p) => !search || p.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()));

  async function handleDelete(id: string) {
    if (!confirm("Delete this project? This cannot be undone.")) return;
    await deleteProject(id);
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
  }

  return (
    <div className="mx-auto max-w-6xl p-6 text-foreground">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold">My Projects</h1>
        <Button asChild variant="forge"><Link to="/studio">Open Studio</Link></Button>
      </div>
      <div className="mb-6 flex flex-wrap gap-3">
        <input type="text" aria-label="Search projects" placeholder="Search projects..." value={search} onChange={(e) => setSearch(e.target.value)}
          className="min-w-[200px] flex-1 rounded-md border bg-background px-3 py-2 text-sm" />
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as "updated" | "name")} className="rounded-md border bg-background px-3 py-2 text-sm">
          <option value="updated">Last updated</option>
          <option value="name">Name</option>
        </select>
        <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="rounded-md border bg-background px-3 py-2 text-sm">
          <option value="all">All types</option>
          <option value="website">Website drafts</option>
          <option value="workflow">Workflow specs</option>
        </select>
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">Loading your projects…</p>}
      {error && <p className="text-sm text-destructive" role="alert">Could not load projects: {(error as Error).message}</p>}
      {!isLoading && !error && filtered.length === 0 && (
        <div className="py-16 text-center text-muted-foreground">
          <p className="mb-2 text-lg">No projects found</p>
          <p className="text-sm">Create your first draft in the Studio.</p>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map((p) => (
          <div key={p.id} className="rounded-lg border p-4" data-testid="project-card">
            <h2 className="mb-2 truncate font-semibold">{p.name}</h2>
            <Badge variant="outline" className="mb-2">{p.category === "workflow" ? "Workflow spec" : "Website draft"}</Badge>
            <p className="mb-1 text-xs text-muted-foreground">
              {p.category === "workflow"
                ? `Specification · ${p.plan.request.actions.filter((a) => a.name.trim()).length} actions · ${p.plan.request.triggers.filter((t) => t.detail.trim()).length} triggers`
                : `Stage: ${p.stage} · ${p.plan.sections.length} sections`}
            </p>
            <p className="mb-3 text-xs text-muted-foreground">Updated {new Date(p.updated_at).toLocaleDateString()}</p>
            <div className="flex gap-2">
              <Button asChild size="sm" variant="outline"><Link to="/studio" search={{ project: p.id }}>Open</Link></Button>
              {p.category === "website" && (
                <Button asChild size="sm" variant="outline"><Link to="/inbox/$projectId" params={{ projectId: p.id }}>Inbox</Link></Button>
              )}
              <Button size="sm" variant="outline" onClick={() => void handleDelete(p.id)}>Delete</Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
