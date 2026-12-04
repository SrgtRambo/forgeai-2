import { test } from "node:test";
import assert from "node:assert/strict";

// Import every section module directly.
import { variants as navVariants } from "../src/site/sections/nav.js";
import { variants as heroVariants } from "../src/site/sections/hero.js";
import { variants as servicesVariants } from "../src/site/sections/services.js";
import { variants as featureVariants } from "../src/site/sections/feature.js";
import { variants as testimonialsVariants } from "../src/site/sections/testimonials.js";
import { variants as statsVariants } from "../src/site/sections/stats.js";
import { variants as processVariants } from "../src/site/sections/process.js";
import { variants as teamVariants } from "../src/site/sections/team.js";
import { variants as galleryVariants } from "../src/site/sections/gallery.js";
import { variants as menuVariants } from "../src/site/sections/menu.js";
import { variants as pricingVariants } from "../src/site/sections/pricing.js";
import { variants as faqVariants } from "../src/site/sections/faq.js";
import { variants as contactVariants } from "../src/site/sections/contact.js";
import { variants as bookingVariants } from "../src/site/sections/booking.js";
import { variants as ctaVariants } from "../src/site/sections/cta.js";
import { variants as footerVariants } from "../src/site/sections/footer.js";
import { variants as beforeAfterVariants } from "../src/site/sections/before-after.js";
import { variants as proofVariants } from "../src/site/sections/proof.js";
import { variants as logosVariants } from "../src/site/sections/logos.js";

const VARIANTS = {
  nav: navVariants,
  hero: heroVariants,
  services: servicesVariants,
  feature: featureVariants,
  testimonials: testimonialsVariants,
  stats: statsVariants,
  process: processVariants,
  team: teamVariants,
  gallery: galleryVariants,
  menu: menuVariants,
  pricing: pricingVariants,
  faq: faqVariants,
  contact: contactVariants,
  booking: bookingVariants,
  cta: ctaVariants,
  footer: footerVariants,
  "before-after": beforeAfterVariants,
  proof: proofVariants,
  logos: logosVariants,
};

const CTX = {
  content: {
    heading: "Test heading",
    body: "Test body copy.",
    brand: "Test Business",
    businessName: "Test Business",
    imageId: "img-1",
    imageAlt: "A test photo.",
    stat: "10+",
    statLabel: "years",
    items: [
      { heading: "Item one", body: "Description one." },
      { heading: "Item two", body: "Description two." },
    ],
    quotes: [{ text: "Great service.", name: "Sam", role: "Owner" }],
    links: [{ label: "Home", href: "/" }],
    members: [{ name: "Sam Lee", role: "Owner", bio: "Founder." }],
    plans: [
      {
        name: "Starter",
        price: "$9",
        description: "Simple plan.",
        features: ["One", "Two"],
        buttonLabel: "Buy",
        buttonHref: "#",
      },
    ],
    categories: [
      { label: "Starters", items: [{ name: "Soup", price: "$6", description: "Tasty." }] },
    ],
    fields: [{ name: "name", label: "Name", type: "text", required: true }],
    steps: [
      { heading: "Step one", body: "Do this." },
      { heading: "Step two", body: "Do that." },
    ],
  },
  images: { "img-1": "assets/images/test.jpg" },
  palette: {
    bg: "#ffffff",
    surface: "#f5f5f5",
    ink: "#111111",
    muted: "#666666",
    brand: "#0066cc",
    accent: "#ff9900",
  },
  fonts: { display: "modern-grotesk", body: "Inter" },
  density: "regular",
  motion: "subtle",
};

function variantCases() {
  const cases = [];
  for (const [type, variants] of Object.entries(VARIANTS)) {
    for (const [name] of Object.entries(variants)) {
      cases.push({ type, variant: name, render: variants[name].render });
    }
  }
  return cases;
}

