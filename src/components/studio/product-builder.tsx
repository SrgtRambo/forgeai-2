import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, FileJson, LoaderCircle, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { backend } from "@/lib/backend";
import { saveProductProject, type ProductPlan } from "@/lib/api";
import { downloadProduct, softwareAppHtml } from "@/lib/product-artifacts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

type ProductKind = "software" | "spreadsheet" | "social" | "dashboards";
type Product = Record<string, unknown>;
const DETAILS: Record<
  ProductKind,
  { title: string; intro: string; output: string; prompt: string }
> = {
  software: {
    title: "Custom Business Software",
    intro:
      "Generate a working app — every record editable, screens you can navigate, workflows you can run, data saved in your browser.",
    output:
      "Download the same standalone HTML app you previewed — it runs in any browser, no server needed.",
    prompt: "What should the software help people manage?",
  },
  spreadsheet: {
    title: "Spreadsheet Builder",
    intro:
      "Build a structured Excel workbook with multiple sheets, sample rows, formulas and instructions.",
    output: "Download a real .xlsx workbook that opens in Excel and Google Sheets.",
    prompt: "What should the workbook calculate, track or organize?",
  },
  social: {
    title: "Social Media Studio",
    intro:
      "Create a practical brand voice, profile copy, content pillars, platform-specific posts and a two-week calendar.",
    output: "Download the complete social starter kit as a Markdown document.",
    prompt: "What does the brand offer and what should social media achieve?",
  },
  dashboards: {
    title: "Work Management Systems",
    intro:
      "Design a practical team workspace for projects, tasks, owners, deadlines, statuses, handoffs and reporting.",
    output:
      "Download a starter workspace interface plus the structured operating model. Cloud collaboration and live data connections are configured separately.",
    prompt: "What should your team coordinate, assign, track and report on?",
  },
};

