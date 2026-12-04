// Tests for the Studio runnable-workflows panel: the not-live-yet
// fallback, the runner's runnable/runnableReason copy, creating from
// real actions only, enable/disable, manual Run, the webhook token
// shown once, and the run log (status, steps, skipped runs, the
// needs-a-person badge).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WorkflowPanel } from "@/components/studio/workflow-panel";
import {
  createWorkflow,
  listProjects,
  listWorkflowRuns,
  listWorkflows,
  runWorkflow,
  setWorkflowEnabled,
  type RunnableWorkflow,
  type WorkflowRun,
} from "@/lib/api";

vi.mock("@/lib/api", () => ({
  listWorkflows: vi.fn(),
  listProjects: vi.fn(),
  createWorkflow: vi.fn(),
  setWorkflowEnabled: vi.fn(),
  runWorkflow: vi.fn(),
  listWorkflowRuns: vi.fn(),
}));

const mocked = {
  listWorkflows: vi.mocked(listWorkflows),
  listProjects: vi.mocked(listProjects),
  createWorkflow: vi.mocked(createWorkflow),
  setWorkflowEnabled: vi.mocked(setWorkflowEnabled),
  runWorkflow: vi.mocked(runWorkflow),
  listWorkflowRuns: vi.mocked(listWorkflowRuns),
};

const MANUAL: RunnableWorkflow = {
  id: "wf-manual",
  name: "Reply to new enquiries",
  trigger: { kind: "manual", config: {} },
  conditions: [],
  actions: [
    { id: "a1", type: "send_email", config: { to: "ana@example.com", subject: "Hi", text: "Hello" }, dependsOn: [], onFailure: "retry", retries: 2 },
  ],
  enabled: true,
  runnable: true,
  runnableReason: "Run it from Studio whenever you want.",
};

const EMAIL_TRIGGER: RunnableWorkflow = {
  id: "wf-email",
  name: "Follow up on new mail",
  trigger: { kind: "email", config: {} },
  conditions: [{ field: "subject", op: "contains", value: "pricing" }],
  actions: [
    { id: "a1", type: "post_slack", config: { text: "New mail" }, dependsOn: [], onFailure: "retry", retries: 2 },
  ],
  enabled: false,
  runnable: false,
  runnableReason:
    "Not live yet: nothing watches your inbox for this workflow — it runs when a person starts it instead.",
};

const RUN: WorkflowRun = {
  id: "run-1",
  workflowId: "wf-manual",
  status: "succeeded",
  triggerKind: "manual",
  payloadSummary: "",
  startedAt: "2026-12-03T12:00:00.000Z",
  finishedAt: "2026-12-03T12:00:01.000Z",
  steps: [{ actionId: "a1", status: "succeeded", attempts: 1 }],
  needsAttention: false,
};

const FAILED_RUN: WorkflowRun = {
  id: "run-2",
  workflowId: "wf-manual",
  status: "failed",
  triggerKind: "manual",
  payloadSummary: "",
  startedAt: "2026-12-03T13:00:00.000Z",
  finishedAt: "2026-12-03T13:00:01.000Z",
  steps: [{ actionId: "a1", status: "failed", error: "Connect Gmail in Studio first.", attempts: 1 }],
  needsAttention: true,
  note: "A step needs a person to finish it by hand.",
};

const SKIPPED_RUN: WorkflowRun = {
  id: "run-3",
  workflowId: "wf-manual",
  status: "skipped",
  triggerKind: "manual",
  payloadSummary: "subject: hello",
  startedAt: "2026-12-03T14:00:00.000Z",
  finishedAt: "2026-12-03T14:00:00.000Z",
  steps: [],
  needsAttention: false,
  note: "Conditions did not pass: subject contains pricing.",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocked.listWorkflows.mockResolvedValue([MANUAL, EMAIL_TRIGGER]);
  mocked.listProjects.mockResolvedValue([]);
  mocked.listWorkflowRuns.mockResolvedValue([RUN, FAILED_RUN, SKIPPED_RUN]);
  mocked.createWorkflow.mockImplementation(async (input) => ({
    workflow: { ...MANUAL, ...input, id: "wf-new" } as RunnableWorkflow,
    ...(input.trigger.kind === "webhook"
      ? { webhookToken: "secret-token-1", webhookUrl: "http://x/api/workflows/trigger/wf-new" }
      : {}),
  }));
  mocked.setWorkflowEnabled.mockImplementation(async (id, enabled) => ({
    ...(id === "wf-manual" ? MANUAL : EMAIL_TRIGGER),
    enabled,
  }));
  mocked.runWorkflow.mockResolvedValue(RUN);
});