// Minimal well-formedness check: tags are balanced and properly nested.
function isWellFormed(html) {
  const voidElements = new Set(["img", "br", "hr", "input", "meta", "link", "col", "hr"]);
  const stack = [];
  const tagRe = /<\s*(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const isClose = match[1] === "/";
    const tag = match[2].toLowerCase();
    if (voidElements.has(tag)) continue;
    if (isClose) {
      if (stack.length === 0 || stack[stack.length - 1] !== tag) return false;
      stack.pop();
    } else {
      stack.push(tag);
    }
  }
  return stack.length === 0;
}
function hasInlineHexColor(html) {
  // style="..." attributes containing a hex color #rrggbb
  return /style\s*=\s*["'][^"']*#[0-9a-f]{6}[^"']*["']/i.test(html);
}
function hasEventHandler(html) {
  return /\bon[a-z]+\s*=/i.test(html);
}
function h1Count(html) {
  const re = /<h1\b[^>]*>[\s\S]*?<\/h1>/gi;
  let count = 0;
  let m;
  while ((m = re.exec(html)) !== null) count++;
  return count;
}

test("every section variant renders without throwing", () => {
  for (const { type, variant, render } of variantCases()) {
    assert.doesNotThrow(() => render(CTX), `${type}/${variant} should render`);
  }
});

test("every section variant returns a string", () => {
  for (const { type, variant, render } of variantCases()) {
    const result = render(CTX);
    assert.equal(typeof result, "string", `${type}/${variant} should return a string`);
  }
});

test("every section variant produces well-formed HTML", () => {
  for (const { type, variant, render } of variantCases()) {
    const html = render(CTX);
    assert.equal(isWellFormed(html), true, `${type}/${variant} HTML should be well-formed`);
  }
});

test("no section variant uses inline hex colors in style attributes", () => {
  for (const { type, variant, render } of variantCases()) {
    const html = render(CTX);
    assert.equal(
      hasInlineHexColor(html),
      false,
      `${type}/${variant} should not use inline hex colors`,
    );
  }
});

test("no section variant uses inline event handlers", () => {
  for (const { type, variant, render } of variantCases()) {
    const html = render(CTX);
    assert.equal(
      hasEventHandler(html),
      false,
      `${type}/${variant} should not use inline event handlers`,
    );
  }
});

test("hero variant renders exactly one h1", () => {
  for (const [name, variant] of Object.entries(heroVariants)) {
    const html = variant.render(CTX);
    assert.equal(h1Count(html), 1, `hero/${name} should have exactly one h1`);
  }
});

test("nav section renders a nav element with links", () => {
  const html = navVariants.split.render(CTX);
  assert.ok(/<nav\b/i.test(html), "nav should render a <nav> element");
  assert.ok(/<a\b/i.test(html), "nav should render links");
});

test("nav split renders a hamburger toggle and a collapsible menu", () => {
  const html = navVariants.split.render(CTX);
  assert.ok(/class="nav-toggle"/.test(html), "split nav should render a hamburger toggle");
  assert.ok(/aria-expanded="false"/.test(html), "toggle starts collapsed");
  assert.ok(/class="nav-menu"/.test(html), "links and CTA should sit in a collapsible .nav-menu");
  assert.ok(/aria-controls="nav-menu"/.test(html), "toggle controls the menu");
});

test("nav split CSS collapses the menu under 768px and opens it with .nav-open", () => {
  const css = navVariants.split.css;
  assert.ok(/@media \(max-width: 768px\)/.test(css), "split nav CSS needs a 768px breakpoint");
  assert.ok(/\.nav-section\.nav-open \.nav-menu/.test(css), "open state shows the menu");
  assert.ok(/\.nav-menu \{[^}]*display:none/.test(css), "menu is hidden by default on mobile");
  assert.ok(/position:absolute/.test(css), "mobile menu drops down over the page");
});

test("nav centered also collapses under 768px; minimal wraps instead of overflowing", () => {
  const centeredHtml = navVariants.centered.render(CTX);
  assert.ok(/class="nav-toggle"/.test(centeredHtml), "centered nav should render a hamburger toggle");
  assert.ok(/\.nav-section\.nav-open \.nav-menu/.test(navVariants.centered.css), "centered open state shows the menu");
  assert.ok(/flex-wrap:wrap/.test(navVariants.minimal.css), "minimal nav wraps instead of forcing width");
});

test("testimonials with no quotes returns empty string", () => {
  const noQuotes = { ...CTX, content: { ...CTX.content, quotes: [] } };
  for (const [name, variant] of Object.entries(testimonialsVariants)) {
    assert.equal(variant.render(noQuotes), "", `testimonials/${name} with no quotes returns empty`);
  }
});

test("stats with no items returns empty string", () => {
  const noItems = { ...CTX, content: { ...CTX.content, items: [] } };
  for (const [name, variant] of Object.entries(statsVariants)) {
    assert.equal(variant.render(noItems), "", `stats/${name} with no items returns empty`);
  }
});

test("team photo-cards falls back to initial-cards when photo missing", () => {
  const noPhoto = {
    ...CTX,
    content: { ...CTX.content, members: [{ name: "Sam", role: "Owner", photoImageId: "missing" }] },
  };
  const html = teamVariants["photo-cards"].render(noPhoto);
  assert.ok(
    /initials/.test(html) || /avatar/.test(html),
    "team photo-cards should fall back gracefully",
  );
});

test("every image rendered has an alt attribute", () => {
  const html = heroVariants["split-image"].render(CTX);
  const imgRe = /<img\b[^>]*>/gi;
  let m;
  while ((m = imgRe.exec(html)) !== null) {
    assert.ok(/alt\s*=/i.test(m[0]), `every img should have alt: ${m[0]}`);
  }
});

test("booking form has labels for every field", () => {
  const html = bookingVariants["inline-form"].render(CTX);
  const inputRe = /<(input|select|textarea)\b[^>]*id="([^"]+)"/gi;
  let m;
  while ((m = inputRe.exec(html)) !== null) {
    const fieldId = m[2];
    assert.ok(
      `for="${fieldId}"`.toLowerCase() !== 'for=""',
      `field ${fieldId} should have a label`,
    );
    assert.ok(new RegExp(`for="${fieldId}"`).test(html), `label for=${fieldId} should exist`);
  }
});

