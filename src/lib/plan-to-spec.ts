// Studio plan → backend site spec converter.
// A saved Studio draft (SitePlan) becomes the spec the backend renderer
// (backend/src/site/build.js) builds a static site from, so it can be
// zipped and downloaded. Pure and deterministic: no network, no model,
// no invented contact details — every fact comes from the plan's own
// request, and every photo from the plan's attached Openverse images.
//
// The spec must pass backend validateSpec (backend/src/site/spec.js):
// every page opens with a hero and ends with a footer, the menu section
// only appears for restaurant business types, every declared image is
// referenced, and no banned phrase appears anywhere.
import {
  defaultPresetFor,
  getPreset,
  presetDesign,
  type SpecDesign,
} from "../../backend/src/site/design/presets.js";
import { pickMotionEffects } from "./motion";
import { COLOR_OPTIONS } from "./website-request";
import type { PhotoImage } from "./site-images";
import type { PlanItem, PlanSection, SitePlan } from "./site-plan";

/** A photo the route can fetch and hand to buildSite as a real file. */
export interface BuildImageInput {
  id: string;
  /** The photo's https URL; the route downloads it into the ZIP. */
  url: string;
  slot: string;
  alt: string;
  credit: {
    photographer: string;
    provider: string;
    sourceUrl: string;
    license: string;
  };
}

export interface ConvertedSite {
  /** The backend spec (see backend/src/site/spec.js). */
  spec: Record<string, unknown>;
  /** Photos referenced by the spec, in the shape buildSite takes. */
  images: BuildImageInput[];
}

export interface PlanToSpecOptions {
  /** Image ids whose bytes the caller could fetch. Any other plan photo
   *  is left out of the spec entirely (no placeholder, no dead img). */
  availableImageIds?: Set<string>;
  /** Whether the owner connected a Stripe key for this site (design doc
   *  §2C). Carried on spec.meta so buildSite can render real Checkout
   *  buttons; only ever a boolean, never the key. */
  paymentsConfigured?: boolean;
  /** The owner's analytics settings (connectors plan §4.1). Carried on
   *  spec.meta so buildSite can bake the GA tag + verification meta
   *  into the built HTML; blank values are dropped, never emitted. */
  analytics?: { ga4MeasurementId?: string | null; googleSiteVerification?: string | null };
}

type Section = Record<string, unknown>;

// ── Contact extraction (same rules as backend cta-targets.js) ──────────
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_CANDIDATE_RE = /\+?\d[\d\s().-]{5,}\d/g;

function extractContact(text: string): { phone: string | null; email: string | null } {
  const out = { phone: null as string | null, email: null as string | null };
  const email = text.match(EMAIL_RE);
  if (email) out.email = email[0];
  for (const candidate of text.match(PHONE_CANDIDATE_RE) || []) {
    const digits = candidate.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) {
      out.phone = candidate.trim();
      break;
    }
  }
  return out;
}

// ── Contrast (same WCAG formula as backend design/palette.js) ──────────
function linearize(c: number): number {
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(hex.toLowerCase());
  if (!m) return 0;
  const r = parseInt(m[1] ?? "00", 16) / 255;
  const g = parseInt(m[2] ?? "00", 16) / 255;
  const b = parseInt(m[3] ?? "00", 16) / 255;
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}
function contrastRatio(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  const light = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (light + 0.05) / (dark + 0.05);
}

const words = (s: string): string[] => s.trim().split(/\s+/).filter(Boolean);
/** Hero headings may be at most 9 words (spec validator). */
const heroHeading = (title: string, fallback: string): string => {
  const w = words(title);
  if (w.length === 0) return fallback;
  return w.length <= 9 ? w.join(" ") : fallback;
};

