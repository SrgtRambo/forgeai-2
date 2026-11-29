import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

function planWithBooking() {
  const request = { ...emptyRequest(), name: "Ride Co", goal: "bookings" };
  return cleanPlan({
    businessName: request.name,
    request,
    design: { primaryAction: "book" },
    pages: [
      {
        key: "home",
        label: "Home",
        sections: [
          { type: "hero", title: "Ride with us", body: "Bikes for hire.", items: [], cta: "Book a ride" },
          { type: "services", title: "What we do", body: "Repairs and hire.", items: [], cta: null },
          { type: "contact", title: "Contact", body: "Say hi.", items: [], cta: null },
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

describe("SitePreview CTAs", () => {
  beforeEach(() => {
    // jsdom has no scrollIntoView at all, so define it rather than spying.
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the hero CTA as a button that scrolls to the contact form", () => {
    render(<SitePreview plan={planWithBooking()} />);

    const button = screen.getByRole("button", { name: "Book a ride" });
    fireEvent.click(button);

    expect(document.getElementById("sec-contact")).not.toBeNull();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("renders a secondary CTA when a services section exists", () => {
    render(<SitePreview plan={planWithBooking()} />);

    expect(screen.getByRole("button", { name: "See services" })).toBeInTheDocument();
  });

  it("renders no CTA buttons when no target section exists", () => {
    render(<SitePreview plan={planForDemoMode(false)} />);

    expect(screen.queryByRole("button", { name: /Book now|Get in touch/ })).not.toBeInTheDocument();
  });
});