test("feature bento: renders items with a large first cell", () => {
  const html = featureVariants.bento.render(CTX);
  assert.ok(html.includes("feature bento"));
  assert.ok(html.includes("bento-cell-large"));
  assert.ok(html.includes("Item one"));
  assert.ok(html.includes("Item two"));
  assert.ok(isWellFormed(html));
});

test("feature bento: no items renders empty string", () => {
  const html = featureVariants.bento.render({ ...CTX, content: { heading: "Only a heading" } });
  assert.equal(html, "");
});

test("before-after slider renders both photos and the range control", () => {
  const html = beforeAfterVariants.slider.render(CTX);
  assert.ok(html.includes("ba-range"), "slider has a range input");
  assert.ok(html.includes("ba-after"), "slider has the clipped after layer");
  assert.ok(isWellFormed(html), "slider html is well-formed");
});

test("proof strip renders supplied names and nothing when empty", () => {
  const html = proofVariants.strip.render(CTX);
  assert.ok(html.includes("Item one"), "strip renders item names");
  const empty = proofVariants.strip.render({ ...CTX, content: { ...CTX.content, items: [] } });
  assert.equal(empty, "");
});

test("testimonials rating renders five stars per quote", () => {
  const html = testimonialsVariants.rating.render(CTX);
  assert.equal((html.match(/<svg/g) || []).length, 5, "one quote, five stars");
  assert.ok(isWellFormed(html), "rating html is well-formed");
});

test("gallery carousel renders slides", () => {
  // The carousel only renders items whose photo resolved (no photo,
  // no tile — 8ea6327), so the fixture items need imageIds the ctx
  // resolves; CTX's generic heading/body items have none.
  const html = galleryVariants.carousel.render({
    ...CTX,
    content: {
      ...CTX.content,
      items: [
        { imageId: "img-1", caption: "Dining room" },
        { imageId: "img-1", caption: "Bar" },
      ],
    },
  });
  assert.ok(html.includes("gallery-slide"), "carousel renders slides");
  assert.ok(isWellFormed(html), "carousel html is well-formed");
  // And an item with no resolvable photo renders nothing, not a
  // broken frame.
  const empty = galleryVariants.carousel.render({
    ...CTX,
    content: { ...CTX.content, items: [{ caption: "No photo" }] },
  });
  assert.equal(empty, "");
});

test("hero centered renders an h1 without an image requirement", () => {
  const html = heroVariants.centered.render(CTX);
  assert.equal(h1Count(html), 1, "centered hero has exactly one h1");
});

test("stats values carry count-up data for numeric values", () => {
  const ctx = {
    ...CTX,
    content: { heading: "Numbers", items: [{ value: "1,200+", label: "Jobs" }, { value: "Five", label: "Stars" }] },
  };
  const html = statsVariants.row.render(ctx);
  assert.ok(html.includes('data-count="1200"'), "numeric value gets data-count");
  assert.ok(html.includes('data-suffix="+"'), "suffix is preserved");
  assert.ok(!html.includes('data-count="Five"'), "non-numeric value gets no data-count");
});

test("logos marquee renders names twice for the loop and nothing when empty", () => {
  const ctx = { ...CTX, content: { items: [{ name: "Acme Co" }, { name: "Globex", tagline: "Partner" }] } };
  const html = logosVariants.marquee.render(ctx);
  assert.ok(html.includes("logos-track"), "marquee track rendered");
  assert.ok(html.includes('aria-hidden="true"'), "duplicate list is hidden from AT");
  assert.equal(html.split("Acme Co").length - 1, 2, "each name renders twice for the seamless loop");
  const empty = logosVariants.marquee.render({ ...CTX, content: { items: [] } });
  assert.equal(empty, "");
});
