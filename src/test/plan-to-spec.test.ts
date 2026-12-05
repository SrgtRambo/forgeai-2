// Tests for the Studio-plan → backend-spec converter (Phase 2A): a full
// Northside Bike Works plan converts to a spec that passes the backend
// validator, and the backend renderer builds a wired-up site from it —
// real siteKey, typed forms with honeypot, real CTAs, no dead links,
// real photo bytes in the ZIP payload.
import { describe, expect, it } from "vitest";
import { validateSpec } from "../../backend/src/site/spec.js";
import { auditBuiltFiles } from "../../backend/src/site/cta-targets.js";
import { buildSite } from "../../backend/src/site/build.js";
import { cleanPlan } from "../lib/site-plan";
import { collectPlanImages, planToSpec } from "../lib/plan-to-spec";
import { sampleStoreRequest } from "../lib/website-request";
import { buildStoreGoldenPlan } from "./eval/golden";
import { northsidePlan } from "./northside-plan-fixture";

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
const FAKE_JPEG = Buffer.from("fake-jpeg-bytes");

async function buildConverted() {
  const plan = northsidePlan();
  const { spec, images } = planToSpec(plan, PROJECT_ID);
  const { files } = await buildSite(
    spec,
    images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
    { siteKey: PROJECT_ID },
  );
  return { plan, spec, images, files };
}

