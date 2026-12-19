import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

import { buttonVariants } from "@/components/ui/button";
import { FREE_DRAFTS_PER_HOUR } from "@/lib/landing-facts";
import { SECTION_TYPES } from "@/lib/site-plan";

export function SectionHeading({ eyebrow, title, sub }: { eyebrow: string; title: string; sub?: string }) {
  return (
    <div className="mb-10 max-w-2xl">
      <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-primary">{eyebrow}</p>
      <h2 className="text-3xl font-semibold tracking-tight text-foreground md:text-4xl">{title}</h2>
      {sub && <p className="mt-3 text-base leading-relaxed text-muted-foreground">{sub}</p>}
    </div>
  );
}

/* ---------------- Hero: brief → preview ---------------- */

function SampleSite() {
  return (
    <div className="h-full bg-[#fffaf3] text-[#3b2a1d]" aria-hidden>
      <div className="flex items-center justify-between border-b border-[#e8dccb] px-4 py-2.5 text-[11px]">
        <span className="font-semibold tracking-wide">Hartley &amp; Finch Joinery</span>
        <span className="hidden gap-3 sm:flex"><span>Kitchens</span><span>Wardrobes</span><span>Projects</span></span>
        <span className="rounded-sm bg-[#8a4b1f] px-2 py-1 text-[10px] font-medium text-white">Book a visit</span>
      </div>
      <div className="grid grid-cols-5 gap-4 px-4 py-6">
        <div className="col-span-3">
          <p className="text-lg font-bold leading-tight sm:text-2xl">Fitted kitchens and wardrobes, made in Leeds.</p>
          <p className="mt-2 text-[11px] leading-relaxed text-[#6b5441]">A free measure-up visit, a fixed quote, and joinery built to last.</p>
          <span className="mt-3 inline-block rounded-sm bg-[#8a4b1f] px-2.5 py-1.5 text-[10px] font-medium text-white">Request a free visit</span>
        </div>
        <div className="col-span-2 rounded-sm bg-[#d9c3a5]" />
      </div>
      <div className="grid grid-cols-3 gap-3 border-t border-[#e8dccb] px-4 py-4 text-[10px]">
        {["Fitted kitchens", "Wardrobes", "Staircases"].map((t) => (
          <div key={t}><div className="mb-1.5 h-10 rounded-sm bg-[#ecdcc4] sm:h-14" /><span className="font-medium">{t}</span></div>
        ))}
      </div>
    </div>
  );
}

function ProductTray() {
  return (
    <figure className="tray mt-12 rounded-lg border border-border bg-card md:mt-16" aria-label="Forge AI Studio: a brief on the left and the generated website beside it">
      <div className="flex flex-col gap-1 border-b border-border px-4 py-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <span className="font-medium text-foreground">Studio · Hartley &amp; Finch Joinery</span>
        <span>Brief → <span className="font-semibold text-primary">Draft</span> → Preview / Export</span>
      </div>
      <div className="grid md:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
        <div className="border-b border-border p-4 text-sm md:border-b-0 md:border-r">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Brief (excerpt)</p>
          <dl className="mt-3 space-y-3">
            <div><dt className="text-xs text-muted-foreground">Business</dt><dd>Hartley &amp; Finch Joinery</dd></div>
            <div><dt className="text-xs text-muted-foreground">What you do</dt><dd>Bespoke kitchens and fitted wardrobes in Leeds.</dd></div>
            <div><dt className="text-xs text-muted-foreground">Goal</dt><dd>Visitors request a free measure-up visit.</dd></div>
          </dl>
        </div>
        <div className="p-4"><div className="overflow-hidden rounded border border-border"><SampleSite /></div></div>
      </div>
      <div className="tick-b" aria-hidden />
      <figcaption className="border-t border-border px-4 py-2 text-xs text-muted-foreground">An illustrative brief and the kind of site it produces.</figcaption>
    </figure>
  );
}

export function Hero() {
  return (
    <section className="px-5 pb-20 pt-14 md:pb-28 md:pt-24">
      <div className="mx-auto max-w-6xl">
        <h1 className="max-w-4xl text-[2.4rem] font-semibold leading-[1.04] tracking-tight text-foreground sm:text-6xl md:text-[4.75rem]">
          Your business website, from a short brief.
        </h1>
        <p className="mt-6 max-w-xl text-base leading-relaxed text-muted-foreground">
          Forge AI analyzes your business, designs a custom website, and delivers a production-ready ZIP. No coding required.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link to="/studio" className={buttonVariants({ size: "lg", className: "h-12 px-7 text-base" })}>
            Start Building <ArrowRight className="h-4 w-4" />
          </Link>
          <p className="text-sm text-muted-foreground">Free, up to {FREE_DRAFTS_PER_HOUR} drafts an hour. No credit card.</p>
        </div>
        <ProductTray />
      </div>
    </section>
  );
}

