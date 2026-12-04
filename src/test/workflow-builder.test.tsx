// Tests for the workflow builder's save-as-runnable path: the
// compiled definition is posted to POST /api/workflows, the saved
// workflow can be run by hand, and the run log appears right there
// in the builder. The Markdown specification stays downloadable
// alongside it. API calls are mocked; nothing real is sent.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";

import { WorkflowBuilder } from "@/components/studio/workflow-builder";
import {
  createWorkflow,
  listProjects,
  listWorkflowRuns,
  runWorkflow,
  saveWorkflow,
  setWorkflowEnabled,
  type RunnableWorkflow,
  type WorkflowRun,
} from "@/lib/api";
import {
  compileWorkflow,
  sampleWorkflow,
  type WorkflowPlan,
  type WorkflowRequest,
} from "@/lib/workflow-spec";

vi.mock("@/lib/api", () => ({
  createWorkflow: vi.fn(),
  listProjects: vi.fn(),
  listWorkflowRuns: vi.fn(),
  runWorkflow: vi.fn(),
  setWorkflowEnabled: vi.fn(),
  saveWorkflow: vi.fn(),
}));
vi.mock("@/components/studio/profile-prefill", () => ({
  ProfilePrefill: () => null,
  prefillWorkflow: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const mocked = {
  createWorkflow: vi.mocked(createWorkflow),
  listProjects: vi.mocked(listProjects),
  listWorkflowRuns: vi.mocked(listWorkflowRuns),
  runWorkflow: vi.mocked(runWorkflow),
  setWorkflowEnabled: vi.mocked(setWorkflowEnabled),
  saveWorkflow: vi.mocked(saveWorkflow),
};

const SAVED: RunnableWorkflow = {
  id: "wf-new",
  name: "New repair booking follow-up",
  trigger: { kind: "form", config: {} },
  conditions: [{ field: "submission.message", op: "contains", value: "e-bike" }],
  actions: [
    {
      id: "a1",
      type: "create_calendar_event",
      config: { summary: "Repair" },
      dependsOn: [],
      onFailure: "retry",
      retries: 2,
    },
    {
      id: "a2",
      type: "send_email",
      config: { to: "{{payload.submission.email}}", subject: "Hi", text: "Hello" },
      dependsOn: ["a1"],
      onFailure: "retry",
      retries: 3,
    },
    {
      id: "a3",
      type: "post_slack",
      config: { text: "New booking" },
      dependsOn: ["a1"],
      onFailure: "skip",
      retries: 0,
    },
  ],
  enabled: true,
  runnable: true,
  runnableReason: "Runs when a visitor submits a form on the linked site.",
  projectId: "site-1",
};

const RUN: WorkflowRun = {
  id: "run-1",
  workflowId: "wf-new",
  status: "succeeded",
  triggerKind: "form",
  payloadSummary: "submission: e-bike repair",
  startedAt: "2026-12-03T12:00:00.000Z",
  finishedAt: "2026-12-03T12:00:01.000Z",
  steps: [
    { actionId: "a1", status: "succeeded", providerId: "evt-1", attempts: 1 },
    { actionId: "a2", status: "succeeded", providerId: "msg-1", attempts: 1 },
    { actionId: "a3", status: "succeeded", providerId: "ts-1", attempts: 1 },
  ],
  needsAttention: false,
};

function requestWithSite(): WorkflowRequest {
  const r = sampleWorkflow();
  r.trigger.projectId = "site-1";
  return r;
}

function renderBuilder(initial: WorkflowRequest) {
  const plan: WorkflowPlan = {
    kind: "workflow",
    request: initial,
    markdown: compileWorkflow(initial),
    edited: false,
    sections: [],
  };
  function H() {
    const [r, setR] = useState(initial);
    const [p, setP] = useState<WorkflowPlan | null>(plan);
    return (
      <WorkflowBuilder
        request={r}
        setRequest={setR}
        plan={p}
        setPlan={setP}
        savedId={null}
        onSaved={() => {}}
        onBack={() => {}}
      />
    );
  }
  return render(<H />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocked.createWorkflow.mockResolvedValue({ workflow: SAVED });
  mocked.listProjects.mockResolvedValue([]);
  mocked.listWorkflowRuns.mockResolvedValue([RUN]);
  mocked.runWorkflow.mockResolvedValue(RUN);
  mocked.setWorkflowEnabled.mockImplementation(async (id, enabled) => ({ ...SAVED, enabled }));
  mocked.saveWorkflow.mockResolvedValue("project-1");
});

describe("WorkflowBuilder save-as-runnable", () => {
  it("saves the compiled definition, runs it by hand, and shows the run log", async () => {
    renderBuilder(requestWithSite());

    expect(screen.getByText("Runnable")).toBeInTheDocument();
    expect(screen.queryByText(/Not runnable yet/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("save-runnable"));
    await waitFor(() =>
      expect(mocked.createWorkflow).toHaveBeenCalledWith({
        name: "New repair booking follow-up",
        trigger: { kind: "form", config: {} },
        conditions: [{ field: "submission.message", op: "contains", value: "e-bike" }],
        actions: expect.arrayContaining([
          expect.objectContaining({ id: "a1", type: "create_calendar_event" }),
          expect.objectContaining({ id: "a2", type: "send_email" }),
          expect.objectContaining({ id: "a3", type: "post_slack" }),
        ]),
        projectId: "site-1",
      }),
    );

    fireEvent.click(await screen.findByTestId("run-runnable"));
    await waitFor(() => expect(mocked.runWorkflow).toHaveBeenCalledWith("wf-new"));
    const runs = await screen.findByTestId("runnable-runs");
    expect(within(runs).getByText("succeeded")).toBeInTheDocument();
    expect(within(runs).getByText(/Send an email \(Gmail\)/)).toBeInTheDocument();
    expect(
      within(runs).getByText(/Create a calendar event \(Google Calendar\)/),
    ).toBeInTheDocument();
    expect(within(runs).getByText(/submission: e-bike repair/)).toBeInTheDocument();
  });

  it("says plainly when an email trigger becomes a manual-start workflow", () => {
    const r = requestWithSite();
    r.trigger = { kind: "email", detail: "Customer replies asking to change the time" };
    renderBuilder(r);
    expect(screen.getByText("Runnable")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This trigger cannot fire in the cloud — the workflow will run when a person starts it instead.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/runs when a person starts it instead \(manual trigger\)/),
    ).toBeInTheDocument();
  });

  it("blocks saving when the workflow cannot run and says exactly why", () => {
    const r = requestWithSite();
    r.trigger.projectId = "";
    renderBuilder(r);
    expect(screen.getByText("Not runnable yet")).toBeInTheDocument();
    expect(screen.getByText(/needs the site \(project\) it watches/)).toBeInTheDocument();
    expect(screen.queryByTestId("save-runnable")).not.toBeInTheDocument();
  });

  it("offers the owner's saved sites by name for a form trigger, never a bare id to find", async () => {
    mocked.listProjects.mockResolvedValue([
      { id: "site-1", name: "Summit Plumbing", brief: "", stage: "", plan: {}, created_at: "", updated_at: "" },
      { id: "site-2", name: "Northside Bike Works", brief: "", stage: "", plan: {}, created_at: "", updated_at: "" },
    ] as never);
    const r = requestWithSite();
    function H() {
      const [req, setReq] = useState(r);
      const [p, setP] = useState<WorkflowPlan | null>(null);
      return (
        <WorkflowBuilder
          request={req}
          setRequest={setReq}
          plan={p}
          setPlan={setP}
          savedId={null}
          onSaved={() => {}}
          onBack={() => {}}
        />
      );
    }
    render(<H />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("What starts it?")).toBeInTheDocument();
    expect(screen.queryByText(/CRON_SECRET|cron-job.org|POST \/api\/workflows\/cron/)).not.toBeInTheDocument();
    const picker = await screen.findByLabelText("Site (project) it watches");
    // The saved site shows by name; the other site is an option.
    expect(within(picker as HTMLElement).getByText("Summit Plumbing")).toBeInTheDocument();
    fireEvent.click(picker);
    expect(await screen.findByText("Northside Bike Works")).toBeInTheDocument();
  });
});
