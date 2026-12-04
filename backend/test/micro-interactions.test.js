// Micro-interactions tests: the 10 niche animation hacks (Charles Liu
// reel) ship in every generated site — shared CSS/JS in the template,
// wired into the components that use them, dormant where no component
// exists yet. Values are the reel's, except the carousel spring
// stiffness/damping, which follow the Cudic touch spring (320/32).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { variants as faqVariants } from "../src/site/sections/faq.js";
import { variants as galleryVariants } from "../src/site/sections/gallery.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { buildSite } from "../src/site/build.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function builtSite() {
  const spec = buildSpecFromAnalysis({
    businessType: "restaurant",
    businessName: "Micro Diner",
    businessSummary: "Food.",
  });
  spec.design.motion = "subtle";
  spec.pages[0].sections.push(
    {
      type: "faq",
      variant: "accordion",
      content: {
        heading: "Questions",
        items: [
          { question: "Open when?", answer: "Every day." },
          { question: "Do you deliver?", answer: "Yes." },
        ],
      },
    },
    {
      type: "testimonials",
      variant: "carousel",
      content: {
        heading: "What people say",
        quotes: [
          { text: "Great.", name: "Sam" },
          { text: "Fast.", name: "Jo" },
          { text: "Again.", name: "Alex" },
        ],
      },
    },
    {
      type: "menu",
      variant: "showcase",
      content: {
        heading: "Menu",
        items: [
          { name: "Soup", price: "$9", description: "Hot." },
          { name: "Salad", price: "$12", description: "Fresh." },
        ],
      },
    },
    {
      type: "gallery",
      variant: "carousel",
      content: {
        heading: "Photos",
        items: [{ imageId: "g1", caption: "Dining room" }],
      },
    },
  );
  const { files } = await buildSite(spec, [{ id: "g1", source: "url" }], {
    baseUrl: "https://example.com",
  });
  return files;
}

test("micro-interactions: shared CSS block ships in every site.css", async () => {
  const files = await builtSite();
  const css = files["css/site.css"];
  // 5. Accordion: interpolate-size on :root.
  assert.ok(css.includes("interpolate-size: numeric-only"), "interpolate-size on :root");
  // 1. Modal entrance: springs from 22 px below, 380 ms, touch spring (Cudic).
  assert.ok(css.includes("@keyframes fx-modal-in"), "modal keyframes");
  assert.ok(css.includes("scale(0.97)"), "modal starts at 0.97");
  assert.ok(css.includes("translateY(22px) scale(0.97)"), "modal rises from 22 px below");
  assert.ok(css.includes("380ms var(--spring-touch)"), "modal timing/easing");
  // 2. Button press: :active scale 0.97, 150ms ease-out. The .btn rule
  // also shrinks the shadow on press (7cf147d) — the press itself is
  // still exactly scale(0.97), so match the rule prefix, not the
  // whole declaration.
  assert.ok(css.includes(".btn:active { transform: scale(0.97);"), "button press");
  assert.ok(css.includes("transform 0.15s ease-out"), "button press timing");
  // 3. Error shake.
  assert.ok(css.includes("@keyframes fx-shake"), "shake keyframes");
  assert.ok(css.includes("input.error, select.error, textarea.error"), "error selector");
  assert.ok(css.includes("animation: fx-shake 350ms ease"), "shake timing");
  // 4. Directional step slides, 350ms, touch spring.
  assert.ok(css.includes("@keyframes fx-step-enter-next"), "step enter next");
  assert.ok(css.includes("@keyframes fx-step-enter-back"), "step enter back");
  assert.ok(css.includes("@keyframes fx-step-exit-next"), "step exit next");
  assert.ok(css.includes("@keyframes fx-step-exit-back"), "step exit back");
  assert.ok(css.includes("350ms var(--spring-touch)"), "step timing/easing");
  // 6. Toasts/drawers: left:0 + transform only, hidden slides off 100vw.
  assert.ok(css.includes(".fx-toast { position: fixed; left: 0;"), "toast positioned left:0");
  assert.ok(css.includes("transform: translateX(100vw)"), "toast/drawer hidden state");
  // 7. Theme switch.
  assert.ok(css.includes(".fx-theme-switching, .fx-theme-switching * { transition: none !important; }"), "theme switch");
  // 8. Tooltip.
  assert.ok(css.includes(".fx-tooltip"), "tooltip styles");
  // No CSS transition ever animates left/top (hack 6).
  assert.ok(!/transition:[^;}]*\b(left|top)\b/.test(css), "no left/top transition in site.css");
});

