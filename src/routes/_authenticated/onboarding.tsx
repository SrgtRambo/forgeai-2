import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { listProjects } from "@/lib/api";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/onboarding")({
  component: OnboardingPage,
});

function OnboardingPage() {
  const { data } = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  const hasDraft = (data?.length ?? 0) > 0;
  const steps = [
    { title: "Sign in", done: true, to: null },
    { title: "Write your business brief and generate a draft", done: hasDraft, to: "/studio" as const },
    { title: "Review your saved drafts", done: false, to: "/projects" as const },
  ];
  return (
    <div className="mx-auto max-w-2xl p-6 text-foreground">
      <h1 className="mb-2 text-2xl font-bold">Welcome to Forge AI</h1>
      <p className="mb-6 text-muted-foreground">Three steps to your first website draft.</p>
      <div className="space-y-3">
        {steps.map((s) => (
          <div key={s.title} className="flex items-center gap-3 rounded-lg border p-4">
            <div className="flex h-6 w-6 items-center justify-center rounded-full border-2 text-sm">{s.done ? "✓" : ""}</div>
            <p className="flex-1 font-medium">{s.title}</p>
            {!s.done && s.to && <Button asChild size="sm"><Link to={s.to}>Start</Link></Button>}
          </div>
        ))}
      </div>
    </div>
  );
}
