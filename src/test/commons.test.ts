import { describe, expect, it } from "vitest";
import { commonsLicense, searchCommons } from "../lib/commons.server";
import { photoFinder, resetOpenverseCache } from "../lib/openverse.server";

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
});

describe("commons fallback in the finder", () => {
  it("falls back to Commons when Openverse rate-limits, and credits it", async () => {
    resetOpenverseCache();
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
    resetOpenverseCache();
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      if (u.includes("commons.wikimedia.org")) {
        const gs = new URL(u).searchParams.get("gsrsearch") ?? "";
        return Response.json(commonsResponse(gs.startsWith("Bicycle repair Wheel") ? [] : [commonsPage()]));
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    const photo = await finder.find("Bicycle repair Wheel trueing");
    expect(photo?.source).toBe("commons");
    expect(photo?.title).toBe("Bicycle repair shop");
  });
  it("reports Commons in lastStatus when both sources fail", async () => {
    resetOpenverseCache();
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      if (u.includes("commons.wikimedia.org")) return Response.json({ query: { pages: {} } });
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect(await finder.find("bicycle repair")).toBeNull();
    expect(finder.lastStatus()).toMatch(/commons: 0 usable results/);
  });
});
