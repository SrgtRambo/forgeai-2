import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Circle, Download, FileJson, FileSpreadsheet, LoaderCircle, Sparkles, TriangleAlert, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { backend } from "@/lib/backend";
import { saveProductProject, type ProductPlan } from "@/lib/api";
import { mergeProductSample } from "@/lib/product-samples";
import { downloadProduct, softwareAppHtml } from "@/lib/product-artifacts";
import { ARCHETYPE_LABEL, buildSpec, detectArchetype, type Archetype } from "@/lib/workbook/workbook-spec";
import { buildWorkbook } from "@/lib/workbook/workbook-build";
import { readable } from "@/lib/readable";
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

  const [sampleNotice, setSampleNotice] = useState<string | null>(null);
  function fillSample() {
    const { next, filled, kept } = mergeProductSample(kind, { name, description, audience, goals, constraints });
    setName(next.name); setDescription(next.description); setAudience(next.audience); setGoals(next.goals); setConstraints(next.constraints);
    setSampleNotice(`Sample answers filled (${filled} fields). ${kept ? `Kept ${kept} of your own answers. ` : ""}Edit anything; nothing is generated or saved.`);
  }

  const briefSig = JSON.stringify([name, description, audience, goals, constraints]);
  const [productSig, setProductSig] = useState<string | null>(initialPlan ? JSON.stringify([initialPlan.request.name ?? "", initialPlan.request.description ?? "", initialPlan.request.audience ?? "", initialPlan.request.goals ?? "", initialPlan.request.constraints ?? ""]) : null);

  async function requestDraft(): Promise<Product> {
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
    setProductSig(briefSig);
    setSaved(false);
    setView("preview");
    return body.product;
  }

  async function generate() {
    if (name.trim().length < 2 || description.trim().length < 20) {
      toast.error("Add a name and describe what you need in at least 20 characters.");
      return;
    }
    setBusy(true);
    try {
      await requestDraft();
      setView(kind === "software" ? "app" : "preview");
      toast.success("Your product draft is ready.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Generation failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  // ---- Spreadsheet Builder: real, downloadable .xlsx
  type BuildStep = "brief" | "draft" | "spec" | "write" | "done";
  const [archetypeChoice, setArchetypeChoice] = useState<Archetype | "auto">("auto");
  const [buildStep, setBuildStep] = useState<BuildStep | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [built, setBuilt] = useState<{ url: string; filename: string; size: number; sheets: string[]; type: Archetype; sig: string; mode: Archetype | "auto" } | null>(null);
  const detected = detectArchetype({ name, description, audience, goals, constraints }).archetype;
  const building = buildStep !== null && buildStep !== "done";
  const pause = (ms = 220) => new Promise((r) => setTimeout(r, ms));

  // A download always belongs to the brief and type it was built from: change either and it is withdrawn.
  const current = useRef({ sig: briefSig, mode: archetypeChoice });
  current.current = { sig: briefSig, mode: archetypeChoice };
  useEffect(() => {
    if (built && (built.sig !== briefSig || built.mode !== archetypeChoice)) {
      URL.revokeObjectURL(built.url);
      setBuilt(null);
      setBuildStep(null);
    }
  }, [briefSig, archetypeChoice, built]);

  async function build() {
    setBuildError(null);
    if (built) URL.revokeObjectURL(built.url);
    setBuilt(null);
    const startSig = briefSig;
    const startMode = archetypeChoice;
    try {
      setBuildStep("brief");
      await pause();
      const brief = { name, description, audience, goals, constraints };
      const type = archetypeChoice === "auto" ? detected : archetypeChoice;
      let draft: Product | null = product && productSig === briefSig ? product : null;
      if (type === "custom" && !draft) {
        const early = buildSpec(brief, null, "custom").problems.filter((p) => p.field !== "draft");
        if (early.length) throw new Error(early.map((p) => p.message).join(" "));
        setBuildStep("draft");
        draft = await requestDraft();
      }
      setBuildStep("spec");
      await pause();
      const { spec, problems } = buildSpec(brief, draft, type);
      if (!spec) throw new Error(problems.map((p) => p.message).join(" "));
      setBuildStep("write");
      await pause();
      if (spec.archetype !== type) throw new Error(`The workbook type changed while building (${ARCHETYPE_LABEL[spec.archetype]} instead of ${ARCHETYPE_LABEL[type]}). Nothing was offered for download.`);
      const { bytes, sheets } = await buildWorkbook(spec);
      if (current.current.sig !== startSig || current.current.mode !== startMode) throw new Error("You changed the brief or the workbook type while it was building. Build again to use the changes.");
      const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const slug = (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").replace(/-workbook$/, "").slice(0, 48) || "forge-ai") + "-workbook.xlsx";
      setBuilt({ url: URL.createObjectURL(blob), filename: slug, size: blob.size, sheets, type, sig: startSig, mode: startMode });
      setBuildStep("done");
      toast.success("Your workbook is ready to download.");
    } catch (error) {
      setBuildStep(null);
      setBuildError(error instanceof Error ? error.message : "The workbook could not be built. Check the brief and try again.");
    }
  }
  const BUILD_STEPS: [BuildStep, string][] = [
    ["brief", "Reading your brief"],
    ["draft", "Generating the draft structure"],
    ["spec", "Validating the workbook specification"],
    ["write", "Writing formulas, tables, charts and checks"],
  ];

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
          <div className="flex flex-col gap-2 rounded-xl border border-border bg-background/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">Not sure what to write? Fill every field that is still empty with a fictional {detail.title} brief. Your own answers are kept. It does not generate or save.</p>
            <Button type="button" variant="outline" onClick={fillSample} className="shrink-0"><Wand2 className="size-4" aria-hidden /> Fill sample answers</Button>
          </div>
          {sampleNotice && <p className="text-sm text-muted-foreground" role="status">{sampleNotice}</p>}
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
          {kind === "spreadsheet" && (
            <div className="space-y-3 rounded-xl border border-border bg-background/40 p-4" data-testid="build-panel">
              <div>
                <h4 className="font-semibold">Build the workbook</h4>
                <p className="mt-1 text-xs text-muted-foreground">
                  Turns this brief into a real, editable .xlsx: a Start Here tab, input tabs with two example
                  rows each, formulas, a dashboard and native charts. Recipe and job workbooks are built without AI credits;
                  a custom tracker uses your generated draft.
                </p>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Workbook type">
                {(["auto", "recipe", "jobs", "custom"] as const).map((t) => (
                  <Button key={t} type="button" size="sm" variant={archetypeChoice === t ? "secondary" : "outline"} aria-pressed={archetypeChoice === t} onClick={() => setArchetypeChoice(t)} disabled={building}>
                    {t === "auto" ? "Auto-detect" : ARCHETYPE_LABEL[t]}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground" data-testid="build-detected">
                {archetypeChoice === "auto" ? `Detected from your brief: ${ARCHETYPE_LABEL[detected]}.` : `Using: ${ARCHETYPE_LABEL[archetypeChoice]}.`}
              </p>
              <Button type="button" className="w-full" size="lg" variant="forge" onClick={() => void build()} disabled={building} data-testid="build-button">
                {building ? (<><LoaderCircle className="size-4 animate-spin" /> Building workbook…</>) : (<><FileSpreadsheet className="size-4" /> Build workbook</>)}
              </Button>
              {buildStep && (
                <ol className="space-y-1.5 text-sm" role="status" aria-live="polite" data-testid="build-progress">
                  {BUILD_STEPS.filter(([id]) => id !== "draft" || (archetypeChoice === "auto" ? detected : archetypeChoice) === "custom").map(([id, label]) => {
                    const order = ["brief", "draft", "spec", "write", "done"];
                    const state = buildStep === "done" || order.indexOf(buildStep) > order.indexOf(id) ? "done" : buildStep === id ? "active" : "todo";
                    return (
                      <li key={id} className={`flex items-center gap-2 ${state === "todo" ? "text-muted-foreground" : ""}`}>
                        {state === "done" ? <CheckCircle2 className="size-4 text-primary" aria-hidden /> : state === "active" ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Circle className="size-4" aria-hidden />}
                        {label}
                      </li>
                    );
                  })}
                </ol>
              )}
              {buildError && (
                <div role="alert" className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm" data-testid="build-error">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                  <div>
                    <p className="font-medium">The workbook was not built</p>
                    <p className="text-muted-foreground">{buildError}</p>
                  </div>
                </div>
              )}
              {built && (
                <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm" data-testid="build-result">
                  <p className="font-medium">
                    Ready: {ARCHETYPE_LABEL[built.type]} · {built.sheets.length} sheets · {(built.size / 1024).toFixed(0)} KB
                  </p>
                  <p className="text-xs text-muted-foreground">Tabs: {built.sheets.join(", ")}. It opens on Start Here. Each input tab has two orange EXAMPLE rows to type over. In Google Sheets use File, Import, Upload.</p>
                  <Button asChild variant="forge" size="sm">
                    <a href={built.url} download={built.filename} data-testid="build-download"><Download className="size-4" /> Download {built.filename}</a>
                  </Button>
                </div>
              )}
            </div>
          )}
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
                                  <dl className="mt-1 space-y-1 text-muted-foreground">
                                    {Object.entries(item as Record<string, unknown>)
                                      .filter(
                                        ([k]) => !["name", "label", "day", "platform"].includes(k),
                                      )
                                      .map(([k, v]) => (
                                        <div key={k}>
                                          <dt className="inline font-medium text-foreground/80 capitalize">{k.replace(/([A-Z])/g, " $1")}: </dt>
                                          <dd className="inline whitespace-pre-wrap">{readable(v)}</dd>
                                        </div>
                                      ))}
                                  </dl>
                                </>
                              ) : (
                                readable(item)
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <pre className="whitespace-pre-wrap text-sm text-muted-foreground">
                          {readable(value)}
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
