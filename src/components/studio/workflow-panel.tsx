import { useCallback, useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createWorkflow,
  listProjects,
  listWorkflowRuns,
  listWorkflows,
  runWorkflow,
  setWorkflowEnabled,
  type ApiProject,
  type RunnableWorkflow,
  type RunnableWorkflowAction,
  type RunnableWorkflowActionId,
  type RunnableWorkflowCondition,
  type WorkflowRun,
} from "@/lib/api";
import { APP_ACTIONS } from "@/lib/connectors/app-actions";
import { TRIGGER_KINDS } from "@/lib/workflow-spec";

// Workflow panel (Studio home): the owner's RUNNABLE workflows —
// created here from real connector actions only, run by hand, with a
// run log. The Workflow Automation builder now saves runnable
// workflows too (same API, same run log); this panel lists every
// runnable workflow whatever made it.
//
// The panel renders the API's own `runnable` + `runnableReason` for
// every workflow and never guesses whether a trigger can fire:
//   - form, manual, webhook — live. Webhook returns its secret token
//     + URL once, at creation, never in lists: the panel shows them
//     once and tells the owner to save them.
//   - schedule — live only once a timer is set up (the exact steps
//     are in the workflow's Markdown specification).
//   - email, record — not live yet, with the runner's reason.
// A manual Run works for any enabled workflow, whatever its trigger.
// Actions are the real connector actions only: send_email,
// create_calendar_event, post_slack (the dispatcher's input keys:
// create_calendar_event takes startIso/endIso).
// When GET /api/workflows itself is missing or the migration is not
// applied, the panel says runnable workflows are not live yet and
// offers no create form, instead of pretending to create something.

const ACTION_LABELS: Record<RunnableWorkflowActionId, string> = {
  send_email: "Send an email (Gmail)",
  create_calendar_event: "Create a calendar event (Google Calendar)",
  post_slack: "Post to Slack",
};

const ACTION_IDS: RunnableWorkflowActionId[] = [
  "send_email",
  "create_calendar_event",
  "post_slack",
];

const TRIGGER_LABELS: Record<string, string> = Object.fromEntries(
  TRIGGER_KINDS.map((t) => [t.id, t.label]),
);

/** The run log list, shared with the workflow builder's result view:
 *  one row per run (status, needs-a-person badge, date, payload,
 *  note, per-step outcome). Actions come from the workflow the runs
 *  belong to, so steps are labelled with the real action names. */
