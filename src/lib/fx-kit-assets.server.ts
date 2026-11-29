// Effects-kit assets bundled into the server (see setFxKitAssets in
// backend/src/site/build.js). Under the Nitro bundle the kit files are
// not on disk next to the server, so the fs reads in build.js return ""
// and production ZIPs and Vercel deploys degrade motion to none
// (specForAvailableKit). Vite's ?raw inlines the kit text into the
// server bundle at build time instead. This module is imported for its
// side effect by site-download.server.ts, which both the download and
// the deploy routes share — so both paths ship motion.
//
// Plain-node runs (backend tests) never import this module: they use
// the fs fallback in build.js, which works from the source tree.
import { setFxKitAssets } from "../../backend/src/site/build.js";
import fxKitCss from "../../backend/src/site/fx-kit.css?raw";
import fxKitJs from "../../backend/src/site/fx-kit.js?raw";
import gsapJs from "../../backend/src/site/vendor/gsap.min.js?raw";
import scrollTriggerJs from "../../backend/src/site/vendor/ScrollTrigger.min.js?raw";
import lenisJs from "../../backend/src/site/vendor/lenis.min.js?raw";

setFxKitAssets({
  css: fxKitCss,
  js: fxKitJs,
  vendor: {
    "gsap.min.js": gsapJs,
    "ScrollTrigger.min.js": scrollTriggerJs,
    "lenis.min.js": lenisJs,
  },
});
