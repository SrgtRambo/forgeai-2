import { useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Check, Download, FileText, Pencil, Plus, Trash2, Wand2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProfilePrefill, prefillWorkflow } from "@/components/studio/profile-prefill";
import { saveWorkflow } from "@/lib/api";
import {
  FAILURE_MODES, MAX_ITEMS, TRIGGER_KINDS, WF_LIMITS, compileWorkflow, mergeSampleWorkflow, newId, specFileName, workflowProblems,
  type WfAction, type WorkflowPlan, type WorkflowRequest,
} from "@/lib/workflow-spec";

const STEPS = ["Overview", "Triggers", "Conditions", "Actions", "If something goes wrong", "Review"] as const;
const box = "rounded-xl border border-border bg-background/40 p-4";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function WorkflowBuilder(props: {
  request: WorkflowRequest; setRequest: (r: WorkflowRequest) => void;
  plan: WorkflowPlan | null; setPlan: (p: WorkflowPlan | null) => void;
  savedId: string | null; onSaved: (id: string) => void; onBack: () => void;
}) {
  const { request: r, setRequest, plan, setPlan, savedId } = props;
  const [step, setStep] = useState(plan ? 6 : 0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const touched = useRef(new Set<string>());
  const set = <K extends keyof WorkflowRequest>(k: K, v: WorkflowRequest[K]) => { touched.current.add(k); setRequest({ ...r, [k]: v }); };
  const [sampleNotice, setSampleNotice] = useState<string | null>(null);
  const fillSample = () => {
    const { next, filled, kept } = mergeSampleWorkflow(r, touched.current);
    setRequest(next);
    setSampleNotice(`Sample answers filled (${filled} groups). ${kept ? `Kept ${kept} of your own answers. ` : ""}Edit anything; nothing is generated or saved.`);
  };
  const problems = workflowProblems(r);
  const overviewOk = r.name.trim().length > 0 && r.purpose.trim().length >= 10;

  type ListKey = "triggers" | "conditions" | "actions" | "dependencies";
  const patch = <K extends ListKey>(k: K, id: string, v: Partial<WorkflowRequest[K][number]>) =>
    set(k, (r[k] as { id: string }[]).map((x) => (x.id === id ? { ...x, ...v } : x)) as WorkflowRequest[K]);
  const remove = (k: "triggers" | "conditions" | "actions" | "dependencies", id: string) => {
    const left = (r[k] as { id: string }[]).filter((x) => x.id !== id);
    if (k === "actions") set("actions", (left as WfAction[]).map((a) => ({ ...a, dependsOn: a.dependsOn.filter((d) => d !== id) })));
    else set(k, left as never);
  };

  function generate() {
    const markdown = compileWorkflow(r);
    setPlan({ kind: "workflow", request: r, markdown, edited: false, sections: [] });
    setDirty(true); setStep(6);
  }

  function download() {
    if (!plan) return;
    const url = URL.createObjectURL(new Blob([plan.markdown], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = specFileName(r.name); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function save() {
    if (!plan) return;
    setSaving(true);
    try {
      const id = await saveWorkflow(savedId, { name: r.name.trim() || "Untitled workflow", brief: [...r.purpose.trim()].slice(0, 2000).join(""), plan: { ...plan, request: r } });
      setDirty(false); props.onSaved(id);
      toast.success(savedId ? "Specification updated" : "Specification saved to your projects");
    } catch (e) {
      toast.error("Could not save: " + (e instanceof Error ? e.message : "try again"));
    } finally { setSaving(false); }
  }

  const nav = (canNext: boolean, nextLabel = "Continue") => (
    <div className="mt-8 flex items-center justify-between gap-3 border-t border-border pt-5">
      <Button variant="ghost" onClick={() => (step === 0 ? props.onBack() : setStep(step - 1))}><ArrowLeft aria-hidden /> {step === 0 ? "All categories" : "Back"}</Button>
      <Button variant="forge" disabled={!canNext} onClick={() => setStep(step + 1)}>{nextLabel} <ArrowRight aria-hidden /></Button>
    </div>
  );

  // The compiled specification: preview, edit, download, save.
  if (step === 6 && plan) {
    return (
      <div>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">{r.name || "Untitled workflow"}</h2>
              <Badge variant="outline">Specification · not executable</Badge>
              {savedId && !dirty ? <Badge className="bg-success/15 text-success hover:bg-success/15">Saved</Badge> : <Badge variant="outline" className="border-amber-400/50 text-amber-700">Unsaved</Badge>}
              {plan.edited && <Badge variant="outline">Edited by hand</Badge>}
            </div>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">Compiled from your answers, with no AI call. It describes the workflow to build; nothing here runs or connects to your apps.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStep(5)}><Pencil aria-hidden /> Edit answers</Button>
            <Button variant="outline" onClick={download} data-testid="download-spec"><Download aria-hidden /> Download .md</Button>
            <Button variant="forge" onClick={() => void save()} disabled={saving || (!!savedId && !dirty)} data-testid="save-spec">
              {saving ? "Saving…" : savedId ? (dirty ? "Save changes" : "Saved") : "Save specification"}
            </Button>
          </div>
        </div>
        <Tabs defaultValue="preview" className="mt-6">
          <TabsList>
            <TabsTrigger value="preview">Preview</TabsTrigger>
            <TabsTrigger value="edit">Edit Markdown</TabsTrigger>
          </TabsList>
          <TabsContent value="preview" className="mt-4 rounded-2xl border border-border bg-card/70 p-5 sm:p-8">
            <MarkdownView text={plan.markdown} />
          </TabsContent>
          <TabsContent value="edit" className="mt-4 space-y-3">
            <Label htmlFor="wf-md">Specification (Markdown)</Label>
            <Textarea id="wf-md" rows={28} className="font-mono text-xs leading-relaxed" value={plan.markdown} maxLength={60000}
              onChange={(e) => { setPlan({ ...plan, markdown: e.target.value, edited: true }); setDirty(true); }} />
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <Button size="sm" variant="outline" onClick={() => { if (confirm("Replace your hand edits with a fresh compile of your answers?")) generate(); }}>Recompile from answers</Button>
              Recompiling replaces hand edits with the document your answers give.
            </div>
          </TabsContent>
        </Tabs>
        {savedId && <p className="mt-4 text-sm text-muted-foreground">Reopen it any time from <Link to="/projects" className="text-primary underline underline-offset-4">your projects</Link>.</p>}
      </div>
    );
  }

  const named = r.actions.filter((a) => a.name.trim());
  return (
    <div className="rounded-2xl border border-border bg-card/70 p-5 sm:p-8">
      <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Steps">
        {STEPS.map((label, i) => {
          const state = i === step ? "current" : i < step ? "done" : "todo";
          return (
            <li key={label} className="flex items-center gap-2">
              <button type="button" disabled={i > 0 && !overviewOk} onClick={() => setStep(i)} aria-current={state === "current" ? "step" : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 transition-colors disabled:opacity-50 ${state === "current" ? "bg-primary/15 text-foreground ring-1 ring-primary/50" : "text-muted-foreground hover:text-foreground"}`}>
                <span className={`flex size-5 items-center justify-center rounded-full text-[11px] font-semibold ${state === "done" ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>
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
          <h2 id="wf1" className="text-xl font-semibold">What should this workflow achieve?</h2>
          <p className="mt-1 text-sm text-muted-foreground">You will get a written specification to build from. ForgeAI does not run the automation.</p>
          <div className="mt-5 flex flex-col gap-2 rounded-xl border border-border bg-background/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">Not sure what to write? Use a sample workflow</p>
              <p className="mt-1 text-xs text-muted-foreground">Fills every step that is still empty with a fictional repair-shop workflow. Your own answers are kept. It does not generate or save.</p>
            </div>
            <Button type="button" variant="outline" onClick={fillSample} className="shrink-0"><Wand2 aria-hidden /> Fill sample answers</Button>
          </div>
          {sampleNotice && <p className="mt-3 text-sm text-muted-foreground" role="status">{sampleNotice}</p>}
          <div className="mt-5"><ProfilePrefill onApply={(p) => { const { next, filled } = prefillWorkflow(r, p, touched.current); setRequest(next); return filled; }} /></div>
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <Field id="wf-name" label="Workflow name"><Input id="wf-name" maxLength={WF_LIMITS.name} value={r.name} onChange={(e) => set("name", e.target.value)} placeholder="New repair booking follow-up" /></Field>
            <Field id="wf-owner" label="Owner (optional)"><Input id="wf-owner" maxLength={WF_LIMITS.owner} value={r.owner} onChange={(e) => set("owner", e.target.value)} placeholder="Front desk manager" /></Field>
            <div className="md:col-span-2">
              <Field id="wf-purpose" label="Purpose" hint={`At least 10 characters. ${[...r.purpose].length}/${WF_LIMITS.purpose}`}>
                <Textarea id="wf-purpose" rows={3} maxLength={WF_LIMITS.purpose} value={r.purpose} onChange={(e) => set("purpose", e.target.value)} placeholder="Confirm every repair booking within minutes and make sure a mechanic slot is reserved." />
              </Field>
            </div>
            <div className="md:col-span-2">
              <Field id="wf-context" label="Business context (optional)" hint="Included in the spec so whoever builds it knows the business.">
                <Textarea id="wf-context" rows={3} maxLength={WF_LIMITS.context} value={r.context} onChange={(e) => set("context", e.target.value)} />
              </Field>
            </div>
          </div>
          {nav(overviewOk)}
        </section>
      )}

      {step === 1 && (
        <section className="mt-8" aria-labelledby="wf2">
          <h2 id="wf2" className="text-xl font-semibold">What starts it?</h2>
          <p className="mt-1 text-sm text-muted-foreground">Any one of these triggers starts a run.</p>
          <div className="mt-6 space-y-3">
            {r.triggers.map((t, i) => (
              <div key={t.id} className={`${box} grid gap-3 md:grid-cols-[220px_1fr_auto] md:items-end`}>
                <Field id={`wf-tk-${t.id}`} label={`Trigger ${i + 1}`}>
                  <Select value={t.kind} onValueChange={(v) => patch("triggers", t.id, { kind: v })}>
                    <SelectTrigger id={`wf-tk-${t.id}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{TRIGGER_KINDS.map((k) => <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field id={`wf-td-${t.id}`} label="Details">
                  <Input id={`wf-td-${t.id}`} maxLength={WF_LIMITS.detail} value={t.detail} onChange={(e) => patch("triggers", t.id, { detail: e.target.value })} placeholder="Booking form on the website is submitted" />
                </Field>
                <Button variant="ghost" size="icon" aria-label={`Remove trigger ${i + 1}`} disabled={r.triggers.length === 1} onClick={() => remove("triggers", t.id)}><Trash2 aria-hidden /></Button>
              </div>
            ))}
          </div>
          <Button variant="outline" size="sm" className="mt-3" disabled={r.triggers.length >= MAX_ITEMS} onClick={() => set("triggers", [...r.triggers, { id: newId("t"), kind: "manual", detail: "" }])}><Plus aria-hidden /> Add trigger</Button>
          {nav(r.triggers.some((t) => t.detail.trim()))}
        </section>
      )}

      {step === 2 && (
        <section className="mt-8" aria-labelledby="wf3">
          <h2 id="wf3" className="text-xl font-semibold">Conditions</h2>
          <p className="mt-1 text-sm text-muted-foreground">Optional checks after the trigger. Leave empty if every run should do everything.</p>
          <div className="mt-6 space-y-3">
            {r.conditions.length === 0 && <p className="text-sm text-muted-foreground">No conditions yet.</p>}
            {r.conditions.map((c, i) => (
              <div key={c.id} className={`${box} grid gap-3 md:grid-cols-3`}>
                <Field id={`wf-cw-${c.id}`} label={`If (condition ${i + 1})`}><Input id={`wf-cw-${c.id}`} maxLength={WF_LIMITS.detail} value={c.when} onChange={(e) => patch("conditions", c.id, { when: e.target.value })} placeholder="The bike is an e-bike" /></Field>
                <Field id={`wf-ct-${c.id}`} label="Then"><Input id={`wf-ct-${c.id}`} maxLength={WF_LIMITS.detail} value={c.then} onChange={(e) => patch("conditions", c.id, { then: e.target.value })} placeholder="Assign the e-bike mechanic" /></Field>
                <div className="flex items-end gap-2">
                  <div className="flex-1"><Field id={`wf-co-${c.id}`} label="Otherwise"><Input id={`wf-co-${c.id}`} maxLength={WF_LIMITS.detail} value={c.otherwise} onChange={(e) => patch("conditions", c.id, { otherwise: e.target.value })} placeholder="Assign the next free mechanic" /></Field></div>
                  <Button variant="ghost" size="icon" aria-label={`Remove condition ${i + 1}`} onClick={() => remove("conditions", c.id)}><Trash2 aria-hidden /></Button>
                </div>
              </div>
            ))}
          </div>
          <Button variant="outline" size="sm" className="mt-3" disabled={r.conditions.length >= MAX_ITEMS} onClick={() => set("conditions", [...r.conditions, { id: newId("c"), when: "", then: "", otherwise: "" }])}><Plus aria-hidden /> Add condition</Button>
          {nav(true)}
        </section>
      )}

      {step === 3 && (
        <section className="mt-8" aria-labelledby="wf4">
          <h2 id="wf4" className="text-xl font-semibold">Actions and dependencies</h2>
          <p className="mt-1 text-sm text-muted-foreground">What happens, in which system, and which steps must finish first.</p>
          <div className="mt-6 space-y-3">
            {r.actions.map((a, i) => {
              const others = r.actions.filter((o) => o.id !== a.id && o.name.trim());
              return (
                <div key={a.id} className={`${box} space-y-3`}>
                  <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
                    <Field id={`wf-an-${a.id}`} label={`Action ${i + 1}`}><Input id={`wf-an-${a.id}`} maxLength={WF_LIMITS.short} value={a.name} onChange={(e) => patch("actions", a.id, { name: e.target.value })} placeholder="Send confirmation email" /></Field>
                    <Field id={`wf-as-${a.id}`} label="System or app"><Input id={`wf-as-${a.id}`} maxLength={WF_LIMITS.short} value={a.system} onChange={(e) => patch("actions", a.id, { system: e.target.value })} placeholder="Gmail" /></Field>
                    <Button variant="ghost" size="icon" aria-label={`Remove action ${i + 1}`} disabled={r.actions.length === 1} onClick={() => remove("actions", a.id)}><Trash2 aria-hidden /></Button>
                  </div>
                  <Field id={`wf-ad-${a.id}`} label="What it does"><Input id={`wf-ad-${a.id}`} maxLength={WF_LIMITS.detail} value={a.detail} onChange={(e) => patch("actions", a.id, { detail: e.target.value })} placeholder="Email the customer their drop-off time and booking reference" /></Field>
                  {others.length > 0 && (
                    <fieldset>
                      <legend className="text-sm font-medium">Runs after</legend>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {others.map((o) => (
                          <label key={o.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
                            <Checkbox checked={a.dependsOn.includes(o.id)} onCheckedChange={(c) => patch("actions", a.id, { dependsOn: c ? [...a.dependsOn, o.id] : a.dependsOn.filter((d) => d !== o.id) })} />
                            {o.name}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </div>
              );
            })}
          </div>
          <Button variant="outline" size="sm" className="mt-3" disabled={r.actions.length >= MAX_ITEMS} onClick={() => set("actions", [...r.actions, { id: newId("a"), name: "", system: "", detail: "", dependsOn: [], onFailure: "retry", retries: 2 }])}><Plus aria-hidden /> Add action</Button>

          <h3 className="mt-8 text-base font-semibold">Systems and access needed</h3>
          <p className="mt-1 text-sm text-muted-foreground">Accounts, permissions or data each system needs. Systems named in actions are listed in the spec even if left out here.</p>
          <div className="mt-3 space-y-3">
            {r.dependencies.map((d, i) => (
              <div key={d.id} className={`${box} grid gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end`}>
                <Field id={`wf-ds-${d.id}`} label={`System ${i + 1}`}><Input id={`wf-ds-${d.id}`} maxLength={WF_LIMITS.short} value={d.system} onChange={(e) => patch("dependencies", d.id, { system: e.target.value })} placeholder="Google Calendar" /></Field>
                <Field id={`wf-da-${d.id}`} label="Access needed"><Input id={`wf-da-${d.id}`} maxLength={WF_LIMITS.detail} value={d.access} onChange={(e) => patch("dependencies", d.id, { access: e.target.value })} placeholder="Edit access to the Workshop calendar" /></Field>
                <Button variant="ghost" size="icon" aria-label={`Remove system ${i + 1}`} onClick={() => remove("dependencies", d.id)}><Trash2 aria-hidden /></Button>
              </div>
            ))}
          </div>
          <Button variant="outline" size="sm" className="mt-3" disabled={r.dependencies.length >= MAX_ITEMS} onClick={() => set("dependencies", [...r.dependencies, { id: newId("d"), system: "", access: "" }])}><Plus aria-hidden /> Add system</Button>
          {problems.some((p) => p.includes("loop")) && <p className="mt-4 text-sm text-destructive" role="alert">Some actions depend on each other in a loop. Remove one of those dependencies.</p>}
          {nav(named.length > 0 && !problems.some((p) => p.includes("loop")))}
        </section>
      )}

      {step === 4 && (
        <section className="mt-8" aria-labelledby="wf5">
          <h2 id="wf5" className="text-xl font-semibold">When something fails</h2>
          <div className="mt-6 space-y-3">
            {named.map((a, i) => (
              <div key={a.id} className={`${box} grid gap-3 sm:grid-cols-[1fr_200px_110px] sm:items-end`}>
                <p className="text-sm font-medium sm:pb-2">{i + 1}. {a.name}</p>
                <Field id={`wf-af-${a.id}`} label="On failure">
                  <Select value={a.onFailure} onValueChange={(v) => patch("actions", a.id, { onFailure: v })}>
                    <SelectTrigger id={`wf-af-${a.id}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{FAILURE_MODES.map((m) => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field id={`wf-ar-${a.id}`} label="Retries">
                  <Input id={`wf-ar-${a.id}`} type="number" min={0} max={5} disabled={a.onFailure !== "retry"} value={a.retries} onChange={(e) => patch("actions", a.id, { retries: Math.max(0, Math.min(5, Math.round(Number(e.target.value) || 0))) })} />
                </Field>
              </div>
            ))}
          </div>
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <Field id="wf-alert" label="Who is alerted"><Input id="wf-alert" maxLength={WF_LIMITS.short} value={r.alertWho} onChange={(e) => set("alertWho", e.target.value)} placeholder="Workshop manager, by text message" /></Field>
            <Field id="wf-timeout" label="Time limit per run (minutes)"><Input id="wf-timeout" type="number" min={1} max={1440} value={r.timeoutMinutes} onChange={(e) => set("timeoutMinutes", Math.max(1, Math.min(1440, Math.round(Number(e.target.value) || 1))))} /></Field>
            <Field id="wf-fallback" label="Manual fallback"><Textarea id="wf-fallback" rows={3} maxLength={WF_LIMITS.notes} value={r.fallback} onChange={(e) => set("fallback", e.target.value)} placeholder="Front desk phones the customer and writes the booking in the paper diary." /></Field>
            <Field id="wf-idem" label="Duplicate protection"><Textarea id="wf-idem" rows={3} maxLength={WF_LIMITS.detail} value={r.idempotency} onChange={(e) => set("idempotency", e.target.value)} placeholder="Skip if a booking with the same reference already has a calendar slot." /></Field>
          </div>
          {nav(true, "Review")}
        </section>
      )}

      {step === 5 && (
        <section className="mt-8" aria-labelledby="wf6">
          <h2 id="wf6" className="text-xl font-semibold">Check everything, then build it</h2>
          <p className="mt-1 text-sm text-muted-foreground">ForgeAI will compile a Markdown specification for “{r.name || "your workflow"}”. It is a document to build from, not a running automation.</p>
          <dl className="mt-6 grid gap-4 md:grid-cols-2">
            {[
              { t: "Overview", s: 0, v: [r.name, r.owner && `Owner: ${r.owner}`, r.purpose].filter(Boolean).join(" · ") },
              { t: "Triggers", s: 1, v: r.triggers.filter((x) => x.detail.trim()).map((x) => `${TRIGGER_KINDS.find((k) => k.id === x.kind)?.label}: ${x.detail}`).join(" · ") || "None yet" },
              { t: "Conditions", s: 2, v: r.conditions.filter((c) => c.when.trim()).map((c) => `If ${c.when}`).join(" · ") || "None: every run does all actions" },
              { t: "Actions", s: 3, v: named.map((a, i) => `${i + 1}. ${a.name}${a.system ? ` (${a.system})` : ""}`).join(" · ") || "None yet" },
              { t: "If something goes wrong", s: 4, v: [r.alertWho && `Alert: ${r.alertWho}`, `${r.timeoutMinutes} min limit`, r.fallback && "Manual fallback set", r.idempotency && "Duplicate protection set"].filter(Boolean).join(" · ") },
            ].map((b) => (
              <div key={b.t} className={box}>
                <dt className="flex items-center justify-between text-sm font-semibold">{b.t}
                  <Button variant="ghost" size="sm" onClick={() => setStep(b.s)} aria-label={`Edit ${b.t}`}><Pencil aria-hidden /> Edit</Button>
                </dt>
                <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{b.v}</dd>
              </div>
            ))}
          </dl>
          {problems.length > 0 && (
            <ul className="mt-4 space-y-1 text-sm text-destructive" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <Button variant="ghost" onClick={() => (plan ? setStep(6) : setStep(4))}><ArrowLeft aria-hidden /> {plan ? "Back to specification" : "Back"}</Button>
            <Button variant="forge" size="lg" disabled={problems.length > 0} onClick={() => { if (!plan?.edited || confirm("Replace your hand-edited Markdown with a fresh compile?")) generate(); }} data-testid="generate-spec">
              <FileText aria-hidden /> {plan ? "Compile again" : "Generate specification"}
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
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? <strong key={i} className="font-semibold text-foreground">{p.slice(2, -2)}</strong>
      : p.length > 2 && p.startsWith("_") && p.endsWith("_") ? <em key={i}>{p.slice(1, -1)}</em> : p);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l.trim()) continue;
    if (l.startsWith("# ")) out.push(<h3 key={i} className="text-2xl font-bold">{inline(l.slice(2))}</h3>);
    else if (l.startsWith("## ")) out.push(<h4 key={i} className="mt-6 text-lg font-semibold">{inline(l.slice(3))}</h4>);
    else if (l.startsWith("### ")) out.push(<h5 key={i} className="mt-4 font-semibold">{inline(l.slice(4))}</h5>);
    else if (l.startsWith("> ")) out.push(<p key={i} className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm">{inline(l.slice(2))}</p>);
    else if (l.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.startsWith("|")) { rows.push(lines[i]!.split("|").slice(1, -1).map((c) => c.trim())); i++; }
      i--;
      const [head, , ...body] = rows;
      out.push(
        <div key={i} className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{head?.map((c, j) => <th key={j} className="border-b border-border py-2 pr-4 font-semibold">{c}</th>)}</tr></thead>
          <tbody>{body.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} className="border-b border-border/60 py-2 pr-4 text-muted-foreground">{c}</td>)}</tr>)}</tbody>
        </table></div>,
      );
    } else if (/^\s*([-*]|\d+\.)\s/.test(l)) {
      const nested = /^\s{2,}/.test(l);
      out.push(<p key={i} className={`text-sm leading-relaxed text-muted-foreground ${nested ? "pl-8" : "pl-3"}`}>{inline(l.trim().replace(/^- \[ \]/, "☐").replace(/^- /, "• "))}</p>);
    } else out.push(<p key={i} className="text-sm leading-relaxed text-muted-foreground">{inline(l)}</p>);
  }
  return <div className="max-w-3xl space-y-2" data-testid="spec-preview">{out}</div>;
}
