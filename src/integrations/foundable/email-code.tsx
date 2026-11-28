// Foundable SDK: email-code form
// Foundable writes this file and replaces it whole, so never edit it. The visitor leaves for their mail and a phone may
// reload the page: useEmailCodeStep keeps the code step in this tab meanwhile, by its address and when it was asked, never a
// code. A page reads it as it loads, within the code's own hour.
import * as React from "react";

const slot = "foundable_email_code";
/** How long after its ask a loading page still reads a kept step: the emailed code's own hour, which its email states. */
const stepMs = 3_600_000;
let kept: { email: string; at: number } | null | undefined;
const listeners = new Set<() => void>();
/** The step this page holds: read from the tab once, as the page loads, and only within its hour. A step a page shows stays
 * its own until the page goes, so a new code asked from a page left open still has a step to keep. */
function keptAddress(): string | null {
  if (kept === undefined) {
    kept = null;
    try {
      const value = JSON.parse(sessionStorage.getItem(slot) ?? "null") as { email?: unknown; at?: unknown } | null;
      const now = Date.now();
      if (typeof value?.email === "string" && value.email && typeof value.at === "number" && now >= value.at && now - value.at < stepMs)
        kept = { email: value.email, at: value.at };
      else if (value !== null) sessionStorage.removeItem(slot);
    } catch { /* Nothing readable was kept. */ }
  }
  return kept ? kept.email : null;
}
function keep(email: string | null): void {
  kept = typeof email === "string" && email ? { email, at: Date.now() } : null;
  try {
    if (kept) sessionStorage.setItem(slot, JSON.stringify(kept));
    else sessionStorage.removeItem(slot);
  } catch { /* The step stays on this page alone. */ }
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

type SignInEvents = { auth: { onAuthStateChange(callback: (event: string, session: unknown) => void): { data: { subscription: { unsubscribe(): void } } } } };
export type EmailCodeStep = { email: string | null; asked(email: string): void; changeAddress(): void };

/**
 * Show the code step while `email` (null in the server's render) holds the address a code was asked for, and verify the code
 * for it: `const { email, asked } = useEmailCodeStep(backend)`. TypeScript takes `email` for a string only in an arrow written
 * below the page's `if (!email)` check; a handler above that check, or a function declaration, checks it again before using
 * it. Call asked(address) once a code is asked (invite-only: after every ask); changeAddress() ends the step, as signing in
 * or out does, and a load past the code's hour. It is the step of a visitor not signed in: any session ends it. `backend` is
 * the website's client from src/lib/backend.ts.
 */
export function useEmailCodeStep(backend: SignInEvents): EmailCodeStep {
  const email = React.useSyncExternalStore(subscribe, keptAddress, () => null);
  React.useEffect(() => {
    const { data } = backend.auth.onAuthStateChange((event, session) => {
      if ((session || event === "SIGNED_OUT") && keptAddress() !== null) keep(null);
    });
    return () => data.subscription.unsubscribe();
  }, [backend]);
  return React.useMemo(() => ({ email, asked: keep, changeAddress: () => keep(null) }), [email]);
}

/**
 * A new code from the code step. Auth keeps one code per address: one it sends replaces the one before, and an ask it refuses
 * (within its wait between emails) sends none, so the earlier code still works. `send` asks again for the step's email as the
 * first ask did, answering what that answered. `newestWorks` shows once Auth took it or no answer came, so a new code may or may
 * not be coming: say only that the newest code works, never that one was sent or is on its way. `earlierWorks` shows once Auth
 * refused it: say no new code was sent and the earlier one still works.
 */
export type EmailCodeResend = { label: string; send(): Promise<{ error: unknown }>; newestWorks: string; earlierWorks: string;
  className?: string; noticeClassName?: string };

/**
 * The way to another address, which ends the step as the step's changeAddress() does: give it beside every code step, since the step
 * outlives a reload, so a visitor who gave a wrong address has no other way out.
 */
export type EmailCodeChangeAddress = { label: string; className?: string };

/** The earlier code works only where Auth itself answered no (4xx, or its own 500). */
function worksAfter(error: unknown): "newest" | "earlier" {
  const status = typeof error === "object" && error !== null ? (error as { status?: unknown }).status : undefined;
  return typeof status === "number" && status >= 400 && status <= 500 ? "earlier" : "newest";
}

type EmailCodeFormProps = {
  label: string;
  submitLabel: string;
  onVerify(code: string): void;
  busy?: boolean;
  describedBy?: string;
  className?: string;
  labelClassName?: string;
  inputClassName?: string;
  buttonClassName?: string;
  resend?: EmailCodeResend;
  changeAddress?: EmailCodeChangeAddress;
};

/** The website verifies the code and reports the result. This form passes exactly what the visitor entered. */
export function EmailCodeForm(props: EmailCodeFormProps) {
  const input = React.useRef<HTMLInputElement>(null);
  const [hydrated, setHydrated] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const [works, setWorks] = React.useState<"newest" | "earlier" | null>(null);
  React.useEffect(() => setHydrated(true), []);
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = input.current?.value;
    if (hydrated && !props.busy && code) props.onVerify(code);
  }
  async function askAgain(resend: EmailCodeResend) {
    setAsking(true);
    setWorks(null);
    keptAddress();
    const pressed = kept;
    let answer: "newest" | "earlier" = "newest";
    try { answer = worksAfter((await resend.send())?.error); } catch { /* No answer: Auth may have sent one. */ }
    setWorks(answer);
    setAsking(false);
    // A code Auth may have sent has its own hour from now, while the step is still the one this was pressed in.
    if (answer === "newest" && pressed && kept === pressed) keep(pressed.email);
  }
  const resend = props.resend;
  return (
    <form method="post" onSubmit={submit} className={props.className} aria-busy={props.busy}>
      <label className={props.labelClassName}>
        {props.label}
        <input ref={input} type="text" inputMode="numeric" autoComplete="one-time-code" required
          className={props.inputClassName} aria-describedby={props.describedBy} />
      </label>
      <button type="submit" disabled={!hydrated || props.busy} className={props.buttonClassName}>{props.submitLabel}</button>
      {resend && <>
        <button type="button" onClick={() => void askAgain(resend)} disabled={!hydrated || props.busy || asking}
          className={resend.className}>{resend.label}</button>
        {(asking || works) && <p role="status" className={resend.noticeClassName}>
          {works === "newest" ? resend.newestWorks : works === "earlier" ? resend.earlierWorks : null}
        </p>}
      </>}
      {props.changeAddress && <button type="button" onClick={() => keep(null)} disabled={!hydrated}
        className={props.changeAddress.className}>{props.changeAddress.label}</button>}
    </form>
  );
}
