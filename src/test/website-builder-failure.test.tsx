import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WebsiteBuilder } from "@/components/studio/website-builder";
import { backend } from "@/lib/backend";
import { emptyRequest } from "@/lib/website-request";

vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: vi.fn() } },
}));

vi.mock("@/components/site-preview", () => ({ SitePreview: () => null }));
vi.mock("@/components/studio/profile-prefill", () => ({
  ProfilePrefill: () => null,
  prefillWebsite: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  saveProject: vi.fn(),
  updateProjectDraft: vi.fn(),
  getCalendarConnectionState: vi.fn().mockResolvedValue({ connected: false, account: null, connectedAt: null, watchingCalendar: false }),
  getGmailConnectionState: vi.fn().mockResolvedValue({ connected: false, account: null, connectedAt: null }),
  connectCalendar: vi.fn(),
  disconnectCalendar: vi.fn(),
  setCalendarWatching: vi.fn(),
  connectGmail: vi.fn(),
  disconnectGmail: vi.fn(),
}));

const request = {
  ...emptyRequest(),
  name: "Northside Bike Works",
  description: "Same-day bicycle repairs for local commuters.",
  pages: ["services"],
};

function renderBuilder() {
  return render(
    <WebsiteBuilder
      request={request}
      setRequest={vi.fn()}
      plan={null}
      setPlan={vi.fn()}
      savedId={null}
      onSaved={vi.fn()}
      onBack={vi.fn()}
      onDetachSaved={vi.fn()}
      initialStep={3}
    />,
  );
}

beforeEach(() => {
  vi.mocked(backend.auth.getSession).mockResolvedValue({
    data: { session: { access_token: "test-session" } },
    error: null,
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("WebsiteBuilder generation failures", () => {
  it("stops the active stage after both providers fail", async () => {
    const events = [
      { stage: "provider", provider: "openrouter", model: "openai/gpt-4o-mini" },
      { stage: "drafting", attempt: 1 },
      { stage: "fallback", provider: "groq" },
      { stage: "provider", provider: "groq", model: "openai/gpt-oss-20b" },
      { stage: "drafting", attempt: 2 },
      { done: true, status: 503, body: { error: "Neither provider produced a usable draft." } },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(`${events.map((event) => JSON.stringify(event)).join("\n")}\n`, {
          headers: { "content-type": "application/x-ndjson" },
        }),
      ),
    );
    const { container } = renderBuilder();

    fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Neither provider produced a usable draft.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    expect(container.querySelector(".animate-spin")).toBeNull();
  });

  it("says so explicitly when a 503 carries no diagnostics, instead of showing nothing", async () => {
    const events = [
      { stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" },
      { stage: "drafting", attempt: 1, retry: false },
      { done: true, status: 503, body: { error: "No provider produced a usable draft. Please try again shortly." } },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(`${events.map((event) => JSON.stringify(event)).join("\n")}\n`, {
          headers: { "content-type": "application/x-ndjson" },
        }),
      ),
    );
    renderBuilder();

    fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No provider produced a usable draft. Please try again shortly.");
    expect(alert).toHaveTextContent("The server reported no per-provider details for this failure.");
  });

  it("says so explicitly when a 503 carries an empty diagnostics string", async () => {
    const events = [
      { done: true, status: 503, body: { error: "No provider produced a usable draft. Please try again shortly.", diagnostics: "  " } },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(`${events.map((event) => JSON.stringify(event)).join("\n")}\n`, {
          headers: { "content-type": "application/x-ndjson" },
        }),
      ),
    );
    renderBuilder();

    fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The server reported no per-provider details for this failure.");
  });

  it("says so explicitly when the stream ends before the server reports why", async () => {
    const events = [
      { stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" },
      { stage: "drafting", attempt: 1, retry: false },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(`${events.map((event) => JSON.stringify(event)).join("\n")}\n`, {
          headers: { "content-type": "application/x-ndjson" },
        }),
      ),
    );
    renderBuilder();

    fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The connection closed before the draft arrived. Please try again.");
    expect(alert).toHaveTextContent("The connection closed before the server reported why");
  });

  it("skips an unreadable progress line instead of failing on it", async () => {
    const diagnostics = "openrouter: http 503; groq: http 503; openai: http 503";
    const body = [
      JSON.stringify({ stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" }),
      "this is not json",
      JSON.stringify({ done: true, status: 503, body: { error: "No provider produced a usable draft. Please try again shortly.", diagnostics } }),
    ].join("\n") + "\n";
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response(body, { headers: { "content-type": "application/x-ndjson" } })),
      );
      renderBuilder();

      fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("No provider produced a usable draft. Please try again shortly.");
      expect(alert).toHaveTextContent(diagnostics);
      expect(alert).not.toHaveTextContent("SyntaxError");
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("says so explicitly when the request never reaches the server", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    renderBuilder();

    fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Failed to fetch");
    expect(alert).toHaveTextContent("The request never reached the server, so no provider was tried.");
  });

  it("shows no diagnostics note when the failure is just the sign-in", async () => {
    vi.mocked(backend.auth.getSession).mockResolvedValue({ data: { session: null }, error: null } as never);
    renderBuilder();

    fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Please sign in again to generate a draft.");
    expect(alert).not.toHaveTextContent("Why it failed");
  });

  it("shows the server diagnostics under the error and logs them, and never calls a fallback's first attempt a correction", async () => {
    const diagnostics = "openrouter: http 503; groq: draft failed checks: Missing requested pages: contact.; openai: draft failed checks: Missing requested pages: contact.";
    const events = [
      { stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" },
      { stage: "drafting", attempt: 1, retry: false },
      { stage: "fallback", provider: "groq" },
      { stage: "provider", provider: "groq", model: "openai/gpt-oss-120b" },
      { stage: "drafting", attempt: 2, retry: false },
      { done: true, status: 503, body: { error: "No provider produced a usable draft. Please try again shortly.", diagnostics } },
    ];
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(`${events.map((event) => JSON.stringify(event)).join("\n")}\n`, {
            headers: { "content-type": "application/x-ndjson" },
          }),
        ),
      );
      renderBuilder();

      fireEvent.click(screen.getByRole("button", { name: "Generate website" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("No provider produced a usable draft. Please try again shortly.");
      expect(alert).toHaveTextContent(diagnostics);
      // Both first attempts are labelled as planning, not corrections.
      expect(screen.getAllByText("Planning pages and writing copy")).toHaveLength(2);
      expect(screen.queryByText(/corrected draft/)).not.toBeInTheDocument();
      expect(errorSpy).toHaveBeenCalledWith("[ForgeAI] Generation failed:", diagnostics);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("ends loading with a clear error if the request never responds", async () => {
    vi.useFakeTimers();
    const signalRef: { current: AbortSignal | null } = { current: null };
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signalRef.current = init?.signal ?? null;
      return new Promise<Response>((_resolve, reject) => {
        signalRef.current?.addEventListener("abort", () => reject(signalRef.current?.reason), { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderBuilder();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Generate website" }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Generation timed out. Please try again.");
    expect(screen.getByRole("alert")).toHaveTextContent("The request timed out before the server reported why");
    expect(signalRef.current?.aborted).toBe(true);
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    expect(container.querySelector(".animate-spin")).toBeNull();
  });
});
