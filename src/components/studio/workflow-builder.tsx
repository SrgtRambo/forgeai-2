import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  FileText,
  Pencil,
  Play,
  Plus,
  Trash2,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProfilePrefill, prefillWorkflow } from "@/components/studio/profile-prefill";
import {
  createWorkflow,
  listProjects,
  listWorkflowRuns,
  runWorkflow,
  saveWorkflow,
  setWorkflowEnabled,
  type ApiProject,
  type RunnableWorkflow,
  type WorkflowRun,
} from "@/lib/api";
import { APP_ACTIONS } from "@/lib/connectors/app-actions";
import { triggerRunnability } from "@/lib/workflow-runner/runner";
import { ACTION_LABELS, compileRunnableWorkflow, PAYLOAD_SHAPES } from "@/lib/workflow-runnable";
import {
  CONDITION_OPS,
  FAILURE_MODES,
  MAX_ITEMS,
  TRIGGER_KINDS,
  WF_LIMITS,
  compileWorkflow,
  mergeSampleWorkflow,
  newId,
  specFileName,
  workflowProblems,
  type WfAction,
  type WorkflowPlan,
  type WorkflowRequest,
} from "@/lib/workflow-spec";
import { WorkflowRunList } from "@/components/studio/workflow-panel";

const STEPS = [
  "Overview",
  "Trigger",
  "Conditions",
  "Actions",
  "If something goes wrong",
  "Review",
] as const;
const box = "rounded-xl border border-border bg-background/40 p-4";

/** Runner action type → the app-action seam id (the panel uses the
 *  same mapping; the dispatcher takes startIso/endIso, not
 *  start/end). */
