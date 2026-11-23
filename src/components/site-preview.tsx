import { useState } from "react";
import { ImageIcon, Menu, X } from "lucide-react";
import type { Accent, PlanSection, SitePlan, SiteStyle } from "@/lib/site-plan";

// A fixed renderer: the draft is data, shown through these components only. Layout follows the preview frame's own
// width (container queries), so the phone, tablet and desktop frames show the layout a visitor would get.
const ACCENT: Record<Accent, { bg: string; soft: string; text: string }> = {
  amber: { bg: "#b45309", soft: "#fef3c7", text: "#78350f" },
  blue: { bg: "#2563eb", soft: "#dbeafe", text: "#1e3a8a" },
  green: { bg: "#15803d", soft: "#dcfce7", text: "#14532d" },
  rose: { bg: "#be123c", soft: "#ffe4e6", text: "#881337" },
  violet: { bg: "#6d28d9", soft: "#ede9fe", text: "#4c1d95" },
  slate: { bg: "#334155", soft: "#e2e8f0", text: "#0f172a" },
  sage: { bg: "#56684f", soft: "#e8ede4", text: "#2f3b2b" },
  sand: { bg: "#8a6a4f", soft: "#f3ece4", text: "#4a3626" },
  teal: { bg: "#0f766e", soft: "#ccfbf1", text: "#134e4a" },
};

const LOOK: Record<SiteStyle, { page: string; alt: string; heading: string; card: string; radius: string; heroDark: boolean; center: boolean }> = {
  clean: { page: "#ffffff", alt: "#f8fafc", heading: "font-sans font-bold tracking-tight", card: "border border-slate-200 bg-white", radius: "rounded-lg", heroDark: false, center: false },
  warm: { page: "#fffaf3", alt: "#fdf1e3", heading: "font-sans font-bold", card: "bg-white shadow-sm", radius: "rounded-2xl", heroDark: false, center: true },
  bold: { page: "#ffffff", alt: "#f4f4f5", heading: "font-sans font-extrabold uppercase tracking-tight", card: "border-2 border-slate-900 bg-white", radius: "rounded-none", heroDark: true, center: false },
  elegant: { page: "#fdfcfa", alt: "#f6f3ee", heading: "font-serif font-normal tracking-wide", card: "border-t border-slate-300 bg-transparent", radius: "rounded-none", heroDark: false, center: true },
  muted: { page: "#f7f5f2", alt: "#efebe6", heading: "font-sans font-semibold", card: "bg-white/70", radius: "rounded-xl", heroDark: false, center: false },
};

type C = (typeof ACCENT)[Accent];
type L = (typeof LOOK)[SiteStyle];

function Hero({ s, c, l, pad, name }: { s: PlanSection; c: C; l: L; pad: string; name: string }) {
  const dark = l.heroDark;
  return (
    <section style={{ background: dark ? c.text : c.soft, color: dark ? "#fff" : c.text }} className={`px-6 ${pad} @3xl:px-12`}>
      <div className={`max-w-2xl ${l.center ? "mx-auto text-center" : ""}`}>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] opacity-80">{name}</p>
        <h2 className={`mt-3 text-3xl leading-tight @3xl:text-5xl ${l.heading}`}>{s.title}</h2>
        {s.body && <p className="mt-4 text-base leading-relaxed opacity-90 @3xl:text-lg">{s.body}</p>}
        {s.cta && (
          <span style={{ background: dark ? "#fff" : c.bg, color: dark ? c.text : "#fff" }} className={`mt-7 inline-block px-6 py-3 text-sm font-semibold ${l.radius}`}>{s.cta}</span>
        )}
      </div>
    </section>
  );
}

