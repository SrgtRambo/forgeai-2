import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown, Menu, X } from "lucide-react";
import { composeSections, type SiteDesignPlan, type SiteComposition } from "@/lib/site-design";
import { DARK_FITS_BUSINESS, inferBusinessType } from "@/lib/plan-to-spec";
import { creditLine, type PhotoImage } from "@/lib/site-images";
import { StoreCartButton, StoreCartDrawer, StorePreview, usePreviewCart, type StoreView } from "@/components/studio/store-preview";
import type { Accent, PlanItem, PlanSection, SitePlan, SiteStyle } from "@/lib/site-plan";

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

// A gallery tile shows a real photo or nothing: a photo-less item used
// to render an abstract SVG tile where a photo was promised (live
// 2026-12-02: "some places dont have pics"), while the built site
// dropped the same item — preview and built site now agree.
type PhotoItem = PlanItem & { image: PhotoImage };
const isPhotoItem = (i: PlanItem): i is PhotoItem => i.image?.kind === "photo";

type C = (typeof ACCENT)[Accent];
type L = (typeof LOOK)[SiteStyle];

// Preview CTAs, resolved from the draft's primary action and the
// sections that actually exist. A CTA only renders when its target
// section is in the draft — a button that goes nowhere is worse than
// no button. Labels come from the hero's own cta copy when the model
// wrote one, else the action default.
type PreviewCta = { label: string; targetType: string };
const PREVIEW_CANDIDATES: Record<string, { types: string[]; label: string }[]> = {
  // Studio drafts have no booking section (SECTION_TYPES in
  // site-plan.ts) — the contact form is where bookings happen, so the
  // book action targets it.
  book: [
    { types: ["contact"], label: "Book now" },
    { types: ["services"], label: "See services" },
  ],
  contact: [
    { types: ["contact"], label: "Get in touch" },
    { types: ["services"], label: "See services" },
  ],
  view_work: [
    { types: ["portfolio", "gallery"], label: "See our work" },
    { types: ["contact"], label: "Get in touch" },
  ],
  visit: [
    { types: ["hours"], label: "Visit us" },
    { types: ["contact"], label: "Get in touch" },
  ],
  learn_more: [
    { types: ["about", "services"], label: "Learn more" },
    { types: ["contact"], label: "Get in touch" },
  ],
  shop: [
    { types: ["shop"], label: "Shop now" },
    { types: ["contact"], label: "Get in touch" },
  ],
};
function previewCtas(plan: SitePlan, heroCta: string | null): { primary: PreviewCta | null; secondary: PreviewCta | null } {
  const has = (t: string) => plan.pages.some((p) => p.sections.some((s) => s.type === t));
  const candidates = PREVIEW_CANDIDATES[plan.design.primaryAction] ?? PREVIEW_CANDIDATES.contact ?? [];
  const resolved: PreviewCta[] = [];
  for (const candidate of candidates) {
    const targetType = candidate.types.find(has);
    if (targetType && !resolved.some((r) => r.targetType === targetType)) {
      resolved.push({ label: candidate.label, targetType });
    }
    if (resolved.length >= 2) break;
  }
  const primary = resolved[0] ? { ...resolved[0], label: heroCta || resolved[0].label } : null;
  return { primary, secondary: resolved[1] ?? null };
}
const SITE_PALETTE = {
  light: { page: "#ffffff", alt: "#f8fafc", text: "#0f172a", muted: "#475569" },
  warm: { page: "#fffaf2", alt: "#f2e8da", text: "#342a20", muted: "#65584b" },
  dark: { page: "#11161a", alt: "#1a2228", text: "#f5f4f0", muted: "#c1c8ca" },
  muted: { page: "#f4f5f2", alt: "#e8ece7", text: "#29352f", muted: "#56625b" },
} as const;
type SitePalette = (typeof SITE_PALETTE)[keyof typeof SITE_PALETTE];

const siteHeadingFont = (design: SiteDesignPlan) =>
  design.typography === "serif" ? "var(--font-site-editorial)" : "var(--font-site-body)";

