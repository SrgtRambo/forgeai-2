import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";

import { ForgeLogo } from "@/components/forge-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { safeRedirect } from "@/lib/safe-redirect";
import { backend } from "@/lib/backend";
import { useAuthSession } from "@/lib/auth-store";
import { EmailCodeForm } from "@/integrations/foundable/email-code";
import { finishGoogleSignIn, signInWithGoogle } from "@/integrations/foundable/sign-in";

type Mode = "signin" | "signup" | "forgot";

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string; mode?: Mode } => {
    const out: { redirect?: string; mode?: Mode } = {};
    const redirect = search["redirect"];
    const mode = search["mode"];
    if (typeof redirect === "string") out.redirect = redirect;
    if (mode === "signup" || mode === "forgot") out.mode = mode;
    return out;
  },
  head: () => ({
    meta: [
      { title: "Sign in — Forge AI" },
      {
        name: "description",
        content:
          "Sign in or create your Forge AI account to build custom software for your business.",
      },
      { property: "og:title", content: "Sign in — Forge AI" },
      {
        property: "og:description",
        content:
          "Sign in or create your Forge AI account to build custom software for your business.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { session } = useAuthSession();
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const destination = safeRedirect(search.redirect);

  useEffect(() => {
    void finishGoogleSignIn(backend).then((result) => {
      if (result === "cancelled") setError("Google sign-in was cancelled.");
      else if (result === "failed") setError("Google sign-in did not complete. Try again or use an emailed code.");
      else if (result === "not-started") setError("That sign-in was not started in this browser. Please start again.");
    });
  }, []);

  useEffect(() => {
    if (session) void navigate({ to: destination, replace: true });
  }, [session, destination, navigate]);

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      const { error: err } = await backend.auth.signInWithOtp({ email: email.trim() });
      if (err) setError("We could not send a code: " + err.message);
      else { setStep("code"); setNote("If the address is right, a code is on its way. Enter it below."); }
    } catch {
      setError("We could not send a code. Check the address and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function verify(code: string) {
    setError(null);
    setBusy(true);
    try {
      const { error: err } = await backend.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
      if (err) setError("That code did not work. Ask for a new one.");
    } catch {
      setError("That code did not work. Ask for a new one.");
    } finally {
      setBusy(false);
    }
  }

  const fieldClass = "mt-1.5 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

  return (
    <div className="relative min-h-screen bg-background bg-forge-glow">
      <div className="pointer-events-none absolute inset-0 grid-lines opacity-60" aria-hidden="true" />
      <div className="relative mx-auto flex min-h-screen w-full max-w-md flex-col px-5 py-8">
        <ForgeLogo />
        <main className="my-auto animate-rise py-10">
          <div className="rounded-2xl border border-border bg-card/80 p-7 shadow-glow backdrop-blur">
            <h1 className="text-2xl font-bold">Sign in to Forge AI</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Sign in to build website drafts and keep them private to your account.
            </p>
            <div className="mt-6 space-y-4">
              <Button type="button" variant="outline" className="w-full" onClick={() => signInWithGoogle()}>
                Sign in with Google
              </Button>
              <div className="text-center text-xs text-muted-foreground">or</div>
              {step === "email" ? (
                <form onSubmit={sendCode} className="space-y-3">
                  <Label htmlFor="email">Email address</Label>
                  <Input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                  <Button type="submit" variant="forge" className="w-full" disabled={busy || !email}>Email me a code</Button>
                </form>
              ) : (
                <div className="space-y-3">
                  <EmailCodeForm label="Code from your email" submitLabel="Sign in" onVerify={(c) => void verify(c)} busy={busy}
                    className="space-y-3" labelClassName="block text-sm font-medium" inputClassName={fieldClass}
                    buttonClassName="inline-flex h-10 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50" />
                  <div className="flex justify-between text-xs">
                    <button type="button" className="underline" onClick={() => void sendCode()} disabled={busy}>Send a new code</button>
                    <button type="button" className="underline" onClick={() => { setStep("email"); setError(null); setNote(null); }}>Change address</button>
                  </div>
                </div>
              )}
              {note && <p className="text-sm text-muted-foreground" role="status">{note}</p>}
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
              <p className="text-xs text-muted-foreground">
                By continuing you agree to the <Link to="/terms" className="underline">Terms</Link> and <Link to="/privacy" className="underline">Privacy Policy</Link>.
              </p>
            </div>
          </div>
          <p className="mt-6 text-center text-xs text-muted-foreground">
            Your projects are private to your account.{" "}
            <Link to="/" className="underline hover:text-foreground">Back to the home page</Link>
          </p>
        </main>
      </div>
    </div>
  );
}
