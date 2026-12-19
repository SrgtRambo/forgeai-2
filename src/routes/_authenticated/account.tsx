import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { ForgeLogo } from "@/components/forge-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getCurrentUser, updateUserName, type ApiUser } from "@/lib/api";
import { backend } from "@/lib/backend";
import { useEffect } from "react";

export const Route = createFileRoute("/_authenticated/account")({
  component: AccountPage,
});

function AccountPage() {
  const [profile, setProfile] = useState<ApiUser>({ id: "", email: null, name: null });
  const user = profile;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState("");
  useEffect(() => {
    void getCurrentUser().then((u) => { setProfile(u); setDisplayName(u.name ?? ""); }).catch(() => {});
  }, []);
  const [company, setCompany] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const saveProfile = useMutation({
    mutationFn: async () => {
      const trimmed = displayName.trim().slice(0, 120);
      if (trimmed.length > 0) await updateUserName(trimmed);
      return { name: trimmed };
    },
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: ["profile", user.id] });
      setProfile((p) => ({ ...p, name: updated.name }));
      toast.success("Profile saved");
    },
    onError: (error) => toast.error("Couldn't save your profile: " + error.message),
  });

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await backend.auth.signOut({ scope: "local" });
    await navigate({ to: "/auth", replace: true });
  }

  function onProfile(event: FormEvent) {
    event.preventDefault();
    saveProfile.mutate();
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-5">
        <ForgeLogo />
        <Button asChild variant="forge" size="sm">
          <Link to="/studio">Back to studio</Link>
        </Button>
      </header>
      <main className="mx-auto w-full max-w-3xl space-y-6 px-5 pb-16">
        <div className="animate-rise">
          <h1 className="text-3xl font-bold">Your account</h1>
          <p className="mt-1 text-sm text-muted-foreground">Signed in as {user.email ?? profile?.email ?? "your account"}</p>
        </div>

        <section className="rounded-2xl border border-border bg-card/80 p-6">
          <h2 className="text-lg font-semibold">Profile</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Shown in your studio. Only you can see it.
          </p>
          <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={onProfile}>
            <div className="space-y-1.5">
              <Label htmlFor="displayName">Your name</Label>
              <Input
                id="displayName"
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Jordan Lee"
              />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" variant="forge" disabled={saveProfile.isPending}>
                {saveProfile.isPending ? "Saving…" : "Save profile"}
              </Button>
            </div>
          </form>
        </section>

        <section className="rounded-2xl border border-border bg-card/80 p-6">
          <h2 className="text-lg font-semibold">Password</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Forge AI has no password to manage. You sign in with Google or an emailed code.
          </p>
        </section>

        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card/80 p-6">
          <div>
            <h2 className="text-lg font-semibold">Sign out</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Your projects stay saved to your account.
            </p>
          </div>
          <Button variant="outline" onClick={() => void signOut()}>
            Sign out
          </Button>
        </section>
      </main>
    </div>
  );
}
