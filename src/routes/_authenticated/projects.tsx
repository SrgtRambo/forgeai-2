import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createProjectShare, deleteProject, listAllProjects, revokeProjectShares } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/projects")({
  head: () => ({
    meta: [
      { title: "Projects — Forge AI" },
      {
        name: "description",
        content: "Your saved websites, workflows and business product drafts.",
      },
    ],
  }),
  component: ProjectsPage,
});

function ProjectsPage() {
  const queryClient = useQueryClient();
  const {
    data: projects,
    isLoading,
    error,
  } = useQuery({ queryKey: ["projects", "all"], queryFn: listAllProjects });
  const [kind, setKind] = useState<
    "all" | "website" | "workflow" | "software" | "spreadsheet" | "social" | "dashboards"
  >("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"updated" | "name">("updated");
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareDays, setShareDays] = useState<7 | 14 | 30>(14);

  const filtered = (projects ?? [])
    .filter((p) => kind === "all" || p.category === kind)
    .filter((p) => !search || p.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    );

  async function handleShare(id: string) {
    setSharingId(id);
    setShareNotice(null);
    setShareUrl(null);
    try {
      const url = await createProjectShare(id, shareDays);
      setShareUrl(url);
      try {
        await navigator.clipboard.writeText(url);
        setShareNotice(`Share link copied. It expires in ${shareDays} days and can be revoked.`);
      } catch {
        setShareNotice(`Share link created. Copy the link shown below; it expires in ${shareDays} days.`);
      }
    } catch (error) {
      setShareNotice(error instanceof Error ? error.message : "Could not create a share link.");
    } finally {
      setSharingId(null);
    }
  }

  async function handleRevoke(id: string) {
    setSharingId(id);
    setShareNotice(null);
    try {
      await revokeProjectShares(id);
      setShareUrl(null);
      setShareNotice("All active share links for this project have been revoked.");
    } catch (error) {
      setShareNotice(error instanceof Error ? error.message : "Could not revoke share links.");
    } finally {
      setSharingId(null);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this project? This cannot be undone.")) return;
    await deleteProject(id);
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
  }

  return (
    <div className="mx-auto max-w-6xl p-6 text-foreground">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Your projects</h1>
        <Button asChild variant="forge">
          <Link to="/studio">Open Studio</Link>
        </Button>
      </div>
      {shareNotice && (
        <div role="status" className="mb-4 rounded-md border bg-muted/40 px-3 py-3 text-sm">
          <p>{shareNotice}</p>
          {shareUrl && (
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                aria-label="Project share link"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => void navigator.clipboard.writeText(shareUrl)}
              >
                Copy
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="mb-6 flex flex-wrap gap-3">
        <input
          type="text"
          aria-label="Search projects"
          placeholder="Search your projects…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-[200px] flex-1 rounded-md border bg-background px-3 py-2 text-sm"
        />
        <select
          aria-label="Sort"
          value={sort}
          onChange={(e) => setSort(e.target.value as "updated" | "name")}
          className="rounded-md border bg-background px-3 py-2 text-sm"
        >
          <option value="updated">Last changed</option>
          <option value="name">Name</option>
        </select>
        <select
          aria-label="Type"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
          className="rounded-md border bg-background px-3 py-2 text-sm"
        >
          <option value="all">Everything</option>
          <option value="website">Websites</option>
          <option value="workflow">Workflows</option>
          <option value="software">Custom software</option>
          <option value="spreadsheet">Spreadsheets</option>
          <option value="social">Social kits</option>
          <option value="dashboards">Work management</option>
        </select>
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">Loading your projects…</p>}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          Could not load projects: {(error as Error).message}
        </p>
      )}
      {!isLoading && !error && filtered.length === 0 && (
        <div className="py-16 text-center text-muted-foreground">
          <p className="mb-2 text-lg">Nothing here yet</p>
          <p className="text-sm">Start your first product in the Studio.</p>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map((p) => (
          <div key={p.id} className="rounded-lg border p-4" data-testid="project-card">
            <h2 className="mb-2 truncate font-semibold">{p.name}</h2>
            <Badge variant="outline" className="mb-2">
              {p.category === "workflow"
                ? "Workflow"
                : p.category === "website"
                  ? "Website"
                  : (
                      {
                        software: "Custom software",
                        spreadsheet: "Spreadsheet",
                        social: "Social kit",
                        dashboards: "Work management",
                      } as Record<string, string>
                    )[p.category]}
            </Badge>
            <p className="mb-1 text-xs text-muted-foreground">
              {p.category === "workflow"
                ? `${p.plan.request.actions.filter((a) => a.name.trim()).length} actions · ${p.plan.request.trigger.detail.trim() ? "1 trigger" : "no trigger"}`
                : p.category === "website"
                  ? `${p.stage === "approved" ? "Approved" : "Draft"} · ${p.plan.sections.length} sections`
                  : `${p.stage === "approved" ? "Approved" : "Draft"} · Product draft`}
            </p>
            <p className="mb-3 text-xs text-muted-foreground">
              Changed {new Date(p.updated_at).toLocaleDateString()}
            </p>
            <div className="flex gap-2">
              <Button asChild size="sm" variant="outline">
                <Link to="/studio" search={{ project: p.id }}>
                  Open
                </Link>
              </Button>
              {p.category === "website" && (
                <Button asChild size="sm" variant="outline">
                  <Link to="/inbox/$projectId" params={{ projectId: p.id }}>
                    Inbox
                  </Link>
                </Button>
              )}
              <select
                value={shareDays}
                onChange={(e) => setShareDays(Number(e.target.value) as 7 | 14 | 30)}
                disabled={sharingId === p.id}
                aria-label="Share link expires in"
                className="rounded-md border border-input bg-background px-2 py-1 text-sm"
              >
                <option value={7}>Expires in 7 days</option>
                <option value={14}>Expires in 14 days</option>
                <option value={30}>Expires in 30 days</option>
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={sharingId === p.id}
                onClick={() => void handleShare(p.id)}
              >
                {sharingId === p.id ? "Working…" : "Share link"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={sharingId === p.id}
                onClick={() => void handleRevoke(p.id)}
              >
                Revoke links
              </Button>
              <Button size="sm" variant="outline" onClick={() => void handleDelete(p.id)}>
                Delete
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
