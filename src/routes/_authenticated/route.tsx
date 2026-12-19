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
        <header className="border-b border-border"><div className="mx-auto flex h-16 max-w-6xl items-center px-5"><ForgeLogo /></div></header>
        <div role="status" className="flex min-h-[calc(100vh-4rem)] items-center justify-center gap-3 text-base font-medium text-foreground">
          <span aria-hidden className="size-6 animate-spin rounded-full border-[3px] border-muted-foreground/40 border-t-primary" />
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
