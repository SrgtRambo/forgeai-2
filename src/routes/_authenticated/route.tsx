import { createFileRoute, Outlet, useNavigate, useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import { ForgeLogo } from "@/components/forge-logo";
import { AppNav } from "@/components/app-nav";
import { useAuthSession } from "@/lib/auth-store";

export const Route = createFileRoute("/_authenticated")({
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { session, ready } = useAuthSession();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    if (ready && !session) void navigate({ to: "/auth", search: { redirect: location.pathname }, replace: true });
  }, [ready, session, navigate, location.pathname]);

  if (!ready || !session) {
    return (
      <div className="min-h-screen bg-background">
        <header className="border-b border-border"><div className="mx-auto flex min-h-14 max-w-6xl items-center px-4"><ForgeLogo /></div></header>
        <div role="status" className="flex items-center justify-center gap-3 py-24 text-sm text-muted-foreground">
          <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-border border-t-primary" />
          Checking your sign-in…
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-background">
      <AppNav />
      <main>
        <Outlet />
      </main>
    </div>
  );
}
