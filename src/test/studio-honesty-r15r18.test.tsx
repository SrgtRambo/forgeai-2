// Tests for the R15–R18 Studio honesty batch:
//  R15 — the connections panel tells the truth (Slack webhook vs
//        Foundable connection, Google partial state, planned banner)
//  R16 — every Studio button has a shadow and shrinks when pressed
//  R17 — plain language in the workflow UI, no developer jargon
//  R18 — the Product Builder shows readable details, never raw JSON
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { backend } from "@/lib/backend";
import { getSlackWebhookState } from "@/lib/api";
import { buttonVariants } from "@/components/ui/button";
import { LandingNav } from "@/components/landing/landing-nav";
import { ProductBuilder } from "@/components/studio/product-builder";
import { humanizeKey, readable } from "@/lib/readable";
import { triggerRunnability } from "@/lib/workflow-runner/runner";
import type { ProductPlan } from "@/lib/api";

vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: vi.fn() } },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, saveProductProject: vi.fn() };
});

describe("R16 — the shadow + shrink rule", () => {
  it("every Button variant rests on a shadow and shrinks when pressed", () => {
    for (const variant of ["default", "destructive", "outline", "secondary", "ghost", "link", "forge"] as const) {
      const classes = buttonVariants({ variant });
      expect(classes).toContain("active:scale-[0.97]");
      expect(classes).toMatch(/shadow(-sm|-md|-glow)?\b/);
    }
    // Ghost and link used to have no shadow at all.
    expect(buttonVariants({ variant: "ghost" })).toContain("shadow-sm");
    expect(buttonVariants({ variant: "link" })).toContain("shadow-sm");
  });

  it("the landing nav's Get Started links and menu button shrink on press", () => {
    render(<LandingNav />);
    for (const link of screen.getAllByRole("link", { name: "Get Started" })) {
      expect(link.className).toContain("active:scale-[0.97]");
      expect(link.className).toContain("shadow-sm");
    }
    expect(screen.getByRole("button", { name: "Open menu" }).className).toContain("active:scale-[0.97]");
  });
});

describe("R15 — getSlackWebhookState tells a webhook apart from a Foundable connection", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(backend.auth.getSession).mockResolvedValue({
      data: { session: { access_token: "tok" } },
    } as never);
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ connectors: [] }),
    }));
    vi.stubGlobal("fetch", fetchMock);
  });

  async function stateFor(entry: Record<string, unknown>) {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ connectors: [entry] }),
    }));
    return getSlackWebhookState();
  }

  it("a Foundable-only connection is NOT a saved webhook", async () => {
    const state = await stateFor({
      id: "slack",
      lifecycle: "available",
      connected: true,
      webhookSaved: false,
      account: "Acme · jones",
      message: "Slack connected (Acme · jones).",
    });
    expect(state).toEqual({ configured: false, verified: false, available: true, message: "Slack connected (Acme · jones)." });
  });

  it("a saved-but-unverified webhook is configured, not verified", async () => {
    const state = await stateFor({
      id: "slack",
      lifecycle: "available",
      connected: false,
      webhookSaved: true,
      message: "Slack webhook saved but not verified yet — send a test message to verify it.",
    });
    expect(state.configured).toBe(true);
    expect(state.verified).toBe(false);
  });

  it("a verified webhook is configured and verified", async () => {
    const state = await stateFor({
      id: "slack",
      lifecycle: "available",
      connected: true,
      webhookSaved: true,
      account: "Incoming webhook",
      message: "Slack connected via incoming webhook (verified by a real post).",
    });
    expect(state.configured).toBe(true);
    expect(state.verified).toBe(true);
  });

  it("does not guess from the message wording when the server sends no webhookSaved field (R39)", async () => {
    // R39: "configured" comes from the webhookSaved fact, never from
    // matching the wording of a status message — a status entry that
    // says "via incoming webhook" but carries no webhookSaved field
    // is not configured, and is not verified either.
    const viaWebhook = await stateFor({
      id: "slack",
      lifecycle: "available",
      connected: true,
      message: "Slack connected via incoming webhook (verified by a real post).",
    });
    expect(viaWebhook.configured).toBe(false);
    expect(viaWebhook.verified).toBe(false);
    const viaFoundable = await stateFor({
      id: "slack",
      lifecycle: "available",
      connected: true,
      message: "Slack connected (Acme · jones).",
    });
    expect(viaFoundable.configured).toBe(false);
    expect(viaFoundable.verified).toBe(false);
  });
});

describe("R17 — trigger reasons are plain language", () => {
  it("no trigger reason names a secret, an endpoint, or a header", () => {
    for (const kind of ["form", "manual", "webhook", "schedule", "email", "record"] as const) {
      for (const cronConfigured of [false, true]) {
        const { reason } = triggerRunnability(kind, { cronConfigured });
        expect(reason).not.toMatch(/CRON_SECRET|POST \/api|x-workflow-token|cron-job\.org|Foundable Secrets|Workers cron/);
      }
    }
  });

  it("schedule says a timer must be set up first; manual says run it from Studio", () => {
    expect(triggerRunnability("schedule", { cronConfigured: false }).reason).toMatch(/timer set up first/);
    expect(triggerRunnability("schedule", { cronConfigured: true }).reason).toMatch(/timer is set up/);
    expect(triggerRunnability("manual", { cronConfigured: false }).reason).toBe("Run it from Studio whenever you want.");
  });
});

describe("R18 — readable details, never raw JSON", () => {
  it("humanizes machine keys", () => {
    expect(humanizeKey("dueDate")).toBe("Due date");
    expect(humanizeKey("totalCost")).toBe("Total cost");
    expect(humanizeKey("monthly_revenue")).toBe("Monthly revenue");
    expect(humanizeKey("name")).toBe("Name");
    expect(readable({ dueDate: "2026-01-15", totalCost: 42 })).toContain("Due date: 2026-01-15");
    expect(readable({ dueDate: "2026-01-15" })).not.toContain("dueDate");
  });

  const PLAN: ProductPlan = {
    kind: "product",
    productKind: "social",
    request: {
      name: "Summit Plumbing",
      description: "A plumbing business that needs job tracking and invoicing for its field team.",
      audience: "Owner",
      goals: "",
      constraints: "",
    },
    product: {
      title: "Summit Plumbing",
      summary: "Job tracking for a plumbing business.",
      entities: [{ name: "Jobs", dueDate: "2026-01-15", totalCost: 420 }],
      features: ["Track jobs", "Send invoices"],
    },
  };

  it("the Details tab renders readable sections, never a JSON dump", async () => {
    render(<ProductBuilder kind="social" onBack={() => {}} initialPlan={PLAN} />);
    expect(screen.queryByText("Full structure")).not.toBeInTheDocument();
    const details = screen.getByRole("button", { name: /Details/ });
    fireEvent.click(details);
    expect(screen.getByText("Entities")).toBeInTheDocument();
    expect(screen.getByText("Features")).toBeInTheDocument();
    expect(screen.getByText("Due date:")).toBeInTheDocument();
    expect(screen.getByText("2026-01-15")).toBeInTheDocument();
    expect(screen.queryByText(/"title": "Summit Plumbing"/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('"totalCost": 420');
  });

  it("the empty state says nothing is generated yet", () => {
    render(<ProductBuilder kind="social" onBack={() => {}} />);
    expect(screen.getByText("Nothing generated yet")).toBeInTheDocument();
    expect(screen.queryByText("Your workspace is ready")).not.toBeInTheDocument();
  });
});
