// Tests for the Studio Approve & deploy UI in the website-builder preview
// header: approval gates the deploy button, a successful deploy shows the
// live URL, and saving a changed draft clears the approval.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WebsiteBuilder } from "@/components/studio/website-builder";
import {
  approveProject,
  deployProject,
  getProjectDeployState,
  getProjectNotifyState,
  updateProjectDraft,
  updateProjectNotifyEmail,
} from "@/lib/api";
import { cleanPlan } from "@/lib/site-plan";
import { emptyRequest, type WebsiteRequest } from "@/lib/website-request";

vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: vi.fn() } },
}));

vi.mock("@/components/site-preview", () => ({ SitePreview: () => null }));
vi.mock("@/components/studio/profile-prefill", () => ({
  ProfilePrefill: () => null,
  prefillWebsite: vi.fn(),
}));

// The builder links with the router; stub Link so the tests exercise the
// component, not the router.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, children, ...props }: { to: string; params?: Record<string, string>; children: React.ReactNode }) => {
    let href = to;
    for (const [k, v] of Object.entries(params ?? {})) href = href.replace(`$${k}`, v);
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  },
}));

vi.mock("@/lib/api", () => ({
  getBusinessProfile: vi.fn(),
  saveBusinessProfile: vi.fn(),
  saveProject: vi.fn(),
  updateProjectDraft: vi.fn(),
  downloadProjectZip: vi.fn(),
  editDraft: vi.fn(),
  getProjectDeployState: vi.fn(),
  getProjectNotifyState: vi.fn().mockResolvedValue({ notifyEmail: null }),
  getProjectAnalyticsState: vi.fn().mockResolvedValue({ ga4MeasurementId: null, googleSiteVerification: null }),
  getProjectPaymentsState: vi.fn().mockResolvedValue({ paymentsConfigured: false }),
  getCalendarConnectionState: vi.fn().mockResolvedValue({ connected: false, account: null, connectedAt: null, watchingCalendar: false }),
  connectCalendar: vi.fn(),
  disconnectCalendar: vi.fn(),
  setCalendarWatching: vi.fn(),
  addBookingToCalendar: vi.fn(),
  getGmailConnectionState: vi.fn().mockResolvedValue({ connected: false, account: null, connectedAt: null }),
  connectGmail: vi.fn(),
  disconnectGmail: vi.fn(),
  replyToSubmission: vi.fn(),
  updateProjectStripeKey: vi.fn(),
  updateProjectNotifyEmail: vi.fn(),
  updateProjectAnalytics: vi.fn(),
  approveProject: vi.fn(),
  deployProject: vi.fn(),
}));

const LIVE_URL = "https://forge-northside-bike-works-proj-1.vercel.app";

