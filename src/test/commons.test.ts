import { describe, expect, it } from "vitest";
import { commonsLicense, commonsQueryVariants, searchCommons } from "../lib/commons.server";
import { photoFinder, resetOpenverseCache, resetRecentPhotos } from "../lib/openverse.server";

describe("commonsQueryVariants", () => {
  it("simplifies a natural-language bakery query to item pair, anchor pair, anchor", () => {
    expect(commonsQueryVariants("Bakery rustic sourdough loaf on a wooden board")).toEqual([
      "sourdough loaf", "bakery sourdough", "bakery",
    ]);
  });
  it("keeps the anchor pair as the middle rung for a repair query", () => {
    expect(commonsQueryVariants("Bicycle repair Wheel trueing")).toEqual([
      "wheel trueing", "bicycle repair", "bicycle",
    ]);
  });
  it("drops to two variants for a two-word query and one for a single word", () => {
    expect(commonsQueryVariants("bicycle repair")).toEqual(["bicycle repair", "bicycle"]);
    expect(commonsQueryVariants("bakery")).toEqual(["bakery"]);
  });
  it("drops the scene after a preposition", () => {
    expect(commonsQueryVariants("sourdough loaf on a wooden board")).toEqual(["sourdough loaf", "sourdough"]);
  });
  it("falls back to the full content words when the head is generic", () => {
    expect(commonsQueryVariants("close-up of a bicycle wheel being trued")).toEqual([
      "wheel trued", "close up", "close",
    ]);
  });
  it("returns [] for filler-only or empty queries and dedupes", () => {
    expect(commonsQueryVariants("")).toEqual([]);
    expect(commonsQueryVariants("on a")).toEqual([]);
    expect(commonsQueryVariants("bakery bakery")).toEqual(["bakery bakery", "bakery"]);
  });
});

describe("commonsLicense", () => {
  it("maps Commons licence names onto the allowed set, skipping share-alike", () => {
    expect(commonsLicense("CC BY 4.0")).toEqual({ license: "by", version: "4.0" });
    expect(commonsLicense("CC BY 3.0")).toEqual({ license: "by", version: "3.0" });
    expect(commonsLicense("CC0")).toEqual({ license: "cc0", version: "1.0" });
    expect(commonsLicense("Public domain")).toEqual({ license: "pdm", version: null });
    expect(commonsLicense("CC BY-SA 4.0")).toBeNull(); // share-alike is not allowed
    expect(commonsLicense("GFDL")).toBeNull();
    expect(commonsLicense("")).toBeNull();
  });
});

const commonsPage = (over: Record<string, unknown> = {}) => ({
  title: "File:Bicycle repair shop.jpg",
  index: 1,
  imageinfo: [{
    url: "https://upload.wikimedia.org/wikipedia/commons/a/b/Bicycle_repair_shop.jpg",
    thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/b/Bicycle_repair_shop.jpg/1600px-Bicycle_repair_shop.jpg",
    descriptionurl: "https://commons.wikimedia.org/wiki/File:Bicycle_repair_shop.jpg",
    mime: "image/jpeg", width: 3000, height: 2000,
    extmetadata: {
      LicenseShortName: { value: "CC BY 4.0" },
      Artist: { value: '<a href="https://commons.wikimedia.org/wiki/User:Jane">Jane Doe</a>' },
      LicenseUrl: { value: "https://creativecommons.org/licenses/by/4.0/" },
    },
    ...over,
  }],
});
const commonsResponse = (pages: unknown[]) => {
  const obj: Record<string, unknown> = {};
  pages.forEach((p, i) => { obj[String(i + 1)] = p; });
  return { query: { pages: obj } };
};
const sourdoughPage = () => {
  const p = commonsPage();
  p.title = "File:Sourdough loaf.jpg";
  p.imageinfo[0]!.url = "https://upload.wikimedia.org/wikipedia/commons/c/d/Sourdough_loaf.jpg";
  p.imageinfo[0]!.thumburl = "https://upload.wikimedia.org/wikipedia/commons/thumb/c/d/Sourdough_loaf.jpg/1600px-Sourdough_loaf.jpg";
  p.imageinfo[0]!.descriptionurl = "https://commons.wikimedia.org/wiki/File:Sourdough_loaf.jpg";
  return p;
};

