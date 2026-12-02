import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useAuthSession } from "@/lib/auth-store";
import { getCurrentUser } from "@/lib/api";
import { ForgeLogo } from "@/components/forge-logo";

export function AppNav() {
  const { session } = useAuthSession();
  const { data: user } = useQuery({ queryKey: ["me", session?.user.id], queryFn: getCurrentUser, enabled: !!session });
  return (
    <nav className="border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="max-w-6xl mx-auto px-4 min-h-14 py-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <ForgeLogo />
          <Link to="/studio" className="text-sm text-muted-foreground hover:text-foreground">Studio</Link>
          <Link to="/projects" className="text-sm text-muted-foreground hover:text-foreground">Projects</Link>
          <Link to="/profile" className="text-sm text-muted-foreground hover:text-foreground">Your business</Link>
          <Link to="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">Dashboard</Link>
        </div>
        <div className="flex items-center gap-4">
          {user && <span className="hidden text-sm text-muted-foreground sm:inline">{user.name || user.email}</span>}
          <Link to="/account" className="text-sm text-muted-foreground hover:text-foreground">Account</Link>
        </div>
      </div>
    </nav>
  );
}
