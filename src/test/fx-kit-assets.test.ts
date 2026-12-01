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
});