describe("searchCommons", () => {
  it("returns licensed, relevant Commons photos with clean attribution", async () => {
    const bySa = commonsPage();
    bySa.imageinfo[0]!.extmetadata = {
      LicenseShortName: { value: "CC BY-SA 4.0" },
      Artist: { value: "Someone Else" },
      LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
    };
    const svg = commonsPage({ mime: "image/svg+xml", url: "https://upload.wikimedia.org/x.svg" });
    svg.title = "File:Bicycle diagram.svg";
    const f = (async (u: string) => {
      expect(u).toContain("commons.wikimedia.org");
      return Response.json(commonsResponse([commonsPage(), bySa, svg]));
    }) as unknown as typeof fetch;
    const photos = await searchCommons("bicycle repair", f);
    expect(photos).toHaveLength(1);
    const p = photos[0]!;
    expect(p.source).toBe("commons");
    expect(p.license).toBe("by");
    expect(p.licenseVersion).toBe("4.0");
    expect(p.creator).toBe("Jane Doe");
    expect(p.title).toBe("Bicycle repair shop");
    expect(p.sourceUrl).toContain("commons.wikimedia.org/wiki/File:");
  });
  it("drops a photo whose title lacks the query's anchor word", async () => {
    // "Brake Adjustment" must not match railroad brakes: the title has
    // "brake" but not the anchor "bicycle".
    const trainBrake = commonsPage({ mime: "image/png", url: "https://upload.wikimedia.org/x.png" });
    trainBrake.title = "File:Vacuum brake cylinder on.png";
    const f = (async () => Response.json(commonsResponse([trainBrake]))) as unknown as typeof fetch;
    expect(await searchCommons("bicycle repair brake adjustment", f)).toHaveLength(0);
  });
  it("keeps a photo that shares two query words even without the anchor", async () => {
    // "E-bike repair" shares "repair" and "e-bike" with the query, so
    // it passes even though the title never says "bicycle".
    const page = commonsPage({});
    page.title = "File:E-bike repair.jpg";
    const f = (async () => Response.json(commonsResponse([page]))) as unknown as typeof fetch;
    const photos = await searchCommons("bicycle repair e-bike service", f);
    expect(photos).toHaveLength(1);
    expect(photos[0]!.title).toBe("E-bike repair");
  });
  it("throws on 429 so the caller can record the status", async () => {
    const f = (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch;
    await expect(searchCommons("bicycle repair", f)).rejects.toThrow("commons 429");
  });
  it("finds a sourdough photo for the simplified item query", async () => {
    const f = (async () => Response.json(commonsResponse([sourdoughPage()]))) as unknown as typeof fetch;
    const photos = await searchCommons("sourdough loaf", f);
    expect(photos).toHaveLength(1);
    expect(photos[0]!.title).toBe("Sourdough loaf");
    expect(photos[0]!.source).toBe("commons");
  });
});

describe("commons fallback in the finder", () => {
  it("falls back to Commons when Openverse rate-limits, and credits it", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      if (u.includes("commons.wikimedia.org")) return Response.json(commonsResponse([commonsPage()]));
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    const photo = await finder.find("bicycle repair");
    expect(photo?.source).toBe("commons");
    expect(photo?.creator).toBe("Jane Doe");
    expect(finder.lastStatus()).toContain("commons");
  });
  it("tries the shorter Commons prefix when the full query finds nothing", async () => {
    // Live failure (2026-11-29): with Openverse 429ing, every slot
    // fell to Commons, the full query found nothing, and the fallback
    // skipped straight to the first word — whose one usable photo the
    // hero had already taken. The middle rung ("Bicycle repair") is
    // where the repair-station photos live.
    resetOpenverseCache(); resetRecentPhotos();
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      if (u.includes("commons.wikimedia.org")) {
        const gs = new URL(u).searchParams.get("gsrsearch") ?? "";
        // Commons has no "trueing" photos: the specific pair finds
        // nothing and the ladder must fall through to the anchor pair.
        return Response.json(commonsResponse(gs.includes("trueing") ? [] : [commonsPage()]));
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    const photo = await finder.find("Bicycle repair Wheel trueing");
    expect(photo?.source).toBe("commons");
    expect(photo?.title).toBe("Bicycle repair shop");
  });
  it("reports Commons in lastStatus when both sources fail", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      if (u.includes("commons.wikimedia.org")) return Response.json({ query: { pages: {} } });
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect(await finder.find("bicycle repair")).toBeNull();
    expect(finder.lastStatus()).toMatch(/commons: 0 usable results/);
  });
  it("finds a bakery photo on Commons for a natural-language query when Openverse 429s", async () => {
    // Live failure (2026-12-02): the Crumb & Craft Bakery generation
    // died at its check — "no usable licensed photo
    // (openverse/commons); lookups 6/6" — because the Commons fallback
    // tried the natural-language query verbatim ("Bakery rustic
    // sourdough loaf on a wooden board"), which matches nothing on
    // Commons. The simplified item pair ("sourdough loaf") is where
    // the photos live.
    resetOpenverseCache(); resetRecentPhotos();
    const tried: string[] = [];
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      if (u.includes("commons.wikimedia.org")) {
        const gs = new URL(u).searchParams.get("gsrsearch") ?? "";
        tried.push(gs);
        return Response.json(commonsResponse(gs.startsWith("sourdough loaf") ? [sourdoughPage()] : []));
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    const photo = await finder.find("Bakery rustic sourdough loaf on a wooden board");
    expect(photo?.source).toBe("commons");
    expect(photo?.title).toBe("Sourdough loaf");
    expect(tried[0]).toContain("sourdough loaf");
    expect(finder.lastStatus()).toContain("ok (commons)");
  });
});

describe("finder lookup budget", () => {
  it("covers a hero plus a seven-item gallery, then stops", async () => {
    // Live failure (2026-12-02): at 6 slots the bakery's seventh
    // gallery tile never got a lookup, so it rendered as art where a
    // photo was promised. The budget is 10: a store needs 8 product
    // slots on its own, and the gallery still deserves a lookup after
    // them (at 8 the store's portfolio item starved and the section
    // shipped as an empty shell — live 2026-12-03).
    resetOpenverseCache(); resetRecentPhotos();
    let n = 0;
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) {
        const q = new URL(u).searchParams.get("q") ?? "photo";
        n += 1;
        return Response.json({ results: [{ title: q, url: `https://x.test/p-${n}.jpg`, thumbnail: `https://x.test/t-${n}.jpg`, creator: "Ann", license: "by", license_version: "2.0", foreign_landing_url: "https://x.test/page" }] });
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    for (let i = 0; i < 10; i++) {
      expect(await finder.find(`bakery item ${i}`)).not.toBeNull();
    }
    expect(finder.used()).toBe(10);
    expect(await finder.find("bakery item 10")).toBeNull();
    expect(finder.lastStatus()).toMatch(/lookup budget exhausted/);
  });
});

describe("finder validates against the plan's query, not the search string", () => {
  it("rejects a flower-shop photo for a fiddle-leaf fig query", async () => {
    // Live failure (2026-12-03): the finder searched the industry-
    // qualified "Plant shop fiddle leaf fig tree in pot" and accepted
    // "Wildflower, florist and plant shop in Ouseburn" — it names
    // "plant shop", not the plant. The gate checks the plan's query
    // ("fiddle leaf fig tree in pot") and failed the draft, so the
    // finder and the gate disagreed and the wrong photo shipped on an
    // 89-point draft. The finder must judge by the plan's query.
    resetOpenverseCache(); resetRecentPhotos();
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) {
        return Response.json({ results: [{ title: "Wildflower, florist and plant shop in Ouseburn", url: "https://x.test/shop.jpg", thumbnail: "https://x.test/shop-t.jpg", creator: "Ann", license: "by", license_version: "2.0", foreign_landing_url: "https://x.test/page" }] });
      }
      if (u.includes("commons.wikimedia.org")) return new Response("{}", { status: 404 });
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    // Without the validation query the qualified search string accepts it.
    expect(await finder.find("Plant shop fiddle leaf fig tree in pot")).not.toBeNull();
    resetOpenverseCache(); resetRecentPhotos();
    const finder2 = photoFinder(f);
    // Judged by the plan's query, the same photo is off-topic: no photo.
    expect(await finder2.find("Plant shop fiddle leaf fig tree in pot", "fiddle leaf fig tree in pot")).toBeNull();
  });
});

