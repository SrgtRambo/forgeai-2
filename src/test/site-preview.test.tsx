import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SitePreview } from "@/components/site-preview";
import { cleanPlan } from "@/lib/site-plan";
import { emptyRequest } from "@/lib/website-request";

function planForDemoMode(demoMode: boolean) {
  const request = { ...emptyRequest(), name: "Northside Bike Works", demoMode };
  return cleanPlan({
    businessName: request.name,
    demoMode,
    request,
    pages: [
      {
        key: "home",
        label: "Home",
        sections: [
          {
            type: "hero",
            title: "Sample repairs",
            body: "Illustrative demo copy.",
            items: [],
            cta: null,
          },
        ],
      },
    ],
  })!;
}

describe("SitePreview demo disclosure", () => {
  it("shows a clear fictional-content notice in demo mode", () => {
    render(<SitePreview plan={planForDemoMode(true)} />);

    expect(screen.getByRole("note")).toHaveTextContent(
      "Demo preview — fictional illustrative content, not a real business offer.",
    );
  });

  it("does not show the demo notice for ordinary drafts", () => {
    render(<SitePreview plan={planForDemoMode(false)} />);

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});