// Price anchoring (Charles Liu "Psychology Principles" reel,
// 2026-12-02): when a services/menu section carries two or more real
// prices, the body gains one honest line — "Prices from $X." — so the
// first price a visitor sees anchors the rest. Only prices already in
// the plan (checkPlan strips invented ones upstream), never invented;
// mixed currencies skip the line rather than guessing one.
const PRICE_RE = /([€£$¥]?)\s*([\d,]+(?:\.\d+)?)/;
function priceRangeLine(items: PlanItem[]): string {
  const parsed: Array<{ symbol: string; value: number; decimals: number }> = [];
  for (const item of items) {
    if (!item.price) continue;
    const m = PRICE_RE.exec(item.price);
    if (!m) continue;
    const value = Number(m[2]!.replace(/,/g, ""));
    if (!Number.isFinite(value)) continue;
    parsed.push({ symbol: m[1] ?? "", value, decimals: (m[2]!.split(".")[1] ?? "").length });
  }
  if (parsed.length < 2) return "";
  if (new Set(parsed.map((p) => p.symbol)).size !== 1) return "";
  const symbol = parsed[0]!.symbol;
  const min = Math.min(...parsed.map((p) => p.value));
  const decimals = parsed.some((p) => p.decimals > 0);
  const formatted = min.toLocaleString("en-US", {
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return ` Prices from ${symbol}${formatted}.`;
}
/** The anchoring line for a section, or "" when it does not apply. */
const anchorLine = (body: string, items: PlanItem[]): string =>
  /prices from/i.test(body) ? "" : priceRangeLine(items);

// ── Business type ───────────────────────────────────────────────────────
const BUSINESS_KEYWORDS: Array<[RegExp, string]> = [
  [/restaurant|caf[eé]|bakery|coffee|pizza|food|diner|bistro/i, "restaurant"],
  [/gym|fitness|yoga|pilates|crossfit/i, "fitness"],
  [/clinic|dental|health|therap|physio|massage|chiropract/i, "health"],
  [/software|saas|\btech\b|app development|startup/i, "tech"],
  [/shop|store|retail|boutique|e-?commerce/i, "retail"],
  [/design|photo|studio|creative|artist|art\b/i, "creative"],
  [/charity|non-?profit|foundation/i, "nonprofit"],
  [/law|account|consult|financ|real estate|insurance/i, "professional"],
];

export function inferBusinessType(plan: SitePlan): string {
  if (plan.sections.some((s) => s.type === "menu")) return "restaurant";
  const haystack = [plan.request?.industry ?? "", plan.request?.description ?? ""].join(" ");
  for (const [re, type] of BUSINESS_KEYWORDS) {
    if (re.test(haystack)) return type;
  }
  return "service";
}

// ── Design: preset base, then the plan's own choices ────────────────────
// Style is a vibe, not a theme: it picks within the light presets, and
// "bold" only reaches the dark midnight-bold preset for business types
// where dark genuinely fits (fitness, creative). A local-service business
// (bike shop, plumber, taxi) that asked for "bold" lands on its
// business default — warm-local, light and photo-forward — never on a
// near-black page by default. The business default is the fallback for
// every style that names no preset ("clean" included).
export const DARK_FITS_BUSINESS = new Set(["fitness", "creative"]);

function resolveDesign(plan: SitePlan, businessType: string): SpecDesign {
  const byStyle =
    plan.style === "bold"
      ? DARK_FITS_BUSINESS.has(businessType)
        ? getPreset("midnight-bold")
        : null
      : plan.style === "warm"
        ? getPreset("warm-local")
        : plan.style === "elegant"
          ? getPreset("clean-studio")
          : plan.style === "muted"
            ? getPreset("bone-studio")
            : null;
  const base = byStyle ?? defaultPresetFor({ businessType });
  const design = presetDesign(base);
  // The plan's own density and motion win over the preset. Motion is
  // never "none": every site ships transitions, so a stale or model
  // written "none" falls back to "subtle" instead of shipping a
  // motionless site (2026-12-01). The spec only carries "subtle" —
  // the plan keeps "expressive" for the preview, the spec normalizes
  // it here, as before.
  design.density = plan.density === "compact" ? "compact" : "airy";
  design.motion = "subtle";
  // Curated motion vocabulary for this site (src/lib/motion.ts):
  // picked deterministically from the plan, so two businesses never
  // move the same way and the gate can verify the pick landed.
  design.motionEffects = pickMotionEffects(plan);
  // The plan's accent colours the preset. The accent role is never
  // contrast-checked; the brand role is, so a light accent on a light
  // ground keeps the preset brand instead of failing validation.
  const accentHex =
    COLOR_OPTIONS.find((c) => c.id === plan.accent)?.hex ?? null;
  if (accentHex) {
    design.palette = { ...design.palette, accent: accentHex };
    if (contrastRatio(accentHex, design.palette.bg) >= 3) {
      design.palette = { ...design.palette, brand: accentHex };
    }
  }
  return design;
}

// ── Images: one deterministic walk, shared by spec + build inputs ──────
interface RegisteredImage extends BuildImageInput {
  query: string;
  purpose: string;
}

function collectImages(plan: SitePlan): {
  list: RegisteredImage[];
  byPhoto: Map<PhotoImage, string>;
} {
  const list: RegisteredImage[] = [];
  const byPhoto = new Map<PhotoImage, string>();
  let n = 0;
  const register = (
    photo: PhotoImage,
    pageKey: string,
    section: PlanSection,
    item: PlanItem | null,
  ): void => {
    n += 1;
    const id = `img-${n}`;
    byPhoto.set(photo, id);
    const slot = item
      ? `${pageKey}-${section.type}-item`
      : `${pageKey}-${section.type}`;
    list.push({
      id,
      // The thumbnail, not the full original: this URL is what the
      // deploy/ZIP downloader fetches, and the deploy POSTs every file
      // base64-encoded in a single JSON body to Vercel, which caps the
      // request at 10 MB. Full originals (several MB each) blew that
      // limit the moment photos actually downloaded — "Request body too
      // large" on the first redeploy with real photos (live 2026-11-29).
      // The thumbnail is what the site displays anyway (Openverse
      // ~600px, Commons 1600px), so the built site matches the preview.
      url: photo.thumbUrl,
      slot,
      alt: photo.alt || item?.title || section.title || plan.businessName,
      credit: {
        photographer: photo.creator,
        provider: photo.source === "commons" ? "Wikimedia Commons" : "openverse",
        sourceUrl: photo.sourceUrl,
        license: `${photo.license}${photo.licenseVersion ? ` ${photo.licenseVersion}` : ""}`,
      },
      query: item?.imageQuery || section.imageQuery || section.title || plan.businessName,
      purpose: `Photo for the ${section.type} section`,
    });
  };
  for (const page of plan.pages) {
    for (const section of page.sections) {
      if (section.image?.kind === "photo") register(section.image, page.key, section, null);
      for (const item of section.items) {
        if (item.image?.kind === "photo") register(item.image, page.key, section, item);
      }
    }
  }
  return { list, byPhoto };
}

// ── Section mapping ─────────────────────────────────────────────────────
const CONTACT_FIELDS = [
  { name: "name", label: "Your name", type: "text", required: true },
  { name: "email", label: "Email", type: "email", required: true },
  { name: "phone", label: "Phone", type: "tel", required: false },
  { name: "message", label: "Your message", type: "textarea", required: true },
];
const DELIVERED_CONTACT = "Thanks! Your message has been sent.";
const DELIVERED_BOOKING = "Thanks! Your booking request has been received.";

// Alternate variants, so three identical type+variant sections in a row
// (which the validator rejects) never happen.
const ALT_VARIANTS: Record<string, string[]> = {
  services: ["grid-cards", "numbered-list", "alternating-rows"],
  gallery: ["masonry", "grid", "carousel"],
  feature: ["image-left", "image-right", "stacked"],
  testimonials: ["cards", "quote-large", "carousel"],
  process: ["steps-horizontal", "steps-vertical", "steps-stacked"],
  cta: ["band", "card"],
  contact: ["form-split", "form-centered"],
  menu: ["two-column-list", "categories-tabs"],
  stats: ["row", "band"],
};

function pickVariant(
  type: string,
  preferred: string,
  recent: Array<{ type: string; variant: string }>,
): string {
  const lastTwo = recent.slice(-2);
  if (
    lastTwo.length === 2 &&
    lastTwo[0]?.type === type &&
    lastTwo[1]?.type === type &&
    lastTwo[0]?.variant === preferred &&
    lastTwo[1]?.variant === preferred
  ) {
    const alt = (ALT_VARIANTS[type] ?? []).find((v) => v !== preferred);
    if (alt) return alt;
  }
  return preferred;
}

interface MapCtx {
  plan: SitePlan;
  imageIdFor: (section: PlanSection, item?: PlanItem) => string | null;
  contact: { phone: string | null; email: string | null };
  recent: Array<{ type: string; variant: string }>;
  contactUsed: boolean;
  bookingUsed: boolean;
  /** Running count of rendered contact forms, for spec.forms ids. */
  formCounter: { n: number };
  contactFormIds: string[];
}

function mapSection(section: PlanSection, ctx: MapCtx): Section | null {
  const { plan } = ctx;
  const title = section.title || "";
  const body = section.body || "";
  switch (section.type) {
    case "hero": {
      const imageId = ctx.imageIdFor(section);
      const content: Record<string, unknown> = {
        heading: heroHeading(title, plan.businessName),
        body,
      };
      if (imageId) {
        content.imageId = imageId;
        content.imageAlt = section.image?.kind === "photo" ? section.image.alt || title : title;
      }
      // The label is the plan's own CTA wording; the href is still
      // resolved by the backend from the sections that really exist.
      if (section.cta && (plan.design.primaryAction === "book" || plan.design.primaryAction === "contact")) {
        content.primaryCtaLabel = section.cta;
      }
      const variant =
        plan.design.layout === "editorial" && imageId
          ? "editorial"
          : imageId
            ? "split-image"
            : "centered";
      return { type: "hero", variant, content };
    }
    case "about": {
      const imageId = ctx.imageIdFor(section);
      const content: Record<string, unknown> = { heading: title || "About", body };
      if (imageId) {
        content.imageId = imageId;
        content.imageAlt = section.image?.kind === "photo" ? section.image.alt || title : title;
      }
      return {
        type: "feature",
        variant: imageId ? "image-left" : "stacked",
        content,
      };
    }
    case "services": {
      return {
        type: "services",
        variant: pickVariant("services", "grid-cards", ctx.recent),
        content: {
          heading: title || "Our services",
          body: body + anchorLine(body, section.items),
          items: section.items
            .filter((i) => i.title || i.text)
            .map((i) => ({
              title: i.title,
              body: i.price ? `${i.text} — ${i.price}` : i.text,
            })),
        },
      };
    }
    case "menu": {
      return {
        type: "menu",
        variant: pickVariant("menu", "two-column-list", ctx.recent),
        content: {
          heading: title || "Menu",
          body: body + anchorLine(body, section.items),
          items: section.items
            .filter((i) => i.title || i.text)
            .map((i) => ({ name: i.title, price: i.price ?? "", description: i.text })),
        },
      };
    }
    case "portfolio": {
      const imaged = section.items.filter((i) => ctx.imageIdFor(section, i));
      if (imaged.length > 0) {
        return {
          type: "gallery",
          variant: pickVariant("gallery", "masonry", ctx.recent),
          content: {
            heading: title || "Our work",
            body,
            items: imaged.map((i) => ({
              imageId: ctx.imageIdFor(section, i),
              alt: i.image?.kind === "photo" ? i.image.alt || i.title : i.title,
              caption: i.text ? (i.title ? `${i.title} — ${i.text}` : i.text) : i.title,
            })),
          },
        };
      }
      // No photos attached: keep the work as a list rather than an
      // empty gallery.
      return {
        type: "services",
        variant: pickVariant("services", "grid-cards", ctx.recent),
        content: {
          heading: title || "Our work",
          body,
          items: section.items
            .filter((i) => i.title || i.text)
            .map((i) => ({ title: i.title, body: i.text })),
        },
      };
    }
    case "process": {
      return {
        type: "process",
        variant: pickVariant("process", "steps-horizontal", ctx.recent),
        content: {
          heading: title || "How it works",
          body,
          steps: section.items
            .filter((i) => i.title || i.text)
            .map((i) => ({ title: i.title, body: i.text })),
        },
      };
    }
    case "hours": {
      // No backend hours type: the stats row lists each day's hours.
      return {
        type: "stats",
        variant: pickVariant("stats", "row", ctx.recent),
        content: {
          heading: title || "Opening hours",
          body,
          items: section.items
            .filter((i) => i.title || i.text)
            .map((i) => ({ value: i.text, label: i.title })),
        },
      };
    }
    case "gallery": {
      const imaged = section.items.filter((i) => ctx.imageIdFor(section, i));
      if (imaged.length === 0) return null;
      return {
        type: "gallery",
        variant: pickVariant("gallery", "masonry", ctx.recent),
        content: {
          heading: title || "Gallery",
          body,
          items: imaged.map((i) => ({
            imageId: ctx.imageIdFor(section, i),
            alt: i.image?.kind === "photo" ? i.image.alt || i.title : i.title,
            caption: i.text ? (i.title ? `${i.title} — ${i.text}` : i.text) : i.title,
          })),
        },
      };
    }
    case "testimonials": {
      const quotes = section.items
        .filter((i) => i.text)
        .map((i) => ({ text: i.text, name: i.title || "", role: "" }));
      if (quotes.length === 0) {
        // Fall back to quoted segments in the body ("..." — Name).
        for (const m of body.matchAll(/"([^"]+)"\s*[—–-]\s*([^,.\n]{1,60})/g)) {
          quotes.push({ text: m[1] ?? "", name: (m[2] ?? "").trim(), role: "" });
        }
      }
      if (quotes.length === 0) return null;
      return {
        type: "testimonials",
        variant: pickVariant("testimonials", "cards", ctx.recent),
        content: { heading: title || "What people say", body, quotes },
      };
    }
    case "faq": {
      return {
        type: "faq",
        variant: "accordion",
        content: {
          heading: title || "Frequently asked questions",
          body,
          items: section.items
            .filter((i) => i.title || i.text)
            .map((i) => ({ question: i.title, answer: i.text })),
        },
      };
    }
    case "contact": {
      if (!plan.contactForm) {
        // A contact page with no form: details and copy, no form.
        const content: Record<string, unknown> = { heading: title || "Get in touch", body };
        const details = contactDetailsLine(ctx.contact);
        if (details) content.body = body ? `${body}\n${details}` : details;
        return { type: "feature", variant: "stacked", content };
      }
      if (ctx.contactUsed) {
        // One form per page: a second contact section becomes copy.
        return {
          type: "feature",
          variant: "stacked",
          content: { heading: title || "Get in touch", body },
        };
      }
      ctx.contactUsed = true;
      ctx.formCounter.n += 1;
      const formId = `contact-${ctx.formCounter.n}`;
      ctx.contactFormIds.push(formId);
      const content: Record<string, unknown> = {
        heading: title || "Get in touch",
        body,
        form: {
          id: formId,
          fields: CONTACT_FIELDS,
          submitLabel: "Send message",
          successMessage: DELIVERED_CONTACT,
        },
      };
      const details = contactDetailsLine(ctx.contact);
      if (details) content.details = details;
      return { type: "contact", variant: pickVariant("contact", "form-split", ctx.recent), content };
    }
    case "cta": {
      const content: Record<string, unknown> = { heading: title || "Get started", body };
      if (section.cta) content.buttonLabel = section.cta;
      // No buttonHref: the backend falls back to the resolved primary
      // CTA, so the button never points at "#".
      return { type: "cta", variant: pickVariant("cta", "band", ctx.recent), content };
    }
    default:
      return null;
  }
}

function contactDetailsLine(contact: { phone: string | null; email: string | null }): string {
  const parts: string[] = [];
  if (contact.email) parts.push(`Email ${contact.email}`);
  if (contact.phone) parts.push(`Phone ${contact.phone}`);
  return parts.join(" · ");
}

function contactFormSection(formId: string): Section {
  return {
    type: "contact",
    variant: "form-split",
    content: {
      heading: "Get in touch",
      body: "Send us a message.",
      form: {
        id: formId,
        fields: CONTACT_FIELDS,
        submitLabel: "Send message",
        successMessage: DELIVERED_CONTACT,
      },
    },
  };
}

function bookingSection(plan: SitePlan): Section {
  const services = plan.sections
    .filter((s) => s.type === "services")
    .flatMap((s) => s.items.map((i) => i.title))
    .filter(Boolean)
    .slice(0, 8);
  return {
    type: "booking",
    variant: "inline-form",
    content: {
      heading: "Book now",
      body: "Request an appointment — pick a date and time that works for you.",
      services,
      form: {
        id: "booking-1",
        fields: [{ name: "date", label: "Date", type: "date", required: true }],
        submitLabel: "Request booking",
        successMessage: DELIVERED_BOOKING,
      },
    },
  };
}

/** The Studio plan's goal is bookings: the plan has no booking section
 *  type (bookings target the contact form in Studio), so the spec gains
 *  one — plus the contact form, which is how the booking is delivered. */
function wantsBooking(plan: SitePlan): boolean {
  return plan.design.primaryAction === "book" || plan.request?.goal === "bookings";
}

// ── The converter ───────────────────────────────────────────────────────
export function planToSpec(
  plan: SitePlan,
  projectId: string,
  options: PlanToSpecOptions = {},
): ConvertedSite {
  const businessType = inferBusinessType(plan);
  const design = resolveDesign(plan, businessType);
  const contact = extractContact(
    [plan.request?.facts ?? "", plan.request?.description ?? "", plan.request?.mustInclude ?? ""].join("\n"),
  );

  // Register photos once; an unavailable photo (fetch failed upstream)
  // is dropped from the spec and from the build inputs alike.
  const { list: registered, byPhoto } = collectImages(plan);
  const available = options.availableImageIds;
  const usable = available
    ? registered.filter((img) => available.has(img.id))
    : registered;
  const usableIds = new Set(usable.map((i) => i.id));

  // The id for a plan photo, from the same registration the spec's
  // images list was built from — so ids can never drift when a section
  // is dropped during mapping.
  const imageIdFor = (section: PlanSection, item?: PlanItem): string | null => {
    const photo = item ? item.image : section.image;
    if (!photo || photo.kind !== "photo") return null;
    const id = byPhoto.get(photo);
    return id && usableIds.has(id) ? id : null;
  };

  const pageSlugs = plan.pages.map((p) =>
    p.key === "home" ? "index" : p.key === "index" ? "index-page" : p.key,
  );
  const navLinks = plan.pages.map((p, i) => ({
    label: p.label,
    href: pageSlugs[i] === "index" ? "/" : `${pageSlugs[i]}.html`,
  }));
  const footerNotice = plan.demoMode
    ? "Demo preview — the details on this site are fictional illustrations."
    : "";

  const primaryAction =
    plan.design.primaryAction === "book" ? "book" : "contact";

  // Every page closes with a call-to-action band (2026-12-01): inner
  // pages used to end after their one section, so they read as stubs
  // next to the full home page. The band reuses the plan's own CTA
  // copy (the home page's, when the model wrote one); a page that
  // already has a CTA keeps its own. When the plan has no CTA at all,
  // the band is built from the tagline and the home hero's button.
  const planCta = plan.pages.flatMap((p) => p.sections).find((s) => s.type === "cta") ?? null;
  const homeHeroCta = plan.pages[0]?.sections.find((s) => s.type === "hero")?.cta ?? null;
  const fallbackCta: PlanSection = {
    type: "cta",
    title: "Get started",
    body: plan.tagline,
    items: [],
    cta: homeHeroCta ?? (primaryAction === "book" ? "Book now" : "Get in touch"),
    imageQuery: null,
  };

  let renderedContactForm = false;
  let renderedBooking = false;
  // One running count across pages, so every rendered contact form gets
  // its own spec.forms entry.
  const formCounter = { n: 0 };
  const contactFormIds: string[] = [];
  // A requested contact form with no contact section anywhere: the home
  // page gains one. Decided up front, so the home page does not append
  // a form when a later page already carries the contact section.
  const hasContactSection =
    plan.contactForm &&
    plan.pages.some((p) => p.sections.some((s) => s.type === "contact"));

  const pages = plan.pages.map((page, pi) => {
    const slug = pageSlugs[pi]!;
    const recent: Array<{ type: string; variant: string }> = [];
    const ctx: MapCtx = {
      plan,
      imageIdFor,
      contact,
      recent,
      contactUsed: false,
      bookingUsed: false,
      formCounter,
      contactFormIds,
    };
    const converted: Section[] = [];
    const push = (s: Section | null) => {
      if (!s) return;
      converted.push(s);
      recent.push({ type: String(s.type), variant: String(s.variant) });
      if (s.type === "contact") renderedContactForm = true;
      if (s.type === "booking") renderedBooking = true;
    };

    const hasHero = page.sections.some((s) => s.type === "hero");
    if (!hasHero) {
      push({
        type: "hero",
        variant: "centered",
        content: {
          heading: heroHeading(page.label, plan.businessName),
          body: page.key === "home" ? plan.tagline : "",
        },
      });
    }
    for (const section of page.sections) push(mapSection(section, ctx));

    // Bookings goal: booking form before the contact form (or footer).
    if (wantsBooking(plan) && page.key === "home" && !renderedBooking) {
      const booking = bookingSection(plan);
      const contactAt = converted.findIndex((s) => s.type === "contact");
      if (contactAt >= 0) converted.splice(contactAt, 0, booking);
      else converted.push(booking);
      renderedBooking = true;
      recent.push({ type: "booking", variant: "inline-form" });
    }
    // A requested contact form with no contact section anywhere yet.
    if (plan.contactForm && !hasContactSection && !renderedContactForm && page.key === "home") {
      formCounter.n += 1;
      const formId = `contact-${formCounter.n}`;
      contactFormIds.push(formId);
      const form = contactFormSection(formId);
      const details = contactDetailsLine(contact);
      if (details) (form.content as Record<string, unknown>).details = details;
      converted.push(form);
      renderedContactForm = true;
    }

    // Full-bleed photo interlude (2026-12-01): mid-way down the home
    // page, a near-full-screen photo with a review fading in over it
    // as you scroll — the photo keeps drifting (parallax) while the
    // text arrives a beat later. Built from the plan's own gallery
    // photo + first testimonial (or the tagline when there is no
    // testimonial); no photo, no interlude.
    if (page.key === "home") {
      const gallery = plan.pages
        .flatMap((p) => p.sections)
        .find((s) => s.type === "gallery" && s.items.some((i) => ctx.imageIdFor(s, i)));
      const galleryPhoto = gallery?.items.find((i) => ctx.imageIdFor(gallery, i));
      if (gallery && galleryPhoto) {
        const imageId = ctx.imageIdFor(gallery, galleryPhoto);
        const testimonial = plan.pages
          .flatMap((p) => p.sections)
          .find((s) => s.type === "testimonials");
        const quote = testimonial?.items.find((i) => i.text);
        if (imageId) {
          converted.splice(Math.max(1, Math.floor(converted.length / 2)), 0, {
            type: "interlude",
            variant: "fullbleed",
            // The pin timeline in fx-kit.js owns this section's motion:
            // motion "none" keeps the scroll-reveal CSS from hiding it
            // (opacity 0 until .revealed), which would fight the pin.
            motion: "none",
            content: {
              imageId,
              imageAlt:
                galleryPhoto.image?.kind === "photo"
                  ? galleryPhoto.image.alt || galleryPhoto.title
                  : galleryPhoto.title,
              quote: quote ? quote.text : plan.tagline,
              attribution: quote ? quote.title : "",
            },
          });
          recent.push({ type: "interlude", variant: "fullbleed" });
        }
      }
    }

    // Every page closes with the call-to-action band (see above): a
    // page that already carries one keeps its own.
    if (!converted.some((s) => s.type === "cta")) {
      push(mapSection(planCta ?? fallbackCta, ctx));
    }

    converted.push({
      type: "footer",
      variant: "minimal",
      content: { brand: plan.businessName, links: navLinks, notice: footerNotice },
    });

    return {
      slug,
      title: page.label,
      description: plan.seo.description || plan.tagline,
      sections: [
        { type: "nav", variant: "split", content: { brand: plan.businessName, links: navLinks } },
        ...converted,
      ],
    };
  });

  const forms: Array<Record<string, unknown>> = [];
  for (const formId of contactFormIds) {
    forms.push({
      id: formId,
      purpose: "General enquiry",
      fields: CONTACT_FIELDS,
      submitLabel: "Send message",
      successMessage: DELIVERED_CONTACT,
    });
  }
  if (renderedBooking) {
    forms.push({
      id: "booking-1",
      purpose: "Booking request",
      fields: [
        { name: "date", label: "Date", type: "date", required: true },
        { name: "name", label: "Your name", type: "text", required: true },
        { name: "contact", label: "Phone or email", type: "tel", required: true },
      ],
      submitLabel: "Request booking",
      successMessage: DELIVERED_BOOKING,
    });
  }

  const meta: Record<string, unknown> = {
    businessName: plan.businessName,
    tagline: plan.tagline,
    industry: plan.request?.industry ?? "",
    businessType,
    locale: "en",
    description: plan.seo.description || plan.tagline,
    siteKey: projectId,
    demoMode: plan.demoMode,
  };
  if (options.paymentsConfigured) meta.paymentsConfigured = true;
  if (options.analytics) {
    const ga4 =
      typeof options.analytics.ga4MeasurementId === "string"
        ? options.analytics.ga4MeasurementId.trim()
        : "";
    const ver =
      typeof options.analytics.googleSiteVerification === "string"
        ? options.analytics.googleSiteVerification.trim()
        : "";
    if (ga4 || ver) {
      meta.analytics = {
        ...(ga4 ? { ga4MeasurementId: ga4 } : {}),
        ...(ver ? { googleSiteVerification: ver } : {}),
      };
    }
  }
  if (contact.email || contact.phone) {
    meta.contact = {
      ...(contact.email ? { email: contact.email } : {}),
      ...(contact.phone ? { phone: contact.phone } : {}),
    };
  }

  const spec: Record<string, unknown> = {
    version: 1,
    meta,
    brief: {
      offer: plan.request?.description || plan.tagline,
      audience: plan.design.audience,
      primaryAction,
      tone: plan.request?.personality?.length ? plan.request.personality : ["professional", "clear"],
      avoid: (plan.request?.mustAvoid ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    },
    unknowns: [...plan.warnings],
    design,
    nav: navLinks,
    pages,
    images: usable.map((img) => ({
      id: img.id,
      slot: img.slot,
      purpose: img.purpose,
      query: img.query,
      alt: img.alt,
      source: "url",
    })),
    forms,
    team: [],
    seo: {
      keywords: [plan.businessName, plan.request?.industry ?? ""].filter(Boolean),
      localBusiness: false,
    },
  };

  return {
    spec,
    images: usable.map((img) => ({
      id: img.id,
      url: img.url,
      slot: img.slot,
      alt: img.alt,
      credit: img.credit,
    })),
  };
}

/** The photos a plan references, in spec order, before any fetching —
 *  the route downloads these and passes the ids it got back as
 *  availableImageIds, so a failed download drops the photo cleanly. */
export function collectPlanImages(plan: SitePlan): BuildImageInput[] {
  return collectImages(plan).list.map((img) => ({
    id: img.id,
    url: img.url,
    slot: img.slot,
    alt: img.alt,
    credit: img.credit,
  }));
}
