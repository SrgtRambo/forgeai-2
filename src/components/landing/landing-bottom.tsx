import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { FREE_DRAFTS_PER_HOUR } from "@/lib/landing-facts";

import { LandingLogo } from "./landing-nav";
import { SectionHeading } from "./landing-top";

/* ---------------- Free — the only plan ---------------- */

export function FreePlan() {
  const included = [
    "A full website from a plain-English description",
    "Preview in the Studio, download the ZIP, deploy to a live URL",
    `${FREE_DRAFTS_PER_HOUR} drafts an hour`,
    "No watermark, no credit card",
  ];
  return (
    <section id="free" className="scroll-mt-20 border-t border-border px-5 py-20 md:py-28">
      <div className="mx-auto max-w-6xl">
        <SectionHeading eyebrow="Free" title="Free — all of it" sub="No tiers. No paywall. No card." />
        <div className="mx-auto max-w-xl">
          <article className="flex flex-col rounded-lg border border-border bg-card p-7">
            <h3 className="text-lg font-semibold text-foreground">Free</h3>
            <p className="mt-3 flex items-baseline gap-1">
              <span className="font-heading text-4xl font-semibold tracking-tight text-foreground">$0</span>
              <span className="text-sm text-muted-foreground">forever</span>
            </p>
            <ul className="mt-5 flex-1 space-y-2.5">
              {included.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-muted-foreground">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  {f}
                </li>
              ))}
            </ul>
            <Link to="/studio" className={buttonVariants({ className: "mt-6 w-full" })}>Start building — free</Link>
          </article>
        </div>
      </div>
    </section>
  );
}

/* ---------------- FAQ ---------------- */

export function Faq() {
  const faqs = [
    {
      q: "How does Forge AI work?",
      a: "AI analyzes your business and generates a complete website spec, then renders it to static HTML/CSS/JS files.",
    },
    {
      q: "Do I need to know how to code?",
      a: "No. You describe your business in plain English and Forge AI handles everything.",
    },
    {
      q: "What do I get?",
      a: "A downloadable ZIP with all HTML, CSS, JavaScript, images, README, and sitemap files. Host anywhere.",
    },
    {
      q: "Can I edit the generated site?",
      a: "Yes. The ZIP contains standard HTML/CSS/JS files you can edit in any editor.",
    },
    {
      q: "Is Forge AI free?",
      a: `Yes. Everything is free — generate, preview, download and deploy. Each account can start up to ${FREE_DRAFTS_PER_HOUR} drafts an hour. No credit card, no watermark.`,
    },
  ];
  return (
    <section id="faq" className="scroll-mt-20 border-t border-border px-5 py-20 md:py-28">
      <div className="mx-auto max-w-3xl">
        <SectionHeading eyebrow="FAQ" title="Questions, answered" />
        <Accordion type="single" collapsible className="border-y border-border">
          {faqs.map((f, i) => (
            <AccordionItem key={f.q} value={`q${i}`} className={i === faqs.length - 1 ? "border-b-0" : ""}>
              <AccordionTrigger className="py-5 text-base text-foreground hover:no-underline">{f.q}</AccordionTrigger>
              <AccordionContent className="text-muted-foreground">{f.a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}

/* ---------------- Final CTA ---------------- */

export function FinalCta() {
  return (
    <section className="border-t border-border px-5 py-20 md:py-28">
      <div className="mx-auto max-w-6xl">
        <h2 className="max-w-2xl text-3xl font-semibold tracking-tight text-foreground md:text-5xl">Ready to forge your website?</h2>
        <Link to="/studio" className={buttonVariants({ size: "lg", className: "mt-8 h-12 px-7 text-base font-semibold text-primary-foreground shadow-sm active:scale-[0.97]" })}>
          Start Building for Free <ArrowRight className="h-4 w-4" />
        </Link>
        <p className="mt-4 text-sm text-muted-foreground">No credit card required. Free, up to {FREE_DRAFTS_PER_HOUR} drafts an hour.</p>
      </div>
    </section>
  );
}

/* ---------------- Footer ---------------- */

export function LandingFooter() {
  const linkClass = "text-sm text-muted-foreground transition-colors hover:text-foreground";
  return (
    <footer className="border-t border-border px-5 pb-10 pt-12">
      <div className="mx-auto grid max-w-6xl gap-10 md:grid-cols-[1fr_auto_1fr] md:items-start">
        <div className="max-w-xs">
          <LandingLogo />
          <p className="mt-3 text-sm text-muted-foreground">Forge AI — Build software your business is missing.</p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-10 gap-y-3 sm:grid-cols-3">
          <a href="#features" className={linkClass}>Features</a>
          <a href="#free" className={linkClass}>Free</a>
          <a href="#how-it-works" className={linkClass}>How it works</a>
          <Link to="/auth" className={linkClass}>Sign In</Link>
          <Link to="/privacy" className={linkClass}>Privacy</Link>
          <Link to="/terms" className={linkClass}>Terms</Link>
        </nav>
        <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none hidden h-24 w-24 justify-self-end text-border md:block">
          <path d="M30 20h140v30H70v30h80v30H70v70H30z" fill="none" stroke="currentColor" strokeWidth="3" />
        </svg>
      </div>
      <div className="mx-auto mt-10 max-w-6xl border-t border-border pt-6">
        <p className="text-xs text-muted-foreground">© {new Date().getFullYear()} Forge AI</p>
      </div>
    </footer>
  );
}