function Items({ s, c, l }: { s: PlanSection; c: C; l: L }) {
  if (s.items.length === 0) return null;
  if (s.type === "hours" || s.type === "menu") {
    return (
      <ul className="mt-6 max-w-xl divide-y divide-slate-200">
        {s.items.map((i, n) => (
          <li key={n} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
            <span className="font-semibold">{i.title}</span>
            {i.price && <span style={{ color: c.bg }} className="font-semibold">{i.price}</span>}
            {i.text && <span className="w-full text-slate-600">{i.text}</span>}
          </li>
        ))}
      </ul>
    );
  }
  if (s.type === "portfolio" || s.type === "gallery") {
    return (
      <ul className="mt-6 grid grid-cols-1 gap-4 @md:grid-cols-2 @3xl:grid-cols-3">
        {s.items.map((i, n) => (
          <li key={n}>
            <div style={{ background: c.soft, color: c.bg }} className={`flex aspect-[4/3] items-center justify-center ${l.radius}`}>
              <ImageIcon aria-hidden className="size-8 opacity-60" />
            </div>
            <p className="mt-2 text-sm font-semibold">{i.title}</p>
            {i.text && <p className="text-sm text-slate-600">{i.text}</p>}
          </li>
        ))}
      </ul>
    );
  }
  if (s.type === "process") {
    return (
      <ol className="mt-6 grid gap-4 @2xl:grid-cols-3">
        {s.items.map((i, n) => (
          <li key={n} className={`p-5 ${l.card} ${l.radius}`}>
            <span style={{ background: c.bg }} className="inline-flex size-7 items-center justify-center rounded-full text-xs font-bold text-white">{n + 1}</span>
            <p className="mt-3 font-semibold">{i.title}</p>
            {i.text && <p className="mt-1 text-sm text-slate-600">{i.text}</p>}
          </li>
        ))}
      </ol>
    );
  }
  if (s.type === "faq") {
    return (
      <dl className="mt-6 max-w-2xl space-y-5">
        {s.items.map((i, n) => (
          <div key={n}>
            <dt className="font-semibold">{i.title}</dt>
            {i.text && <dd className="mt-1 text-sm text-slate-600">{i.text}</dd>}
          </div>
        ))}
      </dl>
    );
  }
  return (
    <ul className="mt-6 grid gap-4 @md:grid-cols-2 @4xl:grid-cols-3">
      {s.items.map((i, n) => (
        <li key={n} className={`p-5 ${l.card} ${l.radius}`}>
          <p className="font-semibold">{s.type === "testimonials" ? `“${i.text}”` : i.title}</p>
          {s.type === "testimonials" ? <p className="mt-2 text-sm text-slate-600">— {i.title}</p> : i.text && <p className="mt-1 text-sm text-slate-600">{i.text}</p>}
          {i.price && <p style={{ color: c.bg }} className="mt-2 text-sm font-semibold">{i.price}</p>}
        </li>
      ))}
    </ul>
  );
}

function ContactForm({ c, l }: { c: C; l: L }) {
  const field = `mt-1 w-full border border-slate-300 bg-white px-3 py-2 text-sm ${l.radius}`;
  return (
    <form className="mt-6 grid max-w-xl gap-3" aria-label="Inquiry form preview" onSubmit={(e) => e.preventDefault()}>
      <label className="text-sm font-medium">Name<input className={field} disabled /></label>
      <label className="text-sm font-medium">Email<input className={field} disabled /></label>
      <label className="text-sm font-medium">Message<textarea rows={3} className={field} disabled /></label>
      <span style={{ background: c.bg }} className={`w-fit px-5 py-2.5 text-sm font-semibold text-white ${l.radius}`}>Send</span>
      <p className="text-xs text-slate-500">Form preview: it is not connected yet, so nothing is sent.</p>
    </form>
  );
}

