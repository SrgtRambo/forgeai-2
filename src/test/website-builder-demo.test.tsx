import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WebsiteBuilder } from "@/components/studio/website-builder";
import { backend } from "@/lib/backend";
import { getBusinessProfile, getProjectDeployState, saveBusinessProfile, saveProject, updateProjectDraft, editDraft } from "@/lib/api";
import { cleanPlan } from "@/lib/site-plan";
import { emptyRequest, sampleWebsiteRequest, type WebsiteRequest } from "@/lib/website-request";

vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: vi.fn() } },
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

vi.mock("@/components/site-preview", () => ({ SitePreview: () => null }));
vi.mock("@/components/studio/profile-prefill", () => ({
  ProfilePrefill: () => null,
  prefillWebsite: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  getBusinessProfile: vi.fn(),
  saveBusinessProfile: vi.fn(),
  saveProject: vi.fn(),
  updateProjectDraft: vi.fn(),
  downloadProjectZip: vi.fn(),
  editDraft: vi.fn(),
  getProjectDeployState: vi.fn().mockResolvedValue({ approved: false, liveUrl: null, vercelProjectId: null }),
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

function renderBuilder(options: {
  request?: WebsiteRequest;
  plan?: ReturnType<typeof cleanPlan>;
  savedId?: string | null;
  initialStep?: number;
} = {}) {
  const setRequestSpy = vi.fn();
  const setPlan = vi.fn();
  const onSaved = vi.fn();
  const onDetachSaved = vi.fn();
  const onBack = vi.fn();
  const initialRequest = options.request ?? emptyRequest();

  function Harness() {
    const [request, setRequestState] = useState(initialRequest);
    return (
      <WebsiteBuilder
        request={request}
        setRequest={(next) => { setRequestSpy(next); setRequestState(next); }}
        plan={options.plan ?? null}
        setPlan={setPlan}
        savedId={options.savedId ?? null}
        onSaved={onSaved}
        onDetachSaved={onDetachSaved}
        onBack={onBack}
        initialStep={options.initialStep}
      />
    );
  }

  const view = render(<Harness />);
  return { ...view, setRequestSpy, setPlan, onSaved, onDetachSaved, onBack };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WebsiteBuilder sample answers and demo mode", () => {
  it("fills editable sample answers locally without generating, saving, or changing the profile", () => {
    const confirm = vi.spyOn(window, "confirm");
    const { setRequestSpy, setPlan } = renderBuilder();

    fireEvent.click(screen.getByRole("button", { name: "Fill with test answers" }));

    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Business name")).toHaveValue("Crumb & Craft Bakery");
    expect(screen.getByLabelText("Industry")).toHaveValue("Bakery");
    expect(screen.getByText(/Test answers filled/)).toBeInTheDocument();
    expect(sampleWebsiteRequest().demoMode).toBe(false);
    expect(setRequestSpy).toHaveBeenCalledWith(sampleWebsiteRequest());
    expect(setPlan).toHaveBeenCalledWith(null);
    expect(fetch).not.toHaveBeenCalled();
    expect(backend.auth.getSession).not.toHaveBeenCalled();
    expect(getBusinessProfile).not.toHaveBeenCalled();
    expect(saveBusinessProfile).not.toHaveBeenCalled();
    expect(saveProject).not.toHaveBeenCalled();
    expect(updateProjectDraft).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Northside Cycles" } });
    expect(screen.getByLabelText("Business name")).toHaveValue("Northside Cycles");
  });

  it("asks before replacing entered answers and detaches an open saved draft only after confirmation", () => {
    const request = { ...emptyRequest(), name: "My current shop", description: "The current business description." };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { setRequestSpy, onDetachSaved } = renderBuilder({ request, savedId: "saved-project" });

    fireEvent.click(screen.getByRole("button", { name: "Fill with test answers" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(setRequestSpy).not.toHaveBeenCalled();
    expect(onDetachSaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Business name")).toHaveValue("My current shop");

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Fill with test answers" }));
    expect(setRequestSpy).toHaveBeenCalledWith(sampleWebsiteRequest());
    expect(onDetachSaved).toHaveBeenCalledOnce();
    expect(saveProject).not.toHaveBeenCalled();
    expect(updateProjectDraft).not.toHaveBeenCalled();
  });

  it("requires an independent explicit choice to enable demo mode", () => {
    const request = { ...emptyRequest(), name: "Northside Bike Works", description: "Bicycle repair for local commuters." };
    const { setRequestSpy } = renderBuilder({ request, initialStep: 2 });

    fireEvent.click(screen.getByRole("switch", { name: "Demo mode" }));

    expect(screen.getByRole("switch", { name: "Demo mode" })).toBeChecked();
    expect(setRequestSpy).toHaveBeenLastCalledWith({ ...request, demoMode: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(backend.auth.getSession).not.toHaveBeenCalled();
    expect(saveProject).not.toHaveBeenCalled();
  });

  it("opens the current draft in a new tab from the preview step", () => {
    const request = { ...emptyRequest(), name: "Northside Bike Works", description: "Bicycle repair for local commuters." };
    const plan = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Sample repairs", body: "Illustrative demo copy.", items: [], cta: null }],
      }],
    });
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    renderBuilder({ request, plan, initialStep: 4 });

    fireEvent.click(screen.getByRole("button", { name: "Open preview" }));

    expect(open).toHaveBeenCalledWith("/preview", "_blank", "noopener");
    expect(sessionStorage.getItem("forgeai-preview-draft")).toContain("Northside Bike Works");
  });

  it("shows and persists the demo label with a saved draft", async () => {
    const request: WebsiteRequest = {
      ...emptyRequest(),
      name: "Northside Bike Works",
      description: "Bicycle repair for local commuters.",
      demoMode: true,
    };
    const plan = cleanPlan({
      businessName: request.name,
      demoMode: true,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Sample repairs", body: "Illustrative demo copy.", items: [], cta: null }],
      }],
    });
    expect(plan).not.toBeNull();
    vi.mocked(saveProject).mockResolvedValue({ id: "saved-demo" } as never);
    renderBuilder({ request, plan, savedId: null });

    expect(screen.getByText("Demo mode · fictional content")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(saveProject).toHaveBeenCalledOnce());
    expect(saveProject).toHaveBeenCalledWith(expect.objectContaining({
      plan: expect.objectContaining({
        demoMode: true,
        request: expect.objectContaining({ demoMode: true }),
      }),
    }));
  });

  it("shows the edit chat in the workspace and saves the edit to the draft automatically", async () => {
    const request: WebsiteRequest = {
      ...emptyRequest(),
      name: "Northside Bike Works",
      description: "Bicycle repair for local commuters.",
    };
    const plan = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Sample repairs", body: "Illustrative demo copy.", items: [], cta: "Book a repair" }],
      }],
    });
    const edited = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Fixed today, riding tomorrow", body: "Illustrative demo copy.", items: [], cta: "Book a repair" }],
      }],
    });
    expect(plan).not.toBeNull();
    expect(edited).not.toBeNull();
    vi.mocked(editDraft).mockResolvedValue({
      plan: edited!, changed: ["Updated the hero section on Home"], fixes: [],
      score: { score: 98, checks: [] }, provider: "openrouter", model: "deepseek/deepseek-v3.2",
    });
    vi.mocked(updateProjectDraft).mockResolvedValue({ id: "saved-project" } as never);
    const { setPlan, onSaved } = renderBuilder({ request, plan, savedId: "saved-project", initialStep: 4 });

    expect(screen.getByText("Ask Forge AI to change the draft")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Ask for an edit"), { target: { value: "Shorten the hero headline." } });
    fireEvent.click(screen.getByRole("button", { name: "Send edit request" }));

    await waitFor(() => expect(editDraft).toHaveBeenCalledWith("saved-project", "Shorten the hero headline.", []));
    expect(setPlan).toHaveBeenCalledWith(edited);
    expect(screen.getByText("Updated the hero section on Home")).toBeInTheDocument();
    // Engrained (2026-12-01): the edit is saved to the stored draft
    // the moment it lands — no separate save step, and the draft is
    // not left unsaved if the tab closes. Saving clears the approval,
    // as any draft change does.
    await waitFor(() => expect(updateProjectDraft).toHaveBeenCalledTimes(1));
    expect(updateProjectDraft).toHaveBeenCalledWith("saved-project", expect.objectContaining({
      plan: expect.objectContaining({ businessName: "Northside Bike Works" }),
    }));
    expect(onSaved).toHaveBeenCalledWith("saved-project");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument());
  });
});

