import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { UIMessage } from "ai";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SitePreview } from "@/components/site-preview";
import { AiText, createAiChatStore, useAiChat } from "@/lib/ai/chat";
import { getProject, saveProject } from "@/lib/api";
import { backend } from "@/lib/backend";
import { parsePlan, type SitePlan } from "@/lib/site-plan";

export const Route = createFileRoute("/_authenticated/studio")({
  validateSearch: (search: Record<string, unknown>): { project?: string } =>
    typeof search["project"] === "string" ? { project: search["project"] } : {},
  head: () => ({
    meta: [
      { title: "Studio — Forge AI" },
      { name: "description", content: "Describe your business and Forge AI drafts the sections and copy of its website." },
    ],
  }),
  component: StudioPage,
});

function newestAnswer(messages: UIMessage[]): string {
  const last = messages.at(-1);
  return last?.role === "assistant" ? last.parts.map((part) => (part.type === "text" ? part.text : "")).join("") : "";
}

function StudioPage() {
  const { project: projectId } = Route.useSearch();
  const navigate = useNavigate();
  const store = useMemo(() => createAiChatStore("forge-site-plan"), []);
  const chat = useAiChat(store, { backend });
  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [plan, setPlan] = useState<SitePlan | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  useEffect(() => {
    if (!projectId) return;
    setLoadError(null);
    getProject(projectId)
      .then((p) => {
        if (!p) { setLoadError("That project was not found in your account."); return; }
        setName(p.name); setBrief(p.brief); setPlan(p.plan); setSavedId(p.id);
      })
      .catch((e: Error) => setLoadError(e.message));
  }, [projectId]);

  const text = newestAnswer(chat.messages);
  const parsed = useMemo(() => (chat.busy || !text ? null : parsePlan(text)), [chat.busy, text]);
  useEffect(() => {
    if (parsed) { setPlan(parsed); setSavedId(null); }
  }, [parsed]);
  const unreadable = !chat.busy && !!text && !parsed && !chat.errorText;

  async function generate(event?: FormEvent) {
    event?.preventDefault();
    const message = `Business name: ${name.trim()}\nBrief: ${brief.trim()}`;
    await store.clear();
    await store.send(message);
  }

  async function save() {
    if (!plan) return;
    setSaving(true);
    try {
      const saved = await saveProject({ name: name.trim() || plan.businessName, brief: brief.trim(), plan });
      setSavedId(saved.id);
      toast.success("Draft saved to your projects");
      void navigate({ to: "/studio", search: { project: saved.id }, replace: true });
    } catch (e) {
      toast.error("Could not save: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setSaving(false);
    }
  }

  const canGenerate = hydrated && !chat.busy && name.trim().length > 0 && brief.trim().length >= 10;

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-8">
      <h1 className="text-3xl font-bold">Studio</h1>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Describe your business and what the site must include. Forge AI drafts its sections and copy, and shows a preview. Drafts stay private to your account.
      </p>
      {loadError && <p className="mt-4 text-sm text-destructive" role="alert">{loadError}</p>}

      <div className="mt-6 grid gap-8 lg:grid-cols-[360px_1fr]">
        <form onSubmit={generate} className="space-y-4 self-start rounded-2xl border border-border bg-card/80 p-5">
          <div className="space-y-1.5">
            <Label htmlFor="biz">Business name</Label>
            <Input id="biz" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Maple Street Bakery" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="brief">Your brief</Label>
            <textarea
              id="brief" rows={8} maxLength={1700} value={brief} onChange={(e) => setBrief(e.target.value)}
              placeholder="What you do, who it is for, sections you want, hours or days closed, anything the site must say or avoid."
              className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            <p className="text-xs text-muted-foreground">Contact details are never invented: the draft only uses what you write here.</p>
          </div>
          <div className="flex gap-2">
            <Button type="submit" variant="forge" disabled={!canGenerate}>{chat.busy ? "Generating…" : plan ? "Generate again" : "Generate site draft"}</Button>
            {chat.busy && <Button type="button" variant="outline" onClick={() => chat.stop()}>Stop</Button>}
          </div>
        </form>

        <div>
          {chat.errorText && (
            <div className="rounded-xl border border-border p-4" role="alert">
              <p className="text-sm text-destructive">{chat.errorText}</p>
              <Button className="mt-3" variant="outline" size="sm" onClick={() => void chat.retry()}>Try again</Button>
            </div>
          )}
          {unreadable && (
            <div className="rounded-xl border border-border p-4" role="alert">
              <p className="text-sm">The draft came back in a shape the preview cannot show. Please generate again.</p>
              <Button className="mt-3" variant="outline" size="sm" onClick={() => void generate()}>Generate again</Button>
            </div>
          )}
          {chat.busy && (
            <div className="rounded-xl border border-border p-4 text-sm text-muted-foreground" role="status">
              Drafting your site plan…
              <div className="mt-2 max-h-24 overflow-hidden text-xs opacity-60"><AiText text={text} /></div>
            </div>
          )}
          {plan && !chat.busy && (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Preview</h2>
                {savedId ? (
                  <span className="text-sm text-muted-foreground">Saved as a draft · <Link to="/projects" className="underline">see projects</Link></span>
                ) : (
                  <Button variant="forge" size="sm" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save draft"}</Button>
                )}
              </div>
              <SitePreview plan={plan} />
              <p className="mt-3 text-xs text-muted-foreground">Draft only. Nothing is published.</p>
            </div>
          )}
          {!plan && !chat.busy && !chat.errorText && !unreadable && (
            <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              Your site preview will appear here.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
