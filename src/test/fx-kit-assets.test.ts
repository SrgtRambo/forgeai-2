import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FX_KIT_ASSETS } from "../lib/fx-kit-assets.server";
import { assertFxKitAvailable, buildFxCss, buildFxJs, setFxKitAssets } from "../../backend/src/site/build.js";
import { specForAvailableKit } from "../lib/site-download.server";

describe("effects-kit assets", () => {
  it("assertFxKitAvailable passes with the bundled kit — a missing kit is a failed build, not a motionless site", () => {
    // 2026-12-01: every build (ZIP, deploy, preview, jobs) runs this
    // guard; a kit that failed to load throws instead of shipping.
    expect(() => assertFxKitAvailable()).not.toThrow();
  });
  it("bundles the kit text so production builds ship motion", () => {
    // Regression (live 2026-12-01): the kit was imported only for its
    // side effect and the bundler dropped it (package.json
    // "sideEffects": false), so live deploys shipped no fx.js, no
    // vendor libs and no reveal CSS — every deployed site had no
    // effects at all. The kit is now a used import (see
    // fx-kit-assets.server.ts), so the bundler must keep it.
    expect(FX_KIT_ASSETS.js).toContain("Forge AI");
    expect(FX_KIT_ASSETS.js.length).toBeGreaterThan(1000);
    expect(FX_KIT_ASSETS.vendor["gsap.min.js"].length).toBeGreaterThan(10000);
    expect(FX_KIT_ASSETS.vendor["ScrollTrigger.min.js"].length).toBeGreaterThan(10000);
    expect(FX_KIT_ASSETS.vendor["lenis.min.js"].length).toBeGreaterThan(10000);
    // The CSS comes in as `?inline`, which Vitest's CSS handling
    // returns as "" in the test runner — so the source file itself is
    // checked here, and the bundled server output is checked by the
    // build (the kit header must appear in the server chunk).
    expect(typeof FX_KIT_ASSETS.css).toBe("string");
    const css = readFileSync("backend/src/site/fx-kit.css", "utf8");
    expect(css).toContain("Effects Kit, integrated copy (fx-kit.css)");
    expect(css.length).toBeGreaterThan(1000);
  });
  it("ships the Lenis smooth-scroll wiring with its reduced-motion guard", () => {
    // Brand Motion (2026-12-05): smooth scroll is load-bearing — the
    // kit must actually construct Lenis, wire it to ScrollTrigger,
    // and skip it entirely under prefers-reduced-motion.
    expect(FX_KIT_ASSETS.js).toContain("new window.Lenis");
    expect(FX_KIT_ASSETS.js).toContain("prefers-reduced-motion: reduce");
    expect(FX_KIT_ASSETS.js).toContain("window.FORGE_EFFECTS");
  });
  it("keeps motion subtle once the kit is installed", () => {
    // With the kit present, the deploy/ZIP path must not degrade the
    // spec to motion "none" — that degradation is only the safety net
    // for a kit that failed to load.
    setFxKitAssets(FX_KIT_ASSETS);
    const spec = { design: { motion: "subtle", palette: { brand: "#006a63" } } };
    expect(buildFxJs(spec).length).toBeGreaterThan(1000);
    expect(buildFxCss(spec)).toContain("--fx-accent");
    expect(specForAvailableKit(spec, buildFxJs(spec))).toBe(spec);
  });
  it("ships the curated motion vocabulary (2026-12-02) — one rule per picked effect", () => {
    // The picker (src/lib/motion.ts) only chooses among these; the
    // kit must own every one, or a pick ships as a dead class.
    const css = readFileSync("backend/src/site/fx-kit.css", "utf8");
    expect(css).toContain(".fx-mask-reveal");
    expect(css).toContain(".fx-pop-in");
    expect(css).toContain(".fx-stagger");
    expect(css).toContain(".fx-sweep");
    expect(css).toContain(".fx-line-draw");
    expect(css).toContain("@keyframes fx-sweep");
    // Scene assembly (Brand Motion scroll story, 2026-12-05): the
    // perspective rule lives in the kit CSS and the scrubbed timeline
    // in the kit JS.
    expect(css).toContain(".fx-scene-assemble");
    expect(FX_KIT_ASSETS.js).toContain("scene-assemble");
    // All of them are scoped under html.motion-ready — never present
    // under prefers-reduced-motion, where the base state is the
    // finished, readable state.
    expect(css).toContain("html.motion-ready .fx-mask-reveal");
    expect(css).toContain("html.motion-ready .fx-pop-in");
    expect(css).toContain("html.motion-ready .fx-stagger");
    expect(css).toContain("html.motion-ready main.fx-sweep section.revealed .btn::after");
    expect(css).toContain("html.motion-ready main section.revealed.fx-line-draw h2::after");
  });
  it("gates every hover rule behind @media (hover: hover) and keeps carousel targets at 44px", () => {
    // Mobile-hacks + design-terms reels (2026-12-02): a :hover rule
    // on a phone sticks after the tap, so hover lives only where a
    // pointer exists; carousel controls are thumb-sized.
    const css = readFileSync("backend/src/site/fx-kit.css", "utf8");
    expect(css).toContain("@media (hover: hover)");
    expect(css).not.toMatch(/^\.fx-marquee:hover/m);
    expect(css).not.toMatch(/^\.fx-carousel-btn:hover/m);
    expect(css).toContain("width: 44px;");
    expect(css).toContain("height: 44px;");
    // The 10px dot keeps a 44px-tall invisible hit area.
    expect(css).toContain(".fx-carousel-dot::after");
    expect(css).toContain("inset: -17px 0;");
  });
  it("ships the unpinned interlude ScrollTrigger sequence (2026-12-02, unpinned 2026-12-05)", () => {
    // Live 2026-12-02: the interlude "didnt have effect" — photo and
    // quote faded in together. The reveal sequence must be in the kit
    // the build ships, wired to ScrollTrigger, with the quote arriving
    // only after the photo: the overlay tween starts at timeline
    // position 0.6, after the photo's 0.55 rise. The sequence used to
    // pin (ScrollTrigger pin, page stops) — the pin is gone since
    // 2026-12-05: pin engagement alone cost 0.88 CLS on the northside
    // regen, so the kit must not contain a pin at all.
    const js = readFileSync("backend/src/site/fx-kit.js", "utf8");
    expect(js).toContain("interlude-reveal");
    expect(js).toContain('.interlude.fullbleed[data-reveal="interlude"]');
    expect(js).not.toContain("pin: true");
    // The media starts part-risen (yPercent 35, 2026-12-03): at 100
    // the interlude read as an empty dark slab on a phone until the
    // scrub caught up — the photo must already be visible when the
    // reveal starts.
    expect(js).toContain("yPercent: 35");
    expect(js).toContain("autoAlpha: 0, y: 40");
    expect(js).toMatch(/tl\.to\(overlay, \{ autoAlpha: 1, y: 0, ease: 'power2\.out', duration: 0\.4 \}, 0\.6\)/);
    expect(FX_KIT_ASSETS.js).toContain("interlude-reveal");
    expect(FX_KIT_ASSETS.js).not.toContain("pin: true");
  });
});
