import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SitePreview, previewLook } from "@/components/site-preview";
import { cleanPlan } from "@/lib/site-plan";
import { emptyRequest } from "@/lib/website-request";

const heroPhoto = {
  kind: "photo" as const, source: "openverse" as const,
  url: "https://x.test/hero.jpg", thumbUrl: "https://x.test/hero-thumb.jpg",
  alt: "A bicycle repair photo", title: "Bicycle repair shop",
  creator: "Bike Lens", creatorUrl: null, license: "by", licenseVersion: "2.0",
  licenseUrl: "https://creativecommons.org/licenses/by/2.0/", sourceUrl: "https://example.com/photo",
};

function planWithBoldHero(industry: string, withPhoto: boolean) {
  const request = { ...emptyRequest(), name: "Northside Bike Works", industry, style: "bold", accent: "teal" };
  return cleanPlan({
    businessName: request.name,
    style: "bold",
    accent: "teal",
    request,
    pages: [
      {
        key: "home",
        label: "Home",
        sections: [
          {
            type: "hero",
            title: "Back on the road today",
            body: "Same-day repairs.",
            items: [],
            cta: null,
            image: withPhoto ? heroPhoto : null,
          },
        ],
      },
    ],
  })!;
}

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

describe("SitePreview hero", () => {
  it("renders the hero photo when the plan has one", () => {
    render(<SitePreview plan={planWithBoldHero("Bicycle repair", true)} />);

    const img = screen.getByAltText("A bicycle repair photo");
    expect(img).toBeInTheDocument();
    expect(img.getAttribute("src")).toBe("https://x.test/hero.jpg");
  });

  it("shows no hero photo when the plan has none", () => {
    render(<SitePreview plan={planWithBoldHero("Bicycle repair", false)} />);

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("keeps a bold hero light for a local-service business", () => {
    expect(previewLook(planWithBoldHero("Bicycle repair", false)).heroDark).toBe(false);
  });

  it("keeps a bold hero dark for a fitness business", () => {
    expect(previewLook(planWithBoldHero("CrossFit gym", false)).heroDark).toBe(true);
  });
});

describe("SitePreview FAQ accordion", () => {
  it("opens an answer when its question is tapped and closes it on a second tap", () => {
    // 2026-12-01: the preview rendered every FAQ answer at once with
    // nothing to tap, so the draft review never showed the accordion.
    // The built site's accordion already worked — this is the preview
    // catching up with it.
    const request = { ...emptyRequest(), name: "Northside Bike Works" };
    const plan = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [
          { type: "hero", title: "Back on the road today", body: "Same-day repairs.", items: [], cta: null },
          {
            type: "faq", title: "Good to know", body: "", cta: null,
            items: [
              { title: "Do I need to book?", text: "No — walk-ins are welcome.", price: null, imageQuery: null },
              { title: "How long does a tune-up take?", text: "Most tune-ups are done the same day.", price: null, imageQuery: null },
            ],
          },
        ],
      }],
    })!;
    render(<SitePreview plan={plan} />);
    expect(screen.queryByText("No — walk-ins are welcome.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Do I need to book\?/ }));
    expect(screen.getByText("No — walk-ins are welcome.")).toBeInTheDocument();
    expect(screen.queryByText("Most tune-ups are done the same day.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Do I need to book\?/ }));
    expect(screen.queryByText("No — walk-ins are welcome.")).not.toBeInTheDocument();
  });
});

describe("SitePreview photo interlude", () => {
  it("shows the full-bleed photo with a review mid-way down the home page", () => {
    // 2026-12-01: the converter inserts a photo interlude into the
    // built home page; the preview shows the same moment so the draft
    // review and the built site agree.
    const request = { ...emptyRequest(), name: "Northside Bike Works" };
    const plan = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [
          { type: "hero", title: "Back on the road today", body: "Same-day repairs.", items: [], cta: null, image: heroPhoto },
          { type: "services", title: "What we fix", body: "", cta: null, items: [{ title: "Tune-ups", text: "Full tune-up.", price: null, imageQuery: null }] },
          {
            type: "gallery", title: "Our workshop", body: "", cta: null,
            items: [{ title: "Repair stand", text: "Bikes on stands.", price: null, imageQuery: null, image: heroPhoto }],
          },
          {
            type: "testimonials", title: "What riders say", body: "", cta: null,
            items: [{ title: "Priya K.", text: "They fixed my commuter in an afternoon.", price: null, imageQuery: null }],
          },
        ],
      }],
    })!;
    render(<SitePreview plan={plan} />);
    const interlude = screen.getByLabelText("Customer review");
    // The quote also appears in the testimonials section itself, so
    // scope every assertion to the interlude block.
    const blockquote = interlude.querySelector("blockquote");
    expect(blockquote?.textContent).toContain("They fixed my commuter in an afternoon.");
    const img = interlude.querySelector("img");
    expect(img).toHaveAttribute("src", "https://x.test/hero-thumb.jpg");
    expect(interlude.textContent).toContain("— Priya K.");
  });
});

describe("SitePreview gallery photos", () => {
  const artItem = (title: string) => ({
    title, text: "", price: null, imageQuery: null,
    image: { kind: "art" as const, motif: "grid" as const, seed: 3 },
  });
  function planWithGallery(items: Array<Record<string, unknown>>) {
    const request = { ...emptyRequest(), name: "Northside Bike Works" };
    return cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [
          { type: "hero", title: "Back on the road today", body: "Same-day repairs.", items: [], cta: null, image: heroPhoto },
          { type: "gallery", title: "Our workshop", body: "", cta: null, items },
        ],
      }],
    })!;
  }

  it("shows only real photos in a gallery — a photo-less item renders no tile", () => {
    // Live 2026-12-02: "some places dont have pics" — a gallery item
    // that never got a photo rendered as an abstract SVG tile, while
    // the built site dropped the same item. The preview now drops it
    // too, so preview and built site agree.
    const plan = planWithGallery([
      { title: "Repair stand", text: "Bikes on stands.", price: null, imageQuery: null, image: heroPhoto },
      artItem("Tool wall"),
    ]);
    const { container } = render(<SitePreview plan={plan} />);
    expect(screen.getByText("Repair stand")).toBeInTheDocument();
    expect(screen.queryByText("Tool wall")).not.toBeInTheDocument();
    expect(container.querySelector('[data-visual="art"]')).toBeNull();
    expect(container.querySelectorAll('img[src=""]')).toHaveLength(0);
  });

  it("renders no gallery section when no item has a real photo", () => {
    const plan = planWithGallery([artItem("Repair stand"), artItem("Tool wall")]);
    render(<SitePreview plan={plan} />);
    expect(screen.queryByText("Our workshop")).not.toBeInTheDocument();
    expect(screen.queryByText("Repair stand")).not.toBeInTheDocument();
  });
});
