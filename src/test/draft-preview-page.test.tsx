import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DraftPreviewPage } from "@/components/studio/draft-preview-page";
import { savePreviewDraft } from "@/lib/preview-draft";
import { cleanPlan } from "@/lib/site-plan";
import { emptyRequest } from "@/lib/website-request";

// The page links back to /studio; stub the router Link so the test
// exercises the page, not the router.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...props}>{children}</a>
  ),
}));

function demoPlan() {
  const request = { ...emptyRequest(), name: "Northside Bike Works" };
  return cleanPlan({
    businessName: request.name,
    request,
    pages: [{
      key: "home",
      label: "Home",
      sections: [{ type: "hero", title: "Repairs", body: "We fix bikes.", items: [], cta: null }],
    }],
  })!;
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe("DraftPreviewPage", () => {
  it("shows the stored draft with the width switcher", () => {
    savePreviewDraft(demoPlan());
    render(<DraftPreviewPage />);

    expect(screen.getByRole("heading", { name: "Northside Bike Works" })).toBeInTheDocument();
    expect(screen.getByText("Preview · not published")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Desktop width" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Tablet width, 768 pixels" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Phone width, 390 pixels" })).toBeInTheDocument();
    expect(screen.getByText("Repairs")).toBeInTheDocument();
  });

  it("falls back gracefully when there is no draft", () => {
    render(<DraftPreviewPage />);

    expect(screen.getByRole("heading", { name: "No preview to show" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Studio" })).toHaveAttribute("href", "/studio");
  });
});
