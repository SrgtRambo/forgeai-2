import { Link } from "@tanstack/react-router";
import { Menu, X } from "lucide-react";
import { useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import { ForgeLogo } from "@/components/forge-logo";

const SECTIONS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#features", label: "Features" },
  { href: "#free", label: "Free" },
];

export function LandingLogo() {
  return <ForgeLogo />;
}

const linkClass = "text-sm text-muted-foreground transition-colors hover:text-foreground";

export function LandingNav() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <LandingLogo />
        <div className="hidden items-center gap-8 md:flex">
          {SECTIONS.map((s) => <a key={s.href} href={s.href} className={linkClass}>{s.label}</a>)}
          <Link to="/auth" className={linkClass}>Sign In</Link>
          <Link to="/studio" className={buttonVariants({ className: "shadow-sm active:scale-[0.97]" })}>Get Started</Link>
        </div>
        <button type="button" className="inline-flex h-11 w-11 items-center justify-center rounded border border-border text-foreground active:scale-[0.97] md:hidden"
          aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </nav>
      {open && (
        <div className="border-t border-border bg-background px-5 pb-5 md:hidden">
          <div className="flex flex-col divide-y divide-border">
            {SECTIONS.map((s) => <a key={s.href} href={s.href} onClick={close} className="py-3.5 text-base text-foreground">{s.label}</a>)}
            <Link to="/auth" onClick={close} className="py-3.5 text-base text-foreground">Sign In</Link>
          </div>
          <Link to="/studio" onClick={close} className={buttonVariants({ size: "lg", className: "mt-3 w-full shadow-sm active:scale-[0.97]" })}>Get Started</Link>
        </div>
      )}
    </header>
  );
}
