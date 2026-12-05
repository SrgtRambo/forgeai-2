// Build: spec → static site files.
// buildSite(spec, images) → { files: { [path]: content } }.
// No build step: plain HTML/CSS/JS that opens by double-clicking index.html.

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { rootVariables } from "./design/tokens.js";
import { contrastRatio } from "./design/palette.js";
import { SECTION_MODULES } from "./sections/index.js";
import { buildAgentsNotes } from "./build-notes.js";
import { probeImageSize } from "./image-size.js";
import { accountCss, accountHtml } from "./account.js";
import { isValidFontPairing } from "./design/fonts.js";
import {
  auditBuiltFiles,
  collectContact,
  findSectionTarget,
  resolveHeroCtas,
} from "./cta-targets.js";

// Effects kit (fx-kit.css / fx-kit.js, trimmed from the kit in
// ~/workspace/forge-ai-effects-kit) plus the vendored motion libs. Read
// once at module load; the kit ships only when the spec allows motion.
// The vendor files are GSAP 3.15.1, ScrollTrigger 3.15.1 and Lenis 1.3.29
// (MIT licensed), verified against the kit README's SRI hashes.
//
// Under the bundled server runtime (Nitro) these files are not on disk
// next to the bundle, so the reads below return "" and production ZIPs
// and deploys degrade motion to none (specForAvailableKit in
// site-download.server.ts). The ?raw imports in
// src/lib/fx-kit-assets.server.ts bundle the kit text into the server
// and call setFxKitAssets at startup; the fs reads stay as the fallback
// for local dev and plain-node runs (backend tests).
// The directory of this module, for the fs fallback reads below.
// import.meta.url is undefined when the module is inlined by some
// bundlers (live 2026-11-29: the deploy route 500'd with
// "fileURLToPath received undefined" because the Foundable/Nitro
// bundle has no import.meta.url for this module — the import itself
// threw before any handler code ran). A missing URL is not an error:
// it means "no disk reads", and the ?raw injection supplies the kit.
export function moduleDir(url) {
  try {
    return typeof url === "string" && url ? dirname(fileURLToPath(url)) : "";
  } catch {
    return "";
  }
}
const __dirname = moduleDir(import.meta.url);
function readAsset(rel) {
  // No directory (bundled runtime without import.meta.url): the fs
  // fallback has nowhere to read from — the ?raw injection in
  // src/lib/fx-kit-assets.server.ts supplies the kit instead.
  if (!__dirname) return "";
  try { return readFileSync(join(__dirname, rel), "utf8"); } catch { return ""; }
}
let FX_KIT_CSS = readAsset("fx-kit.css");
let FX_KIT_JS = readAsset("fx-kit.js");
let FX_VENDOR = {
  "gsap.min.js": readAsset("vendor/gsap.min.js"),
  "ScrollTrigger.min.js": readAsset("vendor/ScrollTrigger.min.js"),
  "lenis.min.js": readAsset("vendor/lenis.min.js"),
};

/** Override the kit assets read from disk (see above). Empty strings
 *  never override: a failed injection leaves the fs values in place. */
export function setFxKitAssets(assets) {
  if (typeof assets?.css === "string" && assets.css) FX_KIT_CSS = assets.css;
  if (typeof assets?.js === "string" && assets.js) FX_KIT_JS = assets.js;
  if (assets?.vendor) {
    for (const [name, content] of Object.entries(assets.vendor)) {
      if (typeof content === "string" && content && name in FX_VENDOR) FX_VENDOR[name] = content;
    }
  }
}

/** The effects kit ships on every site, every time (2026-12-01): there
 *  is no motionless build any more. The kit files, the fx.css link and
 *  the fx.js + vendor script tags are unconditional; the spec's motion
 *  ("subtle" / "expressive") only chooses which effects run. */
export function fxEnabled(_spec) { return true; }
/** Fail loudly when the kit did not load instead of shipping a site
 *  whose HTML references js/fx.js and vendor files that are not
 *  there. Called at the top of buildSite, so every build path (ZIP,
 *  deploy, preview, jobs) refuses a kit-less build rather than
 *  silently producing a motionless site — the exact failure live
 *  2026-12-01, when the kit was tree-shaken out of the bundle and
 *  both live sites shipped with no effects at all. */
export function assertFxKitAvailable() {
  const missing = [];
  if (!FX_KIT_CSS) missing.push("css/fx.css");
  if (!FX_KIT_JS) missing.push("js/fx.js");
  for (const [name, content] of Object.entries(FX_VENDOR)) {
    if (!content) missing.push(`js/vendor/${name}`);
  }
  if (missing.length > 0) {
    throw new Error(
      `Effects kit is missing from the bundled runtime (${missing.join(", ")}) — refusing to build a site without transitions.`,
    );
  }
}
export function buildFxCss(spec) {
  if (!fxEnabled(spec) || !FX_KIT_CSS) return "";
  const brand = spec.design?.palette?.brand;
  const accent = /^#[0-9a-fA-F]{6}$/.test(brand || "") ? brand : "#006a63";
  return `${FX_KIT_CSS}\n:root { --fx-accent: ${accent}; }\n`;
}
export function buildFxJs(spec) { return fxEnabled(spec) ? FX_KIT_JS : ""; }

const ASSET_IMAGE_DIR = "assets/images";

// Default submissions endpoint for generated sites with a site key.
// A key is the saved forge_projects.id; the endpoint is Forge AI's own
// API, so a generated site needs no per-site backend of its own.
export const DEFAULT_SUBMIT_URL = "https://forgeai.foundable.app/api/site/submit";

// Default Stripe Checkout endpoint for generated sites with a site key.
// The owner's key decides whether checkout works; without one the
// route answers 503 "Payments are not set up yet." (design doc §2C).
export const DEFAULT_CHECKOUT_URL = "https://forgeai.foundable.app/api/site/checkout";

function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

function slugify(text) {
  return (
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "page"
  );
}

/** Resolve an image id to a local asset path. */
function resolveImageUrl(imageId, images) {
  if (!imageId || !images) return "";
  const img = images.find((i) => i.id === imageId);
  if (!img) return "";
  if (img.filePath) return img.filePath;
  if (img.source === "url" || img.source === "upload") return `assets/images/${imageId}.jpg`;
  return `assets/images/${imageId}.jpg`;
}

/**
 * Give a rendered section a stable anchor id from its type (first
 * occurrence keeps the bare type, later ones get -2, -3, ...) so hero
 * and nav CTAs can link to it. Sections that already set an id on
 * their root element keep it.
 */
function ensureSectionId(html, type, counts) {
  const n = (counts.get(type) || 0) + 1;
  counts.set(type, n);
  const id = n === 1 ? type : `${type}-${n}`;
  return html.replace(/<(section|footer|nav)(\s[^>]*)?>/, (m, tag, attrs = "") => {
    if (/\bid\s*=/.test(attrs)) return m;
    return `<${tag} id="${id}"${attrs}>`;
  });
}

