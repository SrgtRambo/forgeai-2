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
  updateProjectDraft,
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
  getProjectDeployState: vi.fn(),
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
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WebsiteBuilder Approve & deploy", () => {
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
