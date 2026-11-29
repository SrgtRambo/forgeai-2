import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WebsiteBuilder } from "@/components/studio/website-builder";
import { backend } from "@/lib/backend";
import { getBusinessProfile, saveBusinessProfile, saveProject, updateProjectDraft } from "@/lib/api";
import { cleanPlan } from "@/lib/site-plan";
import { emptyRequest, sampleWebsiteRequest, type WebsiteRequest } from "@/lib/website-request";

vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: vi.fn() } },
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
  getProjectDeployState: vi.fn().mockResolvedValue({ approved: false, liveUrl: null, vercelProjectId: null }),
  getProjectNotifyState: vi.fn().mockResolvedValue({ notifyEmail: null }),
  getProjectPaymentsState: vi.fn().mockResolvedValue({ paymentsConfigured: false }),
  updateProjectStripeKey: vi.fn(),
  updateProjectNotifyEmail: vi.fn(),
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
    expect(screen.getByLabelText("Business name")).toHaveValue("Northside Bike Works");
    expect(screen.getByLabelText("Industry")).toHaveValue("Bicycle repair");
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
});
