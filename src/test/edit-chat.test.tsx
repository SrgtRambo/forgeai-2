// Tests for the Studio edit chat panel (src/components/studio/edit-chat.tsx):
// send → editDraft → the new plan goes to the parent, the change list is
// shown, and failures are shown as chat messages. No network: editDraft is mocked.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EditChat, EDIT_TIMEOUT_MS } from "@/components/studio/edit-chat";
import { editDraft, type EditDraftResult } from "@/lib/api";
import { northsidePlan } from "./northside-plan-fixture";

vi.mock("@/lib/api", () => ({ editDraft: vi.fn() }));
const mockedEditDraft = vi.mocked(editDraft);

const editedPlan = (() => {
  const p = northsidePlan();
  p.pages[0]!.sections[0]!.title = "Fixed today, riding tomorrow";
  return p;
})();
const okResult = (over: Partial<EditDraftResult> = {}): EditDraftResult => ({
  plan: editedPlan,
  changed: ["Updated the hero section on Home"],
  fixes: [],
  score: { score: 98, checks: [] },
  provider: "openrouter",
  model: "deepseek/deepseek-v3.2",
  ...over,
});

function renderChat(props: { projectId?: string | null; disabled?: boolean } = {}) {
  const onEditApplied = vi.fn();
  const view = render(
    <EditChat projectId={props.projectId === undefined ? "p1" : props.projectId} disabled={props.disabled ?? false} onEditApplied={onEditApplied} />,
  );
  return { ...view, onEditApplied };
}