export function ProductBuilder({
  kind,
  onBack,
  savedId = null,
  initialPlan = null,
  onSaved,
}: {
  kind: ProductKind;
  onBack: () => void;
  savedId?: string | null;
  initialPlan?: ProductPlan | null;
  onSaved?: (id: string) => void;
}) {
  const detail = DETAILS[kind];
  const [name, setName] = useState(initialPlan?.request.name ?? "");
  const [description, setDescription] = useState(initialPlan?.request.description ?? "");
  const [audience, setAudience] = useState(initialPlan?.request.audience ?? "");
  const [goals, setGoals] = useState(initialPlan?.request.goals ?? "");
  const [constraints, setConstraints] = useState(initialPlan?.request.constraints ?? "");
  const [product, setProduct] = useState<Product | null>(initialPlan?.product ?? null);
  const [saved, setSaved] = useState(!!savedId);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"app" | "preview" | "data">(
    kind === "software" && initialPlan?.product ? "app" : "preview",
  );

  // The preview iframe shows the exact same HTML the download contains: one
  // blob URL built from softwareAppHtml(product), revoked when it changes.
  const appPreviewUrl = useMemo(() => {
    if (kind !== "software" || !product) return null;
    return URL.createObjectURL(new Blob([softwareAppHtml(product)], { type: "text/html" }));
  }, [kind, product]);
  useEffect(
    () => () => {
      if (appPreviewUrl) URL.revokeObjectURL(appPreviewUrl);
    },
    [appPreviewUrl],
  );

  async function generate() {
    if (name.trim().length < 2 || description.trim().length < 20) {
      toast.error("Add a name and describe what you need in at least 20 characters.");
      return;
    }
    setBusy(true);
    try {
      const { data } = await backend.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Please sign in again before generating.");
      const response = await fetch("/api/ai/forge-product", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind, name, description, audience, goals, constraints }),
      });
      const body = (await response.json()) as { error?: string; product?: Product };
      if (!response.ok || !body.product)
        throw new Error(body.error || "The product could not be generated.");
      setProduct(body.product);
      setSaved(false);
      setView(kind === "software" ? "app" : "preview");
      toast.success("Your product draft is ready.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Generation failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const sections = product
    ? Object.entries(product).filter(([key]) => !["title", "summary"].includes(key))
    : [];
  async function save() {
    if (!product) return;
    setSaving(true);
    try {
      const id = await saveProductProject(savedId, {
        name: String(product.title || name).slice(0, 100),
        brief: description.slice(0, 2000),
        category: kind,
        plan: {
          kind: "product",
          productKind: kind,
          request: { name, description, audience, goals, constraints },
          product,
        },
      });
      setSaved(true);
      onSaved?.(id);
      toast.success("Product saved to your projects.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the product.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button variant="ghost" className="-ml-3 mb-2" onClick={onBack}>
            <ArrowLeft className="size-4" /> All products
          </Button>
          <h2 className="text-2xl font-semibold">{detail.title}</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{detail.intro}</p>
        </div>
        <Badge variant="outline">AI-generated draft · review before use</Badge>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <section className="space-y-4 rounded-2xl border border-border bg-card/70 p-5 sm:p-6">
          <div>
            <h3 className="font-semibold">Tell Forge AI what to build</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              The more specific the brief, the more useful the result.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="product-name">Business or product name</Label>
            <Input
              id="product-name"
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Summit Plumbing"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="product-description">{detail.prompt}</Label>
            <Textarea
              id="product-description"
              rows={5}
              maxLength={2200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the current problem, the process, important information and what a successful result looks like…"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="product-audience">
              Who will use this?{" "}
              <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="product-audience"
              maxLength={500}
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              placeholder="Owner, office manager, field team…"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="product-goals">
              Main goals <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="product-goals"
              rows={2}
              maxLength={800}
              value={goals}
              onChange={(e) => setGoals(e.target.value)}
              placeholder="Reduce missed leads, track job profitability…"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="product-constraints">
              Requirements and constraints{" "}
              <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="product-constraints"
              rows={2}
              maxLength={800}
              value={constraints}
              onChange={(e) => setConstraints(e.target.value)}
              placeholder="Must work on mobile, keep it simple, no paid integrations…"
            />
          </div>
          <Button
            variant="forge"
            className="w-full"
            size="lg"
            onClick={() => void generate()}
            disabled={busy}
          >
            {busy ? (
              <>
                <LoaderCircle className="size-4 animate-spin" /> Building your product…
              </>
            ) : (
              <>
                <Sparkles className="size-4" /> Generate {detail.title}
              </>
            )}
          </Button>
          <p className="text-xs text-muted-foreground">
            Generation uses the AI model configured for this Forge AI deployment. AI usage may be
            subject to your Foundable plan or provider limits.
          </p>
        </section>

        <section className="min-h-[520px] rounded-2xl border border-border bg-card/70 p-5 sm:p-6">
          {!product ? (
            <div className="flex h-full min-h-[460px] flex-col items-center justify-center text-center">
              <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Sparkles className="size-6" />
              </div>
              <h3 className="font-semibold">Your workspace is ready</h3>
              <p className="mt-2 max-w-sm text-sm text-muted-foreground">
                Generate a draft to see the actual structure, review its contents and export a
                usable starter artifact.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold">{String(product.title || detail.title)}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {String(product.summary || "")}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void save()}
                    disabled={saving || (saved && !!savedId)}
                  >
                    {saving ? "Saving…" : saved ? "Saved" : "Save project"}
                  </Button>
                  <Button
                    size="sm"
                    variant="forge"
                    onClick={() => void downloadProduct(kind, product)}
                  >
                    <Download className="size-4" />{" "}
                    {kind === "spreadsheet"
                      ? "Download .xlsx"
                      : kind === "software" || kind === "dashboards"
                        ? "Download prototype"
                        : "Download kit"}
                  </Button>
                </div>
              </div>
              <div className="mt-5 flex gap-2 border-b border-border pb-2">
                {kind === "software" && (
                  <Button
                    size="sm"
                    variant={view === "app" ? "secondary" : "ghost"}
                    onClick={() => setView("app")}
                  >
                    Working app
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={view === "preview" ? "secondary" : "ghost"}
                  onClick={() => setView("preview")}
                >
                  Overview
                </Button>
                <Button
                  size="sm"
                  variant={view === "data" ? "secondary" : "ghost"}
                  onClick={() => setView("data")}
                >
                  <FileJson className="size-4" /> Full structure
                </Button>
              </div>
              {view === "app" && kind === "software" ? (
                <div className="mt-4">
                  {appPreviewUrl ? (
                    <iframe
                      src={appPreviewUrl}
                      title="Working app preview"
                      className="h-[600px] w-full rounded-xl border border-border bg-white"
                      sandbox="allow-scripts allow-same-origin"
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      The app preview will appear here.
                    </p>
                  )}
                  <p className="mt-3 text-xs text-muted-foreground">
                    This is the same app the download contains — try adding, editing and moving
                    records. Data is stored in your browser only.
                  </p>
                </div>
              ) : view === "data" ? (
                <pre className="mt-4 max-h-[550px] overflow-auto rounded-xl bg-muted p-4 text-xs leading-relaxed">
                  {JSON.stringify(product, null, 2)}
                </pre>
              ) : (
                <div className="mt-4 max-h-[570px] space-y-4 overflow-y-auto pr-1">
                  {sections.map(([key, value]) => (
                    <article key={key} className="rounded-xl border border-border p-4">
                      <h4 className="mb-2 font-semibold capitalize">
                        {key.replace(/([A-Z])/g, " $1")}
                      </h4>
                      {Array.isArray(value) ? (
                        <ul className="space-y-2">
                          {value.slice(0, 16).map((item, i) => (
                            <li key={i} className="text-sm">
                              {item && typeof item === "object" ? (
                                <>
                                  <strong>
                                    {String(
                                      (item as Record<string, unknown>).name ||
                                        (item as Record<string, unknown>).label ||
                                        (item as Record<string, unknown>).day ||
                                        (item as Record<string, unknown>).platform ||
                                        `Item ${i + 1}`,
                                    )}
                                  </strong>
                                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                                    {Object.entries(item as Record<string, unknown>)
                                      .filter(
                                        ([k]) => !["name", "label", "day", "platform"].includes(k),
                                      )
                                      .map(
                                        ([k, v]) =>
                                          `${k}: ${Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v ?? "")}`,
                                      )
                                      .join(" · ")}
                                  </p>
                                </>
                              ) : (
                                String(item)
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <pre className="whitespace-pre-wrap text-sm text-muted-foreground">
                          {typeof value === "object"
                            ? JSON.stringify(value, null, 2)
                            : String(value ?? "")}
                        </pre>
                      )}
                    </article>
                  ))}
                  <div className="rounded-xl bg-muted p-4 text-xs text-muted-foreground">
                    {detail.output} The generated result is a starting point, not a verified
                    production system. Check formulas, assumptions, accessibility and business
                    requirements before relying on it.
                  </div>
                  {kind === "software" && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
                      The downloadable app is a local browser prototype using this device’s
                      localStorage. It is not a multi-user hosted system and has no secure login or
                      cloud database.
                    </div>
                  )}
                  {kind === "dashboards" && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
                      Dashboard metric values are intentionally blank/demo-only. This starter does
                      not connect to live business data.
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