describe("WebsiteBuilder edit chat after generation", () => {
  function renderBuilderWithStatefulDraft(options: { request?: WebsiteRequest } = {}) {
    const onSaved = vi.fn();
    function Harness() {
      const [request, setRequestState] = useState(options.request ?? emptyRequest());
      const [plan, setPlanState] = useState<ReturnType<typeof cleanPlan>>(null);
      const [savedId, setSavedIdState] = useState<string | null>(null);
      return (
        <WebsiteBuilder
          request={request}
          setRequest={(next) => setRequestState(next)}
          plan={plan}
          setPlan={(next) => setPlanState(next)}
          savedId={savedId}
          onSaved={(id) => { onSaved(id); setSavedIdState(id); }}
          onDetachSaved={vi.fn()}
          onBack={vi.fn()}
          initialStep={3}
        />
      );
    }
    const view = render(<Harness />);
    return { ...view, onSaved };
  }

  it("saves the draft on generation so the edit chat is usable right away", async () => {
    const request: WebsiteRequest = {
      ...emptyRequest(),
      name: "Northside Bike Works",
      description: "Bicycle repair for local commuters.",
    };
    const plan = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Back on the road today", body: "Same-day repairs.", items: [], cta: "Book a repair" }],
      }],
    });
    expect(plan).not.toBeNull();
    vi.mocked(backend.auth.getSession).mockResolvedValue({ data: { session: { access_token: "test-token" } } } as never);
    vi.mocked(fetch).mockResolvedValue({
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({ plan, checks: [], fixes: [], model: "deepseek/deepseek-v3.2", provider: "openrouter" }),
    } as never);
    vi.mocked(saveProject).mockResolvedValue({ id: "saved-new" } as never);

    const { onSaved } = renderBuilderWithStatefulDraft({ request });

    fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

    // Live 2026-12-02: "still no ai chat after generation" — the chat
    // was gated behind a saved draft and generation never saved, so it
    // sat disabled after every generation. Generation now saves the
    // fresh draft, and the chat unlocks without a manual save.
    await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("saved-new"));
    await waitFor(() => expect(screen.getByLabelText("Ask for an edit")).toBeEnabled());
    expect(screen.queryByText(/Save the draft first/)).not.toBeInTheDocument();
  });

  it("places the edit chat before the preview in document order (visible on a phone without scrolling)", () => {
    // The workspace stacks on a phone, so the chat used to sit below
    // the entire site preview — invisible after generation. It is now
    // first in the DOM; the xl grid keeps the desktop layout.
    const request: WebsiteRequest = {
      ...emptyRequest(),
      name: "Northside Bike Works",
      description: "Bicycle repair for local commuters.",
    };
    const plan = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Back on the road today", body: "Same-day repairs.", items: [], cta: "Book a repair" }],
      }],
    });
    expect(plan).not.toBeNull();
    renderBuilder({ request, plan, savedId: "saved-project", initialStep: 4 });
    const html = document.body.innerHTML;
    expect(html.indexOf("Ask Forge AI to change the draft")).toBeGreaterThan(-1);
    expect(html.indexOf("Ask Forge AI to change the draft")).toBeLessThan(html.indexOf("Preview width"));
  });
});