function Section({ s, c, l, pad, alt, form }: { s: PlanSection; c: C; l: L; pad: string; alt: boolean; form: boolean }) {
  if (s.type === "cta") {
    return (
      <section style={{ background: c.bg }} className={`px-6 ${pad} text-white @3xl:px-12`}>
        <h3 className={`text-2xl @3xl:text-3xl ${l.heading}`}>{s.title}</h3>
        {s.body && <p className="mt-2 max-w-xl opacity-90">{s.body}</p>}
        {s.cta && <span className={`mt-5 inline-block bg-white px-5 py-2.5 text-sm font-semibold ${l.radius}`} style={{ color: c.bg }}>{s.cta}</span>}
      </section>
    );
  }
  return (
    <section id={`sec-${s.type}`} style={{ background: alt ? l.alt : l.page }} className={`px-6 ${pad} text-slate-800 @3xl:px-12`}>
      <h3 style={{ color: c.text }} className={`text-2xl @3xl:text-3xl ${l.heading}`}>{s.title}</h3>
      {s.body && <p className="mt-3 max-w-[65ch] leading-relaxed text-slate-600">{s.body}</p>}
      <Items s={s} c={c} l={l} />
      {s.type === "contact" && form && <ContactForm c={c} l={l} />}
      {s.cta && <span style={{ background: c.bg }} className={`mt-6 inline-block px-5 py-2.5 text-sm font-semibold text-white ${l.radius}`}>{s.cta}</span>}
    </section>
  );
}

export function SitePreview({ plan }: { plan: SitePlan }) {
  const c = ACCENT[plan.accent];
  const l = LOOK[plan.style];
  const pad = plan.density === "compact" ? "py-10" : "py-16 @3xl:py-20";
  const [pageKey, setPageKey] = useState(plan.pages[0]?.key ?? "home");
  const [menuOpen, setMenuOpen] = useState(false);
  const page = plan.pages.find((p) => p.key === pageKey) ?? plan.pages[0]!;
  const single = plan.pages.length === 1;
  const navItems = single
    ? page.sections.filter((s) => s.type !== "hero" && s.type !== "cta").map((s) => ({ key: s.type, label: s.title.split(" ").slice(0, 2).join(" ") }))
    : plan.pages.map((p) => ({ key: p.key, label: p.label }));
  const go = (key: string) => {
    setMenuOpen(false);
    if (single) document.getElementById(`sec-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    else setPageKey(key);
  };

  return (
    <div className="@container overflow-hidden bg-white text-slate-900" data-testid="site-preview">
      <header style={{ background: l.page }} className="relative border-b border-slate-200 px-6 @3xl:px-12">
        <nav aria-label={`${plan.businessName} main`} className="flex h-16 items-center justify-between gap-4">
          <span style={{ color: c.text }} className={`truncate text-lg ${l.heading}`}>{plan.businessName}</span>
          <ul className="hidden items-center gap-6 @2xl:flex">
            {navItems.map((n) => (
              <li key={n.key}>
                <button type="button" onClick={() => go(n.key)} aria-current={!single && n.key === page.key ? "page" : undefined}
                  style={!single && n.key === page.key ? { color: c.bg, borderColor: c.bg } : undefined}
                  className="border-b-2 border-transparent py-1 text-sm font-medium text-slate-700 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2">
                  {n.label}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="inline-flex size-10 items-center justify-center rounded-md text-slate-800 @2xl:hidden" aria-expanded={menuOpen} aria-label={menuOpen ? "Close menu" : "Open menu"} onClick={() => setMenuOpen((o) => !o)}>
            {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </nav>
        {menuOpen && (
          <ul className="border-t border-slate-200 py-2 @2xl:hidden">
            {navItems.map((n) => (
              <li key={n.key}>
                <button type="button" onClick={() => go(n.key)} aria-current={!single && n.key === page.key ? "page" : undefined}
                  className="block w-full py-3 text-left text-sm font-medium text-slate-800">{n.label}</button>
              </li>
            ))}
          </ul>
        )}
      </header>
      <div>
        {page.sections.map((s, i) =>
          i === 0 && (s.type === "hero" || page.key === plan.pages[0]?.key)
            ? <Hero key={i} s={s} c={c} l={l} pad={pad} name={plan.businessName} />
            : <Section key={i} s={s} c={c} l={l} pad={pad} alt={i % 2 === 0} form={plan.contactForm} />,
        )}
      </div>
      <footer style={{ background: c.text }} className="px-6 py-8 text-sm text-white/80 @3xl:px-12">
        <p className="font-semibold text-white">{plan.businessName}</p>
        {plan.tagline && <p className="mt-1">{plan.tagline}</p>}
      </footer>
    </div>
  );
}
