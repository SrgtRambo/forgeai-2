// The Studio edit chat: the person generating the site asks for a change
// ("shorten the hero headline", "add a pricing section") and the AI edits
// the saved draft as a targeted patch. The new plan goes straight into the
// preview and the Studio saves it to the stored draft immediately, so a
// chat edit is engrained — no separate save step, and nothing is lost if
// the tab closes. Saving clears the approval, so an edited draft needs
// approving again. The conversation itself persists with the project in
// localStorage, so a reload reopens the same chat instead of a blank one.
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Send, Sparkles, Square } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { editDraft, type EditChatMessage } from "@/lib/api";
import type { SitePlan } from "@/lib/site-plan";

const storageKey = (projectId: string) => `forge-edit-chat:${projectId}`;
const MAX_STORED_MESSAGES = 30;
// 6 minutes: above the server's 5-minute edit budget (EDIT_TIME_BUDGET_MS),
// so the server's honest 503 + diagnostics normally arrives first — but
// far below the old silent hang (up to ~16 minutes with no timeout at
// all). The Stop button still lets the user bail out sooner.
export const EDIT_TIMEOUT_MS = 360_000;
// Shown under the error sentence when an edit fails and the server gave
// no per-provider reason. Silence here looks exactly like the diagnostics
// fix never shipped, so say so explicitly instead of showing nothing.
const NO_DIAGNOSTICS_TIMEOUT = "The request timed out before the server reported why — no provider diagnostics were returned.";

const providerLabel = (provider: string) =>
  provider === "regolo" ? "Regolo"
  : provider === "openrouter" ? "OpenRouter"
  : provider === "openai" ? "OpenAI"
  : provider === "groq" ? "Groq"
  : provider;

interface DisplayMessage extends EditChatMessage {
  changed?: string[];
  score?: number;
  scoreWarning?: string;
  error?: string;
  details?: string;
}

