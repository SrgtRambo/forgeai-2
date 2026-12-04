// R8 + R9 + R10 regression tests (2026-12-04): an empty section must
// never ship, two generations of the same business must not share
// byte-identical photos or look like twins, and a store hero must be
// bright and on-topic.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { attachImages } from "../lib/forge-generate.server";
import {
  checkPhotoBrightness,
  HERO_MIN_LUMINANCE,
  photoFinder,
  resetOpenverseCache,
  resetRecentPhotos,
  rotatePool,
  type PhotoFinder,
} from "../lib/openverse.server";
import { planToSpec } from "../lib/plan-to-spec";
import { scoreBuilt, scoreDraft } from "../lib/quality-score";
import type { PhotoImage } from "../lib/site-images";
import { sampleStoreRequest } from "../lib/website-request";
import {
  fingerprintsDistinct,
  isDistinctFromRecent,
  planFingerprint,
  recentFingerprints,
  recordRecentFingerprint,
  resetRecentFingerprints,
} from "../lib/variety";
import { buildStoreGoldenPlan } from "./eval/golden";
import { northsidePlan, northsideRequest } from "./northside-plan-fixture";

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
const fixtureBytes = (name: string) =>
  new Uint8Array(readFileSync(`src/test/fixtures/${name}`));

type SpecSection = {
  type: string;
  variant: string;
  content: Record<string, unknown>;
};
type SpecPage = { slug: string; sections: SpecSection[] };
const specSections = (plan: ReturnType<typeof northsidePlan>) =>
  (
    planToSpec(plan, PROJECT_ID).spec.pages as unknown as SpecPage[]
  ).flatMap((p) => p.sections);

describe("R8 — empty sections never ship", () => {
  it("a portfolio whose photos all failed becomes a feature section carrying its body, not an empty list", () => {
    const plan = northsidePlan();
    const about = plan.pages.find((p) => p.key === "about")!;
    const portfolio = about.sections.find((s) => s.type === "portfolio")!;
    // attachImages drops photo-less items: the section arrives here
    // with its body and zero items — the exact live shape.
    portfolio.items = [];
    expect(portfolio.body).toContain("Bikes we have rebuilt");
    const sections = specSections(plan);
    const recent = sections.find(
      (s) => (s.content.heading as string) === "Recent builds",
    );
    expect(recent).toBeDefined();
    expect(recent!.type).toBe("feature");
    expect(recent!.content.body).toContain("Bikes we have rebuilt");
    // And no section anywhere ships an empty list.
    for (const s of sections) {
      const items = s.content.items as unknown[] | undefined;
      if (items !== undefined) expect(items.length).toBeGreaterThan(0);
    }
  });

  it("a portfolio with neither photos nor body is dropped, not rendered as a bare heading", () => {
    const plan = northsidePlan();
    const about = plan.pages.find((p) => p.key === "about")!;
    const portfolio = about.sections.find((s) => s.type === "portfolio")!;
    portfolio.items = [];
    portfolio.body = "";
    const sections = specSections(plan);
    expect(
      sections.some((s) => (s.content.heading as string) === "Recent builds"),
    ).toBe(false);
  });

  it("a services section with no items becomes a feature with its body, or is dropped without one", () => {
    const plan = northsidePlan();
    const home = plan.pages[0]!;
    const services = home.sections.find((s) => s.type === "services")!;
    services.items = [];
    services.body = "Repairs, tune-ups and custom builds, done while you wait.";
    const withBody = specSections(plan);
    const asFeature = withBody.find(
      (s) => (s.content.heading as string) === (services.title as string),
    );
    expect(asFeature?.type).toBe("feature");
    expect(asFeature?.content.body).toContain("Repairs, tune-ups");

    services.body = "";
    const withoutBody = specSections(plan);
    expect(
      withoutBody.some(
        (s) => (s.content.heading as string) === (services.title as string),
      ),
    ).toBe(false);
  });

  it("scoreBuilt fails built-no-empty-lists on an empty services list", () => {
    const plan = northsidePlan();
    const broken = {
      "index.html":
        '<html><body><ol class="services-list"></ol><p>hello</p></body></html>',
    };
    const score = scoreBuilt(broken, plan);
    const check = score.checks.find((c) => c.id === "built-no-empty-lists")!;
    expect(check).toBeDefined();
    expect(check.passed).toBe(false);
    expect(check.detail).toContain("services-list");
    const clean = scoreBuilt(
      { "index.html": '<ol class="services-list"><li>Repair</li></ol>' },
      plan,
    );
    expect(
      clean.checks.find((c) => c.id === "built-no-empty-lists")!.passed,
    ).toBe(true);
  });
});

