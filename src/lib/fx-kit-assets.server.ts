// Effects-kit assets bundled into the server (see setFxKitAssets in
// backend/src/site/build.js). Under the Nitro bundle the kit files are
// not on disk next to the server, so the fs reads in build.js return ""
// and production ZIPs and Vercel deploys degrade motion to none
// (specForAvailableKit). Vite's ?raw inlines the kit text into the
// server bundle at build time instead.
//
// This module MUST export the kit as a value the importer USES —
// never as a side-effect-only import. package.json sets
// "sideEffects": false, so the bundler dropped the old bare
// `import "./fx-kit-assets.server"` (which only called
// setFxKitAssets at module load): the live server bundle never ran
// it, FX_KIT_JS stayed "", and every production ZIP and deploy
// degraded motion to none — no fx.js, no vendor libs, no reveal CSS
// on any live site (verified 2026-12-01 on the 11/29 proof deploy
// and the 12/01 test deploy; the local build drops it too — the
// server chunk has no kit text). site-download.server.ts imports
// FX_KIT_ASSETS and passes it to setFxKitAssets explicitly, so the
// import cannot be dropped. The CSS comes in as `?inline`, not
// `?raw`: `?raw` on a .css file returns "" under Vitest's CSS
// handling, while `?inline` is Vite's documented CSS-as-a-string
// import and works in both the test runner and the build.
//
// Plain-node runs (backend tests) never import this module: they use
// the fs fallback in build.js, which works from the source tree.
import fxKitCss from "../../backend/src/site/fx-kit.css?inline";
import fxKitJs from "../../backend/src/site/fx-kit.js?raw";
import gsapJs from "../../backend/src/site/vendor/gsap.min.js?raw";
import scrollTriggerJs from "../../backend/src/site/vendor/ScrollTrigger.min.js?raw";
import lenisJs from "../../backend/src/site/vendor/lenis.min.js?raw";

/** The effects-kit assets as a value — see the header note. */
export const FX_KIT_ASSETS = {
  css: fxKitCss,
  js: fxKitJs,
  vendor: {
    "gsap.min.js": gsapJs,
    "ScrollTrigger.min.js": scrollTriggerJs,
    "lenis.min.js": lenisJs,
  },
};
