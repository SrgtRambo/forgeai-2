import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { listProjects } from "@/lib/api";

export const Route = createFileRoute("/_authenticated/audit")({
  component: AuditPage,
});

function AuditPage() {
  const { data } = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  return (
    <div className="mx-auto max-w-3xl p-6 text-foreground">
      <h1 className="mb-2 text-2xl font-bold">Draft check</h1>
      <p className="mb-6 text-sm text-muted-foreground">A plain check of what each saved draft contains.</p>
      <div className="space-y-3">
        {(data ?? []).map((p) => {
          const types = new Set(p.plan.sections.map((s) => s.type));
          const checks = [
            ["Has a hero", types.has("hero")],
            ["Has a contact section", types.has("contact")],
            ["Has a call to action", p.plan.sections.some((s) => !!s.cta)],
          ] as const;
          return (
            <div key={p.id} className="rounded-lg border p-3">
              <p className="font-medium">{p.name}</p>
              <ul className="mt-1 text-sm text-muted-foreground">
                {checks.map(([label, ok]) => <li key={label}>{ok ? "✓" : "–"} {label}</li>)}
              </ul>
            </div>
          );
        })}
        {data?.length === 0 && <p className="text-sm text-muted-foreground">No drafts to check yet.</p>}
      </div>
    </div>
  );
}