export function WorkflowRunList({
  runs,
  actions,
}: {
  runs: WorkflowRun[];
  actions: RunnableWorkflowAction[];
}) {
  return (
    <ul className="flex flex-col gap-2">
      {runs.map((run) => (
        <li key={run.id} className="rounded-lg bg-muted px-3 py-2 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{run.status}</span>
            {run.needsAttention && (
              <Badge className="bg-destructive/15 text-destructive hover:bg-destructive/15">
                Needs a person
              </Badge>
            )}
            <span>
              {new Date(run.startedAt).toLocaleString()}
              {run.payloadSummary ? ` · ${run.payloadSummary}` : ""}
            </span>
          </p>
          {run.note && <p className="mt-1 text-muted-foreground">{run.note}</p>}
          <ul className="mt-1 flex flex-col gap-0.5">
            {(run.steps ?? []).map((step, i) => {
              const action = actions.find((a) => a.id === step.actionId);
              const label = action ? (ACTION_LABELS[action.type] ?? action.type) : step.actionId;
              const ok = step.status === "succeeded";
              return (
                <li key={i} className={ok ? "text-muted-foreground" : "text-destructive"}>
                  {step.status === "succeeded" ? "✓" : step.status === "skipped" ? "–" : "✗"}{" "}
                  {label}
                  {step.status === "skipped" ? " (skipped)" : ""}
                  {!ok && step.status !== "skipped" && step.error ? ` — ${step.error}` : ""}
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ul>
  );
}

const CONDITION_OPS = ["equals", "contains", "greater_than", "less_than", "exists"] as const;

/** The runner's reason already starts "Not live yet: …" — show the
 *  brief's literal phrase once, then the runner's exact reason. */
function notLiveText(reason: string): string {
  return `Trigger not live yet: ${reason.replace(/^Not live yet:\s*/u, "")}`;
}

interface DraftAction {
  key: string;
  type: RunnableWorkflowActionId;
  fields: Record<string, string>;
}

let draftSeq = 0;
const newDraftAction = (type: RunnableWorkflowActionId = "send_email"): DraftAction => ({
  key: `draft-${++draftSeq}`,
  type,
  fields: {},
});

function appActionId(type: RunnableWorkflowActionId): "send-email" | "book-visit" | "post-slack" {
  return type === "send_email"
    ? "send-email"
    : type === "create_calendar_event"
      ? "book-visit"
      : "post-slack";
}

/** Form field name → runner config key (the dispatcher takes
 *  startIso/endIso, not start/end). */
const CONFIG_KEY: Record<string, string> = { start: "startIso", end: "endIso" };

export function WorkflowPanel() {
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState(true);
  const [workflows, setWorkflows] = useState<RunnableWorkflow[]>([]);
  const [runsById, setRunsById] = useState<Record<string, WorkflowRun[]>>({});
  const [runsOpen, setRunsOpen] = useState<Record<string, boolean>>({});
  const [runsLoading, setRunsLoading] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [webhookOnce, setWebhookOnce] = useState<{
    name: string;
    token: string;
    url: string;
  } | null>(null);

  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("manual");
  const [triggerProjectId, setTriggerProjectId] = useState("");
  const [triggerInterval, setTriggerInterval] = useState("");
  const [conditionField, setConditionField] = useState("");
  const [conditionOp, setConditionOp] = useState<(typeof CONDITION_OPS)[number]>("contains");
  const [conditionValue, setConditionValue] = useState("");
  const [draftActions, setDraftActions] = useState<DraftAction[]>([newDraftAction()]);
  const [showForm, setShowForm] = useState(false);

  // The owner's saved websites, for the form trigger's site picker —
  // a name to choose, never a bare id to go and find. Loaded with the
  // workflows; a failed load falls back to a plain text field.
  const [sites, setSites] = useState<ApiProject[] | null>(null);
  const [sitesFailed, setSitesFailed] = useState(false);

  const refresh = useCallback(async () => {
    const rows = await listWorkflows();
    if (rows === null) {
      setAvailable(false);
      setWorkflows([]);
      return;
    }
    setAvailable(true);
    setWorkflows(rows);
  }, []);

  useEffect(() => {
    refresh()
      .catch((e: Error) => setNotice(e.message))
      .finally(() => setLoading(false));
    listProjects()
      .then(setSites)
      .catch(() => setSitesFailed(true));
  }, [refresh]);

  async function loadRuns(id: string) {
    setRunsLoading(id);
    try {
      const runs = await listWorkflowRuns(id);
      setRunsById((prev) => ({ ...prev, [id]: runs }));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not load that workflow's runs.");
    } finally {
      setRunsLoading(null);
    }
  }

  async function create() {
    setNotice(null);
    if (!name.trim()) {
      setNotice("Give the workflow a name.");
      return;
    }
    const triggerConfig: Record<string, unknown> = {};
    if (trigger === "form") {
      if (!triggerProjectId.trim()) {
        setNotice("A form trigger needs the site (project) it watches.");
        return;
      }
    }
    if (trigger === "schedule") {
      const minutes = Number(triggerInterval);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        setNotice("A schedule trigger needs how often it runs, in minutes.");
        return;
      }
      triggerConfig.intervalMinutes = Math.round(minutes);
    }
    const conditions: RunnableWorkflowCondition[] = [];
    if (conditionField.trim()) {
      conditions.push({
        field: conditionField.trim(),
        op: conditionOp,
        ...(conditionOp === "exists" ? {} : { value: conditionValue }),
      });
    }
    const actions: RunnableWorkflowAction[] = [];
    for (let i = 0; i < draftActions.length; i++) {
      const draft = draftActions[i]!;
      const config: Record<string, unknown> = {};
      const def = APP_ACTIONS.find((a) => a.id === appActionId(draft.type));
      for (const field of def?.fields ?? []) {
        const value = (draft.fields[field.name] ?? "").trim();
        if (field.required && !value) {
          setNotice(`Fill in “${field.label}” for the ${ACTION_LABELS[draft.type]} step.`);
          return;
        }
        if (value) config[CONFIG_KEY[field.name] ?? field.name] = value;
      }
      actions.push({
        id: `a${i + 1}`,
        type: draft.type,
        config,
        dependsOn: [],
        onFailure: "retry",
        retries: 2,
      });
    }
    if (actions.length === 0) {
      setNotice("Add at least one action.");
      return;
    }
    setBusy("create");
    try {
      const created = await createWorkflow({
        name: name.trim(),
        trigger: { kind: trigger, config: triggerConfig },
        conditions,
        actions,
        ...(trigger === "form" ? { projectId: triggerProjectId.trim() } : {}),
      });
      if (created.webhookToken && created.webhookUrl) {
        setWebhookOnce({ name: name.trim(), token: created.webhookToken, url: created.webhookUrl });
      }
      setName("");
      setTrigger("manual");
      setTriggerProjectId("");
      setTriggerInterval("");
      setConditionField("");
      setConditionOp("contains");
      setConditionValue("");
      setDraftActions([newDraftAction()]);
      setShowForm(false);
      await refresh();
      setNotice(
        created.webhookToken
          ? "Workflow created. Save the webhook token below — it is shown once, never again."
          : "Workflow created. Run it from the list below.",
      );
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not create that workflow.");
    } finally {
      setBusy(null);
    }
  }

  function setDraftField(key: string, field: string, value: string) {
    setDraftActions((prev) =>
      prev.map((d) => (d.key === key ? { ...d, fields: { ...d.fields, [field]: value } } : d)),
    );
  }

  function setDraftType(key: string, type: RunnableWorkflowActionId) {
    setDraftActions((prev) =>
      prev.map((d) => (d.key === key ? { key: d.key, type, fields: {} } : d)),
    );
  }

  const selectClass =
    "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

  // Non-null view of the loaded sites for the picker branches below
  // (the loading/failed branches are handled separately).
  const siteList = sites ?? [];

  if (loading) {
    return (
      <div data-testid="workflow-panel" className="rounded-2xl border border-border bg-card/70 p-5">
        <p className="text-sm text-muted-foreground" role="status">
          Loading workflows…
        </p>
      </div>
    );
  }

  return (
    <div data-testid="workflow-panel" className="rounded-2xl border border-border bg-card/70 p-5">
      <h3 className="text-base font-semibold">Runnable workflows</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Workflows that really run, built from actions your connected apps can perform. Form, manual
        and webhook triggers run today; scheduled runs need a timer set up first, and email and
        record triggers are not live yet.
      </p>
      {notice && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {notice}
        </p>
      )}
      {webhookOnce && (
        <div
          data-testid="webhook-once"
          className="mt-3 rounded-lg border border-border bg-background/60 p-3 text-sm"
          role="alert"
        >
          <p className="font-semibold">
            Webhook for “{webhookOnce.name}” — save this token now, it is shown once.
          </p>
          <p className="mt-1 break-all">URL: {webhookOnce.url}</p>
          <p className="mt-1 break-all">Token: {webhookOnce.token}</p>
          <p className="mt-1 text-muted-foreground">
            The other service sends this token when it calls this workflow. The exact steps are in
            the workflow&apos;s specification.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => setWebhookOnce(null)}
          >
            I saved it
          </Button>
        </div>
      )}

      {!available ? (
        <p className="mt-4 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          Runnable workflows are not live yet — the workflow service is still being built. You can
          still build a workflow specification from the Workflow Automation builder; it describes
          the automation but does not run it.
        </p>
      ) : (
        <>
          <div className="mt-4">
            {!showForm ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setShowForm(true)}>
                New runnable workflow
              </Button>
            ) : (
              <form
                data-testid="workflow-create-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void create();
                }}
                className="flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-4"
              >
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="wf-name">Name</Label>
                  <Input
                    id="wf-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Reply to new enquiries"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="wf-trigger">Trigger</Label>
                  <select
                    id="wf-trigger"
                    className={selectClass}
                    value={trigger}
                    onChange={(e) => setTrigger(e.target.value)}
                  >
                    {TRIGGER_KINDS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  {trigger === "email" && (
                    <p className="text-xs text-muted-foreground">
                      Trigger not live yet: no Gmail watch event reaches this app — email triggers
                      cannot fire.
                    </p>
                  )}
                  {trigger === "record" && (
                    <p className="text-xs text-muted-foreground">
                      Trigger not live yet: no record-change events exist in this app to start a
                      run.
                    </p>
                  )}
                  {trigger === "schedule" && (
                    <p className="text-xs text-muted-foreground">
                      Scheduled runs need a timer set up first — ask us, or use the manual Run
                      button for now.
                    </p>
                  )}
                  {trigger === "webhook" && (
                    <p className="text-xs text-muted-foreground">
                      The secret token and URL are shown once, when the workflow is created.
                    </p>
                  )}
                </div>
                {trigger === "form" && (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="wf-project">Site (project) it watches</Label>
                    {sites === null && !sitesFailed ? (
                      <Input id="wf-project" value="" disabled placeholder="Loading your sites…" />
                    ) : sitesFailed ? (
                      <Input
                        id="wf-project"
                        value={triggerProjectId}
                        onChange={(e) => setTriggerProjectId(e.target.value)}
                        placeholder="Project id of the generated site"
                      />
                    ) : siteList.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No saved websites yet — save a website first, then choose it here.
                      </p>
                    ) : (
                      <select
                        id="wf-project"
                        className={selectClass}
                        value={triggerProjectId}
                        onChange={(e) => setTriggerProjectId(e.target.value)}
                      >
                        <option value="">Choose the site</option>
                        {siteList.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                        {triggerProjectId && !siteList.some((s) => s.id === triggerProjectId) && (
                          <option value={triggerProjectId}>
                            Saved site ({triggerProjectId.slice(0, 8)}…)
                          </option>
                        )}
                      </select>
                    )}
                  </div>
                )}
                {trigger === "schedule" && (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="wf-interval">Run every (minutes)</Label>
                    <Input
                      id="wf-interval"
                      inputMode="numeric"
                      value={triggerInterval}
                      onChange={(e) => setTriggerInterval(e.target.value)}
                      placeholder="e.g. 60"
                    />
                  </div>
                )}
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="wf-condition-field">Condition — field (optional)</Label>
                  <Input
                    id="wf-condition-field"
                    value={conditionField}
                    onChange={(e) => setConditionField(e.target.value)}
                    placeholder="e.g. submission.email"
                  />
                  <Label htmlFor="wf-condition-op">Comparison</Label>
                  <select
                    id="wf-condition-op"
                    className={selectClass}
                    value={conditionOp}
                    onChange={(e) =>
                      setConditionOp(e.target.value as (typeof CONDITION_OPS)[number])
                    }
                  >
                    {CONDITION_OPS.map((op) => (
                      <option key={op} value={op}>
                        {op}
                      </option>
                    ))}
                  </select>
                  {conditionOp !== "exists" && (
                    <Input
                      id="wf-condition-value"
                      aria-label="Condition value"
                      value={conditionValue}
                      onChange={(e) => setConditionValue(e.target.value)}
                      placeholder="Value to compare against"
                    />
                  )}
                </div>

                <div className="flex flex-col gap-3">
                  <p className="text-sm font-semibold">
                    Actions — only actions a connected app can really perform
                  </p>
                  {draftActions.map((draft, i) => {
                    const def = APP_ACTIONS.find((a) => a.id === appActionId(draft.type));
                    return (
                      <div
                        key={draft.key}
                        className="flex flex-col gap-2 rounded-lg border border-border p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor={`wf-action-${draft.key}`}>Step {i + 1}</Label>
                          {draftActions.length > 1 && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setDraftActions((prev) => prev.filter((d) => d.key !== draft.key))
                              }
                            >
                              Remove
                            </Button>
                          )}
                        </div>
                        <select
                          id={`wf-action-${draft.key}`}
                          className={selectClass}
                          value={draft.type}
                          onChange={(e) =>
                            setDraftType(draft.key, e.target.value as RunnableWorkflowActionId)
                          }
                        >
                          {ACTION_IDS.map((id) => (
                            <option key={id} value={id}>
                              {ACTION_LABELS[id]}
                            </option>
                          ))}
                        </select>
                        {(def?.fields ?? []).map((field) => (
                          <div key={field.name} className="flex flex-col gap-1.5">
                            <Label htmlFor={`wf-field-${draft.key}-${field.name}`}>
                              {field.label}
                              {field.required ? "" : " (optional)"}
                            </Label>
                            {field.type === "textarea" ? (
                              <Textarea
                                id={`wf-field-${draft.key}-${field.name}`}
                                value={draft.fields[field.name] ?? ""}
                                onChange={(e) =>
                                  setDraftField(draft.key, field.name, e.target.value)
                                }
                                placeholder={field.hint ?? ""}
                              />
                            ) : (
                              <Input
                                id={`wf-field-${draft.key}-${field.name}`}
                                type={field.type === "email" ? "email" : "text"}
                                value={draft.fields[field.name] ?? ""}
                                onChange={(e) =>
                                  setDraftField(draft.key, field.name, e.target.value)
                                }
                                placeholder={field.hint ?? ""}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setDraftActions((prev) => [...prev, newDraftAction()])}
                    >
                      Add another action
                    </Button>
                  </div>
                </div>

                <div className="flex gap-2">
                  <Button type="submit" variant="forge" size="sm" disabled={busy === "create"}>
                    {busy === "create" ? "Creating…" : "Create workflow"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowForm(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}
          </div>

          {workflows.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              No runnable workflows yet. Create one above.
            </p>
          ) : (
            <ul className="mt-4 flex flex-col gap-4">
              {workflows.map((w) => {
                const runs = runsById[w.id] ?? [];
                const open = runsOpen[w.id] ?? false;
                return (
                  <li
                    key={w.id}
                    data-testid={`workflow-row-${w.id}`}
                    className="flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold">{w.name}</p>
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          Trigger: {TRIGGER_LABELS[w.trigger.kind] ?? w.trigger.kind}
                          {w.trigger.kind === "schedule" &&
                          typeof w.trigger.config.intervalMinutes === "number"
                            ? ` · every ${w.trigger.config.intervalMinutes} min`
                            : ""}
                          {w.conditions.length > 0
                            ? ` · if ${w.conditions.map((c) => `${c.field} ${c.op}${c.value !== undefined ? ` ${c.value}` : ""}`).join("; ")}`
                            : ""}
                        </p>
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          {w.actions.map((a) => ACTION_LABELS[a.type] ?? a.type).join(" → ")}
                        </p>
                        {w.runnable ? (
                          <p className="mt-1 text-sm text-muted-foreground">{w.runnableReason}</p>
                        ) : (
                          <p className="mt-1 text-sm text-muted-foreground">
                            {notLiveText(w.runnableReason)}
                          </p>
                        )}
                      </div>
                      <Badge
                        className={
                          w.enabled
                            ? "bg-success/15 text-success hover:bg-success/15"
                            : "bg-muted text-muted-foreground hover:bg-muted"
                        }
                      >
                        {w.enabled ? "On" : "Off"}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 text-sm">
                        <Switch
                          checked={w.enabled}
                          disabled={busy !== null}
                          onCheckedChange={(checked) => {
                            setBusy(`toggle-${w.id}`);
                            setWorkflowEnabled(w.id, checked)
                              .then(() => refresh())
                              .catch((e: Error) => setNotice(e.message))
                              .finally(() => setBusy(null));
                          }}
                          aria-label={`Enable ${w.name}`}
                        />
                        Enabled
                      </label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!w.enabled || busy !== null}
                        onClick={() => {
                          setBusy(`run-${w.id}`);
                          setNotice(null);
                          runWorkflow(w.id)
                            .then((run) => {
                              setNotice(`Run ${run.status}: ${w.name}.`);
                              return loadRuns(w.id);
                            })
                            .catch((e: Error) => setNotice(e.message))
                            .finally(() => setBusy(null));
                        }}
                      >
                        {busy === `run-${w.id}` ? "Running…" : "Run"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const next = !open;
                          setRunsOpen((prev) => ({ ...prev, [w.id]: next }));
                          if (next && !runsById[w.id]) void loadRuns(w.id);
                        }}
                      >
                        {open ? "Hide runs" : "Show runs"}
                      </Button>
                    </div>
                    {open && (
                      <div data-testid={`workflow-runs-${w.id}`}>
                        {runsLoading === w.id ? (
                          <p className="text-sm text-muted-foreground" role="status">
                            Loading runs…
                          </p>
                        ) : runs.length === 0 ? (
                          <p className="text-sm text-muted-foreground">No runs yet.</p>
                        ) : (
                          <WorkflowRunList runs={runs} actions={w.actions} />
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