/** Build a single HTML page from a page spec. */
function buildPage(page, spec, images, baseUrl, siteCtx = {}) {
  const { sections, slug, title, description } = page;
  const heroImageId = sections.find((s) => s && s.type === "hero")?.content?.imageId;
  const heroSectionIds = sections.filter(s => s && s.type === "hero").map(s => "hero-" + s.slug + "-" + (s.variant || "").replace(/[^a-z0-9]+/g, "-")).join(" ");
  const heroImageUrl = heroImageId ? resolveImageUrl(heroImageId, images) : "";
  const fontPairing = spec.design.fonts;
  const palette = spec.design.palette;
  // Hero + nav CTAs, resolved once per page from the primary action and
  // the sections that actually exist: a button is only rendered when
  // its destination is real (a booking/contact section on this or
  // another page, or a phone/email the business supplied). Hrefs are
  // resolved here, never taken from model-written content.
  const heroContent = sections.find((s) => s && s.type === "hero")?.content || {};
  const findTarget = (type) => findSectionTarget(spec, type, slug);
  const ctas = resolveHeroCtas({
    primaryAction: spec.brief?.primaryAction || "contact",
    contact: siteCtx.contact || { phone: null, email: null, telHref: null },
    findTarget,
    labels: { primary: heroContent.primaryCtaLabel, secondary: heroContent.secondaryCtaLabel },
  });

  // Curated motion vocabulary (src/lib/motion.ts): the light sweep
  // rides on <main> so every primary button shines once when its
  // section reveals; the per-section effects land on the sections
  // themselves in the render loop below.
  const motionEffects = spec.design.motionEffects || [];
  const head = [
    `<!doctype html>`,
    `<html lang="${esc(spec.meta.locale || "en")}">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description || spec.meta.businessName)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description || spec.meta.businessName)}">`,
    `<meta property="og:type" content="website">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    heroImageUrl ? `<meta property="og:image" content="${esc(heroImageUrl)}">` : "",
    `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "Organization", "name": spec.meta.businessName })}</script>`,
    // No Google Fonts preconnects: the font stylesheet is never
    // emitted (buildCss names the pairings but no link loads them,
    // so the sites render their fallback stacks), and a preconnect
    // to a host the page never uses is pure overhead — two DNS+TLS
    // handshakes before first paint for nothing. If font loading is
    // ever wired up, the preconnects come back with it.
    `<link rel="stylesheet" href="css/site.css">`,
    fxEnabled(spec) ? `<link rel="stylesheet" href="css/fx.css">` : "",
    // Turnstile challenge script, only when a public site key is
    // configured and the forms deliver (a site key exists): it renders
    // the .cf-turnstile widget in each form. The secret never leaves
    // the server (see the submit route).
    siteCtx.turnstileSiteKey && siteCtx.siteKey
      ? `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
      : "",
    // Analytics (connectors plan §4.1): the standard gtag.js snippet
    // + the Search Console verification meta — only when the owner
    // set them in Studio. Blank means no tracking code at all.
    siteCtx.analytics?.ga4MeasurementId
      ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(siteCtx.analytics.ga4MeasurementId)}"></script>\n<script>window.dataLayer = window.dataLayer || [];function gtag(){dataLayer.push(arguments);}gtag('js', new Date());gtag('config', '${esc(siteCtx.analytics.ga4MeasurementId)}');</script>`
      : "",
    siteCtx.analytics?.googleSiteVerification
      ? `<meta name="google-site-verification" content="${esc(siteCtx.analytics.googleSiteVerification)}">`
      : "",
    spec.meta.businessName && baseUrl
      ? `<link rel="canonical" href="${esc(baseUrl)}/${slug}.html">`
      : "",
    `</head>`,
    // The sticky mobile bar (one primary action) only exists when a
    // primary CTA resolved; the class lets the CSS reserve room for
    // it at the bottom of the page on phones.
    `<body${ctas.primary ? ` class="has-sticky-cta"` : ""}>`,
    `<a href="#main" class="sr-only focus:not-sr-only" style="position:absolute;top:0;left:0;padding:0.5rem;background:var(--brand);color:#fff;z-index:999;">Skip to content</a>`,
    `<main id="main"${motionEffects.includes("light-sweep") ? ` class="fx-sweep"` : ""}>`,
  ]
    .filter(Boolean)
    .join("\n");

  const sectionIdCounts = new Map();
  const bodySections = sections
    .map((section, i) => {
      if (!section || !section.type) return "";
      const module = SECTION_MODULES.find((m) => m.type === section.type);
      if (!module) return "";
      const variant = module.variants[section.variant];
      if (!variant) return "";
      const imageMap = {};
      const imageCredits = {};
      (images || []).forEach((img) => {
        imageMap[img.id] = resolveImageUrl(img.id, images);
        if (img.credit) imageCredits[img.id] = img.credit;
      });
      const ctx = {
        content: section.content || {},
        images: imageMap,
        imageCredits,
        palette: spec.design.palette,
        fonts: spec.design.fonts,
        density: spec.design.density,
        radius: spec.design.radius,
        motion: section.motion || spec.design.motion,
        imageStyle: spec.design.imageStyle,
        // Resolved CTAs (hero + nav fall back to the primary action) and
        // the delivery endpoint, if the site owner configured one.
        ctas,
        navCta: ctas.primary,
        // The store, when the site sells: the nav reads it for the cart
        // button, the store sections for currency and trust notes.
        store: spec.store || null,
        contact: siteCtx.contact || { phone: null, email: null, telHref: null },
        formEndpoint: siteCtx.formEndpoint || "",
        // Submissions wiring: the forms read this for data-site-key and
        // for choosing the delivered (vs honest local-only) success copy.
        siteKey: siteCtx.siteKey || "",
        // Turnstile: the public site key renders the widget in the forms
        // (see turnstileWidgetHtml) — only when the forms actually deliver
        // (a site key exists). A local-only form never shows a challenge.
        turnstileSiteKey: siteCtx.siteKey ? siteCtx.turnstileSiteKey || "" : "",
        // Payments (design doc §2C): whether the owner connected a
        // Stripe key for this site. The pricing sections read this to
        // decide between a real Checkout button and the honest
        // "not set up yet" note; the key itself never ships here.
        paymentsConfigured: siteCtx.paymentsConfigured === true,
        checkoutUrl: siteCtx.checkoutUrl || "",
      };
      // A synthetic inner-page hero (the converter's backstop) carries
      // hideCtas: it shows the page name, not two full-width buttons
      // pushing the real content below the fold. The nav keeps its own
      // CTA — only this hero's buttons are suppressed.
      const renderCtx = section.type === "hero" && section.content.hideCtas
        ? { ...ctx, ctas: { primary: null, secondary: null } }
        : ctx;
      const rendered = variant.render(renderCtx);
      if (!rendered) return "";
      let out = rendered;
      // The hero image is above the fold by definition: it loads
      // eager with fetchpriority high so it is the LCP element, not
      // a lazy image the browser discovers late (Brand Motion perf:
      // the hero is the first paint, never a deferred one). Only the
      // first image in the hero is promoted — a multi-scene hero's
      // later scenes stay lazy.
      if (section.type === "hero") {
        out = out.replace('loading="lazy"', 'loading="eager" fetchpriority="high"');
      }
      const classPrefix = [];
      // Curated motion vocabulary (src/lib/motion.ts): the picked
      // effects land as classes on their sections; fx-kit.css owns
      // what each class does. Mask reveal and parallax both ride on
      // the hero photo; pop-in on gallery photos; stagger on
      // testimonial cards; line draw on the process heading.
      if (motionEffects.includes("mask-reveal") && section.type === "hero") classPrefix.push("fx-mask-reveal");
      // Hero zoom (phone-first motion): the hero photo's container
      // settles from a slight scale on load — pure CSS, so it reads
      // at 390px at once instead of waiting for a scroll trigger.
      if (motionEffects.includes("hero-zoom") && section.type === "hero") classPrefix.push("fx-hero-zoom");
      if (motionEffects.includes("pop-in") && section.type === "gallery") classPrefix.push("fx-pop-in");
      if (motionEffects.includes("stagger") && section.type === "testimonials") classPrefix.push("fx-stagger");
      if (motionEffects.includes("line-draw") && section.type === "process") classPrefix.push("fx-line-draw");
      // Scene assembly (Brand Motion scroll story): the feature
      // section's layers build in 3D as it scrolls through — the
      // timeline in fx-kit.js owns the motion, this class only
      // marks the section (and gives it perspective via fx-kit.css).
      if (motionEffects.includes("scene-assemble") && section.type === "feature") classPrefix.push("fx-scene-assemble");
      if (["brand", "accent", "dark", "surface"].includes(section.tone)) {
        classPrefix.push(`tone-${section.tone}`);
      }
      const texture = ["grain", "paper", "halftone", "dotgrid", "blueprint", "contour", "fluted"].includes(section.texture)
        ? section.texture
        : spec.design?.texture && spec.design.texture !== "none"
          ? spec.design.texture
          : null;
      if (texture) classPrefix.push(`tex-${texture}`);
      if (classPrefix.length) {
        out = out.replace(/<(section|footer|nav) class="/, `<$1 class="${classPrefix.join(" ")} `);
      }
      if (section.motion === "none") {
        out = out.replace(/<(section|footer|nav) /, `<$1 data-motion="none" `);
      }
      // Last: a stable anchor id for the section, so CTAs can link to
      // it. Applied after the class/data-motion rewrites above, which
      // match on the tag name followed by a space or class=".
      return ensureSectionId(out, section.type, sectionIdCounts);
    })
    .filter(Boolean)
    .join("\n");

  const dedupedBody = dedupeIds(bodySections);

  // Effects kit: vendored motion libs + kit script before app.js, plus the
  // config the kit reads (skew only for expressive motion). All deferred;
  // if a lib is missing the kit degrades cleanly and the page stays readable.
  // Submissions config: only when the site has a key — the inline script
  // runs before the deferred app.js, so the handler can read it.
  const forgeSiteScript = siteCtx.siteKey
    ? `<script>window.FORGE_SITE = ${JSON.stringify({ siteKey: siteCtx.siteKey, submitUrl: siteCtx.submitUrl, ...(siteCtx.turnstileSiteKey ? { turnstileSiteKey: siteCtx.turnstileSiteKey } : {}), paymentsConfigured: siteCtx.paymentsConfigured === true, checkoutUrl: siteCtx.checkoutUrl }).replace(/</g, "\\u003c")};</script>`
    : "";
  const scripts = (forgeSiteScript ? forgeSiteScript + "\n" : "") + (fxEnabled(spec)
    ? `<script>window.FORGE_EFFECTS = ${JSON.stringify({ smooth: true, skew: spec.design.motion === "expressive" })};</script>\n<script defer src="js/vendor/gsap.min.js"></script>\n<script defer src="js/vendor/ScrollTrigger.min.js"></script>\n<script defer src="js/vendor/lenis.min.js"></script>\n<script defer src="js/fx.js"></script>\n<script defer src="js/app.js"></script>`
    : `<script defer src="js/app.js"></script>`)
    // The store script (cart, search/filter/sort, checkout) on shop
    // sites only, after app.js — it never touches the submissions
    // forms app.js owns.
    + (spec.store ? `\n<script defer src="js/store.js"></script>` : "");

  // Customer account UI (design doc §2C): sign-up / sign-in forms plus
  // "My bookings", on every page of a site with a key — a visitor can
  // reach their account from anywhere. Key-less builds stay exactly as
  // they were: no account section, no auth JS surface.
  const accountSection = siteCtx.siteKey ? accountHtml() : "";

  // Store chrome (shop sites only): the announcement bar above the
  // page, the cart drawer (one per page, so the cart is reachable
  // everywhere), and the sticky mobile bar with the one primary
  // action. The drawer is a <div>, not a <section>, so it never
  // counts toward the page's section numbering or fullness checks.
  const announcement = spec.store?.announcement
    ? `<div class="announcement-bar" role="note">${esc(spec.store.announcement)}</div>`
    : "";
  const cartDrawer = spec.store
    ? `<div class="cart-drawer" id="cart-drawer" aria-hidden="true" role="dialog" aria-label="Shopping cart">
      <div class="cart-drawer-inner">
        <div class="cart-drawer-head"><h2>Your cart</h2><button type="button" class="cart-close" data-cart-close aria-label="Close cart">&times;</button></div>
        <div class="cart-items" data-cart-items></div>
        <p class="cart-empty" data-cart-empty>Your cart is empty.</p>
        <div class="cart-footer">
          <p class="cart-total">Total <strong data-cart-total>$0.00</strong></p>
          <a href="checkout.html" class="btn cart-checkout-btn">Checkout</a>
          <p class="cart-note">No payment is taken here — the shop owner confirms your order and arranges payment with you.</p>
        </div>
      </div>
    </div>
    <div class="cart-scrim" data-cart-close hidden></div>`
    : "";
  const stickyCta = ctas.primary
    ? `<div class="sticky-mobile-cta"><a href="${esc(ctas.primary.href)}" class="btn"${ctas.primary.focusForm ? ` data-open-booking` : ""}>${esc(ctas.primary.label)}</a></div>`
    : "";

  return [head, announcement, dedupedBody, cartDrawer, stickyCta, accountSection, scripts, `</main>`, `</body>`, `</html>`].join("\n");
}

/**
 * Section renderers derive element ids from the section type, so two
 * sections of one type on a page (say a menu list plus a menu showcase)
 * would emit duplicate ids and break their aria references. Rename the
 * 2nd, 3rd, ... occurrence of every duplicated id, and the reference
 * (aria-labelledby / aria-controls / for) with the same ordinal, so
 * each pair stays pointed at its own element.
 */
export function dedupeIds(html) {
  const idCounts = new Map();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
    idCounts.set(m[1], (idCounts.get(m[1]) || 0) + 1);
  }
  const dupes = new Set([...idCounts.entries()].filter(([, c]) => c > 1).map(([id]) => id));
  if (!dupes.size) return html;
  const seen = new Map();
  return html.replace(/\b(id|aria-labelledby|aria-controls|for)="([^"]+)"/g, (match, attr, id) => {
    if (!dupes.has(id)) return match;
    const key = attr + ":" + id;
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    return n === 1 ? match : `${attr}="${id}-${n}"`;
  });
}

/** Build the full CSS: tokens + base + section CSS + app CSS. */
function buildCss(spec, usedSections) {
  const { palette, fonts, radius, density, imageStyle } = spec.design;
  // Button label color follows the brand: white on dark brands, near-
  // black on light ones (a lime brand with white text fails contrast).
  const btnText = contrastRatio("#ffffff", palette.brand) >= contrastRatio("#161616", palette.brand) ? "#ffffff" : "#161616";
  const lines = [];
  lines.push("/** Forge AI design tokens */");
  lines.push(rootVariables({ palette, fonts, radius, density }));
  lines.push("");
  lines.push("/** Base reset */");
  lines.push("*, *::before, *::after { box-sizing: border-box; }");
  // The `hidden` attribute hides nothing on its own when an author
  // rule sets display on the same element: .product-card is
  // display:flex, so a filtered-out card stayed visible and catalog
  // search/filter did nothing at all (live 2026-12-03). The UA's
  // [hidden] rule loses to any author display rule, so the reset
  // restores it with !important — every hidden use in the kit
  // (filtered cards, no-results, scrim, checkout layout, success
  // message) depends on it.
  lines.push("[hidden] { display: none !important; }");
  // Mobile hacks (Charles Liu "10 Niche Mobile Hacks" reel, 2026-12-02):
  // no tap-highlight flash, and no double-tap zoom delay on links and
  // buttons — the tap answers at once instead of waiting to see if a
  // second tap is coming.
  lines.push("html { scroll-behavior: smooth; -webkit-text-size-adjust: 100%; -webkit-tap-highlight-color: transparent; }");
  lines.push("a, button { touch-action: manipulation; }");
  // Form fields are 16px, always: below 16px an iPhone zooms the page
  // the moment a field is focused, and the visitor has to pinch back
  // out. Section rules that set a smaller size are overridden by this
  // base rule only when they come first — booking.js sets 16px too,
  // so no variant can shrink a field below the zoom line again.
  lines.push(".form-field input, .form-field select, .form-field textarea { font-size: 16px; }");
  // Line length (Charles Liu "20 Design Terms" reel): body copy reads
  // at about 65 characters a line. Sections with their own tighter
  // cap (hero 56–60ch, booking/contact 60ch) win by specificity; this
  // is the backstop for the rest.
  lines.push("main section p { max-width: 65ch; }");
  // Prices and stats use tabular figures so a column holds still as
  // values change (menu prices already did; services prices ride in
  // the item body text, so the rule covers them too).
  lines.push(".services p, .menu li { font-variant-numeric: tabular-nums; }");
  lines.push("header { position: sticky; top: 0; z-index: 50; backdrop-filter: blur(8px); }");
  lines.push(
    "body { margin: 0; font-family: var(--font-body); color: var(--ink); background: var(--bg); line-height: 1.65; -webkit-font-smoothing: antialiased; }",
  );
  // Horizontal-overflow guard: a section that forces width (a
  // no-wrap nav row did this on phones) clips instead of widening the
  // page. `clip` — not `hidden` — so sticky positioning keeps working.
  // The root causes are still fixed in the sections themselves; this is
  // the backstop, not the fix.
  lines.push("html, body { overflow-x: clip; }");
  // Mobile nav toggle (every generated site): the hamburger button the
  // nav section renders. Hidden on desktop; shown at 768px and below,
  // where it opens the collapsible menu (see sections/nav.js). The bars
  // become an X while the menu is open.
  lines.push(
    ".nav-toggle { display:none; align-items:center; justify-content:center; flex-direction:column; gap:5px; width:44px; height:44px; padding:0; background:transparent; border:1px solid var(--muted); border-radius:var(--radius-sm); cursor:pointer; flex:none; }",
    ".nav-toggle span { display:block; width:20px; height:2px; background:var(--ink); border-radius:1px; transition:transform 0.2s ease, opacity 0.2s ease; }",
    ".nav-section.nav-open .nav-toggle span:nth-child(1) { transform:translateY(7px) rotate(45deg); }",
    ".nav-section.nav-open .nav-toggle span:nth-child(2) { opacity:0; }",
    ".nav-section.nav-open .nav-toggle span:nth-child(3) { transform:translateY(-7px) rotate(-45deg); }",
    // Full-screen menu (Brand Motion phone-first): while the menu is
    // open the page behind it does not scroll.
    "body.nav-locked { overflow: hidden; }",
    "@media (max-width: 768px) { .nav-toggle { display:inline-flex; } }",
  );
  lines.push("a { color: var(--brand); text-decoration: none; transition: color 0.2s ease; }");
  // Hover styles live inside @media (hover: hover) (mobile-hacks reel):
  // on a phone a :hover rule sticks after the tap, so the button keeps
  // looking pressed. Pointer-only devices get the hover; touch never does.
  lines.push("@media (hover: hover) { a:hover { color: var(--brand-dark, var(--brand)); } }");
  lines.push(
    "a:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; border-radius: var(--radius-sm); }",
  );
  lines.push("button:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }");
  lines.push("img { max-width: 100%; height: auto; display: block; }");
  // Photo grading: one consistent treatment per design imageStyle, so the
  // stock photos on a generated site look art-directed rather than random.
  // "natural" deliberately adds no filter.
  const imgFilters = {
    moody: "saturate(0.82) contrast(1.06) brightness(0.94)",
    warm: "saturate(1.07) contrast(1.02) sepia(0.12)",
    bright: "saturate(1.03) contrast(1.01) brightness(1.05)",
    monochrome: "grayscale(1) contrast(1.05)",
  };
  if (imgFilters[imageStyle]) lines.push(`main img { filter: ${imgFilters[imageStyle]}; }`);
  lines.push("h1, h2, h3, h4 { font-family: var(--font-display); margin-top: 0; line-height: 1.25; }");
  // Figure reset: the browser default gives <figure> 40px inline
  // margins, which the gallery/testimonial/feature sections never
  // overrode — every gallery item sat 40px right of its column, so on
  // a phone the right column was cut off at the viewport edge
  // (verified live 2026-12-01: gallery figures at 245–410 in a 390
  // viewport). Zero it once here instead of in every variant.
  lines.push("figure { margin: 0; }");
  lines.push("h1 { font-size: clamp(2rem, 4vw + 1rem, 3.5rem); }");
  lines.push("h2 { font-size: clamp(1.5rem, 3vw + 0.5rem, 2.5rem); }");
  lines.push("h3 { font-size: clamp(1.25rem, 2vw + 0.5rem, 1.75rem); }");
  lines.push("section { padding: clamp(3rem, 6vw, 6rem) 0; }");
  // Page breaks (2026-12-01): consecutive sections on one flat
  // background run together with nothing separating them, so every
  // other section gets a clear band of the ink colour over the page
  // background plus a hairline at its top edge — and a faint grain
  // (an inline SVG turbulence texture, no asset) so the band reads
  // as a designed surface, not a flat wash. 2026-12-01: the first
  // version was a 5% whisper and read as nothing; the tint is now
  // 10% with the hairline at 15%. The tint lives in its own
  // variable computed from the inherited --bg; --bg itself is NEVER
  // redefined here — a self-referencing --bg (color-mix over var(--bg)
  // inside --bg) goes invalid in Chrome (the hero's computed --bg
  // came back empty and its gradient vanished), and pointing --bg at
  // a tint variable that itself reads --bg is a mutual cycle that
  // invalidated every even section including the brand CTA band.
  // Specificity is deliberately (0,3,2), above a variant's (0,2,0),
  // so the tint wins over the plain var(--bg) / var(--surface)
  // section backgrounds; .hero, .cta and .interlude are excluded
  // because they paint deliberate gradients, brand bands and a
  // full-bleed photo, and tones win via their !important backgrounds.
  lines.push(
    "main > section:nth-of-type(even):not(.hero):not(.cta):not(.interlude) { --section-tint: color-mix(in srgb, var(--ink) 10%, var(--bg)); background-color: var(--section-tint); background-image: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)' opacity='0.05'/%3E%3C/svg%3E\"); border-top: 1px solid color-mix(in srgb, var(--ink) 15%, transparent); }",
  );
  lines.push("p { margin: 0 0 1rem; }");
  lines.push(
    "ul, ol { padding-left: 1.5rem; margin: 0 0 1rem; }",
  );
  lines.push(
    ".sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); border: 0; }",
  );
  lines.push(
    ".container { max-width: 1200px; margin: 0 auto; padding: 0 1.5rem; }",
  );
  lines.push(
    "@media (max-width: 768px) { .container { padding: 0 1rem; } }",
    "@media (max-width: 768px) { h1 { font-size: clamp(1.5rem, 6vw, 2.5rem); } }",
    "@media (max-width: 768px) { section { padding: clamp(2rem, 4vw, 3rem) 0; } }",
  );
  lines.push("");
  lines.push("/** Section styles (deduplicated) */");

  const seenCss = new Set();
  for (const sectionRef of usedSections) {
    const module = SECTION_MODULES.find((m) => m.type === sectionRef.type);
    if (!module) continue;
    const variant = module.variants[sectionRef.variant];
    if (!variant || !variant.css) continue;
    const cssKey = `${sectionRef.type}:${sectionRef.variant}`;
    if (seenCss.has(cssKey)) continue;
    seenCss.add(cssKey);
    lines.push(`/* ${sectionRef.type} / ${sectionRef.variant} */`);
    lines.push(variant.css);
    lines.push("");
  }

  lines.push("/** App overrides */");
  lines.push(".container { max-width: 1200px; margin: 0 auto; padding: 0 1.5rem; }");
  lines.push("@media (max-width: 768px) { .container { padding: 0 1rem; } }");
  lines.push(".form-message { min-height: 1.2em; }");
  // Honeypot field (see cta-targets.js): off-screen and out of the tab
  // order, never display:none so it stays a real field for bots.
  lines.push(".hp-field { position: absolute; left: -9999px; top: auto; width: 1px; height: 1px; overflow: hidden; }");
  lines.push(".success-message { font-weight: 600; color: var(--brand); }");
  // Hero CTAs (resolved in buildPage; shared by every hero variant).
  // One primary action per view: the hero shows ONE button, and the
  // secondary (when it resolves) is a plain text link under it —
  // never a second button stacked beside the first.
  lines.push(".hero-ctas { display: flex; flex-direction: column; align-items: flex-start; gap: 0.75rem; margin-top: calc(var(--space-unit) * 1.5); }");
  lines.push(".hero-ctas-center { align-items: center; }");
  lines.push(".hero-cta-link { font-family: var(--font-body); font-size: 0.95rem; color: inherit; text-decoration: underline; text-underline-offset: 3px; }");
  // Hero zoom (phone-first motion, 2026-12-03): the hero photo's
  // container settles from a slight scale on load, pure CSS, so the
  // entrance reads at 390px at once. The parallax transform lives on
  // the <img> inside, so the two never fight over one element.
  lines.push(".fx-hero-zoom .hero-image, .fx-hero-zoom .display-image, .fx-hero-zoom .shader-image { animation: fx-hero-zoom 900ms var(--spring-touch) both; }");
  lines.push("@keyframes fx-hero-zoom { from { transform: scale(1.06); } to { transform: scale(1); } }");
  // Section numbering (2026-12-03): every content section carries a
  // small mono number above its heading — a dramatic page break that
  // also proves the page is a sequence of real sections, not one
  // slab. Nav, hero, interlude, CTA band and footer are excluded.
  lines.push("main { counter-reset: forge-section; }");
  lines.push("main > section:not(.nav-section):not(.hero):not(.interlude):not(.cta) { counter-increment: forge-section; }");
  lines.push("main > section:not(.nav-section):not(.hero):not(.interlude):not(.cta) h2:first-of-type::before { content: counter(forge-section, decimal-leading-zero); display: block; font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--brand); margin-bottom: 0.5rem; }");
  // Store chrome (shop sites only): announcement bar, cart drawer,
  // sticky mobile CTA. The drawer slides in from the right on the
  // shared spring; the sticky bar only appears once the hero has
  // scrolled away (app.js toggles .visible), so it never doubles the
  // hero button on screen.
  lines.push(".announcement-bar { background: var(--ink); color: #ffffff; text-align: center; font-family: var(--font-body); font-size: 0.9rem; padding: 0.5rem 1rem; }");
  lines.push(".sticky-mobile-cta { display: none; }");
  lines.push("@media (max-width: 768px) { body.has-sticky-cta { padding-bottom: 84px; } .sticky-mobile-cta.visible { display: block; position: fixed; left: 0; right: 0; bottom: 0; z-index: 100; padding: 0.75rem 1rem calc(0.75rem + env(safe-area-inset-bottom)); background: color-mix(in srgb, var(--surface) 92%, transparent); backdrop-filter: blur(8px); border-top: 1px solid var(--muted); } .sticky-mobile-cta.visible .btn { display: block; width: 100%; text-align: center; } }");
  lines.push(".cart-drawer { position: fixed; top: 0; right: 0; bottom: 0; width: min(420px, 92vw); z-index: 200; background: var(--surface); color: var(--ink); box-shadow: -16px 0 48px rgba(0,0,0,0.25); transform: translateX(102%); transition: transform 380ms var(--spring-touch); display: flex; flex-direction: column; }");
  lines.push(".cart-drawer.open { transform: translateX(0); }");
  lines.push(".cart-scrim { position: fixed; inset: 0; z-index: 190; background: rgba(0,0,0,0.45); }");
  lines.push(".cart-drawer-inner { display: flex; flex-direction: column; height: 100%; padding: 1rem; gap: 1rem; overflow-y: auto; }");
  lines.push(".cart-drawer-head { display: flex; align-items: center; justify-content: space-between; }");
  lines.push(".cart-drawer-head h2 { font-family: var(--font-display); margin: 0; font-size: 1.4rem; }");
  lines.push(".cart-close { width: 44px; height: 44px; border: none; background: transparent; color: var(--ink); font-size: 1.5rem; line-height: 1; cursor: pointer; }");
  lines.push(".cart-items { display: flex; flex-direction: column; gap: 1rem; }");
  lines.push(".cart-item { display: grid; grid-template-columns: 72px 1fr; gap: 0.75rem; border-bottom: 1px solid color-mix(in srgb, var(--muted) 35%, transparent); padding-bottom: 1rem; }");
  lines.push(".cart-item img { width: 72px; height: 72px; object-fit: cover; border-radius: var(--radius); display: block; }");
  lines.push(".cart-item-name { font-family: var(--font-body); font-weight: 600; margin: 0; }");
  lines.push(".cart-item-variant { font-family: var(--font-body); font-size: 0.85rem; color: var(--muted); margin: 0.2rem 0; }");
  lines.push(".cart-item-price { font-family: var(--font-body); font-variant-numeric: tabular-nums; margin: 0.2rem 0; }");
  lines.push(".cart-item-row { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.5rem; }");
  lines.push(".cart-item-row .store-qty { width: 36px; height: 36px; border: 1px solid var(--muted); border-radius: var(--radius); background: var(--bg); color: var(--ink); font-size: 1.1rem; cursor: pointer; }");
  lines.push(".cart-item-qty { min-width: 1.5rem; text-align: center; font-variant-numeric: tabular-nums; }");
  lines.push(".cart-item-total { font-weight: 700; font-variant-numeric: tabular-nums; margin-left: auto; }");
  lines.push(".cart-remove { font-family: var(--font-body); font-size: 0.85rem; color: var(--muted); background: none; border: none; padding: 0; cursor: pointer; text-decoration: underline; }");
  lines.push(".cart-empty { font-family: var(--font-body); color: var(--muted); text-align: center; }");
  lines.push(".cart-footer { margin-top: auto; border-top: 1px solid color-mix(in srgb, var(--muted) 35%, transparent); padding-top: 1rem; display: flex; flex-direction: column; gap: 0.75rem; }");
  lines.push(".cart-total { display: flex; justify-content: space-between; font-family: var(--font-body); font-size: 1.1rem; margin: 0; }");
  lines.push(".cart-total strong { font-variant-numeric: tabular-nums; }");
  lines.push(".cart-checkout-btn { text-align: center; }");
  lines.push(".cart-note { font-family: var(--font-body); font-size: 0.85rem; color: var(--muted); margin: 0; }");
  lines.push(
    // Touch target (design-terms reel): a button is at least 44px tall,
    // so a thumb lands on it first time. The nav toggle already is.
    `.btn { display: inline-block; background: var(--brand); color: ${btnText}; text-decoration: none; padding: 0.6rem calc(var(--space-unit) * 1.5); border-radius: var(--radius); font-family: var(--font-body); font-weight: 600; font-size: clamp(0.9rem, 1vw + 0.3rem, 1rem); border: none; cursor: pointer; min-height: 44px; box-shadow: 0 10px 24px -10px var(--glow); transition: filter 0.15s ease, transform 0.15s ease-out, box-shadow 0.15s ease; }`,
  );
  lines.push(".btn:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }");
  lines.push("@media (hover: hover) { .btn:hover { filter: brightness(1.08); transform: translateY(-1px); box-shadow: 0 14px 30px -10px var(--glow); } }");
  lines.push("/** Micro-interactions — the 10 niche animation hacks (reel: Charles Liu).");
  lines.push("    Shared by every generated site; the export template owns them, the");
  lines.push("    generator never invents its own. Entrances and slides use the Cudic");
  lines.push("    spring tokens below (one overshoot, then settle); step/accordion");
  lines.push("    transitions use the same touch spring. prefers-reduced-motion disables");
  lines.push("    all of it via the global rule below. Hacks with no matching component");
  lines.push("    yet (modal, toast/drawer, theme switch, tooltip) ship as dormant");
  lines.push("    utilities — .fx-modal / .fx-toast / .fx-drawer / .fx-theme-switching");
  lines.push("    / [data-fx-tip] — ready for any section that emits them. */");
  lines.push(":root { interpolate-size: numeric-only; }");
  // Cudic springs (2026-11-28, brand sheet): CSS cannot run a real spring,
  // so these are cubic-bezier approximations tuned to the same behaviour —
  // one overshoot, then settle. Touch (stiffness 320 / damping 32) is
  // near-critically damped; follow (170 / 18) is softer, for things the
  // eye tracks rather than the hand. The carousel in fx-kit.js runs the
  // true integrator at 320/32.
  lines.push(":root { --spring-touch: cubic-bezier(0.22, 1.36, 0.36, 1); --spring-follow: cubic-bezier(0.34, 1.3, 0.4, 1); }");
  // Mono micro-labels (Cudic): 11 px caps, +0.12em, uppercase, mute — the
  // signature label. Figures are mono with tabular numbers so a column
  // holds still as values change. --font-mono comes from the design when
  // set, else the system mono stack.
  lines.push(".micro-label { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: color-mix(in srgb, var(--ink) 60%, transparent); font-weight: 400; }");
  lines.push(".micro-figure { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-variant-numeric: tabular-nums; }");
  // 1. Modal entrance (Cudic: backdrop 260 ms, panel springs from 22 px below, 380 ms, one overshoot). Dormant (no modal yet).
  lines.push("@keyframes fx-fade-in { from { opacity: 0; } to { opacity: 1; } }");
  lines.push("@keyframes fx-modal-in { from { opacity: 0; transform: translateY(22px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }");
  lines.push(".fx-modal { animation: fx-modal-in 380ms var(--spring-touch); }");
  lines.push(".fx-modal-backdrop { animation: fx-fade-in 260ms ease-out; background: rgba(0, 0, 0, 0.5); }");
  // 2. Button press: every button shrinks to 0.97 while pressed; a
  // raised button's shadow shrinks with it, so it reads as pressed
  // down. .btn carries the shadow; the generic button rule below
  // covers every other native button (nav toggle, tabs, FAQ, dots,
  // dialog close) so no button is ever flat on press.
  lines.push(".btn:active { transform: scale(0.97); box-shadow: 0 3px 10px -4px var(--glow); }");
  lines.push("button { transition: transform 0.15s ease-out, box-shadow 0.15s ease; }");
  lines.push("button:active { transform: scale(0.97); }");
  // 3. Error shake: the form handler adds .error to the field on failed submit.
  lines.push("@keyframes fx-shake { 10%, 90% { transform: translateX(-1px); } 20%, 80% { transform: translateX(2px); } 30%, 50%, 70% { transform: translateX(-3px); } 40%, 60% { transform: translateX(3px); } }");
  lines.push("input.error, select.error, textarea.error { border-color: #b3261e; animation: fx-shake 350ms ease; }");
  // 4. Directional step slides: enter from the direction of travel, exit the other way. (Cudic: enter 12 px, exit 8 px — the exit is a dismissal, not a second entrance.)
  lines.push("@keyframes fx-step-enter-next { from { opacity: 0; transform: translateX(12px); } to { opacity: 1; transform: translateX(0); } }");
  lines.push("@keyframes fx-step-enter-back { from { opacity: 0; transform: translateX(-12px); } to { opacity: 1; transform: translateX(0); } }");
  lines.push("@keyframes fx-step-exit-next { from { opacity: 1; transform: translateX(0); } to { opacity: 0; transform: translateX(-8px); } }");
  lines.push("@keyframes fx-step-exit-back { from { opacity: 1; transform: translateX(0); } to { opacity: 0; transform: translateX(8px); } }");
  lines.push(".fx-step-enter-next { animation: fx-step-enter-next 350ms var(--spring-touch); }");
  lines.push(".fx-step-enter-back { animation: fx-step-enter-back 350ms var(--spring-touch); }");
  lines.push(".fx-step-exit-next { animation: fx-step-exit-next 350ms var(--spring-touch); }");
  lines.push(".fx-step-exit-back { animation: fx-step-exit-back 350ms var(--spring-touch); }");
  // 5. Accordions: smooth height:auto via interpolate-size (the FAQ section owns the rest).
  // 6. Toasts/drawers: positioned with left:0, animate transform only — never left/top. (Cudic toast: lands in 380 ms; a second tap restarts the same toast instead of stacking — the toast JS owns the restart, the transition owns the land.)
  lines.push(".fx-toast { position: fixed; left: 0; bottom: 1rem; z-index: 200; transition: transform 380ms var(--spring-touch); }");
  lines.push(".fx-toast.fx-hidden { transform: translateX(100vw); }");
  lines.push(".fx-drawer { position: fixed; left: 0; top: 0; bottom: 0; z-index: 200; transition: transform 380ms var(--spring-touch); }");
  lines.push(".fx-drawer.fx-hidden { transform: translateX(100vw); }");
  // 7. Theme switch: add .fx-theme-switching to <html> while toggling so the whole UI changes instantly.
  lines.push(".fx-theme-switching, .fx-theme-switching * { transition: none !important; }");
  // 8. Tooltip: app.js shows [data-fx-tip] after a 600ms delay, 300ms skip delay after the first.
  lines.push(".fx-tooltip { position: fixed; z-index: 300; pointer-events: none; opacity: 0; transition: opacity 150ms ease-out; background: var(--ink); color: var(--bg); padding: 0.35rem 0.6rem; border-radius: var(--radius-sm); font-size: 0.85rem; max-width: 240px; }");
  lines.push(".fx-tooltip.fx-visible { opacity: 1; }");
  lines.push("::selection { background: var(--brand); color: #ffffff; }");
  lines.push("/* Per-section scene tones (spec section.tone) */");
  lines.push(".tone-brand { background: var(--brand) !important; }");
  lines.push(".tone-accent { background: var(--accent) !important; }");
  lines.push(".tone-dark { background: color-mix(in srgb, var(--ink) 90%, #000000) !important; }");
  lines.push(".tone-surface { background: var(--surface) !important; }");
  lines.push(".tone-brand :is(h1, h2, h3, p, li), .tone-accent :is(h1, h2, h3, p, li), .tone-dark :is(h1, h2, h3, p, li) { color: #ffffff !important; }");
  lines.push(".tone-brand .btn, .tone-accent .btn { background: #ffffff !important; color: var(--brand) !important; }");
  lines.push("[data-parallax] { transform: scale(1.18); will-change: transform; }");
  lines.push("/* Section textures (design.texture / section.texture) — palette-derived layers over the flat tone */");
  lines.push(`main .tex-grain.tex-grain { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url%28%23n%29' opacity='0.07'/%3E%3C/svg%3E"); }`);
  lines.push(`main .tex-paper.tex-paper { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.55' numOctaves='2'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url%28%23n%29' opacity='0.05'/%3E%3C/svg%3E"); }`);
  lines.push('main .tex-halftone.tex-halftone { background-image: radial-gradient(color-mix(in srgb, var(--ink) 13%, transparent) 1.2px, transparent 1.4px); background-size: 14px 14px; }');
  lines.push('main .tex-dotgrid.tex-dotgrid { background-image: radial-gradient(color-mix(in srgb, var(--ink) 20%, transparent) 1px, transparent 1.2px); background-size: 22px 22px; }');
  lines.push('main .tex-blueprint.tex-blueprint { background-image: linear-gradient(color-mix(in srgb, #ffffff 9%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, #ffffff 9%, transparent) 1px, transparent 1px); background-size: 28px 28px; }');
  lines.push(`main .tex-contour.tex-contour { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240' viewBox='0 0 240 240'%3E%3Cg fill='none' stroke='%23000000' stroke-opacity='0.09'%3E%3Ccircle cx='120' cy='120' r='28'/%3E%3Ccircle cx='120' cy='120' r='58'/%3E%3Ccircle cx='120' cy='120' r='88'/%3E%3Ccircle cx='120' cy='120' r='114'/%3E%3C/g%3E%3C/svg%3E"); }`);
  lines.push('main .tex-fluted.tex-fluted { background-image: repeating-linear-gradient(90deg, rgba(255,255,255,0.05) 0 2px, transparent 2px 16px), repeating-linear-gradient(90deg, rgba(0,0,0,0.045) 0 1px, transparent 1px 16px); }');
  lines.push(
    "@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }",
    "@media print { body { background: #fff; color: #000; } .nav-section, .nav-toggle { display: none; } a { text-decoration: underline; } }",
  );
  if (spec.design.motion === "subtle") {
    lines.push("");
    lines.push("/** Scroll reveal (motion: subtle) — app.js adds .motion-ready only when motion is allowed. 2026-12-01: the rise was 12px at 400ms and read as nothing on a phone, so the arrival is now unmistakable — 28px over 650ms on the spring. Ordinary content still gets no depth (no perspective, no scale); overlays may add it. */");
    lines.push("html.motion-ready main section { opacity: 0; transform: translateY(28px); transition: opacity 650ms var(--spring-touch), transform 650ms var(--spring-touch); }");
    lines.push("html.motion-ready main section.revealed { opacity: 1; transform: none; }");
    lines.push("@media (prefers-reduced-motion: reduce) { html.motion-ready main section { opacity: 1; transform: none; } }");
    lines.push("html.motion-ready main section[data-motion=\"none\"] { opacity: 1; transform: none; }");
    lines.push("/* Kinetic headlines: word spans rise in when their section reveals */");
    lines.push("html.motion-ready .hero h1 .w { display: inline-block; opacity: 0; transform: translateY(0.35em); transition: opacity 400ms var(--spring-touch), transform 400ms var(--spring-touch); }");
    lines.push("html.motion-ready main section.revealed h1 .w { opacity: 1; transform: none; }");
    lines.push("@media (prefers-reduced-motion: reduce) { html.motion-ready .hero h1 .w { opacity: 1; transform: none; } }");
    lines.push("/* 3D tilt cards: app.js writes --rx/--ry/--mx/--my from the pointer (max 8° either way); CSS does the rotation, the inner lift, and the spotlight. The settle uses the follow spring — things the eye tracks, not the hand. Fine pointers only. */");
    lines.push("[data-tilt] { position: relative; transform-style: preserve-3d; transform: perspective(900px) rotateX(var(--rx, 0deg)) rotateY(var(--ry, 0deg)); transition: transform 400ms var(--spring-follow); will-change: transform; }");
    lines.push("[data-tilt].tilting { transition: transform 0.12s linear; }");
    lines.push("[data-tilt]::before { content: ''; position: absolute; inset: 0; border-radius: inherit; background: radial-gradient(circle at var(--mx, 50%) var(--my, 50%), color-mix(in srgb, var(--brand) 16%, transparent), transparent 58%); opacity: 0; transition: opacity 0.3s ease; pointer-events: none; }");
    lines.push("[data-tilt].tilting::before { opacity: 1; }");
    lines.push("[data-tilt] > * { transform: translateZ(16px); }");
    lines.push("@media (hover: none), (prefers-reduced-motion: reduce) { [data-tilt] { transform: none !important; } [data-tilt] > * { transform: none; } }");
  }

  return lines.join("\n") + "\n";
}

/** Build the shared JS app.js. */
function buildJs(spec) {
  return `// Forge AI site app: mobile nav, FAQ accordion, form handling, booking storage.
(function () {
  'use strict';

  // Scroll reveal: sections fade/slide in once visible. The matching styles
  // ship only when the spec asks for motion; without them this is a no-op.
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('motion-ready');
    // Kinetic headlines: split hero H1s into word spans (screen readers
    // get the full text via aria-label; the spans are decorative).
    document.querySelectorAll('.hero h1').forEach((h1) => {
      const text = (h1.textContent || '').trim();
      if (!text) return;
      h1.setAttribute('aria-label', text);
      h1.innerHTML = text.split(/\\s+/).map((word, i) => {
        const safe = word.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return '<span class="w" aria-hidden="true" style="transition-delay:' + i * 55 + 'ms">' + safe + '</span>';
      }).join(' ');
    });
    const revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1 });
    document.querySelectorAll('main section').forEach((el) => revealObserver.observe(el));
  }

  // Mobile nav toggle: each hamburger toggles .nav-open on its nav
  // section; the CSS shows the menu as a full-screen overlay only
  // while open (at 768px and below). Closes when a menu link is
  // tapped and on Escape, and reports its state through
  // aria-expanded. While open the page behind the menu is locked
  // (body.nav-locked) so the menu is the only thing that scrolls.
  document.querySelectorAll('.nav-toggle').forEach((toggle) => {
    const section = toggle.closest('.nav-section');
    if (!section) return;
    const setOpen = (open) => {
      section.classList.toggle('nav-open', open);
      document.body.classList.toggle('nav-locked', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    };
    toggle.addEventListener('click', () => setOpen(!section.classList.contains('nav-open')));
    toggle.addEventListener('keydown', (event) => { if (event.key === 'Escape') { setOpen(false); toggle.focus(); } });
    section.querySelectorAll('.nav-menu a').forEach((link) => link.addEventListener('click', () => setOpen(false)));
  });

  // Sticky mobile CTA: one primary action, only once the hero has
  // scrolled away — the bar never doubles the hero button while it
  // is still on screen. The CSS only shows it at 768px and below.
  (function () {
    var bar = document.querySelector('.sticky-mobile-cta');
    var hero = document.querySelector('.hero');
    if (!bar || !hero) return;
    var update = function () {
      bar.classList.toggle('visible', hero.getBoundingClientRect().bottom <= 0);
    };
    window.addEventListener('scroll', update, { passive: true });
    update();
  })();

  // Before/after sliders: the range input drives the reveal clip.
  document.querySelectorAll('.ba-range').forEach((input) => {
    const wrap = input.closest('.ba-wrap');
    if (!wrap) return;
    const update = () => wrap.style.setProperty('--pos', input.value + '%');
    input.addEventListener('input', update);
    update();
  });

  // Animated stat counters (respects reduced motion; final value is in the HTML).
  const counters = document.querySelectorAll('[data-count]');
  if (counters.length && 'IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const counterObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        counterObserver.unobserve(el);
        const target = parseFloat(el.getAttribute('data-count'));
        const decimals = parseInt(el.getAttribute('data-decimals') || '0', 10);
        const suffix = el.getAttribute('data-suffix') || '';
        const start = performance.now();
        const tick = (now) => {
          const p = Math.min((now - start) / 1200, 1);
          const eased = 1 - Math.pow(1 - p, 3);
          el.textContent = (target * eased).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix;
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }, { threshold: 0.4 });
    counters.forEach((el) => counterObserver.observe(el));
  }

  // Hero particles: slow floating dust tinted by the brand/accent CSS
  // variables. The canvas exists only when a particles hero shipped with
  // motion allowed; this also honors reduced motion and pauses offscreen.
  const particleCanvas = document.querySelector('.hero-particles');
  if (particleCanvas && 'IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const pctx = particleCanvas.getContext('2d');
    const rootStyles = getComputedStyle(document.documentElement);
    const colors = [rootStyles.getPropertyValue('--brand').trim(), rootStyles.getPropertyValue('--accent').trim()].filter(Boolean);
    let parts = [];
    let rafId = 0;
    const seed = () => {
      const rect = particleCanvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      particleCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
      particleCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
      const count = Math.min(42, Math.floor(rect.width / 28));
      parts = Array.from({ length: count }, () => ({
        x: Math.random() * particleCanvas.width,
        y: Math.random() * particleCanvas.height,
        r: 0.8 + Math.random() * 1.9,
        vx: (Math.random() - 0.5) * 0.16 * dpr,
        vy: -(0.05 + Math.random() * 0.22) * dpr,
        a: 0.25 + Math.random() * 0.5,
        c: colors[Math.floor(Math.random() * colors.length)] || '#ffffff',
      }));
    };
    const step = () => {
      pctx.clearRect(0, 0, particleCanvas.width, particleCanvas.height);
      parts.forEach((pt) => {
        pt.x += pt.vx;
        pt.y += pt.vy;
        if (pt.y < -4) { pt.y = particleCanvas.height + 4; pt.x = Math.random() * particleCanvas.width; }
        if (pt.x < -4) pt.x = particleCanvas.width + 4;
        if (pt.x > particleCanvas.width + 4) pt.x = -4;
        pctx.globalAlpha = pt.a;
        pctx.fillStyle = pt.c;
        pctx.beginPath();
        pctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        pctx.fill();
      });
      pctx.globalAlpha = 1;
      rafId = requestAnimationFrame(step);
    };
    const start = () => { if (!rafId) rafId = requestAnimationFrame(step); };
    const stop = () => { cancelAnimationFrame(rafId); rafId = 0; };
    seed();
    window.addEventListener('resize', seed);
    new IntersectionObserver((entries) => {
      entries.forEach((entry) => { if (entry.isIntersecting) start(); else stop(); });
    }, { threshold: 0.05 }).observe(particleCanvas);
  }

  // Parallax images + horizontal-scroll galleries (rAF-throttled).
  const scrollFx = [];
  document.querySelectorAll('[data-parallax]').forEach((el) => scrollFx.push({ kind: 'parallax', el }));
  document.querySelectorAll('.gallery.horizontal:not(.hscroll-static)').forEach((el) => scrollFx.push({ kind: 'hscroll', el, track: el.querySelector('.hscroll-track') }));
  if (scrollFx.length && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    let fxTicking = false;
    const updateFx = () => {
      fxTicking = false;
      const vh = window.innerHeight;
      for (const fx of scrollFx) {
        if (fx.kind === 'parallax') {
          const host = fx.el.parentElement;
          if (!host) continue;
          const r = host.getBoundingClientRect();
          if (r.bottom < 0 || r.top > vh) continue;
          const progress = (r.top + r.height / 2 - vh / 2) / vh;
          fx.el.style.transform = 'scale(1.18) translateY(' + (progress * -4).toFixed(2) + '%)';
        } else if (fx.track) {
          const r = fx.el.getBoundingClientRect();
          const total = fx.el.offsetHeight - vh;
          if (total <= 0) continue;
          const progress = Math.min(1, Math.max(0, -r.top / total));
          const max = fx.track.scrollWidth - fx.el.clientWidth + vh * 0.16;
          fx.track.style.transform = 'translateX(' + (-progress * Math.max(0, max)).toFixed(1) + 'px)';
        }
      }
    };
    const onFxScroll = () => { if (!fxTicking) { fxTicking = true; requestAnimationFrame(updateFx); } };
    window.addEventListener('scroll', onFxScroll, { passive: true });
    window.addEventListener('resize', onFxScroll);
    updateFx();
  }

  // Scroll-scrubbed scenes: a tall hero whose sticky stage crossfades
  // between scenes as scroll progress advances.
  document.querySelectorAll('.hero.scenes').forEach((hero) => {
    const scenes = hero.querySelectorAll('.scene');
    const dots = hero.querySelectorAll('.scene-dot');
    if (scenes.length < 2) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let ticking = false;
    const update = () => {
      ticking = false;
      const rect = hero.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      const progress = total > 0 ? Math.min(Math.max(-rect.top / total, 0), 1) : 0;
      const active = Math.min(scenes.length - 1, Math.floor(progress * scenes.length));
      scenes.forEach((s, i) => s.classList.toggle('active', i === active));
      dots.forEach((d, i) => d.classList.toggle('active', i === active));
    };
    window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    window.addEventListener('resize', update);
    update();
  });

  // Showcase switcher: tabs swap the featured item's panel, sliding in
  // from the direction of travel (directional slides, not fades — hack 4).
  document.querySelectorAll('.menu.showcase').forEach((section) => {
    const tabs = section.querySelectorAll('.showcase-tab');
    const panels = section.querySelectorAll('.showcase-panel');
    let current = 0;
    tabs.forEach((tab) => { if (tab.classList.contains('active')) current = Number(tab.getAttribute('data-index') || 0); });
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const idx = Number(tab.getAttribute('data-index') || 0);
        if (idx === current) return;
        const dir = idx > current ? 'next' : 'back';
        current = idx;
        tabs.forEach((tb) => { tb.classList.toggle('active', tb === tab); tb.setAttribute('aria-selected', tb === tab ? 'true' : 'false'); });
        panels.forEach((panel) => {
          const isTarget = Number(panel.getAttribute('data-index')) === idx;
          panel.hidden = !isTarget;
          panel.classList.remove('fx-step-enter-next', 'fx-step-enter-back');
          if (isTarget) {
            void panel.offsetWidth;
            panel.classList.add(dir === 'next' ? 'fx-step-enter-next' : 'fx-step-enter-back');
          }
        });
      });
    });
  });

  // FAQ accordion: smooth height:auto via interpolate-size (hack 5). The
  // open class on the item drives the height; the answer is never hidden
  // with the hidden attribute, so it stays reachable.
  document.querySelectorAll('.faq-question').forEach((button) => {
    button.addEventListener('click', () => {
      const expanded = button.getAttribute('aria-expanded') === 'true';
      const item = button.closest('.faq-item');
      button.setAttribute('aria-expanded', String(!expanded));
      if (item) item.classList.toggle('open', !expanded);
    });
  });

  // "Book now" opens the booking form in a modal (<dialog>) instead
  // of scrolling to the bottom of the page. Every CTA that targets
  // the booking section carries data-open-booking (hero, nav, CTA
  // band, the booking section's own button). When the dialog exists
  // on this page it opens in place and focuses the first field;
  // cross-page links navigate away first, and a page with no booking
  // dialog falls back to the old scroll + focus behaviour.
  // Origin-aware (design-terms reel): the dialog grows from the
  // button that was tapped — the click point becomes the dialog's
  // transform origin, so the modal reads as coming from the tap
  // instead of from nowhere. Keyboard opens keep the centre origin.
  function openBookingModal(event) {
    var dialog = document.getElementById('booking-modal');
    if (!dialog || typeof dialog.showModal !== 'function') return false;
    if (!dialog.open) dialog.showModal();
    if (event && typeof event.clientX === 'number' && typeof event.clientY === 'number') {
      var rect = dialog.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        var x = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
        var y = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100));
        dialog.style.setProperty('--fx-origin-x', x.toFixed(1) + '%');
        dialog.style.setProperty('--fx-origin-y', y.toFixed(1) + '%');
      }
    }
    var field = dialog.querySelector('input, select, textarea');
    if (field) field.focus({ preventScroll: true });
    return true;
  }
  document.querySelectorAll('a[data-open-booking]').forEach((link) => {
    link.addEventListener('click', (event) => {
      const href = link.getAttribute('href') || '';
      if (href.indexOf('.html') >= 0) return;
      if (openBookingModal(event)) event.preventDefault();
    });
  });
  // Hero CTA links that target a form section focus the form's first
  // field after the jump, so "Book now" lands the visitor in the form
  // instead of just above it. When the booking modal exists the
  // handler above opens it instead, so this one stands down.
  document.querySelectorAll('a[data-focus-form]').forEach((link) => {
    link.addEventListener('click', () => {
      const hash = link.getAttribute('href') || '';
      const id = hash.split('#')[1];
      if (!id || hash.indexOf('.html') >= 0) return;
      if (document.getElementById('booking-modal')) return;
      window.setTimeout(() => {
        const section = document.getElementById(id);
        const field = section && section.querySelector('input, select, textarea');
        if (field) field.focus({ preventScroll: true });
      }, 450);
    });
  });
  // The modal's own close button and a click on the backdrop close
  // it; Escape is native to <dialog>.
  document.querySelectorAll('.booking-modal-close').forEach((button) => {
    button.addEventListener('click', () => {
      var dialog = button.closest('dialog');
      if (dialog) dialog.close();
    });
  });
  document.querySelectorAll('dialog.booking-modal').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  });

  // Form validation and submission. With a site key (window.FORGE_SITE,
  // set by the inline config script, or the form's data-site-key) the
  // form POSTs JSON to the Forge AI submissions API: the success
  // message shows only on HTTP 201, a failure shows the error, keeps
  // the data, and saves an offline backup to localStorage. Without a
  // key the submission is saved on the visitor's own device only and
  // the copy says exactly that (see cta-targets.js) — localStorage is
  // never the delivery mechanism when a key exists.
  var forgeSite = window.FORGE_SITE || null;
  function forgeFieldValue(fields, names) {
    for (var i = 0; i < names.length; i++) {
      var v = fields[names[i]];
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
    }
    return '';
  }
  // Map the form's own field names onto the payload the submissions
  // API accepts: { siteKey, type, name, email, phone?, message,
  // bookingDate?, bookingTime?, website? }. Contact forms carry
  // name/email/phone/message directly; booking forms carry one
  // "phone or email" contact field and a service/party size, which
  // become email-or-phone and the message.
  function forgeBuildPayload(fields, formType, siteKey) {
    var contact = forgeFieldValue(fields, ['customerContact', 'contact']);
    var email = forgeFieldValue(fields, ['email', 'emailAddress']);
    if (!email && contact.indexOf('@') >= 0) email = contact;
    var phone = forgeFieldValue(fields, ['phone', 'phoneNumber', 'tel']);
    if (!phone && contact && contact.indexOf('@') < 0) phone = contact;
    var message = forgeFieldValue(fields, ['message', 'notes', 'comment', 'comments', 'details']);
    if (!message && formType === 'booking') {
      var parts = [];
      var service = forgeFieldValue(fields, ['service']);
      var party = forgeFieldValue(fields, ['partySize']);
      if (service) parts.push('Service: ' + service);
      if (party) parts.push('Party size: ' + party);
      message = parts.length ? parts.join('; ') : 'Booking request';
    }
    var payload = {
      siteKey: siteKey,
      type: formType,
      name: forgeFieldValue(fields, ['name', 'customerName', 'fullName', 'yourName']),
      email: email,
      message: message,
      website: fields.website !== undefined && fields.website !== null ? String(fields.website) : ''
    };
    if (phone) payload.phone = phone;
    // Turnstile: the hidden turnstileToken field carries the widget's
    // response; without a configured widget the field is absent and
    // the server skips the check (honeypot + hourly cap remain).
    if (fields.turnstileToken) payload.turnstileToken = String(fields.turnstileToken);
    if (formType === 'booking') {
      var bookingDate = forgeFieldValue(fields, ['bookingDate', 'date']);
      var bookingTime = forgeFieldValue(fields, ['bookingTime', 'time']);
      if (bookingDate) payload.bookingDate = bookingDate;
      if (bookingTime) payload.bookingTime = bookingTime;
    }
    return payload;
  }

  document.querySelectorAll('form').forEach((form) => {
    // Account forms (data-form-type="account") are not submissions:
    // the customer-auth block below handles them, never the
    // submissions endpoint. Store checkout forms (data-form-type=
    // "store") are not submissions either: store.js owns them, and
    // this handler must never preventDefault a checkout submit.
    if (form.getAttribute('data-form-type') === 'account' || form.getAttribute('data-form-type') === 'store') return;
    const messageEl = document.getElementById(form.id + '-message');
    const successEl = document.getElementById(form.id + '-success');
    const successMessage = successEl ? successEl.textContent : 'Thanks!';

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      let valid = true;
      form.querySelectorAll('[required]').forEach((field) => {
        if (!field.value.trim()) {
          valid = false;
          // Re-add .error so the shake (hack 3) restarts on every failed
          // submit, not just the first; aria-invalid for screen readers.
          field.classList.remove('error');
          void field.offsetWidth;
          field.classList.add('error');
          field.setAttribute('aria-invalid', 'true');
        } else {
          field.classList.remove('error');
          field.setAttribute('aria-invalid', 'false');
        }
      });
      if (!valid) {
        if (messageEl) { messageEl.textContent = 'Please fill in the required fields.'; messageEl.style.color = 'var(--brand)'; }
        return;
      }
      const data = {};
      form.querySelectorAll('input, select, textarea').forEach((field) => {
        if (field.name) data[field.name] = field.value;
      });
      const siteKey = (forgeSite && forgeSite.siteKey) || form.getAttribute('data-site-key') || '';
      const submitUrl = forgeSite && forgeSite.submitUrl;
      // No site key: honest local-only save (the f6a7130 behaviour).
      if (!siteKey || !submitUrl) {
        try {
          localStorage.setItem(form.id, JSON.stringify(data));
        } catch {}
        if (messageEl) { messageEl.textContent = ''; }
        if (successEl) { successEl.hidden = false; successEl.textContent = successMessage; }
        form.reset();
        return;
      }
      const formType = form.getAttribute('data-form-type') || 'contact';
      // Turnstile: when the site configured a challenge, fill the hidden
      // token field from the widget's response just before sending, so
      // the server can verify it. Without a configured widget this is
      // a no-op and no token is sent.
      if (forgeSite && forgeSite.turnstileSiteKey && window.turnstile) {
        try {
          var tsToken = window.turnstile.getResponse() || '';
          var tsField = form.querySelector('input[name="turnstileToken"]');
          if (tsField) tsField.value = tsToken;
          data.turnstileToken = tsToken;
        } catch (e) {}
      }
      // The rendered success element carries the spec's copy, which for
      // local-only builds is the honest "saved on this device" text. A
      // real 201 means the submission WAS delivered, so the confirmation
      // must say so — never show the local-only copy after a real send.
      const deliveredMessage = formType === 'booking'
        ? 'Thanks! Your booking request has been received.'
        : 'Thanks! Your message has been sent.';
      const payload = forgeBuildPayload(data, formType, siteKey);
      if (messageEl) { messageEl.textContent = ''; }
      const sendFailed = () => {
        // Offline backup only: the data was not delivered, so the copy
        // says so and the form keeps its values for another try.
        try {
          localStorage.setItem(form.id, JSON.stringify(data));
        } catch {}
        if (messageEl) {
          messageEl.textContent = 'Sorry — we could not send that. Your details are saved on this device so nothing is lost; please try again.';
          messageEl.style.color = 'var(--brand)';
        }
        if (successEl) { successEl.hidden = true; }
      };
      if (typeof fetch !== 'function') {
        sendFailed();
        return;
      }
      fetch(submitUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).then((response) => {
        // The success confirmation shows only on HTTP 201 — never on
        // a validation failure or any other status.
        if (response.status === 201) {
          if (successEl) { successEl.hidden = false; successEl.textContent = deliveredMessage; }
          form.reset();
          // A used Turnstile token cannot be reused: reset the widget so
          // a second submission gets a fresh challenge response.
          if (forgeSite && forgeSite.turnstileSiteKey && window.turnstile) {
            try { window.turnstile.reset(); } catch (e) {}
          }
        } else if (response.status === 409) {
          // A taken slot (connectors plan §4.2): the server names the
          // next free times, so show them and keep the form's data for
          // another pick — never the generic send-failed copy, and no
          // offline backup (nothing failed to send; the time was taken).
          var showTaken = function (text) {
            if (messageEl) { messageEl.textContent = text; messageEl.style.color = 'var(--brand)'; }
            if (successEl) { successEl.hidden = true; }
          };
          if (response.json) {
            response.json().then(function (body) {
              var text = (body && body.error) || 'That time is taken.';
              var slots = body && body.nextFreeSlots;
              if (slots && slots.length) text += ' Next free: ' + slots.join(', ') + '.';
              showTaken(text);
            }).catch(function () { showTaken('That time is taken.'); });
          } else {
            showTaken('That time is taken.');
          }
        } else {
          sendFailed();
        }
      }).catch(sendFailed);
    });
  });

  // Booking availability (connectors plan §4.2): on a keyed booking
  // form, choosing a date asks Forge AI which times are already busy
  // on the owner's calendar and shows them under the time field, with
  // the next free 60-minute starts. Advisory only — the server's 409
  // is the enforcement. The hint element exists only on keyed builds
  // (booking.js), and this block only runs when window.FORGE_SITE
  // exists, so key-less builds never fetch.
  // The free-slot math mirrors the server's nextFreeSlots
  // (src/lib/site-availability.ts): 30-minute steps, a slot must be
  // free for 60 minutes and end by midnight. Times are UTC, like the
  // server's (the form carries no timezone).
  if (forgeSite && forgeSite.siteKey && typeof fetch === 'function') {
    var forgeApiBase = String(forgeSite.submitUrl || '').split('/api/site/submit')[0];
    var forgeBusyToText = function (busy) {
      return busy.map(function (b) {
        return String(b.start || '').slice(11, 16) + '–' + String(b.end || '').slice(11, 16);
      }).filter(Boolean).join(', ');
    };
    var forgeNextFree = function (busy, date, afterTime) {
      var dayStart = Date.parse(date + 'T00:00:00.000Z');
      if (!isFinite(dayStart)) return [];
      var dayEnd = dayStart + 24 * 60 * 60 * 1000;
      var start = Date.parse(date + 'T' + afterTime + ':00.000Z');
      if (!isFinite(start)) return [];
      var step = 30 * 60 * 1000, slot = 60 * 60 * 1000;
      var candidate = Math.ceil(start / step) * step;
      var parsed = busy.map(function (b) {
        return { s: Date.parse(b.start), e: Date.parse(b.end) };
      }).filter(function (b) { return isFinite(b.s) && isFinite(b.e) && b.e > b.s; });
      var free = [];
      while (free.length < 3 && candidate + slot <= dayEnd) {
        var clash = parsed.some(function (b) { return candidate < b.e && b.s < candidate + slot; });
        if (!clash) {
          var d = new Date(candidate);
          var pad = function (n) { return String(n).padStart(2, '0'); };
          free.push(pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()));
        }
        candidate += step;
      }
      return free;
    };
    document.querySelectorAll('form[data-form-type="booking"]').forEach(function (form) {
      var dateField = form.querySelector('input[name="bookingDate"]');
      var timeField = form.querySelector('input[name="bookingTime"]');
      var hint = document.getElementById(form.id + '-availability');
      if (!dateField || !hint) return;
      var lastAvailability = null;
      var showAvailability = function () {
        if (!lastAvailability || lastAvailability.availabilityChecked !== true) { hint.hidden = true; hint.textContent = ''; return; }
        var busy = Array.isArray(lastAvailability.busy) ? lastAvailability.busy : [];
        if (!busy.length) {
          hint.hidden = false;
          hint.textContent = 'No bookings on the calendar for this date yet — every time is free.';
          return;
        }
        var text = 'Busy: ' + forgeBusyToText(busy) + '.';
        // Next free slots only make sense once the visitor has picked a
        // time: they are the free 60-minute starts after that time.
        if (timeField && timeField.value) {
          var free = forgeNextFree(busy, dateField.value, timeField.value);
          if (free.length) text += ' Next free: ' + free.join(', ') + '.';
        }
        hint.hidden = false;
        hint.textContent = text;
      };
      dateField.addEventListener('change', function () {
        var date = dateField.value;
        if (!date) { lastAvailability = null; hint.hidden = true; hint.textContent = ''; return; }
        fetch(forgeApiBase + '/api/site/availability?siteKey=' + encodeURIComponent(forgeSite.siteKey) + '&date=' + encodeURIComponent(date))
          .then(function (response) { return response.json(); })
          .then(function (body) { lastAvailability = body; showAvailability(); })
          .catch(function () { lastAvailability = null; hint.hidden = true; hint.textContent = ''; });
      });
      if (timeField) timeField.addEventListener('change', showAvailability);
    });
  }

  // 3D tilt cards: the pointer position becomes CSS variables and the
  // stylesheet does the rotation, inner lift, and spotlight. Fine
  // pointers only, one write per frame, smooth reset on leave. The
  // matching styles ship only when the spec allows motion.
  const tiltCards = document.querySelectorAll('[data-tilt]');
  if (tiltCards.length && window.matchMedia('(hover: hover) and (pointer: fine)').matches && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    tiltCards.forEach((card) => {
      let frame = 0;
      let lastEvent = null;
      const apply = () => {
        frame = 0;
        if (!lastEvent) return;
        const rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = Math.min(1, Math.max(0, (lastEvent.clientX - rect.left) / rect.width));
        const py = Math.min(1, Math.max(0, (lastEvent.clientY - rect.top) / rect.height));
        card.style.setProperty('--ry', ((px - 0.5) * 16).toFixed(2) + 'deg');
        card.style.setProperty('--rx', ((0.5 - py) * 16).toFixed(2) + 'deg');
        card.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
        card.style.setProperty('--my', (py * 100).toFixed(1) + '%');
      };
      card.addEventListener('pointermove', (event) => {
        lastEvent = event;
        card.classList.add('tilting');
        if (!frame) frame = requestAnimationFrame(apply);
      });
      card.addEventListener('pointerleave', () => {
        lastEvent = null;
        card.classList.remove('tilting');
        card.style.setProperty('--rx', '0deg');
        card.style.setProperty('--ry', '0deg');
      });
    });
  }

  // Depth hero: the scene tilts a few degrees toward the pointer and
  // each layer drifts by its data-depth, lerped so it feels physical.
  // The independent translate property moves layers, so the stat
  // card keeps its CSS translateZ and float animation.
  document.querySelectorAll('.hero.depth .depth-stage').forEach((stage) => {
    const scene = stage.querySelector('.depth-scene');
    if (!scene) return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const layers = Array.from(stage.querySelectorAll('[data-depth]'));
    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;
    let running = false;
    let visible = true;
    const loop = () => {
      curX += (targetX - curX) * 0.06;
      curY += (targetY - curY) * 0.06;
      scene.style.transform = 'rotateX(' + (-curY * 7).toFixed(2) + 'deg) rotateY(' + (curX * 9).toFixed(2) + 'deg)';
      layers.forEach((layer) => {
        const d = parseFloat(layer.getAttribute('data-depth')) || 0;
        layer.style.translate = (curX * d * 26).toFixed(1) + 'px ' + (curY * d * 18).toFixed(1) + 'px';
      });
      if (Math.abs(targetX - curX) > 0.001 || Math.abs(targetY - curY) > 0.001) {
        requestAnimationFrame(loop);
      } else {
        running = false;
      }
    };
    const kick = () => { if (!running && visible) { running = true; requestAnimationFrame(loop); } };
    stage.addEventListener('pointermove', (event) => {
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      targetX = Math.min(1, Math.max(-1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
      targetY = Math.min(1, Math.max(-1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));
      kick();
    });
    stage.addEventListener('pointerleave', () => { targetX = 0; targetY = 0; kick(); });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        entries.forEach((entry) => { visible = entry.isIntersecting; if (visible) kick(); });
      }, { threshold: 0.05 }).observe(stage);
    }
  });

  // Shader hero: a raw WebGL fragment shader (one fullscreen triangle,
  // no library) paints slow domain-warped noise in the brand colors.
  // The CSS gradient underneath is the fallback for every failure
  // path: no WebGL, a shader that will not compile, a lost context.
  // Half-resolution buffer, 30fps cap, pauses offscreen or hidden,
  // and reduced motion gets one still frame.
  const shaderCanvas = document.querySelector('.hero-shader');
  if (shaderCanvas) {
    const shaderReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gl = shaderCanvas.getContext('webgl', { antialias: false, alpha: false }) || shaderCanvas.getContext('experimental-webgl');
    if (gl) {
      const NL = String.fromCharCode(10);
      const vsrc = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
      const fsrc = [
        'precision highp float;',
        'uniform vec2 u_res;',
        'uniform float u_time;',
        'uniform vec3 u_c1;',
        'uniform vec3 u_c2;',
        'uniform vec3 u_c3;',
        'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
        'float noise(vec2 p) {',
        '  vec2 i = floor(p); vec2 f = fract(p);',
        '  vec2 u = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);',
        '}',
        'float fbm(vec2 p) {',
        '  float v = 0.0; float a = 0.55;',
        '  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(11.3, 7.1); a *= 0.5; }',
        '  return v;',
        '}',
        'void main() {',
        '  vec2 uv = gl_FragCoord.xy / u_res;',
        '  vec2 p = uv * vec2(u_res.x / u_res.y, 1.0) * 2.2;',
        '  float t = u_time * 0.045;',
        '  vec2 q = vec2(fbm(p + t), fbm(p + vec2(5.2, 1.3) - t));',
        '  vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2) + 0.6 * t), fbm(p + 3.0 * q + vec2(8.3, 2.8) - 0.5 * t));',
        '  float f = fbm(p + 3.5 * r);',
        '  vec3 col = mix(u_c1, u_c2, clamp(f * 1.6, 0.0, 1.0));',
        '  col = mix(col, u_c3, clamp(length(q) * 0.85, 0.0, 1.0));',
        '  col = mix(col, u_c2, clamp(r.x * 0.7, 0.0, 1.0));',
        '  float vig = smoothstep(1.25, 0.35, length(uv - 0.5));',
        '  gl_FragColor = vec4(col * (0.72 + 0.28 * vig), 1.0);',
        '}'
      ].join(NL);
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
      };
      const vs = compile(gl.VERTEX_SHADER, vsrc);
      const fs = compile(gl.FRAGMENT_SHADER, fsrc);
      let program = null;
      if (vs && fs) {
        program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) program = null;
      }
      if (program) {
        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(program, 'p');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        const uRes = gl.getUniformLocation(program, 'u_res');
        const uTime = gl.getUniformLocation(program, 'u_time');
        const uC1 = gl.getUniformLocation(program, 'u_c1');
        const uC2 = gl.getUniformLocation(program, 'u_c2');
        const uC3 = gl.getUniformLocation(program, 'u_c3');
        const hexRgb = (value, fallback) => {
          const s = String(value || '').trim();
          if (s.length !== 7 || s.charAt(0) !== '#') return fallback;
          const n = parseInt(s.slice(1), 16);
          if (isNaN(n)) return fallback;
          return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
        };
        const scale = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
        const lift = (c, k) => [c[0] + (1 - c[0]) * k, c[1] + (1 - c[1]) * k, c[2] + (1 - c[2]) * k];
        const rootStyle = getComputedStyle(document.documentElement);
        const brand = hexRgb(rootStyle.getPropertyValue('--brand'), [0.16, 0.23, 0.38]);
        const accent = hexRgb(rootStyle.getPropertyValue('--accent'), [0.35, 0.55, 0.75]);
        gl.uniform3fv(uC1, scale(brand, 0.3));
        gl.uniform3fv(uC2, scale(accent, 0.55));
        gl.uniform3fv(uC3, scale(lift(brand, 0.1), 0.85));
        const resize = () => {
          const rect = shaderCanvas.getBoundingClientRect();
          const dpr = Math.min(window.devicePixelRatio || 1, 1.5) * 0.5;
          shaderCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
          shaderCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
          gl.viewport(0, 0, shaderCanvas.width, shaderCanvas.height);
          gl.uniform2f(uRes, shaderCanvas.width, shaderCanvas.height);
        };
        const draw = (seconds) => {
          gl.uniform1f(uTime, seconds);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        };
        resize();
        if (shaderReduced) {
          draw(8);
          shaderCanvas.classList.add('on');
        } else {
          let rafId = 0;
          let last = 0;
          let onScreen = true;
          const startTime = performance.now();
          const frame = (now) => {
            rafId = requestAnimationFrame(frame);
            if (now - last < 33) return;
            last = now;
            draw((now - startTime) / 1000);
            shaderCanvas.classList.add('on');
          };
          const start = () => { if (!rafId && onScreen && !document.hidden) rafId = requestAnimationFrame(frame); };
          const stop = () => { cancelAnimationFrame(rafId); rafId = 0; };
          window.addEventListener('resize', resize);
          document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });
          shaderCanvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); stop(); shaderCanvas.classList.remove('on'); });
          if ('IntersectionObserver' in window) {
            new IntersectionObserver((entries) => {
              entries.forEach((entry) => { onScreen = entry.isIntersecting; if (onScreen) start(); else stop(); });
            }, { threshold: 0.02 }).observe(shaderCanvas);
          } else {
            start();
          }
        }
      }
    }
  }

  // Tooltips (hack 8): [data-fx-tip] shows after a 600ms hover delay;
  // moving to another tip within 300ms of the last one hiding shows it
  // at once (skip delay). Dormant until a section emits data-fx-tip.
  // Reduced motion shows it immediately. One shared tooltip element.
  const tipDelay = 600;
  const tipSkip = 300;
  const tipReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let tipEl = null;
  let tipTimer = 0;
  let tipLastHide = 0;
  const showTip = (target) => {
    const text = target.getAttribute('data-fx-tip');
    if (!text) return;
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'fx-tooltip';
      tipEl.setAttribute('role', 'tooltip');
      document.body.appendChild(tipEl);
    }
    tipEl.textContent = text;
    tipEl.classList.add('fx-visible');
    const r = target.getBoundingClientRect();
    const w = tipEl.offsetWidth;
    const h = tipEl.offsetHeight;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    let top = r.bottom + 8;
    if (top + h > window.innerHeight - 8) top = r.top - h - 8;
    tipEl.style.left = left + 'px';
    tipEl.style.top = Math.max(8, top) + 'px';
  };
  const hideTip = () => {
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = 0; }
    if (tipEl) tipEl.classList.remove('fx-visible');
    tipLastHide = Date.now();
  };
  const scheduleTip = (target) => {
    if (tipTimer) clearTimeout(tipTimer);
    const delay = tipReduced || Date.now() - tipLastHide < tipSkip ? 0 : tipDelay;
    tipTimer = window.setTimeout(() => showTip(target), delay);
  };
  document.querySelectorAll('[data-fx-tip]').forEach((target) => {
    target.addEventListener('mouseenter', () => scheduleTip(target));
    target.addEventListener('mouseleave', hideTip);
    target.addEventListener('focus', () => scheduleTip(target));
    target.addEventListener('blur', hideTip);
  });

  // Instant theme switch (hack 7): wrap the theme change in
  // window.forgeThemeSwitch so transitions are disabled while it applies.
  // Dormant — no theme toggle exists yet.
  window.forgeThemeSwitch = function (apply) {
    document.documentElement.classList.add('fx-theme-switching');
    try { apply(); } finally {
      void document.documentElement.offsetWidth;
      requestAnimationFrame(() => document.documentElement.classList.remove('fx-theme-switching'));
    }
  };

  // Reduced motion respect
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.documentElement.style.setProperty('--space-unit', '1rem');
  }

  // Customer accounts + Stripe payments (design doc §2C). Only when
  // the site has a key (window.FORGE_SITE): signed-out is the honest
  // default, the token lives in localStorage under a per-site key and
  // is sent as Authorization: Bearer to the protected Forge routes
  // only — never to any other origin, never logged.
  if (forgeSite && forgeSite.siteKey && typeof fetch === 'function') {
    var forgeApiBase = String(forgeSite.submitUrl || '').split('/api/site/submit')[0];
    var forgeTokenKey = 'forge_customer_token_' + forgeSite.siteKey;
    var forgeEmailKey = 'forge_customer_email_' + forgeSite.siteKey;
    var forgeReadToken = function () { try { return window.localStorage.getItem(forgeTokenKey) || ''; } catch (e) { return ''; } };
    var forgeSaveSession = function (token, email) {
      try { window.localStorage.setItem(forgeTokenKey, token); window.localStorage.setItem(forgeEmailKey, email || ''); } catch (e) {}
    };
    var forgeClearSession = function () {
      try { window.localStorage.removeItem(forgeTokenKey); window.localStorage.removeItem(forgeEmailKey); } catch (e) {}
    };
    var forgeShowSignedIn = function (email) {
      document.querySelectorAll('[data-forge-signed-out]').forEach(function (el) { el.hidden = true; });
      document.querySelectorAll('[data-forge-signed-in]').forEach(function (el) { el.hidden = false; });
      document.querySelectorAll('[data-forge-customer-email]').forEach(function (el) { el.textContent = email || ''; });
    };
    var forgeShowSignedOut = function () {
      document.querySelectorAll('[data-forge-signed-out]').forEach(function (el) { el.hidden = false; });
      document.querySelectorAll('[data-forge-signed-in]').forEach(function (el) { el.hidden = true; });
      document.querySelectorAll('[data-forge-my-bookings]').forEach(function (el) { el.textContent = ''; });
    };
    var forgeRenderBookings = function (container, submissions) {
      if (!container) return;
      if (!submissions || !submissions.length) {
        container.textContent = 'You have no bookings yet.';
        return;
      }
      var html = '<ul>' + submissions.map(function (s) {
        var when = [s.bookingDate, s.bookingTime].filter(Boolean).join(' ');
        var label = s.type === 'booking' ? 'Booking' : 'Message';
        var text = s.message || '';
        var safe = String(label + (when ? ' — ' + when : '') + ': ' + text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return '<li>' + safe + '</li>';
      }).join('') + '</ul>';
      container.innerHTML = html;
    };
    var forgeLoadBookings = function () {
      var token = forgeReadToken();
      if (!token) { forgeShowSignedOut(); return; }
      fetch(forgeApiBase + '/api/site/auth/my-submissions?siteKey=' + encodeURIComponent(forgeSite.siteKey), {
        headers: { 'Authorization': 'Bearer ' + token }
      }).then(function (response) {
        if (response.status === 401) { forgeClearSession(); forgeShowSignedOut(); return null; }
        if (!response.ok) return null;
        return response.json();
      }).then(function (body) {
        if (!body) return;
        var email = '';
        try { email = window.localStorage.getItem(forgeEmailKey) || ''; } catch (e) {}
        forgeShowSignedIn(email);
        document.querySelectorAll('[data-forge-my-bookings]').forEach(function (el) {
          forgeRenderBookings(el, body.submissions || []);
        });
      }).catch(function () { forgeShowSignedOut(); });
    };
    var forgeAuthSubmit = function (form, path, messageEl, successEl, onAuthed) {
      var fields = {};
      form.querySelectorAll('input').forEach(function (field) { if (field.name) fields[field.name] = field.value; });
      var email = String(fields.email || '').trim();
      var password = String(fields.password || '');
      if (!email || password.length < 8) {
        if (messageEl) messageEl.textContent = 'Add a valid email and a password of at least 8 characters.';
        return;
      }
      if (messageEl) messageEl.textContent = '';
      fetch(forgeApiBase + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteKey: forgeSite.siteKey, email: email, password: password })
      }).then(function (response) {
        return response.json().then(function (body) { return { status: response.status, body: body }; });
      }).then(function (result) {
        if (result.status === 201 || result.status === 200) {
          if (result.body && result.body.accessToken) {
            forgeSaveSession(result.body.accessToken, email);
            if (successEl) { successEl.hidden = false; successEl.textContent = 'You are signed in.'; }
            form.reset();
            onAuthed(email);
            return;
          }
          // Signup answers 201 without a token: sign in with the same
          // credentials so the customer lands signed in.
          if (result.status === 201) {
            fetch(forgeApiBase + '/api/site/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ siteKey: forgeSite.siteKey, email: email, password: password })
            }).then(function (loginResponse) {
              return loginResponse.json().then(function (loginBody) { return { status: loginResponse.status, body: loginBody }; });
            }).then(function (loginResult) {
              if (loginResult.status === 200 && loginResult.body && loginResult.body.accessToken) {
                forgeSaveSession(loginResult.body.accessToken, email);
                if (successEl) { successEl.hidden = false; successEl.textContent = 'Account created — you are signed in.'; }
                form.reset();
                onAuthed(email);
              } else if (messageEl) {
                messageEl.textContent = 'Account created — please sign in below.';
              }
            }).catch(function () {
              if (messageEl) messageEl.textContent = 'Account created — please sign in below.';
            });
            return;
          }
        }
        if (messageEl) {
          messageEl.textContent = (result.body && result.body.error) ||
            (result.status === 401 ? 'That email or password was not recognised for this site.' : 'Sorry — that did not work. Try again.');
        }
      }).catch(function () {
        if (messageEl) messageEl.textContent = 'Sorry — that could not be sent. Try again.';
      });
    };
    var forgeSignupForm = document.getElementById('forge-signup-form');
    if (forgeSignupForm) {
      forgeSignupForm.addEventListener('submit', function (event) {
        event.preventDefault();
        forgeAuthSubmit(forgeSignupForm, '/api/site/auth/signup',
          document.getElementById('forge-signup-form-message'),
          document.getElementById('forge-signup-form-success'),
          function () { forgeLoadBookings(); });
      });
    }
    var forgeLoginForm = document.getElementById('forge-login-form');
    if (forgeLoginForm) {
      forgeLoginForm.addEventListener('submit', function (event) {
        event.preventDefault();
        forgeAuthSubmit(forgeLoginForm, '/api/site/auth/login',
          document.getElementById('forge-login-form-message'),
          document.getElementById('forge-login-form-success'),
          function () { forgeLoadBookings(); });
      });
    }
    document.querySelectorAll('[data-forge-signout]').forEach(function (button) {
      button.addEventListener('click', function () { forgeClearSession(); forgeShowSignedOut(); });
    });
    // A stored token is only trusted after the server verifies it for
    // this site: forgeLoadBookings signs out on any 401.
    forgeLoadBookings();

    // Stripe Checkout: a pricing button with [data-forge-checkout]
    // starts a real Checkout Session with the owner's key and redirects
    // to Stripe. Without a configured key the route answers 503 and the
    // button says so honestly — it never pretends to check out.
    document.querySelectorAll('[data-forge-checkout]').forEach(function (button) {
      button.addEventListener('click', function () {
        var messageEl = button.parentElement ? button.parentElement.querySelector('[data-checkout-message]') : null;
        var setMessage = function (text) {
          if (messageEl) { messageEl.hidden = false; messageEl.textContent = text; }
        };
        var planName = button.getAttribute('data-plan-name') || '';
        var amountCents = parseInt(button.getAttribute('data-amount-cents') || '0', 10);
        if (!planName || !amountCents) { setMessage('Sorry — that price is not available right now.'); return; }
        button.disabled = true;
        setMessage('Starting checkout…');
        var here = window.location.origin + window.location.pathname;
        var forgeCheckoutHeaders = { 'Content-Type': 'application/json' };
        var forgeCustomerToken = forgeReadToken();
        if (forgeCustomerToken) forgeCheckoutHeaders['Authorization'] = 'Bearer ' + forgeCustomerToken;
        fetch(forgeSite.checkoutUrl, {
          method: 'POST',
          headers: forgeCheckoutHeaders,
          body: JSON.stringify({
            siteKey: forgeSite.siteKey,
            planName: planName,
            amountCents: amountCents,
            successUrl: here + '?payment=success&session_id={CHECKOUT_SESSION_ID}',
            cancelUrl: here + '?payment=cancelled'
          })
        }).then(function (response) {
          return response.json().then(function (body) { return { status: response.status, body: body }; });
        }).then(function (result) {
          if (result.status === 200 && result.body && result.body.url) {
            window.location.href = result.body.url;
            return;
          }
          button.disabled = false;
          setMessage((result.body && result.body.error) || 'Sorry — checkout could not be started. Try again.');
        }).catch(function () {
          button.disabled = false;
          setMessage('Sorry — checkout could not be started. Try again.');
        });
      });
    });
    // Returning from Stripe: confirm the session server-side, honestly.
    try {
      var forgeParams = new URLSearchParams(window.location.search);
      var forgeSessionId = forgeParams.get('session_id') || '';
      if (forgeParams.get('payment') === 'success' && forgeSessionId) {
        var forgeStatusEl = document.querySelector('[data-checkout-message]');
        fetch(forgeSite.checkoutUrl + '/' + encodeURIComponent(forgeSessionId)).then(function (response) {
          return response.json().then(function (body) { return { status: response.status, body: body }; });
        }).then(function (result) {
          if (!forgeStatusEl) return;
          if (result.status === 200 && result.body && result.body.paymentStatus === 'paid') {
            forgeStatusEl.hidden = false;
            forgeStatusEl.textContent = 'Payment received — thank you!';
          } else if (result.status === 200) {
            forgeStatusEl.hidden = false;
            forgeStatusEl.textContent = 'Your payment has not been confirmed yet — check back shortly.';
          }
        }).catch(function () {});
      }
    } catch (e) {}
  }
})();
`;
}

/** Build CREDITS.md from image credits. */
function buildCredits(images) {
  const lines = ["# Image Credits", "", "The following images are used in this site:", ""];
  for (const img of images || []) {
    if (img.source === "none") continue;
    const credit = img.credit || {};
    lines.push(
      `- ${img.slot}: ${credit.photographer || "Unknown"} via ${credit.provider || "stock"}`,
    );
    if (credit.sourceUrl) lines.push(`  - Source: ${credit.sourceUrl}`);
    if (credit.license) lines.push(`  - License: ${credit.license}`);
  }
  lines.push("");
  lines.push(
    'Any slot marked "Add your team photos" shows initials avatars instead of stock portraits.',
  );
  return lines.join("\n") + "\n";
}

/** Build README.md — the human-readable build notes (Brand Motion,
 *  2026-12-05: a README a coding agent can also read). It names the
 *  real structure, palette, fonts and motion of this build — all
 *  generated from the spec, never hand-written. AGENTS.md (build-notes.js)
 *  states the same facts as rules. */
function buildReadme(spec, images, qaStatus) {
  const unknowns = Array.isArray(spec.unknowns) && spec.unknowns.length ? spec.unknowns : [];
  const palette = spec.design?.palette || {};
  const fonts = spec.design?.fonts || {};
  const effects = Array.isArray(spec.design?.motionEffects) ? spec.design.motionEffects : [];
  const pages = Array.isArray(spec.pages) ? spec.pages : [];
  const lines = [
    `# ${spec.meta.businessName || "My Business"}`,
    "",
    `${spec.meta.tagline || ""}`,
    "",
    "## How to open",
    "",
    "Open `index.html` in a web browser, or run `npx serve .` and visit the printed address. No build step required.",
    "",
    "## Files",
    "",
    "- `index.html` (+ one `.html` per page) — Pages",
    "- `css/site.css` — Styles, including the section variants",
    "- `css/fx.css` — The motion kit (effects, scroll stories, carousel)",
    "- `js/app.js` — Interactivity: mobile nav, FAQ, forms, reveal, counters",
    "- `js/fx.js` — The effects kit: Lenis smooth scroll, GSAP scroll stories, carousel drag",
    "- `js/vendor/` — GSAP, ScrollTrigger, Lenis (local copies)",
    ...(spec.store ? ["- `js/store.js` — Cart + checkout (this site sells)"] : []),
    "- `assets/images/` — Site photos",
    "- `assets/CREDITS.md` — Photo credits",
    "- `site.json` — Full site specification (for rebuilding or editing)",
    "- `AGENTS.md` — Build notes for a coding agent: layout, design, motion system, rules",
    "",
    "## Pages",
    "",
    ...pages.map((p) => {
      const sections = (p.sections || []).map((s) => `${s.type}${s.variant ? ` (${s.variant})` : ""}`).join(", ");
      return `- \`${p.slug}.html\` — ${p.title || p.slug}: ${sections || "no sections"}`;
    }),
    "",
    "## Design",
    "",
    `- Palette: bg ${palette.bg || "?"}, surface ${palette.surface || "?"}, ink ${palette.ink || "?"}, muted ${palette.muted || "?"}, brand ${palette.brand || "?"}, accent ${palette.accent || "?"}.`,
    `- Fonts: ${fonts.display || "?"} (display) / ${fonts.body || "?"} (body).`,
    `- Radius: ${spec.design?.radius || "?"}. Density: ${spec.design?.density || "?"}. Texture: ${spec.design?.texture || "none"}.`,
    "",
    "## Motion",
    "",
    effects.length
      ? `This site ships these motion effects (picked by the generator from the plan; see AGENTS.md for what each does): ${effects.join(", ")}.`
      : "No motion effects were picked for this site.",
    "",
    "Smooth scrolling (Lenis) is wired in, and `prefers-reduced-motion` disables every animation.",
    "",
    "## How to edit",
    "",
    "- Copy: edit the text in the `.html` files directly.",
    "- Styles: edit `css/site.css` (page styles) or `css/fx.css` (motion).",
    "- Behaviour: edit `js/app.js` (nav, forms) or `js/fx.js` (effects kit).",
    "- Structure (pages, sections, products): rebuild in Forge AI Studio — `site.json` is the spec the site was built from.",
    "- Photos: replace a file in `assets/images/` and keep its credit in `assets/CREDITS.md`.",
    "",
    "## To confirm",
    "",
  ];
  if (unknowns.length) {
    for (const u of unknowns) lines.push(`- [ ] ${esc(u)}`);
  } else {
    lines.push("- None. All facts confirmed.");
  }
  lines.push("", "These items are shown here and in the Studio, never on the public page.", "");
  if (qaStatus) {
    lines.push("## Build status", "", `QA status: ${qaStatus}`, "");
  }
  lines.push("Generated by Forge AI.");
  return lines.join("\n") + "\n";
}

/** Build sitemap.xml (only if baseUrl is set). */
function buildSitemap(pages, baseUrl) {
  if (!baseUrl) return null;
  const urls = pages.map((p) => `  <url><loc>${baseUrl}/${p.slug}.html</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** Build robots.txt. */
function buildRobots() {
  return "User-agent: *\nAllow: /\n";
}

/** Check output for placeholder text or banned patterns. Binary files
 *  (resolved photos) are skipped — their bytes are not text to scan. */
function checkForbiddenOutput(files) {
  const issues = [];
  const TEXT_EXT = /\.(html|css|js|md|json|xml|txt)$/;
  for (const [path, content] of Object.entries(files)) {
    if (!TEXT_EXT.test(path)) continue;
    if (/\{\{[^}]+\}\}/.test(content))
      issues.push(`${path}: contains unresolved {{...}} placeholder`);
    if (/\[insert[^\]]*\]/i.test(content)) issues.push(`${path}: contains [insert] placeholder`);
    if (/lorem ipsum/i.test(content)) issues.push(`${path}: contains lorem ipsum`);
  }
  return issues;
}

/** Analytics settings for a build (connectors plan §4.1): normalise
 *  the options/meta shape to { ga4MeasurementId, googleSiteVerification }
 *  with empty strings for anything unset. The GA4 id is only kept when
 *  it matches G- + 10 letters/digits — anything else ships no tag. */
function resolveAnalytics(raw) {
  const ga4 = typeof raw?.ga4MeasurementId === "string" ? raw.ga4MeasurementId.trim() : "";
  const ver =
    typeof raw?.googleSiteVerification === "string" ? raw.googleSiteVerification.trim() : "";
  return {
    ga4MeasurementId: /^G-[A-Za-z0-9]{10}$/.test(ga4) ? ga4 : "",
    googleSiteVerification: ver,
  };
}

/** Build all site files from a spec.
 * options: { baseUrl, qaStatus, imageContents, siteKey, submitUrl, turnstileSiteKey, analytics }.
 * siteKey (options, else spec.meta.siteKey) wires the forms to the
 * Forge AI submissions API: the build emits window.FORGE_SITE and the
 * forms POST to submitUrl (default DEFAULT_SUBMIT_URL). With no key
 * the forms keep their honest local-only behaviour. turnstileSiteKey
 * (the public Cloudflare Turnstile site key) renders the challenge
 * widget in the forms; without it the forms work exactly as before.
 * analytics { ga4MeasurementId, googleSiteVerification } (options,
 * else spec.meta.analytics) bakes the gtag.js snippet + the Search
 * Console verification meta into <head>; unset means no GA code. */
/** Build the shop script (js/store.js) for a site with a store: the
 *  cart (add / remove / quantity / totals, localStorage), the catalog
 *  search / filter / sort, and the front-end checkout (validate,
 *  confirm, save the order on the visitor's own device). No network,
 *  no payment — the checkout never charges anything, and the copy
 *  says so. The catalog is embedded at build time, so the script
 *  works from file:// as well as from a server. */
function buildStoreJs(spec, images) {
  const store = spec.store || {};
  const currency = store.currency || "USD";
  const siteKey = String(spec.meta?.siteKey || spec.meta?.businessName || "local");
  const catalog = {
    currency,
    siteKey,
    products: (store.products || []).map((p) => ({
      id: p.id,
      name: p.name,
      priceCents: p.priceCents,
      compareAtCents: p.compareAtCents || null,
      collectionId: p.collectionId,
      variants: p.variants || [],
      imageUrl: p.imageId ? resolveImageUrl(p.imageId, images) : "",
      href: `product-${p.id}.html`,
    })),
  };
  const catalogJson = JSON.stringify(catalog).replace(/</g, "\\u003c");
  return `// Forge AI shop: cart, catalog search/filter/sort, front-end checkout.
// No payment is ever taken here — checkout saves the order on the
// visitor's own device and the shop owner confirms payment.
(function () {
  var CATALOG = ${catalogJson};
  var CART_KEY = "forge-store-" + CATALOG.siteKey;
  var ORDERS_KEY = "forge-orders-" + CATALOG.siteKey;
  var byId = {};
  CATALOG.products.forEach(function (p) { byId[p.id] = p; });
  var fmt = function (cents) {
    try { return new Intl.NumberFormat("en-US", { style: "currency", currency: CATALOG.currency }).format(cents / 100); }
    catch (e) { return "$" + (cents / 100).toFixed(2); }
  };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  function loadCart() {
    try {
      var raw = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
      if (!Array.isArray(raw)) return [];
      return raw.filter(function (l) { return l && byId[l.id] && Number(l.qty) > 0; })
        .map(function (l) { return { id: l.id, variantKey: String(l.variantKey || "default"), variantLabel: String(l.variantLabel || ""), qty: Math.min(99, Math.max(1, Number(l.qty) | 0)) }; });
    } catch (e) { return []; }
  }
  function saveCart(cart) {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) {}
  }
  function cartCount(cart) { return cart.reduce(function (n, l) { return n + l.qty; }, 0); }
  function cartTotal(cart) {
    return cart.reduce(function (n, l) { var p = byId[l.id]; return n + (p ? p.priceCents * l.qty : 0); }, 0);
  }
  function variantKeyFor(label) { return label ? "v:" + label : "default"; }
  function selectedVariant(container) {
    var selects = container ? container.querySelectorAll("select.store-variant") : [];
    var parts = [];
    selects.forEach(function (s) { if (s.value) parts.push(s.getAttribute("data-variant") + ": " + s.value); });
    return parts.join(", ");
  }
  function addToCart(id, variantLabel, qty) {
    var p = byId[id];
    if (!p) return;
    var cart = loadCart();
    var key = variantKeyFor(variantLabel);
    var line = cart.find(function (l) { return l.id === id && l.variantKey === key; });
    if (line) line.qty = Math.min(99, line.qty + qty);
    else cart.push({ id: id, variantKey: key, variantLabel: variantLabel || "", qty: Math.min(99, Math.max(1, qty)) });
    saveCart(cart);
    renderCart();
    openDrawer();
  }
  function setQty(key, qty) {
    var cart = loadCart();
    var line = cart.find(function (l) { return l.id + "|" + l.variantKey === key; });
    if (!line) return;
    line.qty = qty;
    var next = cart.filter(function (l) { return l.qty > 0; });
    saveCart(next);
    renderCart();
    renderCheckout();
  }
  function removeLine(key) {
    var cart = loadCart().filter(function (l) { return l.id + "|" + l.variantKey !== key; });
    saveCart(cart);
    renderCart();
    renderCheckout();
  }
  function lineKey(l) { return l.id + "|" + l.variantKey; }
  function renderCart() {
    var cart = loadCart();
    document.querySelectorAll("[data-cart-count]").forEach(function (el) { el.textContent = String(cartCount(cart)); });
    var itemsEl = document.querySelector("[data-cart-items]");
    var emptyEl = document.querySelector("[data-cart-empty]");
    var totalEl = document.querySelector("[data-cart-total]");
    if (totalEl) totalEl.textContent = fmt(cartTotal(cart));
    if (!itemsEl) return;
    if (!cart.length) {
      itemsEl.innerHTML = "";
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    itemsEl.innerHTML = cart.map(function (l) {
      var p = byId[l.id];
      if (!p) return "";
      var key = esc(lineKey(l));
      return '<div class="cart-item" data-line-key="' + key + '">' +
        (p.imageUrl ? '<img src="' + esc(p.imageUrl) + '" alt="">' : '<span aria-hidden="true"></span>') +
        '<div><p class="cart-item-name">' + esc(p.name) + '</p>' +
        (l.variantLabel ? '<p class="cart-item-variant">' + esc(l.variantLabel) + '</p>' : "") +
        '<p class="cart-item-price">' + esc(fmt(p.priceCents)) + ' each</p>' +
        '<div class="cart-item-row">' +
        '<button type="button" class="store-qty" data-line-key="' + key + '" data-delta="-1" aria-label="Decrease quantity">&minus;</button>' +
        '<span class="cart-item-qty">' + l.qty + '</span>' +
        '<button type="button" class="store-qty" data-line-key="' + key + '" data-delta="1" aria-label="Increase quantity">+</button>' +
        '<span class="cart-item-total">' + esc(fmt(p.priceCents * l.qty)) + '</span>' +
        '</div>' +
        '<button type="button" class="store-remove cart-remove" data-line-key="' + key + '">Remove</button>' +
        '</div></div>';
    }).join("");
  }
  function openDrawer() {
    var drawer = document.getElementById("cart-drawer");
    var scrim = document.querySelector(".cart-scrim");
    if (!drawer) return;
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    if (scrim) scrim.hidden = false;
  }
  function closeDrawer() {
    var drawer = document.getElementById("cart-drawer");
    var scrim = document.querySelector(".cart-scrim");
    if (!drawer) return;
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    if (scrim) scrim.hidden = true;
  }
  function applyFilters() {
    var grid = document.querySelector(".product-grid");
    if (!grid) return;
    var q = (document.querySelector("[data-store-search]") || {}).value || "";
    q = q.trim().toLowerCase();
    var collection = (document.querySelector("[data-store-filter-collection]") || {}).value || "";
    var price = (document.querySelector("[data-store-filter-price]") || {}).value || "";
    var sort = (document.querySelector("[data-store-sort]") || {}).value || "featured";
    var cards = Array.prototype.slice.call(grid.querySelectorAll(".product-card"));
    var visible = 0;
    cards.forEach(function (card) {
      var name = (card.getAttribute("data-name") || "").toLowerCase();
      var cents = Number(card.getAttribute("data-price-cents") || 0);
      var ok = (!q || name.indexOf(q) !== -1)
        && (!collection || card.getAttribute("data-collection") === collection)
        && (!price || (price === "under-25" && cents < 2500) || (price === "25-50" && cents >= 2500 && cents <= 5000) || (price === "over-50" && cents > 5000));
      card.hidden = !ok;
      if (ok) visible++;
    });
    if (sort !== "featured") {
      var sorted = cards.slice().sort(function (a, b) {
        if (sort === "price-asc") return Number(a.getAttribute("data-price-cents")) - Number(b.getAttribute("data-price-cents"));
        if (sort === "price-desc") return Number(b.getAttribute("data-price-cents")) - Number(a.getAttribute("data-price-cents"));
        if (sort === "name") return (a.getAttribute("data-name") || "").localeCompare(b.getAttribute("data-name") || "");
        return 0;
      });
      sorted.forEach(function (card) { grid.appendChild(card); });
    }
    var noResults = document.querySelector("[data-store-no-results]");
    if (noResults) noResults.hidden = visible !== 0;
  }
  function renderCheckout() {
    var summary = document.querySelector("[data-checkout-summary]");
    if (!summary) return;
    var cart = loadCart();
    var empty = document.querySelector("[data-checkout-empty]");
    var totalEl = document.querySelector("[data-checkout-total]");
    if (totalEl) totalEl.textContent = fmt(cartTotal(cart));
    if (!cart.length) {
      summary.innerHTML = "";
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    summary.innerHTML = cart.map(function (l) {
      var p = byId[l.id];
      if (!p) return "";
      return '<p class="checkout-line"><span>' + esc(p.name) + (l.variantLabel ? " (" + esc(l.variantLabel) + ")" : "") + ' &times; ' + l.qty + '</span><span class="line-price">' + esc(fmt(p.priceCents * l.qty)) + '</span></p>';
    }).join("");
  }
  function checkoutSubmit(event) {
    event.preventDefault();
    var form = event.target;
    var messageEl = document.getElementById(form.id + "-message");
    var cart = loadCart();
    if (!cart.length) {
      if (messageEl) { messageEl.textContent = "Your cart is empty — add a product first."; messageEl.style.color = "var(--brand)"; }
      return;
    }
    var valid = true;
    form.querySelectorAll("[required]").forEach(function (field) {
      var bad = !field.value.trim() || (field.type === "email" && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(field.value.trim()));
      if (bad) {
        valid = false;
        field.classList.remove("error");
        void field.offsetWidth;
        field.classList.add("error");
        field.setAttribute("aria-invalid", "true");
      } else {
        field.classList.remove("error");
        field.setAttribute("aria-invalid", "false");
      }
    });
    if (!valid) {
      if (messageEl) { messageEl.textContent = "Please fill in the required fields."; messageEl.style.color = "var(--brand)"; }
      return;
    }
    var orderNumber = "FF-" + Math.random().toString(36).slice(2, 8).toUpperCase();
    var data = {};
    form.querySelectorAll("input, select, textarea").forEach(function (field) { if (field.name) data[field.name] = field.value; });
    var order = { number: orderNumber, at: new Date().toISOString(), customer: data, items: cart, totalCents: cartTotal(cart) };
    try {
      var orders = JSON.parse(localStorage.getItem(ORDERS_KEY) || "[]");
      if (!Array.isArray(orders)) orders = [];
      orders.push(order);
      localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
    } catch (e) {}
    saveCart([]);
    renderCart();
    var layout = form.closest(".checkout-layout");
    if (layout) layout.hidden = true;
    var confirmation = document.querySelector("[data-checkout-confirmation]");
    if (confirmation) {
      var num = confirmation.querySelector("[data-order-number]");
      if (num) num.textContent = orderNumber;
      var sum = confirmation.querySelector("[data-order-summary]");
      if (sum) sum.textContent = order.items.map(function (l) { var p = byId[l.id]; return p ? p.name + " × " + l.qty : ""; }).filter(Boolean).join(", ") + " — total " + fmt(order.totalCents) + ".";
      var success = document.getElementById(form.id + "-success");
      if (success) success.hidden = false;
      confirmation.hidden = false;
      confirmation.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    form.reset();
    if (messageEl) messageEl.textContent = "";
  }
  document.addEventListener("click", function (event) {
    var add = event.target.closest ? event.target.closest("[data-add-to-cart]") : null;
    if (add) {
      var container = add.closest(".product-detail") || add.closest(".product-card") || add.closest(".featured-product") || document;
      var qtyInput = container.querySelector ? container.querySelector(".store-qty-input") : null;
      var qty = qtyInput ? Math.min(99, Math.max(1, parseInt(qtyInput.value, 10) || 1)) : 1;
      addToCart(add.getAttribute("data-add-to-cart"), selectedVariant(container), qty);
      var note = container.querySelector ? container.querySelector("[data-add-note]") : null;
      if (note) note.textContent = "Added to your cart.";
      return;
    }
    var qtyBtn = event.target.closest ? event.target.closest(".store-qty") : null;
    if (qtyBtn) {
      var delta = Number(qtyBtn.getAttribute("data-delta") || 0);
      // NOTE: never name this local "lineKey" — the outer lineKey(l)
      // function builds the same string, and a local of that name
      // shadows it, so lineKey(l) below throws and every drawer
      // quantity click dies silently (live 2026-12-03).
      var key = qtyBtn.getAttribute("data-line-key");
      if (key) {
        var cart = loadCart();
        var line = cart.find(function (l) { return lineKey(l) === key; });
        if (line) setQty(key, line.qty + delta);
        return;
      }
      var stepper = qtyBtn.closest(".qty-stepper");
      var input = stepper ? stepper.querySelector(".store-qty-input") : null;
      if (input) input.value = String(Math.min(99, Math.max(1, (parseInt(input.value, 10) || 1) + delta)));
      return;
    }
    var remove = event.target.closest ? event.target.closest(".store-remove") : null;
    if (remove) { removeLine(remove.getAttribute("data-line-key")); return; }
    var open = event.target.closest ? event.target.closest("[data-cart-open]") : null;
    if (open) { event.preventDefault(); renderCart(); openDrawer(); return; }
    var close = event.target.closest ? event.target.closest("[data-cart-close]") : null;
    if (close) { closeDrawer(); return; }
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeDrawer();
  });
  var search = document.querySelector("[data-store-search]");
  if (search) search.addEventListener("input", applyFilters);
  document.querySelectorAll("[data-store-filter-collection], [data-store-filter-price], [data-store-sort]").forEach(function (el) {
    el.addEventListener("change", applyFilters);
  });
  var checkoutForm = document.getElementById("store-checkout-form");
  if (checkoutForm) checkoutForm.addEventListener("submit", checkoutSubmit);
  renderCart();
  renderCheckout();
  applyFilters();
})();
`;
}

export async function buildSite(spec, images = [], options = {}) {
  // Transitions on every site, every time: refuse a build whose kit
  // did not load rather than shipping a motionless site (see
  // assertFxKitAvailable above).
  assertFxKitAvailable();
  const { baseUrl = "" } = options;
  const files = {};
  const usedSections = [];
  // Resolved once for the whole site: contact details the business
  // actually supplied (for tel:/mailto: CTAs) and the form delivery
  // endpoint, if the owner configured one.
  // Submissions wiring: options.siteKey wins, then spec.meta.siteKey
  // (set from the saved project at export time). No key means the
  // forms stay local-only. The submit URL defaults to Forge AI's API.
  const siteKey = String(options.siteKey || spec.meta?.siteKey || "").trim();
  const submitUrl = options.submitUrl || DEFAULT_SUBMIT_URL;
  const turnstileSiteKey = String(options.turnstileSiteKey || "").trim();
  // Payments (design doc §2C): options win, then the converted spec's
  // meta (planToSpec carries it when the download/deploy route knows
  // the owner connected a key). Never a key — only a boolean.
  const paymentsConfigured =
    options.paymentsConfigured === true || spec.meta?.paymentsConfigured === true;
  const checkoutUrl = options.checkoutUrl || DEFAULT_CHECKOUT_URL;
  // Analytics (connectors plan §4.1): options win, then the converted
  // spec's meta. The GA4 id must match the G-XXXXXXXXXX shape to be
  // emitted at all (fail-closed: a bad id ships no tag, even though
  // the Studio card and the server route already validate it); the
  // verification string is emitted only when non-blank. Both values
  // are escaped where they land in the HTML (see buildPage).
  const analytics = resolveAnalytics(options.analytics ?? spec.meta?.analytics);
  const siteCtx = {
    contact: collectContact(spec),
    formEndpoint: spec.meta?.formEndpoint || "",
    siteKey,
    submitUrl,
    turnstileSiteKey,
    paymentsConfigured,
    checkoutUrl,
    analytics,
  };

  // Collect used section type/variant pairs for CSS deduplication.
  for (const page of spec.pages) {
    for (const section of page.sections) {
      if (section && section.type && section.variant) {
        usedSections.push({ type: section.type, variant: section.variant });
      }
    }
  }

  // HTML pages.
  for (const page of spec.pages) {
    const html = buildPage(page, spec, images, baseUrl, siteCtx);
    files[`${page.slug}.html`] = html;
  }

  // CSS.
  files["css/site.css"] = buildCss(spec, usedSections) + (siteKey ? `\n${accountCss}` : "");

  // JS.
  files["js/app.js"] = buildJs(spec);

  // The shop script on sites with a store.
  if (spec.store) files["js/store.js"] = buildStoreJs(spec, images);

  // Effects kit: vendored motion libs + kit files, only when motion is allowed.
  if (fxEnabled(spec)) {
    files["css/fx.css"] = buildFxCss(spec);
    if (FX_KIT_JS) files["js/fx.js"] = FX_KIT_JS;
    for (const [name, content] of Object.entries(FX_VENDOR)) {
      if (content) files[`js/vendor/${name}`] = content;
    }
  }

  // Images: real bytes whenever the caller resolved them — inline content
  // via options.imageContents, a stored buffer, or the downloaded file on
  // disk. The "// placeholder image" string is only the last resort, when
  // no content exists anywhere for that id.
  const referencedImageIds = new Set();
  for (const page of spec.pages) {
    for (const section of page.sections) {
      if (section && section.content && section.content.imageId) {
        referencedImageIds.add(section.content.imageId);
      }
    }
  }
  // Image dimensions for the <img> space reservation below (Brand
  // Motion performance, 2026-12-05): probed from the real bytes as
  // each image file is written, so the HTML pass can stamp width and
  // height onto every photo that ships with bytes.
  const imageSizes = new Map();
  const noteImageBytes = (id, content) => {
    if (!id || !content || typeof content === "string") return;
    if (!Buffer.isBuffer(content) && !(content instanceof Uint8Array)) return;
    const size = probeImageSize(content);
    if (size) imageSizes.set(id, size);
  };
  for (const img of images || []) {
    if (!img.id || files[`assets/images/${img.id}.jpg`]) continue;
    const key = `assets/images/${img.id}.jpg`;
    let content;
    if (options.imageContents?.[img.id] !== undefined) content = options.imageContents[img.id];
    else if (img._buffer) content = img._buffer;
    else if (img.filePath && !img.filePath.startsWith("assets/")) {
      try { content = await readFile(img.filePath); }
      catch { content = "// placeholder image"; }
    } else content = "// placeholder image";
    files[key] = content;
    noteImageBytes(img.id, content);
  }
  for (const id of referencedImageIds) {
    if (!files[`assets/images/${id}.jpg`]) {
      const provided = options.imageContents?.[id];
      files[`assets/images/${id}.jpg`] = provided !== undefined ? provided : "// placeholder image";
      noteImageBytes(id, files[`assets/images/${id}.jpg`]);
    }
  }

  // CREDITS.md.
  files["assets/CREDITS.md"] = buildCredits(images);

  // sitemap.xml and robots.txt.
  const sitemap = buildSitemap(spec.pages, baseUrl);
  if (sitemap) files["sitemap.xml"] = sitemap;
  files["robots.txt"] = buildRobots();

  // site.json (spec for rebuild/edit).
  files["site.json"] = JSON.stringify(spec, null, 2) + "\n";

  // README.md.
  files["README.md"] = buildReadme(spec, images, options.qaStatus);

  // AGENTS.md — the agent-readable build notes (Brand Motion,
  // 2026-12-05): the same facts as the README, stated as rules a
  // coding agent reads first. Generated from the spec, never
  // hand-written, so it cannot describe a site that was never built.
  files["AGENTS.md"] = buildAgentsNotes(spec);

  // Reserve image space (Brand Motion performance, 2026-12-05): every
  // <img> for a shipped photo gets width+height from the probed bytes,
  // so lazy photos stop pushing the page down — the base CSS already
  // has `img { max-width: 100%; height: auto }`, so the attributes
  // reserve the aspect ratio. Photos without probed dimensions
  // (placeholder, unknown format) ship as before; the quality gate
  // fails those honestly instead of the build faking a size.
  for (const [path, content] of Object.entries(files)) {
    if (!path.endsWith(".html") || typeof content !== "string") continue;
    files[path] = content.replace(/<img\b[^>]*>/g, (tag) => {
      if (/\swidth\s*=/.test(tag)) return tag;
      const src = tag.match(/\ssrc="([^"]+)"/)?.[1] ?? "";
      const id = src.match(/^assets\/images\/([^/]+)\.jpg$/)?.[1];
      const size = id ? imageSizes.get(id) : undefined;
      if (!size) return tag;
      return tag.replace(/^<img/, `<img width="${size.width}" height="${size.height}"`);
    });
  }

  // Forbidden output check.
  const forbidden = checkForbiddenOutput(files);
  if (forbidden.length) {
    throw new Error(`Build failed: unresolved placeholders found: ${forbidden.join("; ")}`);
  }

  // Dead-link audit: no href="#", no unresolvable anchor, no button
  // without a handler, no form without an honest success message. A
  // build that fails here ships nothing — the generation is retried
  // instead of publishing a site with dead controls.
  const deadLinks = auditBuiltFiles(files);
  if (deadLinks.length) {
    throw new Error(`Build failed: dead links or controls found: ${deadLinks.join("; ")}`);
  }

  return { files, usedSections, imageCredits: images || [] };
}
