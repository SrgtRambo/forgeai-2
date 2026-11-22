import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/share/$token")({
  head: () => ({ meta: [{ title: "Shared project — Forge AI" }, { name: "description", content: "Sharing is not available yet." }, { name: "robots", content: "noindex" }] }),
  component: SharedProjectPage,
});

function SharedProjectPage() {
  return (
    <div className="min-h-screen bg-background p-8 text-foreground">
      <div className="mx-auto max-w-xl">
        <h1 className="mb-2 text-2xl font-bold">Sharing is not available yet</h1>
        <p className="text-muted-foreground">Drafts are private to their owner for now. <Link to="/" className="underline">Back to the home page</Link></p>
      </div>
    </div>
  );
}
