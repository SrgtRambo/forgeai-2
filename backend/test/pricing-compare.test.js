import { test } from "node:test";
import assert from "node:assert/strict";
import { variants } from "../src/site/sections/pricing.js";

const CTX = {
  content: {},
  images: {},
  imageCredits: [],
  palette: {},
  fonts: {},
  density: "regular",
  radius: "soft",
  motion: "subtle",
  imageStyle: "natural",
};

test("pricing compare renders plans with a featured badge and periods", () => {
  const html = variants.compare.render({
    ...CTX,
    content: {
      heading: "Plans",
      plans: [
        { name: "Basic", price: "$10", period: "/mo", features: ["One site"], buttonLabel: "Start" },
        { name: "Pro", price: "$30", period: "/mo", features: ["Five sites"], buttonLabel: "Go Pro", featured: true },
      ],
    },
  });
  assert.match(html, /Most popular/);
  assert.match(html, /compare-card featured/);
  assert.match(html, /\/mo/);
  assert.match(html, /✓ One site/);
});

test("pricing compare renders nothing without named plans", () => {
  assert.equal(variants.compare.render({ ...CTX, content: { plans: [] } }), "");
  assert.equal(variants.compare.render({ ...CTX, content: { plans: [{ price: "$5" }] } }), "");
});