function appActionId(type: string): "send-email" | "book-visit" | "post-slack" {
  return type === "send_email"
    ? "send-email"
    : type === "create_calendar_event"
      ? "book-visit"
      : "post-slack";
}
const CONFIG_KEY: Record<string, string> = { start: "startIso", end: "endIso" };

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function WorkflowBuilder(props: {
  request: WorkflowRequest;
  setRequest: (r: WorkflowRequest) => void;
  plan: WorkflowPlan | null;
  setPlan: (p: WorkflowPlan | null) => void;
  savedId: string | null;
  onSaved: (id: string) => void;
  onBack: () => void;
}) {
  const { request: r, setRequest, plan, setPlan, savedId } = props;
  const [step, setStep] = useState(plan ? 6 : 0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const touched = useRef(new Set<string>());
  const set = <K extends keyof WorkflowRequest>(k: K, v: WorkflowRequest[K]) => {
    touched.current.add(k);
    setRequest({ ...r, [k]: v });
  };
  const [sampleNotice, setSampleNotice] = useState<string | null>(null);
  const fillSample = () => {
    const { next, filled, kept } = mergeSampleWorkflow(r, touched.current);
    setRequest(next);
    setSampleNotice(
      `Sample answers filled (${filled} groups). ${kept ? `Kept ${kept} of your own answers. ` : ""}Edit anything; nothing is generated or saved.`,
    );
  };
  const problems = workflowProblems(r);
  const runnable = compileRunnableWorkflow(r);
  const overviewOk = r.name.trim().length > 0 && r.purpose.trim().length >= 10;

  // --- The runnable workflow saved from this builder. ---
  const [runnableSaved, setRunnableSaved] = useState<{
    workflow: RunnableWorkflow;
    webhookToken?: string;
    webhookUrl?: string;
  } | null>(null);
  const [runnableBusy, setRunnableBusy] = useState<string | null>(null);
  const [runnableRuns, setRunnableRuns] = useState<WorkflowRun[]>([]);
  const [runsOpen, setRunsOpen] = useState(false);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runnableNotice, setRunnableNotice] = useState<string | null>(null);

  // The owner's saved websites, for the form trigger's site picker —
  // a name to choose, never a bare id to go and find. Loaded once;
  // a failed load falls back to a plain text field.
  const [sites, setSites] = useState<ApiProject[] | null>(null);
  const [sitesFailed, setSitesFailed] = useState(false);
  useEffect(() => {
    let live = true;
    listProjects()
      .then((rows) => {
        if (live) setSites(rows);
      })
      .catch(() => {
        if (live) setSitesFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  type ListKey = "conditions" | "actions";
  const patch = <K extends ListKey>(k: K, id: string, v: Partial<WorkflowRequest[K][number]>) =>
    set(
      k,
      (r[k] as { id: string }[]).map((x) =>
        x.id === id ? { ...x, ...v } : x,
      ) as WorkflowRequest[K],
    );
  const remove = (k: ListKey, id: string) => {
    const left = (r[k] as { id: string }[]).filter((x) => x.id !== id);
    if (k === "actions")
      set(
        "actions",
        (left as WfAction[]).map((a) => ({ ...a, dependsOn: a.dependsOn.filter((d) => d !== id) })),
      );
    else set(k, left as never);
  };
  const setTrigger = (v: Partial<WorkflowRequest["trigger"]>) =>
    set("trigger", { ...r.trigger, ...v });
  const setActionConfig = (id: string, key: string, value: string) => {
    const a = r.actions.find((x) => x.id === id);
    if (!a) return;
    patch("actions", id, { config: { ...a.config, [key]: value } });
  };

  function generate() {
    const markdown = compileWorkflow(r);
    setPlan({ kind: "workflow", request: r, markdown, edited: false, sections: [] });
    setDirty(true);
    setRunnableSaved(null);
    setRunnableRuns([]);
    setRunsOpen(false);
    setRunnableNotice(null);
    setStep(6);
  }

  function download() {
    if (!plan) return;
    const url = URL.createObjectURL(
      new Blob([plan.markdown], { type: "text/markdown;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = specFileName(r.name);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function save() {
    if (!plan) return;
    setSaving(true);
    try {
      const id = await saveWorkflow(savedId, {
        name: r.name.trim() || "Untitled workflow",
        brief: [...r.purpose.trim()].slice(0, 2000).join(""),
        plan: { ...plan, request: r },
      });
      setDirty(false);
      props.onSaved(id);
      toast.success(savedId ? "Specification updated" : "Specification saved to your projects");
    } catch (e) {
      toast.error("Could not save: " + (e instanceof Error ? e.message : "try again"));
    } finally {
      setSaving(false);
    }
  }

  async function saveRunnable() {
    if (!runnable.workflow) {
      setRunnableNotice(
        runnable.errors[0] ?? "This workflow cannot run yet — fix the problems in the review step.",
      );
      return;
    }
    setRunnableBusy("save");
    setRunnableNotice(null);
    try {
      const created = await createWorkflow({
        name: runnable.workflow.name,
        trigger: runnable.workflow.trigger,
        conditions: runnable.workflow.conditions,
        actions: runnable.workflow.actions,
        ...(runnable.workflow.projectId ? { projectId: runnable.workflow.projectId } : {}),
      });
      setRunnableSaved({
        workflow: created.workflow,
        ...(created.webhookToken ? { webhookToken: created.webhookToken } : {}),
        ...(created.webhookUrl ? { webhookUrl: created.webhookUrl } : {}),
      });
      toast.success("Runnable workflow saved — run it from here.");
    } catch (e) {
      setRunnableNotice(e instanceof Error ? e.message : "Could not save that workflow.");
    } finally {
      setRunnableBusy(null);
    }
  }

  async function loadRuns(id: string) {
    setRunsLoading(true);
    try {
      setRunnableRuns(await listWorkflowRuns(id));
    } catch (e) {
      setRunnableNotice(e instanceof Error ? e.message : "Could not load that workflow's runs.");
    } finally {
      setRunsLoading(false);
    }
  }

  async function runSaved() {
    if (!runnableSaved) return;
    setRunnableBusy("run");
    setRunnableNotice(null);
    try {
      const run = await runWorkflow(runnableSaved.workflow.id);
      setRunnableNotice(`Run ${run.status}: ${runnableSaved.workflow.name}.`);
      setRunsOpen(true);
      await loadRuns(runnableSaved.workflow.id);
    } catch (e) {
      setRunnableNotice(e instanceof Error ? e.message : "Could not run that workflow.");
    } finally {
      setRunnableBusy(null);
    }
  }

  async function toggleSaved(enabled: boolean) {
    if (!runnableSaved) return;
    setRunnableBusy("toggle");
    try {
      const updated = await setWorkflowEnabled(runnableSaved.workflow.id, enabled);
      setRunnableSaved((prev) => (prev ? { ...prev, workflow: updated } : prev));
    } catch (e) {
      setRunnableNotice(e instanceof Error ? e.message : "Could not change that workflow.");
    } finally {
      setRunnableBusy(null);
    }
  }

  const nav = (canNext: boolean, nextLabel = "Continue") => (
    <div className="mt-8 flex items-center justify-between gap-3 border-t border-border pt-5">
      <Button variant="ghost" onClick={() => (step === 0 ? props.onBack() : setStep(step - 1))}>
        <ArrowLeft aria-hidden /> {step === 0 ? "All categories" : "Back"}
      </Button>
      <Button variant="forge" disabled={!canNext} onClick={() => setStep(step + 1)}>
        {nextLabel} <ArrowRight aria-hidden />
      </Button>
    </div>
  );

  const triggerHint = (kind: string): string => {
    if (kind === "email" || kind === "record") {
      return "This trigger cannot fire in the cloud — the workflow will run when a person starts it instead.";
    }
    return triggerRunnability(kind as never, { cronConfigured: false }).reason;
  };
  const shape =
    PAYLOAD_SHAPES[r.trigger.kind as keyof typeof PAYLOAD_SHAPES] ?? PAYLOAD_SHAPES.manual;
  const named = r.actions.filter((a) => a.name.trim() || a.type);

  // Non-null view of the loaded sites for the picker branches below
  // (the loading/failed branches are handled separately).
  const siteList = sites ?? [];

  // The compiled result: the runnable workflow, its run controls, and the Markdown companion.
  if (step === 6 && plan) {
    return (
      <div>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">{r.name || "Untitled workflow"}</h2>
              {runnable.workflow ? (
                <Badge className="bg-success/15 text-success hover:bg-success/15">Runnable</Badge>
              ) : (
                <Badge variant="outline" className="border-amber-400/50 text-amber-700">
                  Not runnable yet
                </Badge>
              )}
              {savedId && !dirty ? (
                <Badge className="bg-success/15 text-success hover:bg-success/15">Saved</Badge>
              ) : (
                <Badge variant="outline" className="border-amber-400/50 text-amber-700">
                  Unsaved
                </Badge>
              )}
              {plan.edited && <Badge variant="outline">Edited by hand</Badge>}
            </div>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              {runnable.workflow
                ? triggerHint(r.trigger.kind)
                : "Fix the problems below before this workflow can run."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStep(5)}>
              <Pencil aria-hidden /> Edit answers
            </Button>
            <Button variant="outline" onClick={download} data-testid="download-spec">
              <Download aria-hidden /> Download .md
            </Button>
            <Button
              variant="forge"
              onClick={() => void save()}
              disabled={saving || (!!savedId && !dirty)}
              data-testid="save-spec"
            >
              {saving
                ? "Saving…"
                : savedId
                  ? dirty
                    ? "Save changes"
                    : "Saved"
                  : "Save specification"}
            </Button>
          </div>
        </div>

        {runnable.errors.length > 0 && (
          <ul
            className="mt-4 space-y-1 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
            role="alert"
          >
            {runnable.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {runnable.notes.length > 0 && runnable.workflow && (
          <ul className="mt-4 space-y-1 rounded-xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">
            {runnable.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}

        <section
          aria-label="Runnable workflow"
          className="mt-6 rounded-2xl border border-border bg-card/70 p-5"
        >
          <h3 className="text-base font-semibold">Runnable workflow</h3>
          {runnable.workflow ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                {runnable.workflow.actions.length} action
                {runnable.workflow.actions.length === 1 ? "" : "s"}
                {runnable.workflow.conditions.length > 0
                  ? ` · ${runnable.workflow.conditions.length} condition${runnable.workflow.conditions.length === 1 ? "" : "s"}`
                  : " · no conditions"}
                {` · trigger: ${TRIGGER_KINDS.find((k) => k.id === runnable.workflow!.trigger.kind)?.label ?? runnable.workflow.trigger.kind}`}
                {runnable.workflow.trigger.kind === "schedule"
                  ? " · needs a timer set up first"
                  : ""}
              </p>
              {runnableNotice && (
                <p className="mt-3 text-sm text-destructive" role="alert">
                  {runnableNotice}
                </p>
              )}
              {!runnableSaved ? (
                <Button
                  type="button"
                  variant="forge"
                  className="mt-4"
                  disabled={runnableBusy === "save"}
                  onClick={() => void saveRunnable()}
                  data-testid="save-runnable"
                >
                  {runnableBusy === "save" ? "Saving…" : "Save as runnable workflow"}
                </Button>
              ) : (
                <>
                  {runnableSaved.webhookToken && runnableSaved.webhookUrl && (
                    <div
                      data-testid="webhook-once"
                      className="mt-3 rounded-lg border border-border bg-background/60 p-3 text-sm"
                      role="alert"
                    >
                      <p className="font-semibold">
                        Webhook for “{runnableSaved.workflow.name}” — save this token now, it is
                        shown once.
                      </p>
                      <p className="mt-1 break-all">URL: {runnableSaved.webhookUrl}</p>
                      <p className="mt-1 break-all">Token: {runnableSaved.webhookToken}</p>
                      <p className="mt-1 text-muted-foreground">
                        The other service sends this token when it calls this workflow. The exact
                        steps are in the workflow&apos;s specification.
                      </p>
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-sm">
                      <Switch
                        checked={runnableSaved.workflow.enabled}
                        disabled={runnableBusy !== null}
                        onCheckedChange={(checked) => void toggleSaved(checked)}
                        aria-label={`Enable ${runnableSaved.workflow.name}`}
                      />
                      Enabled
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!runnableSaved.workflow.enabled || runnableBusy !== null}
                      onClick={() => void runSaved()}
                      data-testid="run-runnable"
                    >
                      <Play aria-hidden /> {runnableBusy === "run" ? "Running…" : "Run"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const next = !runsOpen;
                        setRunsOpen(next);
                        if (next) void loadRuns(runnableSaved.workflow.id);
                      }}
                    >
                      {runsOpen ? "Hide runs" : "Show runs"}
                    </Button>
                    {runnableSaved.workflow.runnable === false && (
                      <span className="text-sm text-muted-foreground">
                        {runnableSaved.workflow.runnableReason}
                      </span>
                    )}
                  </div>
                  {runsOpen && (
                    <div data-testid="runnable-runs" className="mt-4">
                      {runsLoading ? (
                        <p className="text-sm text-muted-foreground" role="status">
                          Loading runs…
                        </p>
                      ) : runnableRuns.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No runs yet.</p>
                      ) : (
                        <WorkflowRunList
                          runs={runnableRuns}
                          actions={runnableSaved.workflow.actions}
                        />
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              This workflow cannot run yet — fix the problems above, then generate it again.
            </p>
          )}
        </section>

        <Tabs defaultValue="preview" className="mt-6">
          <TabsList>
            <TabsTrigger value="preview">Specification preview</TabsTrigger>
            <TabsTrigger value="edit">Edit Markdown</TabsTrigger>
          </TabsList>
          <TabsContent
            value="preview"
            className="mt-4 rounded-2xl border border-border bg-card/70 p-5 sm:p-8"
          >
            <MarkdownView text={plan.markdown} />
          </TabsContent>
          <TabsContent value="edit" className="mt-4 space-y-3">
            <Label htmlFor="wf-md">Specification (Markdown)</Label>
            <Textarea
              id="wf-md"
              rows={28}
              className="font-mono text-xs leading-relaxed"
              value={plan.markdown}
              maxLength={60000}
              onChange={(e) => {
                setPlan({ ...plan, markdown: e.target.value, edited: true });
                setDirty(true);
              }}
            />
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (confirm("Replace your hand edits with a fresh compile of your answers?"))
                    generate();
                }}
              >
                Recompile from answers
              </Button>
              Recompiling replaces hand edits with the document your answers give.
            </div>
          </TabsContent>
        </Tabs>
        {savedId && (
          <p className="mt-4 text-sm text-muted-foreground">
            Reopen it any time from{" "}
            <Link to="/projects" className="text-primary underline underline-offset-4">
              your projects
            </Link>
            .
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border bg-card/70 p-5 sm:p-8">
      <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Steps">
        {STEPS.map((label, i) => {
          const state = i === step ? "current" : i < step ? "done" : "todo";
          return (
            <li key={label} className="flex items-center gap-2">
              <button
                type="button"
                disabled={i > 0 && !overviewOk}
                onClick={() => setStep(i)}
                aria-current={state === "current" ? "step" : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 transition-colors disabled:opacity-50 ${state === "current" ? "bg-primary/15 text-foreground ring-1 ring-primary/50" : "text-muted-foreground hover:text-foreground"}`}
              >
                <span
                  className={`flex size-5 items-center justify-center rounded-full text-[11px] font-semibold ${state === "done" ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}
                >
                  {state === "done" ? <Check className="size-3" aria-hidden /> : i + 1}
                </span>
                {label}
              </button>
              {i < STEPS.length - 1 && <span className="h-px w-4 bg-border" aria-hidden />}
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-sm text-muted-foreground" aria-live="polite">
        Step {step + 1} of 6 — {STEPS[step]}.
      </p>

      {step === 0 && (
        <section className="mt-8" aria-labelledby="wf1">
          <h2 id="wf1" className="text-xl font-semibold">
            What should this workflow achieve?
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            ForgeAI builds a workflow that really runs — from your connected apps, with a run log to
            prove it.
          </p>
          <div className="mt-5 flex flex-col gap-2 rounded-xl border border-border bg-background/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">Not sure what to write? Use a sample workflow</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Fills every step that is still empty with a fictional repair-shop workflow. Your own
                answers are kept. It does not generate or save.
              </p>
            </div>
            <Button type="button" variant="outline" onClick={fillSample} className="shrink-0">
              <Wand2 aria-hidden /> Fill sample answers
            </Button>
          </div>
          {sampleNotice && (
            <p className="mt-3 text-sm text-muted-foreground" role="status">
              {sampleNotice}
            </p>
          )}
          <div className="mt-5">
            <ProfilePrefill
              onApply={(p) => {
                const { next, filled } = prefillWorkflow(r, p, touched.current);
                setRequest(next);
                return filled;
              }}
            />
          </div>
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <Field id="wf-name" label="Workflow name">
              <Input
                id="wf-name"
                maxLength={WF_LIMITS.name}
                value={r.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="New repair booking follow-up"
              />
            </Field>
            <Field id="wf-owner" label="Owner (optional)">
              <Input
                id="wf-owner"
                maxLength={WF_LIMITS.owner}
                value={r.owner}
                onChange={(e) => set("owner", e.target.value)}
                placeholder="Front desk manager"
              />
            </Field>
            <div className="md:col-span-2">
              <Field
                id="wf-purpose"
                label="Purpose"
                hint={`At least 10 characters. ${[...r.purpose].length}/${WF_LIMITS.purpose}`}
              >
                <Textarea
                  id="wf-purpose"
                  rows={3}
                  maxLength={WF_LIMITS.purpose}
                  value={r.purpose}
                  onChange={(e) => set("purpose", e.target.value)}
                  placeholder="Confirm every repair booking within minutes and make sure a mechanic slot is reserved."
                />
              </Field>
            </div>
            <div className="md:col-span-2">
              <Field
                id="wf-context"
                label="Business context (optional)"
                hint="Included in the spec so whoever runs it knows the business."
              >
                <Textarea
                  id="wf-context"
                  rows={3}
                  maxLength={WF_LIMITS.context}
                  value={r.context}
                  onChange={(e) => set("context", e.target.value)}
                />
              </Field>
            </div>
          </div>
          {nav(overviewOk)}
        </section>
      )}

      {step === 1 && (
        <section className="mt-8" aria-labelledby="wf2">
          <h2 id="wf2" className="text-xl font-semibold">
            What starts it?
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            One trigger starts a run. Form, manual and webhook triggers run today; schedule needs
            a timer set up first; email and record triggers cannot fire, so they
            become a manual-start workflow instead.
          </p>
          <div className="mt-6 space-y-3">
            <Field id="wf-tk" label="Trigger">
              <Select value={r.trigger.kind} onValueChange={(v) => setTrigger({ kind: v })}>
                <SelectTrigger id="wf-tk">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TRIGGER_KINDS.map((k) => (
                    <SelectItem key={k.id} value={k.id}>
                      {k.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <p className="text-sm text-muted-foreground" role="status">
              {triggerHint(r.trigger.kind)}
            </p>
            <Field
              id="wf-td"
              label="What happens, in your words (optional)"
              hint="Shown in the specification."
            >
              <Input
                id="wf-td"
                maxLength={WF_LIMITS.detail}
                value={r.trigger.detail}
                onChange={(e) => setTrigger({ detail: e.target.value })}
                placeholder="Repair booking form on the website is submitted"
              />
            </Field>
            {r.trigger.kind === "form" && (
              <Field
                id="wf-tp"
                label="Site (project) it watches"
                hint="Choose the generated site whose form submissions start this workflow."
              >
                {sites === null && !sitesFailed ? (
                  <Input id="wf-tp" value="" disabled placeholder="Loading your sites…" />
                ) : sitesFailed ? (
                  <Input
                    id="wf-tp"
                    maxLength={120}
                    value={r.trigger.projectId ?? ""}
                    onChange={(e) => setTrigger({ projectId: e.target.value })}
                    placeholder="Project id of the generated site"
                  />
                ) : siteList.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No saved websites yet — save a website first, then choose it here.
                  </p>
                ) : (
                  <Select
                    value={r.trigger.projectId ?? ""}
                    onValueChange={(v) => setTrigger({ projectId: v })}
                  >
                    <SelectTrigger id="wf-tp">
                      <SelectValue placeholder="Choose the site" />
                    </SelectTrigger>
                    <SelectContent>
                      {siteList.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                      {r.trigger.projectId && !siteList.some((s) => s.id === r.trigger.projectId) && (
                        <SelectItem value={r.trigger.projectId}>
                          Saved site ({r.trigger.projectId.slice(0, 8)}…)
                        </SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                )}
              </Field>
            )}
            {r.trigger.kind === "schedule" && (
              <Field
                id="wf-ti"
                label="Run every (minutes)"
                hint="The timer checks this often; a run only happens when the workflow is due."
              >
                <Input
                  id="wf-ti"
                  inputMode="numeric"
                  value={r.trigger.intervalMinutes ? String(r.trigger.intervalMinutes) : ""}
                  onChange={(e) =>
                    setTrigger({
                      intervalMinutes:
                        Math.max(1, Math.round(Number(e.target.value) || 0)) || undefined,
                    })
                  }
                  placeholder="e.g. 60"
                />
              </Field>
            )}
          </div>
          {nav(true)}
        </section>
      )}

      {step === 2 && (
        <section className="mt-8" aria-labelledby="wf3">
          <h2 id="wf3" className="text-xl font-semibold">
            Conditions
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Optional checks after the trigger — every condition must pass or the run is recorded as
            skipped. Leave empty if every run should do everything.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {shape.description} Use {"{{payload.field}}"} templates in action inputs to reuse these
            values.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Conditions use plain field names — e.g. submission.email, not payload.submission.email.
          </p>
          {shape.strict && shape.fields.length > 0 && (
            <datalist id="wf-payload-fields">
              {shape.fields.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          )}
          <div className="mt-6 space-y-3">
            {r.conditions.length === 0 && (
              <p className="text-sm text-muted-foreground">No conditions yet.</p>
            )}
            {r.conditions.map((c, i) => (
              <div
                key={c.id}
                className={`${box} grid gap-3 md:grid-cols-[1fr_180px_1fr_auto] md:items-end`}
              >
                <Field id={`wf-cf-${c.id}`} label={`Field ${i + 1}`}>
                  <Input
                    id={`wf-cf-${c.id}`}
                    list={shape.strict && shape.fields.length > 0 ? "wf-payload-fields" : undefined}
                    value={c.field}
                    onChange={(e) => patch("conditions", c.id, { field: e.target.value })}
                    placeholder="e.g. submission.email"
                  />
                </Field>
                <Field id={`wf-co-${c.id}`} label="Comparison">
                  <Select value={c.op} onValueChange={(v) => patch("conditions", c.id, { op: v })}>
                    <SelectTrigger id={`wf-co-${c.id}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CONDITION_OPS.map((op) => (
                        <SelectItem key={op} value={op}>
                          {op}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field id={`wf-cv-${c.id}`} label="Value">
                  <Input
                    id={`wf-cv-${c.id}`}
                    disabled={c.op === "exists"}
                    value={c.value}
                    onChange={(e) => patch("conditions", c.id, { value: e.target.value })}
                    placeholder={c.op === "exists" ? "Not needed" : "Value to compare against"}
                  />
                </Field>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove condition ${i + 1}`}
                  onClick={() => remove("conditions", c.id)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            disabled={r.conditions.length >= MAX_ITEMS}
            onClick={() =>
              set("conditions", [
                ...r.conditions,
                { id: newId("c"), field: "", op: "contains", value: "" },
              ])
            }
          >
            <Plus aria-hidden /> Add condition
          </Button>
          {nav(true)}
        </section>
      )}

      {step === 3 && (
        <section className="mt-8" aria-labelledby="wf4">
          <h2 id="wf4" className="text-xl font-semibold">
            Actions
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Only actions a connected app can really perform. Use {"{{payload.field}}"} — for example{" "}
            {"{{payload.submission.email}}"} — to fill inputs from the trigger.
          </p>
          <div className="mt-6 space-y-3">
            {r.actions.map((a, i) => {
              const others = r.actions.filter((o) => o.id !== a.id && (o.name.trim() || o.type));
              const def = a.type
                ? APP_ACTIONS.find((x) => x.id === appActionId(a.type))
                : undefined;
              return (
                <div key={a.id} className={`${box} space-y-3`}>
                  <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
                    <Field id={`wf-an-${a.id}`} label={`Action ${i + 1} — what to call it`}>
                      <Input
                        id={`wf-an-${a.id}`}
                        maxLength={WF_LIMITS.short}
                        value={a.name}
                        onChange={(e) => patch("actions", a.id, { name: e.target.value })}
                        placeholder="Send confirmation email"
                      />
                    </Field>
                    <Field id={`wf-at-${a.id}`} label="Does what">
                      <Select
                        value={a.type || ""}
                        onValueChange={(v) => patch("actions", a.id, { type: v, config: {} })}
                      >
                        <SelectTrigger id={`wf-at-${a.id}`}>
                          <SelectValue placeholder="Choose a real action" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="send_email">Send an email (Gmail)</SelectItem>
                          <SelectItem value="create_calendar_event">
                            Create a calendar event (Google Calendar)
                          </SelectItem>
                          <SelectItem value="post_slack">Post to Slack</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove action ${i + 1}`}
                      disabled={r.actions.length === 1}
                      onClick={() => remove("actions", a.id)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  {def && (
                    <div className="grid gap-3 md:grid-cols-2">
                      {def.fields.map((field) => {
                        const key = CONFIG_KEY[field.name] ?? field.name;
                        return (
                          <div
                            key={field.name}
                            className={field.type === "textarea" ? "md:col-span-2" : ""}
                          >
                            <Field
                              id={`wf-af-${a.id}-${field.name}`}
                              label={`${field.label}${field.required ? "" : " (optional)"}`}
                              hint={field.hint}
                            >
                              {field.type === "textarea" ? (
                                <Textarea
                                  id={`wf-af-${a.id}-${field.name}`}
                                  value={a.config[key] ?? ""}
                                  onChange={(e) => setActionConfig(a.id, key, e.target.value)}
                                  placeholder={field.hint ?? ""}
                                />
                              ) : (
                                <Input
                                  id={`wf-af-${a.id}-${field.name}`}
                                  type={field.type === "email" ? "email" : "text"}
                                  value={a.config[key] ?? ""}
                                  onChange={(e) => setActionConfig(a.id, key, e.target.value)}
                                  placeholder={field.hint ?? ""}
                                />
                              )}
                            </Field>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {others.length > 0 && (
                    <fieldset>
                      <legend className="text-sm font-medium">Runs after</legend>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {others.map((o) => (
                          <label
                            key={o.id}
                            className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm"
                          >
                            <Checkbox
                              checked={a.dependsOn.includes(o.id)}
                              onCheckedChange={(c) =>
                                patch("actions", a.id, {
                                  dependsOn: c
                                    ? [...a.dependsOn, o.id]
                                    : a.dependsOn.filter((d) => d !== o.id),
                                })
                              }
                            />
                            {o.name ||
                              ACTION_LABELS[o.type as keyof typeof ACTION_LABELS] ||
                              "Untitled action"}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </div>
              );
            })}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            disabled={r.actions.length >= MAX_ITEMS}
            onClick={() =>
              set("actions", [
                ...r.actions,
                {
                  id: newId("a"),
                  name: "",
                  type: "",
                  config: {},
                  dependsOn: [],
                  onFailure: "retry",
                  retries: 2,
                },
              ])
            }
          >
            <Plus aria-hidden /> Add action
          </Button>
          {problems.some((p) => p.includes("loop")) && (
            <p className="mt-4 text-sm text-destructive" role="alert">
              Some actions depend on each other in a loop. Remove one of those dependencies.
            </p>
          )}
          {nav(named.length > 0 && !problems.some((p) => p.includes("loop")))}
        </section>
      )}

      {step === 4 && (
        <section className="mt-8" aria-labelledby="wf5">
          <h2 id="wf5" className="text-xl font-semibold">
            When something fails
          </h2>
          <div className="mt-6 space-y-3">
            {named.map((a, i) => (
              <div
                key={a.id}
                className={`${box} grid gap-3 sm:grid-cols-[1fr_200px_110px] sm:items-end`}
              >
                <p className="text-sm font-medium sm:pb-2">
                  {i + 1}.{" "}
                  {a.name ||
                    ACTION_LABELS[a.type as keyof typeof ACTION_LABELS] ||
                    "Untitled action"}
                </p>
                <Field id={`wf-af-${a.id}`} label="On failure">
                  <Select
                    value={a.onFailure}
                    onValueChange={(v) => patch("actions", a.id, { onFailure: v })}
                  >
                    <SelectTrigger id={`wf-af-${a.id}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FAILURE_MODES.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field id={`wf-ar-${a.id}`} label="Retries">
                  <Input
                    id={`wf-ar-${a.id}`}
                    type="number"
                    min={0}
                    max={5}
                    disabled={a.onFailure !== "retry"}
                    value={a.retries}
                    onChange={(e) =>
                      patch("actions", a.id, {
                        retries: Math.max(0, Math.min(5, Math.round(Number(e.target.value) || 0))),
                      })
                    }
                  />
                </Field>
              </div>
            ))}
          </div>
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <Field id="wf-timeout" label="Time limit per run (minutes)">
              <Input
                id="wf-timeout"
                type="number"
                min={1}
                max={1440}
                value={r.timeoutMinutes}
                onChange={(e) =>
                  set(
                    "timeoutMinutes",
                    Math.max(1, Math.min(1440, Math.round(Number(e.target.value) || 1))),
                  )
                }
              />
            </Field>
            <Field id="wf-fallback" label="Manual fallback">
              <Textarea
                id="wf-fallback"
                rows={3}
                maxLength={WF_LIMITS.notes}
                value={r.fallback}
                onChange={(e) => set("fallback", e.target.value)}
                placeholder="Front desk phones the customer and writes the booking in the paper diary."
              />
            </Field>
            <Field id="wf-idem" label="Duplicate protection">
              <Textarea
                id="wf-idem"
                rows={3}
                maxLength={WF_LIMITS.detail}
                value={r.idempotency}
                onChange={(e) => set("idempotency", e.target.value)}
                placeholder="Skip if a booking with the same reference already has a calendar slot."
              />
            </Field>
          </div>
          {nav(true, "Review")}
        </section>
      )}

      {step === 5 && (
        <section className="mt-8" aria-labelledby="wf6">
          <h2 id="wf6" className="text-xl font-semibold">
            Check everything, then build it
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            ForgeAI will save “{r.name || "your workflow"}” as a runnable workflow — plus a Markdown
            specification you can edit and download.
          </p>
          <dl className="mt-6 grid gap-4 md:grid-cols-2">
            {[
              {
                t: "Overview",
                s: 0,
                v: [r.name, r.owner && `Owner: ${r.owner}`, r.purpose].filter(Boolean).join(" · "),
              },
              {
                t: "Trigger",
                s: 1,
                v:
                  `${TRIGGER_KINDS.find((k) => k.id === r.trigger.kind)?.label ?? r.trigger.kind}${r.trigger.detail ? `: ${r.trigger.detail}` : ""}${r.trigger.kind === "form" && r.trigger.projectId ? ` · site ${r.trigger.projectId}` : ""}` ||
                  "None yet",
              },
              {
                t: "Conditions",
                s: 2,
                v:
                  r.conditions
                    .filter((c) => c.field.trim())
                    .map((c) => `If ${c.field} ${c.op}${c.op === "exists" ? "" : ` ${c.value}`}`)
                    .join(" · ") || "None: every run does all actions",
              },
              {
                t: "Actions",
                s: 3,
                v:
                  named
                    .map(
                      (a, i) =>
                        `${i + 1}. ${a.name || ACTION_LABELS[a.type as keyof typeof ACTION_LABELS] || "Untitled action"}${a.type ? ` (${ACTION_LABELS[a.type as keyof typeof ACTION_LABELS]})` : " — no action picked yet"}`,
                    )
                    .join(" · ") || "None yet",
              },
              {
                t: "If something goes wrong",
                s: 4,
                v: [
                  `${r.timeoutMinutes} min limit`,
                  r.fallback && "Manual fallback set",
                  r.idempotency && "Duplicate protection set",
                ]
                  .filter(Boolean)
                  .join(" · "),
              },
            ].map((b) => (
              <div key={b.t} className={box}>
                <dt className="flex items-center justify-between text-sm font-semibold">
                  {b.t}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setStep(b.s)}
                    aria-label={`Edit ${b.t}`}
                  >
                    <Pencil aria-hidden /> Edit
                  </Button>
                </dt>
                <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{b.v}</dd>
              </div>
            ))}
          </dl>
          {(problems.length > 0 || runnable.errors.length > 0) && (
            <ul className="mt-4 space-y-1 text-sm text-destructive" role="alert">
              {[...problems, ...runnable.errors].map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {runnable.notes.length > 0 && (
            <ul className="mt-4 space-y-1 text-sm text-muted-foreground">
              {runnable.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <Button variant="ghost" onClick={() => (plan ? setStep(6) : setStep(4))}>
              <ArrowLeft aria-hidden /> {plan ? "Back to result" : "Back"}
            </Button>
            <Button
              variant="forge"
              size="lg"
              disabled={problems.length > 0 || runnable.errors.length > 0}
              onClick={() => {
                if (
                  !plan?.edited ||
                  confirm("Replace your hand-edited Markdown with a fresh compile?")
                )
                  generate();
              }}
              data-testid="generate-workflow"
            >
              <FileText aria-hidden /> {plan ? "Generate again" : "Generate runnable workflow"}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

/** A small, safe Markdown view for the spec this builder writes: text only, never markup. */
function MarkdownView({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const lines = text.split("\n");
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((p, i) =>
      p.startsWith("**") && p.endsWith("**") ? (
        <strong key={i} className="font-semibold text-foreground">
          {p.slice(2, -2)}
        </strong>
      ) : p.length > 2 && p.startsWith("_") && p.endsWith("_") ? (
        <em key={i}>{p.slice(1, -1)}</em>
      ) : (
        p
      ),
    );
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l.trim()) continue;
    if (l.startsWith("# "))
      out.push(
        <h3 key={i} className="text-2xl font-bold">
          {inline(l.slice(2))}
        </h3>,
      );
    else if (l.startsWith("## "))
      out.push(
        <h4 key={i} className="mt-6 text-lg font-semibold">
          {inline(l.slice(3))}
        </h4>,
      );
    else if (l.startsWith("### "))
      out.push(
        <h5 key={i} className="mt-4 font-semibold">
          {inline(l.slice(4))}
        </h5>,
      );
    else if (l.startsWith("> "))
      out.push(
        <p key={i} className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm">
          {inline(l.slice(2))}
        </p>,
      );
    else if (l.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.startsWith("|")) {
        rows.push(
          lines[i]!.split("|")
            .slice(1, -1)
            .map((c) => c.trim()),
        );
        i++;
      }
      i--;
      const [head, , ...body] = rows;
      out.push(
        <div key={i} className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {head?.map((c, j) => (
                  <th key={j} className="border-b border-border py-2 pr-4 font-semibold">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, j) => (
                <tr key={j}>
                  {r.map((c, k) => (
                    <td
                      key={k}
                      className="border-b border-border/60 py-2 pr-4 text-muted-foreground"
                    >
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (/^\s*([-*]|\d+\.)\s/.test(l)) {
      const nested = /^\s{2,}/.test(l);
      out.push(
        <p
          key={i}
          className={`text-sm leading-relaxed text-muted-foreground ${nested ? "pl-8" : "pl-3"}`}
        >
          {inline(
            l
              .trim()
              .replace(/^- \[ \]/, "☐")
              .replace(/^- /, "• "),
          )}
        </p>,
      );
    } else
      out.push(
        <p key={i} className="text-sm leading-relaxed text-muted-foreground">
          {inline(l)}
        </p>,
      );
  }
  return (
    <div className="max-w-3xl space-y-2" data-testid="spec-preview">
      {out}
    </div>
  );
}