describe("WebsiteBuilder stepper and primary action (redesign 2026-12-02)", () => {
  it("names the steps in plain language and shows Step N of 4 with what comes next", () => {
    const request = { ...emptyRequest(), name: "Northside Bike Works", description: "Bicycle repair for local commuters." };
    renderBuilder({ request });
    expect(screen.getByText("Your business")).toBeInTheDocument();
    expect(screen.getByText("Pages & features")).toBeInTheDocument();
    expect(screen.getByText("Look & feel")).toBeInTheDocument();
    expect(screen.getByText("Review & build")).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of 4/)).toBeInTheDocument();
    expect(screen.getByText(/Next: pick the pages and features/)).toBeInTheDocument();
  });

  it("shows exactly one primary action in the workspace: save, then approve, then deploy", async () => {
    const request: WebsiteRequest = {
      ...emptyRequest(),
      name: "Northside Bike Works",
      description: "Bicycle repair for local commuters.",
    };
    const plan = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Back on the road today", body: "Same-day repairs.", items: [], cta: "Book a repair" }],
      }],
    });
    expect(plan).not.toBeNull();
    const first = renderBuilder({ request, plan, savedId: null, initialStep: 4 });
    expect(screen.getByText("Next step:")).toBeInTheDocument();
    expect(screen.getByText("More actions:")).toBeInTheDocument();
    // The forge variant is the only button with the glow shadow.
    const nextRow = screen.getByText("Next step:").parentElement!;
    expect(nextRow.querySelectorAll(".shadow-glow")).toHaveLength(1);
    expect(nextRow.querySelector(".shadow-glow")).toHaveTextContent("Save draft");
    first.unmount();

    // Saved + approved: the single primary action becomes Deploy.
    vi.mocked(getProjectDeployState).mockResolvedValue({ approved: true, liveUrl: null, vercelProjectId: null });
    const second = renderBuilder({ request, plan, savedId: "saved-project", initialStep: 4 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Deploy" })).toBeEnabled());
    const deployRow = screen.getByText("Next step:").parentElement!;
    expect(deployRow.querySelectorAll(".shadow-glow")).toHaveLength(1);
    expect(deployRow.querySelector(".shadow-glow")).toHaveTextContent("Deploy");
    second.unmount();
  });
});
