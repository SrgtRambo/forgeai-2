import { createFileRoute, Outlet, useNavigate, useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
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
    return <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">Checking your sign-in…</div>;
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