describe("WorkflowPanel", () => {
  it("says runnable workflows are not live yet when the workflow service is missing, and offers no create form", async () => {
    mocked.listWorkflows.mockResolvedValue(null);
    render(<WorkflowPanel />);
    expect(await screen.findByText(/Runnable workflows are not live yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New runnable workflow" })).not.toBeInTheDocument();
  });

  it("lists workflows, marks the email trigger as not live yet with the runner's reason, and leaves the manual one unmarked", async () => {
    render(<WorkflowPanel />);
    const manualRow = await screen.findByTestId("workflow-row-wf-manual");
    expect(within(manualRow).getByText("Reply to new enquiries")).toBeInTheDocument();
    expect(within(manualRow).getByText(/Run it from Studio whenever you want\./)).toBeInTheDocument();
    expect(within(manualRow).queryByText(/Trigger not live yet/)).not.toBeInTheDocument();
    expect(within(manualRow).getByRole("button", { name: "Run" })).toBeEnabled();

    const emailRow = screen.getByTestId("workflow-row-wf-email");
    expect(
      within(emailRow).getByText(/Trigger not live yet: nothing watches your inbox for this workflow/),
    ).toBeInTheDocument();
    expect(within(emailRow).getByText("Off")).toBeInTheDocument();
    expect(within(emailRow).getByText(/subject contains pricing/)).toBeInTheDocument();
  });

  it("warns in the create form that an email trigger is not live yet, and that scheduled runs need a timer set up first", async () => {
    render(<WorkflowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "New runnable workflow" }));
    const form = screen.getByTestId("workflow-create-form");
    expect(within(form).queryByText(/Trigger not live yet/)).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText("Trigger"), { target: { value: "email" } });
    expect(within(form).getByText(/Trigger not live yet: no Gmail watch event reaches this app/)).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText("Trigger"), { target: { value: "schedule" } });
    expect(within(form).getByText(/Scheduled runs need a timer set up first/)).toBeInTheDocument();
    expect(within(form).queryByText(/CRON_SECRET|cron-job.org|POST \/api\/workflows\/cron/)).not.toBeInTheDocument();
  });

  it("offers the owner's saved sites by name for a form trigger, never a bare id to find", async () => {
    mocked.listProjects.mockResolvedValue([
      { id: "site-1", name: "Summit Plumbing", brief: "", stage: "", plan: {}, created_at: "", updated_at: "" },
      { id: "site-2", name: "Northside Bike Works", brief: "", stage: "", plan: {}, created_at: "", updated_at: "" },
    ] as never);
    render(<WorkflowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "New runnable workflow" }));
    const form = screen.getByTestId("workflow-create-form");
    fireEvent.change(within(form).getByLabelText("Trigger"), { target: { value: "form" } });
    const picker = await within(form).findByLabelText("Site (project) it watches");
    expect(within(picker as HTMLElement).getByRole("option", { name: "Summit Plumbing" })).toBeInTheDocument();
    expect(within(picker as HTMLElement).getByRole("option", { name: "Northside Bike Works" })).toBeInTheDocument();
    expect(within(form).queryByPlaceholderText(/Project id of the generated site/)).not.toBeInTheDocument();
  });

  it("creates a workflow from real connector actions only", async () => {
    render(<WorkflowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "New runnable workflow" }));
    const form = screen.getByTestId("workflow-create-form");
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Thank new visitors" } });
    // Only the three real actions are ever offered in the step picker.
    expect(within(form).getByRole("option", { name: "Send an email (Gmail)" })).toBeInTheDocument();
    expect(within(form).getByRole("option", { name: "Create a calendar event (Google Calendar)" })).toBeInTheDocument();
    expect(within(form).getByRole("option", { name: "Post to Slack" })).toBeInTheDocument();
    expect(within(form).queryByText(/HubSpot|Microsoft|Drive/i)).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText("To"), { target: { value: "ana@example.com" } });
    fireEvent.change(within(form).getByLabelText("Subject"), { target: { value: "Welcome" } });
    fireEvent.change(within(form).getByLabelText("Message"), { target: { value: "Thanks for visiting." } });
    fireEvent.click(within(form).getByRole("button", { name: "Create workflow" }));

    await waitFor(() =>
      expect(mocked.createWorkflow).toHaveBeenCalledWith({
        name: "Thank new visitors",
        trigger: { kind: "manual", config: {} },
        conditions: [],
        actions: [
          {
            id: "a1",
            type: "send_email",
            config: { to: "ana@example.com", subject: "Welcome", text: "Thanks for visiting." },
            dependsOn: [],
            onFailure: "retry",
            retries: 2,
          },
        ],
      }),
    );
    // The form closes once the workflow is created.
    expect(screen.queryByTestId("workflow-create-form")).not.toBeInTheDocument();
  });

  it("maps calendar start/end to the dispatcher's startIso/endIso", async () => {
    render(<WorkflowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "New runnable workflow" }));
    const form = screen.getByTestId("workflow-create-form");
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Book visits" } });
    fireEvent.change(within(form).getByLabelText("Step 1"), { target: { value: "create_calendar_event" } });
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "Visit" } });
    fireEvent.change(within(form).getByLabelText("Starts"), { target: { value: "2026-12-10T14:00:00.000Z" } });
    fireEvent.change(within(form).getByLabelText("Ends"), { target: { value: "2026-12-10T15:00:00.000Z" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create workflow" }));

    await waitFor(() =>
      expect(mocked.createWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          actions: [
            expect.objectContaining({
              type: "create_calendar_event",
              config: {
                summary: "Visit",
                startIso: "2026-12-10T14:00:00.000Z",
                endIso: "2026-12-10T15:00:00.000Z",
              },
            }),
          ],
        }),
      ),
    );
  });

  it("refuses to create a workflow with an empty required action field", async () => {
    render(<WorkflowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "New runnable workflow" }));
    const form = screen.getByTestId("workflow-create-form");
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Broken" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create workflow" }));
    expect(await screen.findByText(/Fill in “To” for the Send an email \(Gmail\) step/)).toBeInTheDocument();
    expect(mocked.createWorkflow).not.toHaveBeenCalled();
  });

  it("shows a webhook workflow's token and URL once, at creation", async () => {
    render(<WorkflowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "New runnable workflow" }));
    const form = screen.getByTestId("workflow-create-form");
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "External orders" } });
    fireEvent.change(within(form).getByLabelText("Trigger"), { target: { value: "webhook" } });
    fireEvent.change(within(form).getByLabelText("To"), { target: { value: "ana@example.com" } });
    fireEvent.change(within(form).getByLabelText("Subject"), { target: { value: "Order" } });
    fireEvent.change(within(form).getByLabelText("Message"), { target: { value: "A new order came in." } });
    fireEvent.click(within(form).getByRole("button", { name: "Create workflow" }));

    const once = await screen.findByTestId("webhook-once");
    expect(within(once).getByText(/save this token now, it is shown once/i)).toBeInTheDocument();
    expect(within(once).getByText(/secret-token-1/)).toBeInTheDocument();
    expect(within(once).getByText(/api\/workflows\/trigger\/wf-new/)).toBeInTheDocument();
  });

  it("toggles a workflow off and runs an enabled one", async () => {
    render(<WorkflowPanel />);
    const manualRow = await screen.findByTestId("workflow-row-wf-manual");
    fireEvent.click(within(manualRow).getByRole("switch", { name: "Enable Reply to new enquiries" }));
    await waitFor(() => expect(mocked.setWorkflowEnabled).toHaveBeenCalledWith("wf-manual", false));

    fireEvent.click(within(manualRow).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(mocked.runWorkflow).toHaveBeenCalledWith("wf-manual"));
  });

  it("shows the run log with per-step success and failure, a skipped run with its note, and the needs-a-person badge", async () => {
    render(<WorkflowPanel />);
    const manualRow = await screen.findByTestId("workflow-row-wf-manual");
    fireEvent.click(within(manualRow).getByRole("button", { name: "Show runs" }));
    const runs = await within(manualRow).findByTestId("workflow-runs-wf-manual");
    expect(within(runs).getByText("succeeded")).toBeInTheDocument();
    expect(within(runs).getByText("failed")).toBeInTheDocument();
    expect(within(runs).getByText("skipped")).toBeInTheDocument();
    expect(within(runs).getAllByText(/Send an email \(Gmail\)/)).toHaveLength(2);
    expect(within(runs).getByText(/Connect Gmail in Studio first\./)).toBeInTheDocument();
    expect(within(runs).getByText(/Conditions did not pass: subject contains pricing\./)).toBeInTheDocument();
    expect(within(runs).getByText(/subject: hello/)).toBeInTheDocument();
    expect(within(runs).getByText("Needs a person")).toBeInTheDocument();
    expect(within(runs).getByText(/A step needs a person to finish it by hand\./)).toBeInTheDocument();
  });
});