/* ---------------- How it works: a ledger ---------------- */

export function HowItWorks() {
  const steps = [
    { title: "Describe your business", text: "Tell us what you do, who your customers are, and what you need." },
    { title: "AI designs your site", text: "Our AI analyzes your business, picks the right sections, and writes professional copy." },
    { title: "Download and launch", text: "Get a production-ready zip with HTML, CSS, images, and README. Host anywhere." },
  ];
  return (
    <section id="how-it-works" className="scroll-mt-20 border-t border-border px-5 py-20 md:py-28">
      <div className="mx-auto max-w-6xl">
        <SectionHeading eyebrow="How it works" title="Three steps to a finished site" sub="From a plain-English description to files you can put online today." />
        <ol className="divide-y divide-border border-y border-border">
          {steps.map((s, i) => (
            <li key={s.title} className="grid gap-1 py-5 md:grid-cols-[4rem_minmax(0,18rem)_minmax(0,1fr)] md:items-baseline md:gap-6">
              <span className="font-heading text-2xl font-semibold text-primary">{i + 1}</span>
              <h3 className="text-lg font-semibold text-foreground">{s.title}</h3>
              <p className="max-w-prose text-base leading-relaxed text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ---------------- Features ---------------- */

export function Features() {
  const features = [
    { title: `${SECTION_TYPES.length} section types`, text: "Hero, services, shop, portfolio, gallery, team, pricing, FAQ, and more." },
    { title: "Copy written for you", text: "Specific, professional copy with zero banned phrases." },
    { title: "Checked for quality", text: "Every site passes contrast, dead-link, and overflow checks before it ships." },
    { title: "Download as a ZIP", text: "Complete static site with HTML, CSS, JS, images, README, and sitemap." },
    { title: "Free — all of it", text: `Free, no card, no watermark. Up to ${FREE_DRAFTS_PER_HOUR} drafts an hour.` },
  ];
  return (
    <section id="features" className="scroll-mt-20 border-t border-border px-5 py-20 md:py-28">
      <div className="mx-auto max-w-6xl">
        <SectionHeading eyebrow="Features" title="Everything a small business site needs" sub="Built-in design, copy and quality checks — no plugins, no page builder." />
        <dl className="divide-y divide-border border-y border-border">
          {features.map((f) => (
            <div key={f.title} className="grid gap-1 py-4 md:grid-cols-[18rem_minmax(0,1fr)] md:gap-6">
              <dt className="font-semibold text-foreground">{f.title}</dt>
              <dd className="max-w-prose text-muted-foreground">{f.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/* ---------------- Examples ---------------- */

export function Examples() {
  const examples: { name: string; text: string; url: string }[] = [
    { name: "Sushi Restaurant", text: "A clean, appetizing restaurant site with menu and booking.", url: "kaiyo-sushi.com" },
    { name: "Plumbing Service", text: "Professional service site with contact form and testimonials.", url: "rapidflowplumbing.com" },
    { name: "Boutique Clothing", text: "Elegant retail site with gallery and product showcase.", url: "maisonlune.shop" },
  ];
  return (
    <section id="examples" className="scroll-mt-20 border-t border-border px-5 py-20 md:py-28">
      <div className="mx-auto max-w-6xl">
        <SectionHeading eyebrow="Examples" title="Made for real businesses" sub="Each site gets its own layout, colors and copy — not the same template with a new logo." />
        <ul className="divide-y divide-border border-y border-border">
          {examples.map((ex): ReactNode => (
            <li key={ex.name} className="flex flex-col gap-2 py-4 md:flex-row md:items-baseline md:justify-between md:gap-6">
              <div className="md:w-72"><h3 className="font-semibold text-foreground">{ex.name}</h3><p className="text-xs text-muted-foreground">{ex.url}</p></div>
              <p className="max-w-prose flex-1 text-muted-foreground">{ex.text}</p>
              <Link to="/studio" className="text-sm font-medium text-primary underline underline-offset-4">Build one like this</Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