test("micro-interactions: FAQ accordion uses height:auto, no hidden attribute", async () => {
  const files = await builtSite();
  const html = files["index.html"];
  assert.ok(html.includes('class="faq-answer"'), "answer rendered");
  assert.ok(!html.includes('class="faq-answer" hidden'), "answer is not hidden-attribute driven");
  const css = files["css/site.css"];
  assert.ok(css.includes(".faq-item.open .faq-answer { height:auto; }"), "open class drives height:auto");
  assert.ok(css.includes("transition:height 250ms cubic-bezier(0.77, 0, 0.175, 1)"), "accordion timing/easing");
  // The variant CSS itself (unit-level) matches.
  assert.ok(faqVariants.accordion.css.includes(".faq-item.open .faq-answer"));
});

test("micro-interactions: app.js wires error shake, step slides, tooltip, theme helper", async () => {
  const files = await builtSite();
  const js = files["js/app.js"];
  // 3. Error shake restarts on every failed submit + aria-invalid.
  assert.ok(js.includes("field.classList.add('error')"), "error class added");
  assert.ok(js.includes("void field.offsetWidth"), "reflow restarts the shake");
  assert.ok(js.includes("aria-invalid"), "aria-invalid set");
  // 4. Showcase slides directionally.
  assert.ok(js.includes("fx-step-enter-next"), "showcase enter next");
  assert.ok(js.includes("fx-step-enter-back"), "showcase enter back");
  // 7. Theme switch helper.
  assert.ok(js.includes("window.forgeThemeSwitch"), "theme switch helper");
  assert.ok(js.includes("fx-theme-switching"), "theme switch class");
  // 8. Tooltip: 600ms delay, 300ms skip delay.
  assert.ok(js.includes("data-fx-tip"), "tooltip hook");
  assert.ok(js.includes("const tipDelay = 600"), "tooltip delay 600ms");
  assert.ok(js.includes("const tipSkip = 300"), "tooltip skip delay 300ms");
  // 6. Audit: the only style.left/top writes in app.js are the tooltip's
  // one-time positioning (opacity is the only thing transitioned).
  const leftTop = js.match(/\.style\.(left|top)\s*=/g) || [];
  assert.equal(leftTop.length, 2, `only the tooltip positions with left/top, got ${leftTop.length}`);
});

test("micro-interactions: carousel uses a velocity spring + rubber-banding, no fixed duration", async () => {
  const files = await builtSite();
  const fxJs = files["js/fx.js"];
  const fxCss = files["css/fx.css"];
  // 9. Velocity spring replaces the fixed 0.5s ease.
  assert.ok(fxJs.includes("springTo"), "spring driver");
  assert.ok(fxJs.includes("-320 * (pos - target) - 32 * vel"), "spring stiffness 320 / damping 32 (Cudic touch spring)");
  assert.ok(!fxCss.includes("transition: transform 0.5s ease"), "fixed carousel transition removed");
  // 10. Rubber-banding: drag past an end moves at 35% and springs back.
  assert.ok(fxJs.includes("pointerdown"), "drag starts on pointerdown");
  assert.ok(fxJs.includes("(x - max) * 0.35"), "rubber-band resistance");
  assert.ok(fxJs.includes("fx-dragging"), "dragging class");
  assert.ok(fxCss.includes("touch-action: pan-y"), "vertical scroll still native");
  // No left/top writes in the kit JS at all.
  assert.ok(!/\.style\.(left|top)\s*=/.test(fxJs), "no left/top writes in fx.js");
  // Button press on the carousel buttons.
  assert.ok(fxCss.includes(".fx-carousel-btn:active"), "carousel button press");
  assert.ok(fxCss.includes("transform: scale(0.97)"), "carousel button press scale");
});

test("micro-interactions: gallery carousel contains its scroll instead of chaining", () => {
  assert.ok(
    galleryVariants.carousel.css.includes("overscroll-behavior-x:contain"),
    "gallery carousel overscroll containment",
  );
});

test("micro-interactions: generator prompt teaches the model to choose the variants", () => {
  const prompt = fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "lib", "forge-generate.server.ts"),
    "utf8",
  );
  assert.ok(prompt.includes("Micro-interactions"), "prompt has a micro-interactions paragraph");
  assert.ok(prompt.includes("velocity springs and rubber-banding"), "prompt names the carousel behaviour");
  assert.ok(prompt.includes("testimonials as a carousel"), "prompt steers testimonials to the carousel");
  assert.ok(prompt.includes("faq as an accordion"), "prompt steers faq to the accordion");
});