export function EditChat(props: {
  projectId: string | null;
  /** True while a generation is running: the draft is changing underneath the chat. */
  disabled: boolean;
  onEditApplied: (plan: SitePlan) => void;
}) {
  const { projectId, disabled } = props;
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  // Live progress line while an edit is in flight ("Trying OpenRouter…",
  // "Still working on the edit…") — the edit used to be a bare spinner
  // with no sign it was alive. Cleared when the edit settles.
  const [progress, setProgress] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // The stored conversation has loaded for this project; the persist
  // effect must not run before that, or it would overwrite the stored
  // turns with the initial empty list.
  const loadedRef = useRef(false);

  // Reopen the stored conversation when the project changes.
  useEffect(() => {
    loadedRef.current = false;
    if (!projectId) {
      setMessages([]);
      loadedRef.current = true;
      return;
    }
    try {
      const raw = localStorage.getItem(storageKey(projectId));
      const stored = raw ? (JSON.parse(raw) as DisplayMessage[]) : [];
      setMessages(Array.isArray(stored) ? stored.slice(-MAX_STORED_MESSAGES) : []);
    } catch {
      setMessages([]);
    }
    loadedRef.current = true;
  }, [projectId]);

  // Keep the stored conversation current as the chat grows.
  useEffect(() => {
    if (!projectId || !loadedRef.current) return;
    try {
      localStorage.setItem(storageKey(projectId), JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
    } catch {
      // Storage full or unavailable — the chat still works in memory.
    }
  }, [messages, projectId]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, sending, progress]);

  const busy = disabled || sending;
  const hint = !projectId
    ? "Save the draft first — edits need a saved project."
    : "Describe a change. It shows in the preview right away and saves to the draft automatically.";

  const send = async () => {
    const text = input.trim();
    if (!text || busy || !projectId) return;
    // Earlier turns only: the current request goes separately, as the edit.
    const history: EditChatMessage[] = messages.map(({ role, content }) => ({ role, content }));
    setMessages((list) => [...list, { role: "user", content: text }]);
    setInput("");
    setSending(true);
    setProgress("Editing the draft…");
    const ctl = new AbortController();
    abortRef.current = ctl;
    const timeout = window.setTimeout(() => {
      if (!ctl.signal.aborted) ctl.abort(new DOMException("Edit timed out.", "TimeoutError"));
    }, EDIT_TIMEOUT_MS);
    try {
      const result = await editDraft(projectId, text, history.slice(-6), {
        signal: ctl.signal,
        onProgress: (e) => {
          if (e.stage === "provider" || e.stage === "fallback") setProgress(`Trying ${providerLabel(e.provider ?? "")}…`);
          else if (e.stage === "drafting" && e.retry) setProgress(`Trying a corrected patch (attempt ${e.attempt ?? 2})…`);
          else if (e.stage === "drafting") setProgress("Writing the patch…");
          else if (e.stage === "progress") setProgress(e.detail ?? "Still working on the edit…");
        },
      });
      props.onEditApplied(result.plan);
      setMessages((list) => [...list, {
        role: "assistant",
        content: result.changed.join(" "),
        changed: result.changed,
        score: result.score.score,
        scoreWarning: result.scoreWarning,
      }]);
    } catch (e) {
      const timedOut = ctl.signal.reason instanceof DOMException && ctl.signal.reason.name === "TimeoutError";
      if (ctl.signal.aborted && !timedOut) {
        setMessages((list) => [...list, { role: "assistant", content: "Edit cancelled." }]);
      } else if (timedOut) {
        const timedOutMessage = "That edit timed out after 6 minutes. Please try again.";
        setMessages((list) => [...list, {
          role: "assistant",
          content: timedOutMessage,
          error: timedOutMessage,
          details: NO_DIAGNOSTICS_TIMEOUT,
        }]);
      } else {
        const message = e instanceof Error ? e.message : "Could not apply that edit.";
        // Diagnostics ride on the error itself (see EditDraftError in
        // api.ts) — read structurally, not by class, so a failure still
        // shows its reasons even if the error crossed a module boundary.
        const diagnostics = (e as { diagnostics?: unknown } | null)?.diagnostics;
        setMessages((list) => [...list, {
          role: "assistant",
          content: message,
          error: message,
          details: typeof diagnostics === "string" && diagnostics ? diagnostics : undefined,
        }]);
      }
    } finally {
      window.clearTimeout(timeout);
      abortRef.current = null;
      setProgress(null);
      setSending(false);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card/70 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Sparkles className="size-4 text-primary" aria-hidden /> Ask Forge AI to change the draft
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{hint}</p>
      {messages.length > 0 && (
        <div ref={listRef} role="log" aria-live="polite" aria-label="Edit chat" className="mt-3 max-h-64 space-y-3 overflow-y-auto pr-1">
          {messages.map((m, i) => (
            <div key={i} className={m.role === "user" ? "text-right" : "text-left"}>
              <div className={`inline-block max-w-full rounded-xl px-3 py-2 text-left text-xs leading-relaxed ${m.role === "user" ? "bg-primary/15 text-foreground" : m.error ? "border border-destructive/40 bg-destructive/10 text-foreground" : "bg-muted/60 text-foreground"}`}>
                {m.changed && m.changed.length > 1 ? (
                  <ul className="space-y-1">
                    {m.changed.map((c) => (
                      <li key={c} className="flex gap-1.5">
                        <Check className="mt-0.5 size-3 shrink-0 text-success" aria-hidden />{c}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{m.content}</p>
                )}
                {m.error && m.details && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">{m.details}</p>
                )}
                {m.scoreWarning && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-amber-700">{m.scoreWarning}</p>
                )}
                {!m.scoreWarning && typeof m.score === "number" && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">Draft quality {m.score}/100.</p>
                )}
              </div>
            </div>
          ))}
          {sending && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden /> {progress ?? "Editing the draft…"}
            </div>
          )}
        </div>
      )}
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label htmlFor="edit-chat-input" className="sr-only">Ask for an edit</label>
        <Input
          id="edit-chat-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Shorten the hero headline…"
          disabled={busy || !projectId}
          maxLength={1000}
          autoComplete="off"
        />
        <Button type="submit" size="sm" variant="forge" disabled={busy || !projectId || !input.trim()} aria-label="Send edit request">
          <Send aria-hidden />
        </Button>
        {sending && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => abortRef.current?.abort()}
            aria-label="Stop edit"
          >
            <Square aria-hidden /> Stop
          </Button>
        )}
      </form>
    </div>
  );
}