describe("finder shortens toward the subject, not the industry", () => {
  it("finds a fiddle-leaf photo on the unqualified rung when the qualified query returns nothing", async () => {
    // Live failure (2026-12-03): the qualified search "Plant shop
    // fiddle leaf fig tree in pot" returned nothing, and the ladder
    // degraded to "Plant shop" / "Plant" — generic pools whose photos
    // can never pass validation against "fiddle leaf fig". The lookup
    // returned null, the product kept its fake fixture photo, and the
    // built site shipped a placeholder file for it. The ladder must
    // try the subject's own prefixes instead.
    resetOpenverseCache(); resetRecentPhotos();
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) {
        const q = new URL(u).searchParams.get("q") ?? "";
        if (q === "fiddle leaf fig tree in pot" || q === "fiddle leaf") {
          return Response.json({ results: [{ title: "Fiddle leaf fig in a terracotta pot", url: "https://x.test/fiddle.jpg", thumbnail: "https://x.test/fiddle-t.jpg", creator: "Ann", license: "by", license_version: "2.0", foreign_landing_url: "https://x.test/page" }] });
        }
        return Response.json({ results: [] });
      }
      if (u.includes("commons.wikimedia.org")) return new Response("{}", { status: 404 });
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    const photo = await finder.find("Plant shop fiddle leaf fig tree in pot", "fiddle leaf fig tree in pot");
    expect(photo?.title).toBe("Fiddle leaf fig in a terracotta pot");
  });
});