function Hero({ s, c, l, name, design, composition, ctas, onCta }: {
  s: PlanSection; c: C; l: L; name: string; design: SiteDesignPlan; composition: SiteComposition;
  ctas: { primary: PreviewCta | null; secondary: PreviewCta | null }; onCta: (targetType: string) => void;
}) {
  const dark = l.heroDark;
  const split = composition === "showcase" || design.layout === "split";
  const pad = design.spacing === "compact" ? "clamp(2rem, 6cqi, 3.5rem)" : "clamp(3.5rem, 9cqi, 6.5rem)";
  const headingFont = siteHeadingFont(design);
  // The preview never showed the hero photo at all — the hero read as
  // an empty dark block. Mirror the built site: split puts the photo
  // beside the text, centered puts it below, both with its credit.
  const photo = s.image?.kind === "photo" ? s.image : null;
  const heroFigure = (extraClass: string) =>
    photo ? (
      <figure className={`m-0 ${extraClass}`}>
        <div className={`overflow-hidden ${l.radius}`}>
          <img src={photo.url} alt={photo.alt || s.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="size-full object-cover" />
        </div>
        <figcaption className="mt-1 text-[11px] opacity-80">
          <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">{creditLine(photo)}</a>
          {photo.licenseUrl && (<> · <a href={photo.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline">licence</a></>)}
        </figcaption>
      </figure>
    ) : null;
  const ctaButtons = (wrapClass: string) => (
    (ctas.primary || ctas.secondary) && (
      <div className={`flex flex-wrap gap-3 ${wrapClass}`}>
        {ctas.primary && (
          <button type="button" onClick={() => onCta(ctas.primary!.targetType)}
            style={{ background: dark ? "#fff" : c.bg, color: dark ? c.text : "#fff" }}
            className={`px-6 py-3 text-sm font-semibold ${l.radius}`}>{ctas.primary.label}</button>
        )}
        {ctas.secondary && (
          <button type="button" onClick={() => onCta(ctas.secondary!.targetType)}
            style={{ borderColor: dark ? "#ffffff" : c.bg, color: dark ? "#fff" : c.text }}
            className={`border-2 px-6 py-3 text-sm font-semibold ${l.radius}`}>{ctas.secondary.label}</button>
        )}
      </div>
    )
  );
  return (
    <section style={{ background: dark ? c.text : c.soft, color: dark ? "#fff" : c.text, paddingBlock: pad }} className="px-6 @3xl:px-12">
      <div className={`${split ? "grid gap-8 @2xl:grid-cols-[minmax(0,1.25fr)_minmax(14rem,0.75fr)] @2xl:items-end" : "max-w-4xl"} ${l.center && !split ? "mx-auto text-center" : ""}`}>
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] opacity-80">{name}</p>
          <h2 style={{ fontFamily: headingFont }} className={`mt-3 text-[clamp(2.25rem,8cqi,5.5rem)] leading-[1.04] ${l.heading}`}>{s.title}</h2>
          {split && photo && s.body && <p className="mt-5 max-w-[48ch] text-base leading-relaxed opacity-90 @3xl:text-lg">{s.body}</p>}
          {split && photo && ctaButtons("mt-6")}
          {!split && s.body && <p className="mt-5 max-w-[62ch] text-base leading-relaxed opacity-90 @3xl:text-lg">{s.body}</p>}
          {!split && ctaButtons("mt-7")}
        </div>
        {split && photo && heroFigure("")}
        {split && !photo && (s.body || ctas.primary || ctas.secondary) && (
          <div className="border-l-2 pl-5 @2xl:pl-7" style={{ borderColor: dark ? "#ffffff80" : c.bg }}>
            {s.body && <p className="max-w-[48ch] text-base leading-relaxed opacity-90 @3xl:text-lg">{s.body}</p>}
            {ctaButtons("mt-6")}
          </div>
        )}
      </div>
      {!split && heroFigure(l.center ? "mx-auto mt-8 max-w-4xl" : "mt-8 max-w-4xl")}
    </section>
  );
}

function Items({ s, c, l, composition, design, palette }: {
  s: PlanSection; c: C; l: L; composition: SiteComposition; design: SiteDesignPlan; palette: SitePalette;
}) {
  if (s.items.length === 0) return null;
  if (s.type === "hours" || s.type === "menu") {
    return (
      <ul className="mt-6 max-w-xl divide-y divide-slate-200">
        {s.items.map((i, n) => (
          <li key={n} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
            <span className="font-semibold">{i.title}</span>
            {i.price && <span style={{ color: c.bg }} className="font-semibold">{i.price}</span>}
            {i.text && <span style={{ color: palette.muted }} className="w-full">{i.text}</span>}
          </li>
        ))}
      </ul>
    );
  }
  if (s.type === "portfolio" || s.type === "gallery") {
    // Only real photos render: a photo-less item shows nothing here,
    // the same rule the built-site converter applies (see attachImages).
    const photos = s.items.filter(isPhotoItem);
    return (
      <ul data-image-direction={design.imagery} className={`mt-6 grid grid-cols-1 gap-4 @md:grid-cols-2 ${composition === "showcase" || design.layout === "gallery" ? "@2xl:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]" : design.layout === "grid" ? "@3xl:grid-cols-3" : ""}`}>
        {photos.map((i, n) => (
          <li key={n} className={composition === "showcase" && n === 0 ? "@2xl:row-span-2" : ""}>
            <figure className="m-0">
              <div style={{ background: c.soft, color: c.bg }} className={`relative overflow-hidden ${design.imagery === "product" ? "aspect-square" : design.imagery === "workspace" ? "aspect-[3/2]" : "aspect-[4/3]"} ${l.radius}`}>
                <img src={i.image.thumbUrl} alt={i.image.alt || i.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="size-full object-cover" />
              </div>
              <figcaption className="mt-1 text-[11px]" style={{ color: palette.muted }}>
                <a href={i.image.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">{creditLine(i.image)}</a>
                {i.image.licenseUrl && <> · <a href={i.image.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline">licence</a></>}
              </figcaption>
            </figure>
            <p className="mt-2 text-sm font-semibold">{i.title}</p>
            {i.text && <p style={{ color: palette.muted }} className="text-sm">{i.text}</p>}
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
            {i.text && <p style={{ color: palette.muted }} className="mt-1 text-sm">{i.text}</p>}
          </li>
        ))}
      </ol>
    );
  }
  if (s.type === "faq") {
    return <FaqItems s={s} l={l} palette={palette} />;
  }
  return (
    <ul className="mt-6 grid gap-4 @md:grid-cols-2 @4xl:grid-cols-3">
      {s.items.map((i, n) => (
        <li key={n} className={`p-5 ${l.card} ${l.radius}`}>
          <p className="font-semibold">{s.type === "testimonials" ? `“${i.text}”` : i.title}</p>
            {s.type === "testimonials" ? <p style={{ color: palette.muted }} className="mt-2 text-sm">— {i.title}</p> : i.text && <p style={{ color: palette.muted }} className="mt-1 text-sm">{i.text}</p>}
          {i.price && <p style={{ color: c.bg }} className="mt-2 text-sm font-semibold">{i.price}</p>}
        </li>
      ))}
    </ul>
  );
}

function FaqItems({ s, l, palette }: { s: PlanSection; l: L; palette: SitePalette }) {
  // The preview FAQ is a working accordion, like the built site
  // (2026-12-01): tap a question and its answer opens. It used to
  // render every answer at once with nothing to tap, so the draft
  // review never showed the accordion at all.
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (n: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  return (
    <div className="mt-6 max-w-2xl space-y-3">
      {s.items.map((i, n) => (
        <div key={n} className={`overflow-hidden ${l.card} ${l.radius}`}>
          <button
            type="button"
            aria-expanded={open.has(n)}
            onClick={() => toggle(n)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left font-semibold"
          >
            {i.title}
            <ChevronDown className={`size-4 shrink-0 transition-transform ${open.has(n) ? "rotate-180" : ""}`} aria-hidden />
          </button>
          {open.has(n) && i.text && (
            <p style={{ color: palette.muted }} className="px-4 pb-4 text-sm leading-relaxed">{i.text}</p>
          )}
        </div>
      ))}
    </div>
  );
}

// Full-bleed photo interlude, the preview side of the built site's
// interlude section: a near-full-screen photo with a review over it.
// Static here — the built site adds the parallax drift and the
// delayed text rise; the preview shows the same photo and quote.
function InterludePreview({ thumbUrl, alt, quote, attribution }: { thumbUrl: string; alt: string; quote: string; attribution: string }) {
  return (
    <section aria-label="Customer review" className="relative flex min-h-[70vh] items-center justify-center overflow-hidden bg-slate-900 text-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={thumbUrl} alt={alt} loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/20 to-black/55" aria-hidden />
      <div className="relative z-10 max-w-2xl px-6 py-16 text-center">
        {quote && <blockquote className="font-serif text-[clamp(1.5rem,4cqi,2.25rem)] leading-snug">&ldquo;{quote}&rdquo;</blockquote>}
        {attribution && <p className="mt-4 text-[11px] uppercase tracking-[0.12em] text-white/80">&mdash; {attribution}</p>}
      </div>
    </section>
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

function Section({ s, c, l, alt, form, design, composition, palette, ctas, onCta }: {
  s: PlanSection; c: C; l: L; alt: boolean; form: boolean; design: SiteDesignPlan; composition: SiteComposition;
  palette: SitePalette; ctas: { primary: PreviewCta | null; secondary: PreviewCta | null }; onCta: (targetType: string) => void;
}) {
  const pad = design.spacing === "compact" ? "clamp(2rem, 5cqi, 3.5rem)" : "clamp(3rem, 7cqi, 5.5rem)";
  const headingFont = siteHeadingFont(design);
  // A section CTA is a real button to the draft's primary-action
  // target — never an inert label. No target, no button.
  const ctaButton = (label: string, primary: boolean) => (
    ctas.primary && (
      <button type="button" onClick={() => onCta(ctas.primary!.targetType)}
        style={primary ? { background: c.bg } : { background: "#fff", color: c.bg }}
        className={`mt-5 inline-block px-5 py-2.5 text-sm font-semibold text-white ${l.radius}`}>{label}</button>
    )
  );
  if (s.type === "cta") {
    return (
      <section style={{ background: c.bg, paddingBlock: pad }} className="px-6 text-white @3xl:px-12">
        <h3 style={{ fontFamily: headingFont }} className={`text-[clamp(1.75rem,4cqi,3rem)] ${l.heading}`}>{s.title}</h3>
        {s.body && <p className="mt-2 max-w-xl opacity-90">{s.body}</p>}
        {s.cta && ctaButton(s.cta, false)}
      </section>
    );
  }
  return (
    <section id={`sec-${s.type}`} style={{ background: alt ? l.alt : l.page, color: palette.text, paddingBlock: pad }} className="px-6 @3xl:px-12">
      <h3 style={{ color: c.text, fontFamily: headingFont }} className={`text-[clamp(1.5rem,4cqi,2.5rem)] ${l.heading}`}>{s.title}</h3>
      {s.body && <p style={{ color: palette.muted }} className="mt-3 max-w-[65ch] leading-relaxed">{s.body}</p>}
      <Items s={s} c={c} l={l} composition={composition} design={design} palette={palette} />
      {s.type === "contact" && form && <ContactForm c={c} l={l} />}
      {s.cta && ctaButton(s.cta, true)}
    </section>
  );
}

// The Studio preview and the built site must agree on the hero: style
// "bold" is dark only for fitness/creative businesses — the same rule
// plan-to-spec's resolveDesign uses. A bike shop that asked for "bold"
// got a dark teal hero in the preview while the built site was light,
// so the preview is where the "everything is black" complaint came from.
export function previewLook(plan: SitePlan) {
  const palette = SITE_PALETTE[plan.design.palette];
  const l = { ...LOOK[plan.style], page: palette.page, alt: palette.alt };
  if (l.heroDark && !DARK_FITS_BUSINESS.has(inferBusinessType(plan))) l.heroDark = false;
  return l;
}

export function SitePreview({ plan }: { plan: SitePlan }) {
  const c = ACCENT[plan.accent];
  const palette = SITE_PALETTE[plan.design.palette];
  const l = previewLook(plan);
  const prefersReducedMotion = useReducedMotion() === true;
  const hasRendered = useRef(false);
  useEffect(() => { hasRendered.current = true; }, []);
  const animate = !prefersReducedMotion && plan.design.motion !== "none";
  const nativeTransitions = typeof document !== "undefined"
    && "startViewTransition" in document
    && animate;
  const animatePage = animate && !nativeTransitions;
  const motionDuration = plan.design.motion === "expressive" ? 0.28 : 0.16;
  const [pageKey, setPageKey] = useState(plan.pages[0]?.key ?? "home");
  const [menuOpen, setMenuOpen] = useState(false);
  // The store preview owns the cart (React state + localStorage) and
  // the shop view (catalog / product / checkout / confirmation), so
  // the header cart button, the drawer and the shop sections all
  // share one cart — the owner can add on the home page and check
  // out from the header without losing anything.
  const cart = usePreviewCart(plan.businessName);
  const [storeView, setStoreView] = useState<StoreView>({ page: "catalog" });
  // A CTA that points at a section on another page switches the page,
  // then scrolls to that section once it has rendered.
  const [pendingScroll, setPendingScroll] = useState<string | null>(null);
  const page = plan.pages.find((p) => p.key === pageKey) ?? plan.pages[0]!;
  const single = plan.pages.length === 1;
  // A gallery with no real photo renders no section at all — the same
  // rule the built-site converter applies (a bare "Gallery" heading
  // over an empty grid is the same broken promise as an art tile).
  const sections = composeSections(page.sections, plan.composition, plan.design.primaryAction)
    .filter((s) => s.type !== "gallery" && s.type !== "portfolio" || s.items.some(isPhotoItem));
  // Full-bleed photo interlude (2026-12-01): the converter inserts one
  // mid-way down the home page from the plan's gallery photo + first
  // testimonial — the preview shows the same moment so the draft
  // review and the built site agree. No gallery photo, no interlude.
  const interlude = page.key === "home"
    ? (() => {
        const gallery = plan.pages
          .flatMap((p) => p.sections)
          .find((s) => s.type === "gallery" && s.items.some((i) => i.image?.kind === "photo"));
        const photo = gallery?.items.find((i) => i.image?.kind === "photo");
        if (!photo?.image || photo.image.kind !== "photo") return null;
        const testimonial = plan.pages
          .flatMap((p) => p.sections)
          .find((s) => s.type === "testimonials");
        const quote = testimonial?.items.find((i) => i.text);
        return {
          thumbUrl: photo.image.thumbUrl,
          alt: photo.image.alt || photo.title,
          quote: quote ? quote.text : plan.tagline,
          attribution: quote ? quote.title : "",
        };
      })()
    : null;
  const heroSection = sections[0]?.type === "hero" ? sections[0] : undefined;
  const ctas = previewCtas(plan, heroSection?.cta ?? null);
  const navItems = single
    ? sections.filter((s) => s.type !== "hero" && s.type !== "cta").map((s) => ({ key: s.type, label: s.title.split(" ").slice(0, 2).join(" ") }))
    : plan.pages.map((p) => ({ key: p.key, label: p.label }));
  const go = (key: string) => {
    setMenuOpen(false);
    // Leaving a product page resets the shop to its catalog, so a
    // stale product detail never greets the owner on another page —
    // but a checkout or confirmation in progress is never reset.
    setStoreView((v) => (v.page === "product" ? { page: "catalog" } : v));
    if (single) document.getElementById(`sec-${key}`)?.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
    else {
      const update = () => setPageKey(key);
      const doc = document as Document & { startViewTransition?: (callback: () => void) => unknown };
      if (nativeTransitions && typeof doc.startViewTransition === "function") {
        try { doc.startViewTransition(update); } catch { update(); }
      } else update();
    }
  };

  // CTA navigation: scroll to the target section on this page, or
  // switch to the page that has it and scroll once it renders.
  useEffect(() => {
    if (!pendingScroll) return;
    document.getElementById(`sec-${pendingScroll}`)?.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
    setPendingScroll(null);
  }, [pageKey, pendingScroll, prefersReducedMotion]);
  const goToSection = (type: string) => {
    setMenuOpen(false);
    // "Shop now" goes to the shop page, not the home page's featured
    // shop section — the first page with a shop section is Home.
    const targetPage = type === "shop"
      ? (plan.pages.find((p) => p.key === "shop") ?? plan.pages.find((p) => p.sections.some((s) => s.type === type)))
      : plan.pages.find((p) => p.sections.some((s) => s.type === type));
    if (!targetPage) return;
    if (targetPage.key === page.key) {
      document.getElementById(`sec-${type}`)?.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
    } else {
      setPendingScroll(type);
      setPageKey(targetPage.key);
    }
  };

  return (
    <div className="@container overflow-hidden" data-testid="site-preview" data-composition={plan.composition} data-palette={plan.design.palette}
      style={{ background: palette.page, color: palette.text, fontFamily: "var(--font-site-body)" }}>
      {plan.demoMode && (
        <p role="note" className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-xs font-semibold text-amber-950">
          Demo preview — fictional illustrative content, not a real business offer.
        </p>
      )}
      {plan.store?.announcement && (
        <p role="note" style={{ background: c.bg }} className="px-4 py-2 text-center text-xs font-semibold text-white">
          {plan.store.announcement}
        </p>
      )}
      <header style={{ background: l.page }} className="relative border-b border-slate-200 px-6 @3xl:px-12">
        <nav aria-label={`${plan.businessName} main`} className="flex h-16 items-center justify-between gap-4">
          <span style={{ color: c.text, fontFamily: siteHeadingFont(plan.design) }} className={`truncate text-lg ${l.heading}`}>{plan.businessName}</span>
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
          <div className="flex items-center gap-2">
            {plan.store && <StoreCartButton cart={cart} c={c} />}
            <button type="button" className="inline-flex size-10 items-center justify-center rounded-md text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 @2xl:hidden" aria-expanded={menuOpen} aria-controls="site-mobile-navigation" aria-label={menuOpen ? "Close menu" : "Open menu"} onClick={() => setMenuOpen((o) => !o)}>
              {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </nav>
        <AnimatePresence initial={false}>
        {menuOpen && (
          <motion.ul id="site-mobile-navigation" initial={animate ? { opacity: 0, height: 0 } : false}
            animate={{ opacity: 1, height: "auto" }} exit={animate ? { opacity: 0, height: 0 } : undefined}
            transition={{ duration: motionDuration }} className="border-t border-slate-200 py-2 @2xl:hidden">
            {navItems.map((n) => (
              <li key={n.key}>
                <button type="button" onClick={() => go(n.key)} aria-current={!single && n.key === page.key ? "page" : undefined}
                  className="block min-h-11 w-full py-3 text-left text-sm font-medium text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2">{n.label}</button>
              </li>
            ))}
          </motion.ul>
        )}
        </AnimatePresence>
      </header>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={page.key} initial={hasRendered.current && animatePage ? { opacity: 0, y: 8 } : false}
          animate={{ opacity: 1, y: 0 }} exit={animatePage ? { opacity: 0, y: -4 } : undefined}
          transition={{ duration: motionDuration }} onAnimationComplete={() => { hasRendered.current = true; }}>
          {(() => {
            const nodes = sections.map((s, i) => {
              // A shop section renders the working store preview, not a
              // static section: the owner browses, adds to cart and
              // checks out here. On Home it leads with the featured
              // product; on the Shop page it is the full catalog.
              if (s.type === "shop" && plan.store) {
                const pad = plan.design.spacing === "compact" ? "clamp(2rem, 5cqi, 3.5rem)" : "clamp(3rem, 7cqi, 5.5rem)";
                return (
                  <section key={`${page.key}-${i}`} id="sec-shop" style={{ background: i % 2 === 0 ? l.alt : l.page, color: palette.text, paddingBlock: pad }} className="px-6 @3xl:px-12">
                    <h3 style={{ color: c.text, fontFamily: siteHeadingFont(plan.design) }} className={`text-[clamp(1.5rem,4cqi,2.5rem)] ${l.heading}`}>{s.title}</h3>
                    {s.body && <p style={{ color: palette.muted }} className="mt-3 max-w-[65ch] leading-relaxed">{s.body}</p>}
                    <div className="mt-6">
                      <StorePreview
                        plan={plan} c={c} l={l} palette={palette}
                        featured={page.key !== "shop"}
                        cart={cart} view={storeView} onView={setStoreView}
                        onShopAll={page.key === "shop" ? undefined : () => go("shop")}
                      />
                    </div>
                  </section>
                );
              }
              return i === 0 && (s.type === "hero" || page.key === plan.pages[0]?.key)
                ? <Hero key={`${page.key}-${i}`} s={s} c={c} l={l} name={plan.businessName} design={plan.design} composition={plan.composition} ctas={ctas} onCta={goToSection} />
                : <Section key={`${page.key}-${i}`} s={s} c={c} l={l} alt={i % 2 === 0} form={plan.contactForm} design={plan.design} composition={plan.composition} palette={palette} ctas={ctas} onCta={goToSection} />;
            });
            if (interlude) {
              nodes.splice(Math.max(1, Math.floor(nodes.length / 2)), 0, (
                <InterludePreview key={`${page.key}-interlude`} thumbUrl={interlude.thumbUrl} alt={interlude.alt} quote={interlude.quote} attribution={interlude.attribution} />
              ));
            }
            return nodes;
          })()}
        </motion.div>
      </AnimatePresence>
      <footer style={{ background: c.text }} className="px-6 py-8 text-sm text-white/80 @3xl:px-12">
        <p style={{ fontFamily: siteHeadingFont(plan.design) }} className="font-semibold text-white">{plan.businessName}</p>
        {plan.tagline && <p className="mt-1">{plan.tagline}</p>}
      </footer>
      {plan.store && (
        <StoreCartDrawer
          plan={plan} cart={cart} c={c} l={l}
          onCheckout={() => {
            cart.setDrawerOpen(false);
            setStoreView({ page: "checkout" });
            setPageKey("shop");
          }}
        />
      )}
    </div>
  );
}