function renderBuilder(savedId: string | null) {
  const request: WebsiteRequest = {
    ...emptyRequest(),
    name: "Northside Bike Works",
    description: "Bicycle repair for local commuters.",
  };
  const plan = cleanPlan({
    businessName: request.name,
    request,
    pages: [
      {
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Repairs", body: "We fix bikes.", items: [], cta: null }],
      },
    ],
  })!;
  return render(
    <WebsiteBuilder
      request={request}
      setRequest={() => {}}
      plan={plan}
      setPlan={() => {}}
      savedId={savedId}
      onSaved={() => {}}
      onDetachSaved={() => {}}
      onBack={() => {}}
      initialStep={4}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  vi.mocked(getProjectDeployState).mockResolvedValue({
    approved: false,
    liveUrl: null,
    vercelProjectId: null,
  });
  // clearAllMocks keeps implementations: reset the notify mock here so a
  // previous test's saved address cannot leak into the next one.
  vi.mocked(getProjectNotifyState).mockResolvedValue({ notifyEmail: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WebsiteBuilder Approve & deploy", () => {
  it("shows the Stripe payments field in test mode and reports payments off", async () => {
    renderBuilder("saved-project");

    await waitFor(() =>
      expect(screen.getByText(/Payments off — pricing buttons show that payments aren/)).toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Stripe test secret key")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save key" })).toBeInTheDocument();
  });

  it("disables Deploy before approval and explains why", async () => {
    renderBuilder("saved-project");

    const approve = screen.getByRole("button", { name: "Approve" });
    await waitFor(() => expect(approve).toBeEnabled());
    const deploy = screen.getByRole("button", { name: "Deploy" });
    expect(deploy).toBeDisabled();
    expect(deploy.getAttribute("title")).toContain("Approve the draft first");
  });

  it("approving enables Deploy, and deploying shows the live URL", async () => {
    vi.mocked(approveProject).mockResolvedValue(undefined);
    vi.mocked(deployProject).mockResolvedValue({
      url: LIVE_URL,
      projectName: "forge-northside-bike-works-proj-1",
    });
    renderBuilder("saved-project");

    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(approveProject).toHaveBeenCalledWith("saved-project"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Approved" })).toBeInTheDocument(),
    );
    const deploy = screen.getByRole("button", { name: "Deploy" });
    expect(deploy).toBeEnabled();

    fireEvent.click(deploy);
    await waitFor(() => expect(deployProject).toHaveBeenCalledWith("saved-project"));
    await waitFor(() =>
      expect(screen.getByRole("link", { name: LIVE_URL })).toBeInTheDocument(),
    );
    expect(screen.getByRole("link", { name: LIVE_URL })).toHaveAttribute("href", LIVE_URL);
    expect(screen.getByText("Live on Vercel")).toBeInTheDocument();
  });

  it("disables Approve and Deploy with an explanation for an unsaved draft", () => {
    renderBuilder(null);

    const approve = screen.getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    expect(approve.getAttribute("title")).toContain("Save the draft first");
    const deploy = screen.getByRole("button", { name: "Deploy" });
    expect(deploy).toBeDisabled();
    expect(deploy.getAttribute("title")).toContain("Save the draft first");
  });

  it("shows the recorded live URL on load when the project is already live", async () => {
    vi.mocked(getProjectDeployState).mockResolvedValue({
      approved: true,
      liveUrl: LIVE_URL,
      vercelProjectId: "prj_123",
    });
    renderBuilder("saved-project");

    await waitFor(() =>
      expect(screen.getByRole("link", { name: LIVE_URL })).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Approved" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deploy again" })).toBeEnabled();
  });

  it("saving a changed draft clears the approval, so it must be approved again", async () => {
    vi.mocked(getProjectDeployState).mockResolvedValue({
      approved: true,
      liveUrl: null,
      vercelProjectId: null,
    });
    vi.mocked(updateProjectDraft).mockResolvedValue({ id: "saved-project" } as never);
    renderBuilder("saved-project");

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Approved" })).toBeInTheDocument(),
    );
    // Change the composition (a radio in the single-select toggle group):
    // the draft is now dirty.
    fireEvent.click(screen.getByRole("radio", { name: "Showcase composition" }));
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateProjectDraft).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled(),
    );
    expect(screen.getByRole("button", { name: "Deploy" })).toBeDisabled();
  });
});

describe("WebsiteBuilder form notifications", () => {
  it("shows the saved notification email and that notifications are on", async () => {
    vi.mocked(getProjectNotifyState).mockResolvedValue({ notifyEmail: "owner@example.com" });
    renderBuilder("saved-project");

    await waitFor(() =>
      expect(screen.getByLabelText("Notification email")).toHaveValue("owner@example.com"),
    );
    expect(screen.getByText(/Notifications on — new submissions are emailed to owner@example\.com/)).toBeInTheDocument();
  });

  it("shows notifications off when no address is saved", async () => {
    renderBuilder("saved-project");

    await waitFor(() => expect(screen.getByText("Notifications off.")).toBeInTheDocument());
  });

  it("saves a valid email and rejects an invalid one without calling the API", async () => {
    vi.mocked(updateProjectNotifyEmail).mockResolvedValue(undefined);
    renderBuilder("saved-project");

    const input = await screen.findByLabelText("Notification email");
    fireEvent.change(input, { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Save email" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/valid email address/);
    expect(updateProjectNotifyEmail).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "owner@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save email" }));
    await waitFor(() =>
      expect(updateProjectNotifyEmail).toHaveBeenCalledWith("saved-project", "owner@example.com"),
    );
  });

  it("hides the field entirely for an unsaved draft", () => {
    renderBuilder(null);
    expect(screen.queryByLabelText("Notification email")).not.toBeInTheDocument();
  });
});