describe("planToSpec — Northside Bike Works plan", () => {
  it("produces a spec that passes the backend validator", () => {
    const { spec } = planToSpec(northsidePlan(), PROJECT_ID);
    const result = validateSpec(spec);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("collects the thumbnail URL for each photo, not the full original", () => {
    // Live 2026-11-29: the first redeploy with real photos failed with
    // "Request body too large. Limit: 10mb" — the deploy POSTs every
    // file base64-encoded in one JSON body to Vercel, and the downloader
    // was fetching full-resolution originals (several MB each). The
    // thumbnail is what the site displays, so that is what gets fetched.
    const plan = northsidePlan();
    const hero = plan.pages[0]!.sections.find((s) => s.type === "hero")!;
    const photo = hero.image as { kind: string; url: string; thumbUrl: string };
    photo.url = "https://live.staticflickr.com/full-original-8mb.jpg";
    photo.thumbUrl = "https://live.staticflickr.com/thumb-600px.jpg";
    const wanted = collectPlanImages(plan);
    expect(wanted).toHaveLength(4);
    const heroImg = wanted.find((img) => img.slot === "home-hero");
    expect(heroImg?.url).toBe("https://live.staticflickr.com/thumb-600px.jpg");
    expect(wanted.some((img) => img.url.includes("full-original"))).toBe(false);
  });

  it("carries the project id as the site key and the facts as contact details", () => {
    const { spec } = planToSpec(northsidePlan(), PROJECT_ID);
    const meta = spec.meta as Record<string, unknown>;
    expect(meta.siteKey).toBe(PROJECT_ID);
    expect(meta.businessName).toBe("Northside Bike Works");
    expect(meta.businessType).toBe("service");
    expect(meta.demoMode).toBe(true);
    const contact = meta.contact as { email?: string; phone?: string };
    expect(contact.email).toBe("hello@northsidebikes.example");
    expect(contact.phone).toContain("555");
  });

  it("emits a booking section plus the contact form for the bookings goal", () => {    const { spec } = planToSpec(northsidePlan(), PROJECT_ID);
    const pages = spec.pages as Array<{ slug: string; sections: Array<{ type: string }> }>;
    const home = pages.find((p) => p.slug === "index")!;
    const contactPage = pages.find((p) => p.slug === "contact")!;
    const homeTypes = home.sections.map((s) => s.type);
    expect(homeTypes).toContain("booking");
    expect(homeTypes[0]).toBe("nav");
    expect(homeTypes[homeTypes.length - 1]).toBe("footer");
    expect(contactPage.sections.map((s) => s.type)).toContain("contact");
    const forms = spec.forms as Array<{ id: string }>;
    expect(forms.map((f) => f.id).sort()).toEqual(["booking-1", "contact-1"]);
  });

  it("builds a site wired to the submissions API, with no dead controls", async () => {
    const { files } = await buildConverted();
    const index = String(files["index.html"]);
    const contact = String(files["contact.html"]);
    expect(index).toContain("window.FORGE_SITE");
    expect(index).toContain(`"siteKey":"${PROJECT_ID}"`);
    expect(contact).toContain('data-form-type="contact"');
    expect(index).toContain('data-form-type="booking"');
    expect(index).toContain('name="website"');
    expect(contact).toContain('name="website"');
    expect(index).toContain('id="booking"');
    for (const [path, content] of Object.entries(files)) {
      if (path.endsWith(".html")) expect(String(content)).not.toContain('href="#"');
    }
    expect(auditBuiltFiles(files)).toEqual([]);
    expect(files["js/app.js"]).toBeTruthy();
  });

  it("opens the booking form in a modal instead of scrolling to it", async () => {
    const { files } = await buildConverted();
    const index = String(files["index.html"]);
    const css = String(files["css/site.css"]);
    const appJs = String(files["js/app.js"]);
    // One form, inside the dialog — the section itself is a CTA band.
    expect(index).toContain('<dialog id="booking-modal" class="booking-modal"');
    const dialog = /<dialog id="booking-modal"[\s\S]*?<\/dialog>/.exec(index)?.[0] ?? "";
    expect(dialog).toContain('data-form-type="booking"');
    expect(dialog).toContain('id="booking-form-success"');
    expect(dialog).toContain('class="booking-modal-close"');
    // Every "Book now" CTA opens the modal: hero, nav, and the band's
    // own button. The href stays a real #booking anchor, so without
    // JS it still scrolls to the section.
    expect(index).toContain('data-open-booking');
    expect(index).toContain('href="#booking"');
    expect(appJs).toContain("showModal");
    expect(appJs).toContain("booking-modal-close");
    expect(auditBuiltFiles(files)).toEqual([]);
  });

  it("closes every page with a call-to-action band, reusing the home CTA", () => {
    // 2026-12-01: inner pages used to end after their one section and
    // read as stubs next to the full home page. Every page now ends
    // with the CTA band; a page that already has one keeps its own.
    const { spec } = planToSpec(northsidePlan(), PROJECT_ID);
    const pages = spec.pages as Array<{ slug: string; sections: Array<{ type: string }> }>;
    const home = pages.find((p) => p.slug === "index")!;
    expect(home.sections.filter((s) => s.type === "cta")).toHaveLength(1);
    for (const slug of ["about", "services", "contact"]) {
      const page = pages.find((p) => p.slug === slug)!;
      expect(page.sections.filter((s) => s.type === "cta")).toHaveLength(1);
      // Second-to-last: the footer closes the page.
      expect(page.sections.at(-2)?.type).toBe("cta");
    }
  });

  it("closes every page with a call-to-action band even when the plan has no CTA at all", () => {
    const noCta = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.filter((s) => s.type !== "cta"),
      })),
    })!;
    const { spec } = planToSpec(noCta, PROJECT_ID);
    const pages = spec.pages as Array<{ slug: string; sections: Array<{ type: string }> }>;
    for (const page of pages) {
      expect(page.sections.filter((s) => s.type === "cta")).toHaveLength(1);
    }
  });

  it("breaks sections apart and keeps figures inside the viewport", async () => {
    const { files } = await buildConverted();
    const css = String(files["css/site.css"]);
    // Page breaks: alternating sections get a deeper tinted band +
    // hairline + grain texture instead of running together on one
    // flat background. The 5% whisper read as nothing, so the tint
    // is 10% now.
    expect(css).toContain("nth-of-type(even)");
    expect(css).toContain("color-mix(in srgb, var(--ink) 10%, var(--bg))");
    expect(css).toContain("feTurbulence");
    // The browser's 40px default figure margins shifted every
    // gallery item right of its column (right column cut off on
    // phones); the base reset zeroes them once for all sections.
    expect(css).toContain("figure { margin: 0; }");
    // The scroll reveal is unmistakable now — 28px over 650ms,
    // not the 12px/400ms whisper nobody could feel.
    expect(css).toContain("translateY(28px)");
    expect(css).toContain("650ms");
  });

  it("inserts a full-bleed photo interlude mid-way down the home page", async () => {
    const { spec } = planToSpec(northsidePlan(), PROJECT_ID);
    const home = (spec.pages as Array<{ slug: string; sections: Array<{ type: string; variant: string; content: Record<string, unknown> }> }>).find((p) => p.slug === "index")!;
    const types = home.sections.map((s) => s.type);
    const at = types.indexOf("interlude");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(types.length - 1);
    const interlude = home.sections[at]!;
    expect(interlude.variant).toBe("fullbleed");
    // The photo is the gallery's first photo, the text the first
    // testimonial — both from the plan itself, nothing invented.
    const gallery = northsidePlan().pages[0]!.sections.find((s) => s.type === "gallery")!;
    expect(interlude.content.imageId).toBeTruthy();
    expect(interlude.content.quote).toBe("They fixed my commuter in an afternoon and it rides like new.");
    expect(interlude.content.attribution).toBe("Priya K.");
    expect(gallery.items[0]!.title).toBeTruthy();
    // Inner pages do not get one — the interlude is a home-page moment.
    const about = (spec.pages as Array<{ slug: string; sections: Array<{ type: string }> }>).find((p) => p.slug === "about")!;
    expect(about.sections.map((s) => s.type)).not.toContain("interlude");
    // The built home page carries it too: a full-bleed photo with the
    // review over it. Scrubbed two-step sequence (2026-12-02, unpinned
    // 2026-12-05): the section carries the reveal marker, opts out of
    // the scroll reveal (the reveal timeline owns its motion), and the
    // photo no longer parallaxes — the timeline moves it instead.
    const { files } = await buildConverted();
    const homeHtml = String(files["index.html"]);
    // buildPage prefixes the section class with its texture class
    // (tex-paper), so match the interlude classes, not the whole
    // attribute.
    expect(homeHtml).toContain("interlude fullbleed");
    expect(homeHtml).toMatch(/<section[^>]*class="[^"]*\binterlude\b[^"]*"[\s\S]*?<img\b/);
    expect(homeHtml).toContain("They fixed my commuter in an afternoon and it rides like new.");
    const tag = homeHtml.match(/<section[^>]*\binterlude\b[^>]*>/)?.[0] ?? "";
    expect(tag).toContain('data-reveal="interlude"');
    expect(tag).toContain('data-motion="none"');
    expect(tag).not.toContain("data-parallax");
  });

  it("skips the interlude when the plan has no gallery photo", async () => {
    const noPhoto = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) =>
          s.type === "gallery" ? { ...s, items: s.items.map((i) => ({ ...i, image: undefined })) } : s,
        ),
      })),
    })!;
    const { spec } = planToSpec(noPhoto, PROJECT_ID);
    const home = (spec.pages as Array<{ slug: string; sections: Array<{ type: string }> }>).find((p) => p.slug === "index")!;
    expect(home.sections.map((s) => s.type)).not.toContain("interlude");
  });

  it("gallery variants never render a broken frame for an item whose photo never resolved", async () => {
    // Live 2026-12-02: "some places dont have pics" — a gallery item
    // whose photo failed to load used to render <img src="">. The
    // converter drops such items first, but the template is the last
    // guard: a spec that still carries one must not emit the frame.
    const { spec, images } = planToSpec(northsidePlan(), PROJECT_ID);
    const home = (spec.pages as Array<{ slug: string; sections: Array<{ type: string; variant: string; content: Record<string, unknown> }> }>).find((p) => p.slug === "index")!;
    const gallery = home.sections.find((s) => s.type === "gallery")!;
    (gallery.content.items as Array<Record<string, unknown>>).push({ imageId: "img-missing", alt: "No photo", caption: "Missing" });
    const build = () => buildSite(spec, images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })), { siteKey: PROJECT_ID });
    for (const variant of ["masonry", "carousel", "grid"]) {
      gallery.variant = variant;
      const { files } = await build();
      const homeHtml = String(files["index.html"]);
      expect(homeHtml).not.toContain('src=""');
      expect(homeHtml).not.toContain("Missing");
    }
    // And a gallery with no photo at all renders no gallery section.
    gallery.content.items = [{ imageId: "img-missing", alt: "No photo", caption: "Missing" }];
    gallery.variant = "masonry";
    const { files } = await build();
    expect(String(files["index.html"])).not.toContain("gallery masonry");
  });

  it("lands real photo bytes in the build, never a placeholder string", async () => {
    const { files, images } = await buildConverted();
    expect(images.length).toBeGreaterThan(0);
    for (const img of images) {
      expect(files[`assets/images/${img.id}.jpg`]).toEqual(FAKE_JPEG);
    }
    for (const [path, content] of Object.entries(files)) {
      expect(String(content)).not.toContain("// placeholder image");
    }
  });

  it("labels demo mode in the footer", async () => {
    const { files } = await buildConverted();
    expect(String(files["index.html"])).toContain("Demo preview");
  });

  it("drops photos it could not fetch instead of referencing them", () => {
    const { spec } = planToSpec(northsidePlan(), PROJECT_ID, {
      availableImageIds: new Set(),
    });
    expect((spec.images as unknown[]).length).toBe(0);
    const result = validateSpec(spec);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("maps a menu section to the restaurant business type", () => {
    const plan = northsidePlan();
    const withMenu = cleanPlan({
      ...plan,
      pages: [
        ...plan.pages,
        {
          key: "menu",
          label: "Menu",
          sections: [
            {
              type: "menu",
              title: "Workshop menu",
              body: "",
              items: [{ title: "Tune-up", text: "Full check.", price: null, imageQuery: null }],
              cta: null,
              imageQuery: null,
            },
          ],
        },
      ],
    })!;
    const { spec } = planToSpec(withMenu, PROJECT_ID);
    expect((spec.meta as Record<string, unknown>).businessType).toBe("restaurant");
    const result = validateSpec(spec);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("carries paymentsConfigured on meta only when the owner connected a key — never the key", () => {
    const plan = northsidePlan();
    const { spec } = planToSpec(plan, PROJECT_ID, { paymentsConfigured: true });
    expect((spec.meta as Record<string, unknown>).paymentsConfigured).toBe(true);
    expect(JSON.stringify(spec)).not.toContain("sk_test_");
    const { spec: off } = planToSpec(plan, PROJECT_ID);
    expect((off.meta as Record<string, unknown>).paymentsConfigured).toBeUndefined();
  });
});

describe("planToSpec — store plan (R24/R27)", () => {
  async function buildStore() {
    const { spec, images } = planToSpec(buildStoreGoldenPlan(sampleStoreRequest()), PROJECT_ID);
    const { files } = await buildSite(
      spec,
      images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
      { siteKey: PROJECT_ID },
    );
    return { spec, files };
  }

  it("checkout has exactly one Continue shopping — the confirmation block's own (R24)", async () => {
    // The checkout page used to synthesize a second identical button in
    // a CTA band stacked below the confirmation block.
    const { files } = await buildStore();
    const checkout = String(files["checkout.html"]);
    expect(checkout.match(/Continue shopping/g)?.length).toBe(1);
    expect(checkout).not.toContain("Need something else?");
    expect(checkout).toContain('href="shop.html">Continue shopping</a>');
  });

  it("store pages use the compact title hero, not the tall centered hero (R27)", async () => {
    // Shop, collection, product, and checkout pages have no hero image;
    // the centered variant left a large empty band above the catalog.
    const { spec, files } = await buildStore();
    const pages = spec.pages as Array<{ slug: string; sections: Array<{ type: string; variant?: string }> }>;
    // The title variant must be a real catalog variant, or production
    // spec validation rejects every store site.
    expect(validateSpec(spec).ok).toBe(true);
    for (const slug of ["shop", "checkout"]) {
      const page = pages.find((p) => p.slug === slug)!;
      expect(page.sections.find((s) => s.type === "hero")?.variant).toBe("title");
      const html = String(files[`${slug}.html`]);
      // Motion classes prepend the hero classes, so match the variant
      // token, not the whole class attribute.
      expect(html).toContain("hero title");
      expect(html).not.toContain("hero centered");
    }
    const productSlug = Object.keys(files).find((k) => k.startsWith("product-"))!;
    expect(productSlug).toBeTruthy();
    expect(String(files[productSlug])).toContain("hero title");
  });
});

describe("planToSpec — style to preset mapping", () => {
  const withStyleAndIndustry = (style: string, industry: string) => {
    const base = northsidePlan();
    return cleanPlan({
      ...base,
      style,
      request: { ...base.request, industry },
    })!;
  };
  const paletteOf = (plan: ReturnType<typeof northsidePlan>) =>
    (planToSpec(plan, PROJECT_ID).spec.design as { palette: Record<string, string> }).palette;

  it("bold + local service lands on light warm-local, never near-black midnight", () => {
    const palette = paletteOf(withStyleAndIndustry("bold", "Bicycle repair"));
    expect(palette.bg).toBe("#faf6ef");
    expect(palette.brand).toBe("#0f766e");
  });

  it("bold + fitness keeps midnight-bold — dark genuinely fits there", () => {
    const palette = paletteOf(withStyleAndIndustry("bold", "CrossFit gym"));
    expect(palette.bg).toBe("#0a0a0b");
  });

  it("bold + restaurant lands on warm-local", () => {
    const palette = paletteOf(withStyleAndIndustry("bold", "Bakery"));
    expect(palette.bg).toBe("#faf6ef");
  });

  it("bold + professional lands on clean-studio", () => {
    const palette = paletteOf(withStyleAndIndustry("bold", "Law firm"));
    expect(palette.bg).toBe("#ffffff");
  });

  it("elegant + professional lands on clean-studio, muted on bone-studio", () => {
    expect(paletteOf(withStyleAndIndustry("elegant", "Law firm")).bg).toBe("#ffffff");
    expect(paletteOf(withStyleAndIndustry("muted", "Bicycle repair")).bg).toBe("#ece9e2");
  });

  it("motion 'none' never reaches a spec — it falls back to subtle", () => {
    // 2026-12-01: a "muted" style defaulted to motion "none" and the
    // prompt offered "none" for formal businesses, so those sites
    // shipped with no transitions at all. Every site gets motion now.
    const none = cleanPlan({
      ...northsidePlan(),
      design: { ...northsidePlan().design, motion: "none" },
    })!;
    expect((planToSpec(none, PROJECT_ID).spec.design as { motion: string }).motion).toBe("subtle");
    // An "expressive" plan normalizes to the same "subtle" spec —
    // the spec only carries subtle, the plan keeps the distinction
    // for the preview.
    const expressive = cleanPlan({
      ...northsidePlan(),
      design: { ...northsidePlan().design, motion: "expressive" },
    })!;
    expect((planToSpec(expressive, PROJECT_ID).spec.design as { motion: string }).motion).toBe("subtle");
  });

  it("a hero with a photo uses the split-image variant; without one it stays centered", () => {
    const pages = planToSpec(northsidePlan(), PROJECT_ID).spec.pages as Array<{
      slug: string;
      sections: Array<{ type: string; variant: string }>;
    }>;
    const home = pages.find((p) => p.slug === "index")!;
    expect(home.sections.find((s) => s.type === "hero")!.variant).toBe("split-image");

    const noPhoto = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "hero" ? { ...s, image: null } : s)),
      })),
    })!;
    const pages2 = planToSpec(noPhoto, PROJECT_ID).spec.pages as Array<{
      slug: string;
      sections: Array<{ type: string; variant: string }>;
    }>;
    const home2 = pages2.find((p) => p.slug === "index")!;
    expect(home2.sections.find((s) => s.type === "hero")!.variant).toBe("centered");
  });
});

