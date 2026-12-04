// Landing honesty (R11/R12): Forge AI is free — no paid plans, no
// paywall, no watermark — and the landing carries no invented
// testimonials. These tests guard both the copy module and what the
// visitor actually sees rendered.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Faq, FinalCta, FreePlan } from "@/components/landing/landing-bottom";
import { Examples, Features } from "@/components/landing/landing-top";
import { LIMITS } from "@/lib/forge-generate.server";
import { FREE_DRAFTS_PER_HOUR } from "@/lib/landing-facts";

// The landing uses TanStack Router Links; stub them to plain anchors so
// the sections render without a router.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children?: React.ReactNode }) => (
    // eslint-disable-next-line jsx-a11y/anchor-has-content
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

const LANDING_FILES = [
  "src/components/landing/landing-bottom.tsx",
  "src/components/landing/landing-top.tsx",
  "src/components/landing/landing-nav.tsx",
  "src/routes/index.tsx",
];

// Paid tiers, the fake free-tier limits, and the invented testimonials.
const BANNED = [
  "$9.99",
  "$19.99",
  "per site",
  "Watermarked",
  "5 analyses per day",
  "Maria Delgado",
  "Tom Becker",
  "Aisha Rahman",
  "doubled the first month",
  "less than a lunch",
  "Recommended",
  "free tier",
  // R28: the plumbing mock carried a fake 5-star quote, and the
  // "View example" buttons led to the Studio, not an example.
  "Fixed our leak in an hour",
  "View example",
];

describe("Landing honesty (R11/R12)", () => {
  it("the free limit matches the limit the server actually enforces", () => {
    expect(FREE_DRAFTS_PER_HOUR).toBe(LIMITS.perUser);
    expect(FREE_DRAFTS_PER_HOUR).toBe(20);
  });

  it("no landing source mentions a paid plan, a watermark, or an invented testimonial", () => {
    for (const file of LANDING_FILES) {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      for (const banned of BANNED) {
        expect(src, `${file} contains "${banned}"`).not.toContain(banned);
      }
    }
  });

  it("the free section states the honest deal and nothing paid", () => {
    render(<FreePlan />);
    expect(screen.getByText("Free — all of it")).toBeInTheDocument();
    expect(screen.getByText("$0")).toBeInTheDocument();
    expect(screen.getByText("20 drafts an hour")).toBeInTheDocument();
    expect(screen.getByText("No watermark, no credit card")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$9\.99|\$19\.99|per site/);
  });

  it("the FAQ answers 'Is Forge AI free?' with the real limit", () => {
    render(<Faq />);
    fireEvent.click(screen.getByText("Is Forge AI free?"));
    expect(screen.getByText(/Everything is free/)).toBeInTheDocument();
    expect(screen.getByText(/20 drafts an hour/)).toBeInTheDocument();
    expect(screen.getByText(/No credit card, no watermark/)).toBeInTheDocument();
  });

  it("the features list states the free deal and the real quality checks", () => {
    render(<Features />);
    expect(screen.getByText("Free — all of it")).toBeInTheDocument();
    expect(screen.getByText(/Up to 20 drafts an hour/)).toBeInTheDocument();
    expect(screen.getByText(/contrast, dead-link, and overflow checks/)).toBeInTheDocument();
    expect(screen.getByText("15 section types")).toBeInTheDocument();
  });

  it("the final CTA promises free, not a free tier", () => {
    render(<FinalCta />);
    expect(screen.getByText(/No credit card required/)).toBeInTheDocument();
    expect(screen.getByText(/Free, up to 20 drafts an hour/)).toBeInTheDocument();
  });

  it("the examples offer to build one like them, not to view a fake example (R28)", () => {
    render(<Examples />);
    expect(screen.getAllByText("Build one like this")).toHaveLength(3);
    expect(screen.queryByText("View example")).toBeNull();
    expect(document.body.textContent).not.toContain("Fixed our leak in an hour");
  });

  it("the landing uses the app font, never Inter (R29)", () => {
    const css = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");
    expect(css).not.toContain("font-inter");
    expect(css).not.toContain('"Inter"');
    expect(css).toMatch(/\.landing \{[\s\S]*?font-family: var\(--font-sans\);/);
    // The font link must not load Inter either: nothing in the app
    // references it anymore, so loading it was dead weight that kept
    // the banned default one request away.
    const root = readFileSync(join(process.cwd(), "src/routes/__root.tsx"), "utf8");
    expect(root).not.toContain("family=Inter");
    expect(root).toContain("family=DM+Sans");
    expect(root).toContain("family=Space+Grotesk");
  });
});