async function send(text: string) {
  fireEvent.change(screen.getByLabelText("Ask for an edit"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send edit request" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockedEditDraft.mockResolvedValue(okResult());
});

describe("EditChat", () => {
  it("sends a request and applies the returned plan, showing what changed", async () => {
    const { onEditApplied } = renderChat();
    await send("Shorten the hero headline.");

    await waitFor(() => expect(mockedEditDraft).toHaveBeenCalledWith(
      "p1", "Shorten the hero headline.", [],
      expect.objectContaining({ signal: expect.any(AbortSignal), onProgress: expect.any(Function) }),
    ));
    expect(onEditApplied).toHaveBeenCalledWith(editedPlan);
    expect(screen.getByText("Shorten the hero headline.")).toBeInTheDocument();
    expect(screen.getByText("Updated the hero section on Home")).toBeInTheDocument();
    // R2: the gate score is shown on every applied edit, not just in a warning.
    expect(screen.getByText("Draft quality 98/100.")).toBeInTheDocument();
    expect(screen.getByLabelText("Ask for an edit")).toHaveValue("");
  });

  it("sends earlier turns as history so follow-ups make sense", async () => {
    renderChat();
    await send("Shorten the hero headline.");
    await waitFor(() => expect(mockedEditDraft).toHaveBeenCalledTimes(1));
    await send("Shorter still.");

    await waitFor(() => expect(mockedEditDraft).toHaveBeenCalledTimes(2));
    expect(mockedEditDraft).toHaveBeenNthCalledWith(2, "p1", "Shorter still.", [
      { role: "user", content: "Shorten the hero headline." },
      { role: "assistant", content: "Updated the hero section on Home" },
    ], expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("shows the score warning when the changed draft scores below the usual bar", async () => {
    mockedEditDraft.mockResolvedValue(okResult({
      score: { score: 84, checks: [] },
      scoreWarning: "The changed draft scores 84 out of 100 — below the usual 90. Save it only if the change looks right in the preview.",
    }));
    renderChat();
    await send("Shorten the hero headline.");

    await waitFor(() => expect(screen.getByText(/scores 84 out of 100/)).toBeInTheDocument());
  });

  it("shows a failed edit as a chat message and applies nothing", async () => {
    mockedEditDraft.mockRejectedValue(new Error("That edit could not be applied. Try rewording it."));
    const { onEditApplied } = renderChat();
    await send("Make the hero purple.");

    await waitFor(() => expect(screen.getByText("That edit could not be applied. Try rewording it.")).toBeInTheDocument());
    expect(onEditApplied).not.toHaveBeenCalled();
  });

  it("disables the input and send button while an edit is in flight", async () => {
    let resolve!: (v: EditDraftResult) => void;
    mockedEditDraft.mockReturnValue(new Promise<EditDraftResult>((r) => { resolve = r; }));
    renderChat();
    fireEvent.change(screen.getByLabelText("Ask for an edit"), { target: { value: "Shorten the hero." } });
    fireEvent.click(screen.getByRole("button", { name: "Send edit request" }));

    expect(screen.getByLabelText("Ask for an edit")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send edit request" })).toBeDisabled();
    expect(screen.getByText("Editing the draft…")).toBeInTheDocument();
    resolve(okResult());
    await waitFor(() => expect(screen.getByLabelText("Ask for an edit")).not.toBeDisabled());
  });

  it("is disabled while a generation is running", () => {
    renderChat({ disabled: true });
    expect(screen.getByLabelText("Ask for an edit")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send edit request" })).toBeDisabled();
  });

  it("asks for a saved draft first when the project is not saved yet", async () => {
    renderChat({ projectId: null });
    expect(screen.getByText(/Save the draft first/)).toBeInTheDocument();
    expect(screen.getByLabelText("Ask for an edit")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Ask for an edit"), { target: { value: "Shorten the hero." } });
    expect(mockedEditDraft).not.toHaveBeenCalled();
  });

  it("does not send an empty request", async () => {
    renderChat();
    fireEvent.change(screen.getByLabelText("Ask for an edit"), { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Send edit request" })).toBeDisabled();
    expect(mockedEditDraft).not.toHaveBeenCalled();
  });

  it("keeps the conversation with the project, so a reload reopens the same chat", async () => {
    // 2026-12-01: history used to live only in component state, so a
    // reload started a blank chat and follow-ups lost their context.
    const first = renderChat();
    await send("Shorten the hero headline.");
    await waitFor(() => expect(mockedEditDraft).toHaveBeenCalledTimes(1));
    // Wait for the reply to land before reading storage: the persist
    // effect runs after the assistant message renders.
    await waitFor(() => expect(screen.getByText("Updated the hero section on Home")).toBeInTheDocument());

    const stored = JSON.parse(localStorage.getItem("forge-edit-chat:p1") ?? "[]") as Array<{ role: string; content: string }>;
    expect(stored.map((m) => m.content)).toEqual(["Shorten the hero headline.", "Updated the hero section on Home"]);

    // A fresh mount for the same project restores the turns and sends
    // them as history on the next edit.
    first.unmount();
    renderChat();
    expect(screen.getByText("Shorten the hero headline.")).toBeInTheDocument();
    expect(screen.getByText("Updated the hero section on Home")).toBeInTheDocument();
    await send("Shorter still.");
    await waitFor(() => expect(mockedEditDraft).toHaveBeenCalledTimes(2));
    expect(mockedEditDraft).toHaveBeenNthCalledWith(2, "p1", "Shorter still.", [
      { role: "user", content: "Shorten the hero headline." },
      { role: "assistant", content: "Updated the hero section on Home" },
    ], expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("starts a fresh chat for a different project", () => {
    localStorage.setItem("forge-edit-chat:p1", JSON.stringify([{ role: "user", content: "Shorten the hero headline." }]));
    renderChat({ projectId: "p2" });
    expect(screen.queryByText("Shorten the hero headline.")).not.toBeInTheDocument();
  });

  // R7: the edit used to be a bare spinner with no sign it was alive.
  it("shows live progress while an edit is in flight", async () => {
    let resolve!: (v: EditDraftResult) => void;
    mockedEditDraft.mockImplementation((_p, _m, _h, opts) => {
      opts?.onProgress?.({ stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" });
      return new Promise<EditDraftResult>((r) => { resolve = r; });
    });
    renderChat();
    await send("Shorten the hero headline.");

    await waitFor(() => expect(screen.getByText("Trying OpenRouter…")).toBeInTheDocument());
    resolve(okResult());
    await waitFor(() => expect(screen.getByText("Updated the hero section on Home")).toBeInTheDocument());
  });

  it("shows provider diagnostics under a failed edit", async () => {
    const err = new Error("That edit could not be applied. Try rewording it.") as Error & { diagnostics?: string };
    err.diagnostics = "openrouter: http 503; groq: draft failed checks: hero is empty";
    mockedEditDraft.mockRejectedValue(err);
    renderChat();
    await send("Make the hero purple.");

    await waitFor(() => expect(screen.getByText("That edit could not be applied. Try rewording it.")).toBeInTheDocument());
    expect(screen.getByText("openrouter: http 503; groq: draft failed checks: hero is empty")).toBeInTheDocument();
  });

  it("shows a plain timeout message when an edit takes too long", async () => {
    vi.useFakeTimers();
    try {
      mockedEditDraft.mockImplementation((_p, _m, _h, opts) => new Promise<EditDraftResult>((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => { reject(opts.signal!.reason as Error); }, { once: true });
      }));
      renderChat();
      await send("Make the hero purple.");
      await act(async () => { await vi.advanceTimersByTimeAsync(EDIT_TIMEOUT_MS); });

      expect(screen.getByText("That edit timed out after 6 minutes. Please try again.")).toBeInTheDocument();
      expect(screen.getByText("The request timed out before the server reported why — no provider diagnostics were returned.")).toBeInTheDocument();
      expect(screen.getByLabelText("Ask for an edit")).not.toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets the user stop a running edit", async () => {
    mockedEditDraft.mockImplementation((_p, _m, _h, opts) => new Promise<EditDraftResult>((_resolve, reject) => {
      opts?.signal?.addEventListener("abort", () => { reject(opts.signal!.reason as Error); }, { once: true });
    }));
    renderChat();
    await send("Make the hero purple.");

    await waitFor(() => expect(screen.getByRole("button", { name: "Stop edit" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Stop edit" }));
    await waitFor(() => expect(screen.getByText("Edit cancelled.")).toBeInTheDocument());
    expect(screen.getByLabelText("Ask for an edit")).not.toBeDisabled();
  });
});