describe("planToSpec — motion vocabulary, price anchoring, booking first step (2026-12-02)", () => {
  it("carries the picked motion effects on spec.design.motionEffects, deterministically", () => {
    const { spec } = planToSpec(northsidePlan(), PROJECT_ID);
    const design = spec.design as { motionEffects: string[] };
    // Northside is bold, with a hero photo, countable hours, 3
    // gallery/portfolio photos, a process section and 3+ quotes —
    // and an about section, so the scroll story is picked too.
    expect(design.motionEffects).toEqual([
      "kinetic-type",
      "parallax",
      "mask-reveal",
      "count-up",
      "pop-in",
      "light-sweep",
      "line-draw",
      "stagger",
      "overshoot",
      "hero-zoom",
      "scene-assemble",
    ]);
    const again = planToSpec(northsidePlan(), PROJECT_ID).spec.design as { motionEffects: string[] };
    expect(again.motionEffects).toEqual(design.motionEffects);
  });

  it("adds a 'Prices from $X.' anchoring line to a services body with two or more real prices", () => {
    const priced = northsidePlan();
    const services = priced.pages.flatMap((p) => p.sections).find((s) => s.type === "services")!;
    services.items[0]!.price = "$40";
    services.items[1]!.price = "$65";
    services.items[2]!.price = "$25";
    const { spec } = planToSpec(priced, PROJECT_ID);
    const pages = spec.pages as Array<{
      sections: Array<{ type: string; content: { body: string } }>;
    }>;
    const body = pages
      .flatMap((p) => p.sections)
      .find((s) => s.type === "services")!.content.body;
    expect(body).toContain("Prices from $25.");
    expect(body).toBe("Everything below is checked over before your bike leaves the stand. Prices from $25.");
  });

  it("skips the anchoring line for a single price, mixed currencies, or a body that already says it", () => {
    const single = northsidePlan();
    const s1 = single.pages.flatMap((p) => p.sections).find((s) => s.type === "services")!;
    s1.items[0]!.price = "$40";
    const body1 = (planToSpec(single, PROJECT_ID).spec.pages as Array<{
      sections: Array<{ type: string; content: { body: string } }>;
    }>)
      .flatMap((p) => p.sections)
      .find((s) => s.type === "services")!.content.body;
    expect(body1).not.toContain("Prices from");

    const mixed = northsidePlan();
    const s2 = mixed.pages.flatMap((p) => p.sections).find((s) => s.type === "services")!;
    s2.items[0]!.price = "$40";
    s2.items[1]!.price = "€65";
    const body2 = (planToSpec(mixed, PROJECT_ID).spec.pages as Array<{
      sections: Array<{ type: string; content: { body: string } }>;
    }>)
      .flatMap((p) => p.sections)
      .find((s) => s.type === "services")!.content.body;
    expect(body2).not.toContain("Prices from");

    const already = northsidePlan();
    const s3 = already.pages.flatMap((p) => p.sections).find((s) => s.type === "services")!;
    s3.body = "Everything below is checked over. Prices from $40.";
    s3.items[0]!.price = "$40";
    s3.items[1]!.price = "$65";
    const body3 = (planToSpec(already, PROJECT_ID).spec.pages as Array<{
      sections: Array<{ type: string; content: { body: string } }>;
    }>)
      .flatMap((p) => p.sections)
      .find((s) => s.type === "services")!.content.body;
    expect(body3).toBe("Everything below is checked over. Prices from $40.");
  });

  it("booking form asks for a date first and shows Send on the last field", async () => {
    // Commitment, small first step (psychology reel): the first thing
    // a booking asks for is the date, not a name or contact details.
    // The last field's keyboard shows Send (mobile-hacks reel).
    const { files } = await buildConverted();
    const bookingHtml = Object.values(files)
      .map(String)
      .find((html) => html.includes('data-form-type="booking"'))!;
    expect(bookingHtml).toBeDefined();
    const firstField = bookingHtml.match(/<div class="form-field">[\s\S]*?<input[^>]*>/)![0];
    expect(firstField).toContain('name="bookingDate"');
    expect(firstField).toContain('type="date"');
    expect(bookingHtml).toContain('name="customerContact"');
    expect(bookingHtml).toContain('enterkeyhint="send"');
  });
});