describe("R9 — photo rotation and distinctness memory", () => {
  it("rotatePool starts the pool at a different photo per seed", () => {
    expect(rotatePool(["a", "b", "c"], 0)).toEqual(["a", "b", "c"]);
    expect(rotatePool(["a", "b", "c"], 1)).toEqual(["b", "c", "a"]);
    expect(rotatePool(["a", "b", "c"], 4)).toEqual(["b", "c", "a"]);
    expect(rotatePool(["a"], 5)).toEqual(["a"]);
  });

  it("two generations of the same query pick different photos from the same cached pool", async () => {
    resetOpenverseCache();
    resetRecentPhotos();
    let searches = 0;
    const mk = (title: string, n: number) => ({
      title,
      url: `https://x.test/p${n}.jpg`,
      thumbnail: `https://x.test/t${n}.jpg`,
      creator: "Ann",
      license: "by",
      license_version: "2.0",
      foreign_landing_url: `https://x.test/page${n}`,
      tags: [{ name: "bicycle" }],
    });
    const f = (async (u: string) => {
      if (String(u).includes("auth_tokens/token")) {
        return Response.json({ access_token: "tok-1", expires_in: 86400 });
      }
      if (String(u).includes("api.openverse.org")) {
        searches++;
        return Response.json({
          results: [
            mk("Bicycle repair shop workbench", 1),
            mk("Bicycle repair stand close-up", 2),
            mk("Bicycle repair tools on bench", 3),
          ],
        });
      }
      return new Response("x", {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }) as unknown as typeof fetch;
    const genA = photoFinder(f);
    const genB = photoFinder(f);
    const a = await genA.find("bicycle repair", undefined, { rotateBy: 0 });
    const b = await genB.find("bicycle repair", undefined, { rotateBy: 1 });
    expect(a?.url).toBe("https://x.test/p1.jpg");
    expect(b?.url).toBe("https://x.test/p2.jpg");
    expect(a?.url).not.toBe(b?.url);
    // One search served both: the pool is cached, only the start moved.
    expect(searches).toBe(1);
  });

  it("a one-photo pool is not re-shipped to the next generation — rotation alone cannot vary it", async () => {
    // Live case: "rebuilt commuter bicycle" has exactly one usable
    // photo (a Commons fallback). Rotation moves the start of the pool,
    // but a pool of one has only one start — so a photo a recent
    // generation shipped is skipped outright and the slot falls
    // through to broader rungs instead of re-shipping the same file.
    resetOpenverseCache();
    resetRecentPhotos();
    const one = {
      title: "Bicycle repair shop workbench",
      url: "https://x.test/only.jpg",
      thumbnail: "https://x.test/only-thumb.jpg",
      creator: "Ann",
      license: "by",
      license_version: "2.0",
      foreign_landing_url: "https://x.test/page",
      tags: [{ name: "bicycle" }],
    };
    const f = (async (u: string) => {
      if (String(u).includes("api.openverse.org")) {
        return Response.json({ results: [one] });
      }
      return new Response("x", {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }) as unknown as typeof fetch;
    const genA = photoFinder(f);
    expect((await genA.find("bicycle repair", undefined, { rotateBy: 0 }))?.url).toBe(
      "https://x.test/only.jpg",
    );
    // The next generation, same query, any rotation: the only photo
    // is recent, so the slot finds nothing rather than the same file.
    const genB = photoFinder(f);
    expect(await genB.find("bicycle repair", undefined, { rotateBy: 3 })).toBeNull();
    // And the photo becomes available again once the memory is reset
    // (a restart forgets it — that only ever weakens the check).
    resetRecentPhotos();
    const genC = photoFinder(f);
    expect((await genC.find("bicycle repair", undefined, { rotateBy: 0 }))?.url).toBe(
      "https://x.test/only.jpg",
    );
  });

  it("market and calm are distinct — their section variants differ even though hero and composition match", () => {
    const base = northsidePlan();
    const market = {
      ...base,
      variation: { seed: 1, directionId: "market", preset: "market-pop", hero: "split-image" },
    };
    const calm = {
      ...base,
      variation: { seed: 1, directionId: "calm", preset: "sage-calm", hero: "split-image" },
    };
    const result = fingerprintsDistinct(planFingerprint(market), planFingerprint(calm));
    expect(result.distinct).toBe(true);
    expect(result.differing).toContain("gallery");
    expect(result.differing).toContain("testimonials");
  });

  it("scoreDraft fails cross-generation-variety for a twin of a recent generation, and passes a distinct one", () => {
    resetRecentFingerprints();
    const req = northsideRequest();
    const base = northsidePlan();
    const planA = {
      ...base,
      variation: { seed: 3, directionId: "editorial", preset: "paper-editorial", hero: "editorial" },
    };
    recordRecentFingerprint("user-1", planFingerprint(planA));
    const twin = scoreDraft(
      { ...planA },
      req,
      { recentFingerprints: recentFingerprints("user-1") },
    );
    const twinCheck = twin.checks.find((c) => c.id === "cross-generation-variety")!;
    expect(twinCheck).toBeDefined();
    expect(twinCheck.passed).toBe(false);
    expect(twinCheck.detail).toContain("near-clone");
    expect(isDistinctFromRecent(planFingerprint(planA), "user-1")).toBe(false);

    const distinctPlan = {
      ...base,
      variation: { seed: 11, directionId: "bold", preset: "bone-studio", hero: "full-bleed" },
    };
    const distinct = scoreDraft(
      distinctPlan,
      req,
      { recentFingerprints: recentFingerprints("user-1") },
    );
    expect(
      distinct.checks.find((c) => c.id === "cross-generation-variety")!.passed,
    ).toBe(true);
    expect(isDistinctFromRecent(planFingerprint(distinctPlan), "user-1")).toBe(true);
  });

  it("scoreDraft without recent fingerprints has no cross-generation check (eval and old drafts unaffected)", () => {
    const score = scoreDraft(northsidePlan(), northsideRequest());
    expect(score.checks.some((c) => c.id === "cross-generation-variety")).toBe(false);
  });
});

describe("R10 — hero photos must be bright", () => {
  const thumbFetch = (async (u: string) => {
    const url = String(u);
    if (url.includes("dark.jpg")) {
      return new Response(fixtureBytes("monstera-dark.jpg") as unknown as BodyInit, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }
    if (url.includes("bright.jpg")) {
      return new Response(fixtureBytes("plant-food.jpg") as unknown as BodyInit, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }
    if (url.includes("progressive.jpg")) {
      return new Response(fixtureBytes("progressive.jpg") as unknown as BodyInit, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }
    return new Response("no", { status: 404 });
  }) as unknown as typeof fetch;

  it("checkPhotoBrightness rejects the dark monstera (43) and accepts a bright photo (177)", async () => {
    expect(await checkPhotoBrightness("https://x.test/dark.jpg", thumbFetch, HERO_MIN_LUMINANCE)).toEqual({
      loads: true,
      tooDark: true,
    });
    expect(await checkPhotoBrightness("https://x.test/bright.jpg", thumbFetch, HERO_MIN_LUMINANCE)).toEqual({
      loads: true,
      tooDark: false,
    });
  });

  it("checkPhotoBrightness fails open on an unmeasurable photo and on a missing one", async () => {
    // Progressive JPEG: the estimator returns null, so the photo is
    // accepted rather than blocking the generation.
    expect(await checkPhotoBrightness("https://x.test/progressive.jpg", thumbFetch, HERO_MIN_LUMINANCE)).toEqual({
      loads: true,
      tooDark: false,
    });
    expect(await checkPhotoBrightness("https://x.test/gone.jpg", thumbFetch, HERO_MIN_LUMINANCE)).toEqual({
      loads: false,
      tooDark: false,
    });
  });

  it("the finder skips a dark hero candidate and takes the bright one; an all-dark pool returns null", async () => {
    resetOpenverseCache();
    resetRecentPhotos();
    const mk = (title: string, thumb: string, n: number) => ({
      title,
      url: `https://x.test/hero${n}.jpg`,
      thumbnail: thumb,
      creator: "Ann",
      license: "by",
      license_version: "2.0",
      foreign_landing_url: `https://x.test/page${n}`,
      tags: [{ name: "plant" }],
    });
    const f = (async (u: string) => {
      const url = String(u);
      if (url.includes("api.openverse.org")) {
        return Response.json({
          results: [
            mk("Plant shop interior with monstera", "https://x.test/dark.jpg", 1),
            mk("Plant shop interior bright shelves", "https://x.test/bright.jpg", 2),
          ],
        });
      }
      return thumbFetch(url);
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    const picked = await finder.find("plant shop interior", undefined, {
      rotateBy: 0,
      minLuminance: HERO_MIN_LUMINANCE,
    });
    expect(picked?.url).toBe("https://x.test/hero2.jpg");

    // All dark: the slot fails instead of shipping the dark photo.
    resetOpenverseCache();
    const darkOnly = (async (u: string) => {
      const url = String(u);
      if (url.includes("api.openverse.org")) {
        return Response.json({
          results: [mk("Plant shop interior with monstera", "https://x.test/dark.jpg", 1)],
        });
      }
      return thumbFetch(url);
    }) as unknown as typeof fetch;
    const finder2 = photoFinder(darkOnly);
    expect(
      await finder2.find("plant shop interior", undefined, {
        rotateBy: 0,
        minLuminance: HERO_MIN_LUMINANCE,
      }),
    ).toBeNull();
    expect(finder2.lastStatus()).toContain("brightness floor");
  });

  it("a store hero gets its own bright scene photo instead of reusing the featured product's dark photo", async () => {
    const scene: PhotoImage = {
      kind: "photo",
      source: "openverse",
      url: "https://x.test/scene.jpg",
      thumbUrl: "https://x.test/scene-thumb.jpg",
      alt: "Plant shop interior",
      title: "Plant shop interior with plants",
      creator: "Ann",
      creatorUrl: null,
      license: "by",
      licenseVersion: "2.0",
      licenseUrl: null,
      sourceUrl: "https://x.test/scene-page",
      tags: ["plant"],
    };
    const darkFeatured: PhotoImage = {
      ...scene,
      url: "https://x.test/monstera.jpg",
      thumbUrl: "https://x.test/monstera-thumb.jpg",
      title: "Monstera deliciosa plant in pot",
    };
    const generic: PhotoImage = {
      ...scene,
      url: "https://x.test/product.jpg",
      thumbUrl: "https://x.test/product-thumb.jpg",
      title: "Snake plant in pot",
    };
    const finder: PhotoFinder = {
      used: () => 0,
      lastStatus: () => "ok",
      find: async (query: string) => {
        if (query.includes("interior")) return scene;
        if (query.includes("monstera")) return darkFeatured;
        return generic;
      },
    };
    const req = sampleStoreRequest();
    const plan = buildStoreGoldenPlan(req);
    const withImages = await attachImages(plan, req, finder);
    const hero = withImages.pages[0]!.sections.find((s) => s.type === "hero")!;
    expect(hero.image?.kind).toBe("photo");
    // The hero is the bright interior scene, not the featured
    // product's dark monstera close-up (the live R10 failure).
    expect((hero.image as PhotoImage).url).toBe("https://x.test/scene.jpg");
    const featured = withImages.store!.products.find((p) => p.id === withImages.store!.featuredId)!;
    expect((featured.image as PhotoImage).url).toBe("https://x.test/monstera.jpg");
  });

  it("a store hero falls back to the featured photo when the scene lookup finds nothing", async () => {
    const darkFeatured: PhotoImage = {
      kind: "photo",
      source: "openverse",
      url: "https://x.test/monstera.jpg",
      thumbUrl: "https://x.test/monstera-thumb.jpg",
      alt: "Monstera",
      title: "Monstera deliciosa plant in pot",
      creator: "Ann",
      creatorUrl: null,
      license: "by",
      licenseVersion: "2.0",
      licenseUrl: null,
      sourceUrl: "https://x.test/page",
      tags: ["plant"],
    };
    const finder: PhotoFinder = {
      used: () => 0,
      lastStatus: () => "ok",
      find: async (query: string) => {
        if (query.includes("interior")) return null;
        return darkFeatured;
      },
    };
    const req = sampleStoreRequest();
    const withImages = await attachImages(buildStoreGoldenPlan(req), req, finder);
    const hero = withImages.pages[0]!.sections.find((s) => s.type === "hero")!;
    expect((hero.image as PhotoImage).url).toBe("https://x.test/monstera.jpg");
  });
});
