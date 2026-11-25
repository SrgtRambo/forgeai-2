// Premium batch: keyless Commons image provider, services icons,
// horizontal-scroll gallery, parallax hooks + scroll FX engine.
import test from "node:test";
import assert from "node:assert/strict";

import { createCommonsProvider } from "../src/images/commons.js";
import { createImageResolver } from "../src/images/resolve.js";
import { iconForService, iconSvg } from "../src/site/sections/icons.js";
import { variants as serviceVariants } from "../src/site/sections/services.js";
import { variants as galleryVariants } from "../src/site/sections/gallery.js";
import { variants as heroVariants } from "../src/site/sections/hero.js";
import { buildSite } from "../src/site/build.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";

const baseCtx = (over = {}) => ({
  content: {},
  images: {},
  imageCredits: {},
  palette: {},
  fonts: {},
  density: "regular",
  radius: "soft",
  motion: "subtle",
  imageStyle: "natural",
  ...over,
});

test("commons provider maps the API payload and filters non-photos", async () => {
  const payload = {
    query: {
      pages: {
        1: {
          index: 2,
          imageinfo: [{
            width: 2400, height: 1600, mime: "image/jpeg",
            url: "https://upload.wikimedia.org/full.jpg",
            thumburl: "https://thumb.wikimedia.org/1600.jpg",
            descriptionurl: "https://commons.wikimedia.org/wiki/File:Shop.jpg",
            extmetadata: {
              Artist: { value: '<a href="#">Jane Doe</a>' },
              LicenseShortName: { value: "CC BY-SA 4.0" },
            },
          }],
        },
        2: {
          index: 1,
          imageinfo: [{
            width: 800, height: 600, mime: "image/svg+xml",
            url: "https://upload.wikimedia.org/logo.svg",
            extmetadata: {},
          }],
        },
      },
    },
  };
  const provider = createCommonsProvider({
    fetchImpl: async () => ({ ok: true, json: async () => payload }),
  });
  const photos = await provider.search({ query: "bike repair" });
  assert.equal(photos.length, 1); // svg filtered out
  assert.equal(photos[0].width, 2400);
  assert.equal(photos[0].src.large, "https://thumb.wikimedia.org/1600.jpg");
  assert.equal(photos[0].photographer, "Jane Doe"); // html stripped
  assert.equal(photos[0].license, "CC BY-SA 4.0");
});

test("resolver falls back to commons when keyed providers are absent", async () => {
  const commons = { search: async () => [{ width: 2400, src: { large: "x" } }] };
  const resolver = createImageResolver({ unsplash: null, pexels: null, commons });
  const result = await resolver.resolveImage({ id: "a", query: "shop", aspect: "landscape" });
  assert.equal(result.provider, commons);
  assert.equal(result.photo.width, 2400);
});

test("services: icons are auto-mapped, explicit icon wins", () => {
  assert.equal(iconForService({ heading: "Bike Repair" }), "wrench");
  assert.equal(iconForService({ heading: "Book a Fitting" }), "calendar");
  assert.equal(iconForService({ heading: "Bike Repair", icon: "star" }), "star");
  assert.equal(iconForService({ heading: "Something Else" }), "check");
  const html = serviceVariants["grid-cards"].render(baseCtx({
    content: { heading: "Services", items: [{ heading: "Bike Repair", body: "Full tune-ups." }] },
  }));
  assert.match(html, /service-icon-chip/);
  assert.match(html, /M14\.7 6\.3/); // wrench path
  assert.match(iconSvg("wrench"), /aria-hidden="true"/);
});

test("gallery horizontal: sticky scroll stage, static fallback without motion", () => {
  const images = { g1: "/a.jpg", g2: "/b.jpg", g3: "/c.jpg" };
  const content = { heading: "Work", items: [{ imageId: "g1" }, { imageId: "g2" }, { imageId: "g3" }] };
  const animated = galleryVariants.horizontal.render(baseCtx({ content, images }));
  assert.match(animated, /hscroll-sticky/);
  assert.match(animated, /--panels:3/);
  assert.doesNotMatch(animated, /hscroll-static/);
  const still = galleryVariants.horizontal.render(baseCtx({ content, images, motion: "none" }));
  assert.match(still, /hscroll-static/);
  const empty = galleryVariants.horizontal.render(baseCtx({ content, images: {} }));
  assert.equal(empty, "");
});

test("hero parallax: attribute only when motion is subtle", () => {
  const content = { heading: "Ride", body: "Bikes.", imageId: "hero-1", imageAlt: "A rider at dawn" };
  const images = { "hero-1": "/hero.jpg" };
  const on = heroVariants["full-bleed"].render(baseCtx({ content, images }));
  assert.match(on, /data-parallax/);
  const off = heroVariants["full-bleed"].render(baseCtx({ content, images, motion: "none" }));
  assert.doesNotMatch(off, /data-parallax/);
});

test("built site ships the scroll FX engine and parallax CSS", async () => {
  const spec = buildSpecFromAnalysis({
    businessType: "photographer",
    businessName: "Lens Co",
    businessSummary: "Wedding photography.",
  });
  const { files } = await buildSite(spec, [], {});
  assert.match(files["css/site.css"], /\[data-parallax\]/);
  assert.match(files["js/app.js"], /scrollFx/);
  assert.match(files["js/app.js"], /hscroll-track/);
});
