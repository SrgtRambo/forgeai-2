import { describe, expect, it } from "vitest";
import { findContradictions, reconcile } from "../lib/website-request";
import { toPhoto, photoFinder, resetOpenverseCache, resetRecentPhotos, openverseCacheKey } from "../lib/openverse.server";
import { attachImages } from "../lib/forge-generate.server";
import { countMismatch, photoFallbackNotice, photoRequirementIssue } from "../lib/site-validate";
import { cleanImage } from "../lib/site-images";
import { emptyRequest } from "../lib/website-request";
import type { SitePlan, PlanSection } from "../lib/site-plan";

describe("contradictions", () => {
  it("resolves both ways", () => {
    const a = reconcile({ features: ["testimonials"], mustAvoid: "testimonials, jargon" }, "features");
    expect(a.request.mustAvoid).toBe("jargon");
    const b = reconcile({ features: ["testimonials", "gallery"], mustAvoid: "testimonials" }, "avoid");
    expect(b.request.features).toEqual(["gallery"]);
    expect(findContradictions(a.request)).toEqual([]);
  });
});

const raw = { title: "Bike repair shop workshop", url: "https://x.test/a.jpg", thumbnail: "https://x.test/t.jpg", creator: "Ann", license: "by", license_version: "2.0", foreign_landing_url: "https://x.test/p", tags: [{ name: "bicycle" }] };
describe("openverse", () => {
  it("accepts only relevant, permitted, credited photos", () => {
    expect(toPhoto(raw, "bicycle repair")?.creator).toBe("Ann");
    expect(toPhoto({ ...raw, license: "by-sa" }, "bicycle repair")).toBeNull();
    expect(toPhoto({ ...raw, title: "Car", tags: [] }, "bicycle repair")).toBeNull();
    expect(toPhoto({ ...raw, creator: "" }, "bicycle repair")).toBeNull();
  });
  it("rejects a photo that shares only one generic word with the query", () => {
    // Live failures (2026-11-29): "close-up" matched a beetle and
    // "logo" matched an audiology logo on a bike shop's gallery.
    const beetle = { ...raw, title: "Close-up view of a bioluminescent beetle Elateroidea", tags: [{ name: "insect" }] };
    expect(toPhoto(beetle, "Bicycle repair close-up")).toBeNull();
    const logo = { ...raw, title: "Logo of the professional association International Society of Audiology", tags: [] };
    expect(toPhoto(logo, "Bicycle repair repair stand logo")).toBeNull();
    // But two distinct query words still pass without the anchor word:
    // "E-bike repair stand" shares "repair" and "e-bike" with the query.
    const ebike = { ...raw, title: "E-bike repair stand", tags: [] };
    expect(toPhoto(ebike, "Bicycle repair e-bike service")?.creator).toBe("Ann");
    // Generic words never count toward the two-word match: "close-up"
    // + "view" is what let the beetle through for "Wheel trueing" —
    // the title is "Close-up view of a bioluminescent beetle
    // Elateroidea" and both words are generic, so this is 0 hits.
    const beetleView = { ...raw, title: "Close-up view of a bioluminescent beetle Elateroidea", tags: [] };
    expect(toPhoto(beetleView, "Bicycle repair close-up view of a wheel")).toBeNull();
  });
  it("rejects a photo that matches only on a generic anchor word", () => {
    // Live failure (2026-12-01): a foot photo by wrinkledgal shipped
    // as "Wheel trueing" on a bike shop's gallery. The model's query
    // was "close-up of a bicycle wheel being trued"; the full query
    // found nothing, so the finder tried the "close-up of" rung — and
    // the anchor check accepted "close-up" outright, even though it
    // is a generic word. A generic anchor never passes alone now.
    const foot = { ...raw, creator: "wrinkledgal", title: "Close-up of bare feet", tags: [{ name: "close" }, { name: "feet" }] };
    expect(toPhoto(foot, "close-up of")).toBeNull();
    expect(toPhoto(foot, "close-up of a bicycle wheel being trued")).toBeNull();
    // But a genuinely on-topic close-up still passes the same query
    // through the two-word match ("bicycle" + "wheel").
    const wheel = { ...raw, title: "Close-up of a bicycle wheel being trued", tags: [] };
    expect(toPhoto(wheel, "close-up of a bicycle wheel being trued")?.creator).toBe("Ann");
  });
  it("versions cache keys so a photo cached under an old relevance rule is never served", () => {
    // A cache hit returns stored photos without re-filtering, so the
    // beetle — cached under the old any-word rule — kept coming back
    // after the strict rule shipped. Keys carry the rule version, so
    // an entry written under any older version (or before versioning)
    // is invisible to the current code. Version 5 (2026-12-03) is the
    // strict rule plus the concept map (mechanic = repair, wheel = bike).
    expect(openverseCacheKey("bicycle repair")).not.toBe("bicycle repair");
    expect(openverseCacheKey("bicycle repair")).toMatch(/^6:/);
  });
  it("is bounded, cached and checks that images load", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    let searches = 0;
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) { searches++; return Response.json({ results: [raw] }); }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect((await finder.find("bicycle repair"))?.url).toBe(raw.url);
    expect(await finder.find("bicycle repair")).toBeNull(); // same photo is never reused
    // The second find falls back to "bicycle" once the only candidate is
    // taken — the cached "bicycle repair" query itself is never re-searched.
    expect(searches).toBe(2);
    const broken = photoFinder((async (u: string) => u.includes("api.openverse.org") ? Response.json({ results: [{ ...raw, thumbnail: "https://x.test/t2.jpg" }] }) : new Response("no", { status: 404 })) as unknown as typeof fetch);
    resetOpenverseCache(); resetRecentPhotos();
    expect(await broken.find("bicycle wheel")).toBeNull();
  });
  it("sends a User-Agent when checking a thumbnail loads", async () => {
    // Openverse's thumbnail endpoint 403s a bare Range GET (verified
    // live 2026-11-29) — without the header every candidate is rejected
    // and generation fails closed with no photos at all.
    resetOpenverseCache(); resetRecentPhotos();
    const f = (async (u: string, init?: unknown) => {
      if (u.includes("api.openverse.org")) return Response.json({ results: [raw] });
      const ua = (init as { headers?: Record<string, string> } | undefined)?.headers?.["user-agent"];
      return ua
        ? new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } })
        : new Response("no", { status: 403 });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect((await finder.find("bicycle repair"))?.url).toBe(raw.url);
  });
  it("sends a bearer token on searches when Openverse credentials are set, fetched once", async () => {
    // The registered key (100/min, 25,000/day) replaces the anonymous
    // quota (20/min, 200/day shared by the whole egress) that kept
    // 429ing generations. The token is fetched once per isolate and
    // cached; searches carry it, thumbnail loads do not (they go to
    // the image hosts, not the API).
    resetOpenverseCache(); resetRecentPhotos();
    process.env.OPENVERSE_CLIENT_ID = "id-1";
    process.env.OPENVERSE_CLIENT_SECRET = "secret-1";
    let tokenFetches = 0;
    const searchAuths: Array<string | undefined> = [];
    const f = (async (u: string, init?: { headers?: Record<string, string> }) => {
      if (u.includes("auth_tokens/token")) {
        tokenFetches += 1;
        return Response.json({ access_token: "tok-1", expires_in: 86400 });
      }
      if (u.includes("api.openverse.org")) {
        searchAuths.push(init?.headers?.authorization);
        return Response.json({ results: [raw] });
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    try {
      const finder = photoFinder(f);
      expect((await finder.find("bicycle repair"))?.url).toBe(raw.url);
      await finder.find("bicycle repair shop");
      expect(tokenFetches).toBe(1);
      expect(searchAuths.length).toBeGreaterThanOrEqual(2);
      expect(searchAuths.every((a) => a === "Bearer tok-1")).toBe(true);
    } finally {
      delete process.env.OPENVERSE_CLIENT_ID;
      delete process.env.OPENVERSE_CLIENT_SECRET;
      resetOpenverseCache(); resetRecentPhotos();
    }
  });
  it("falls back to anonymous search when the token fetch fails", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    process.env.OPENVERSE_CLIENT_ID = "id-1";
    process.env.OPENVERSE_CLIENT_SECRET = "secret-1";
    const searchAuths: Array<string | undefined> = [];
    const f = (async (u: string, init?: { headers?: Record<string, string> }) => {
      if (u.includes("auth_tokens/token")) return new Response("no", { status: 500 });
      if (u.includes("api.openverse.org")) {
        searchAuths.push(init?.headers?.authorization);
        return Response.json({ results: [raw] });
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    try {
      const finder = photoFinder(f);
      expect((await finder.find("bicycle repair"))?.url).toBe(raw.url);
      expect(searchAuths).toEqual([undefined]);
    } finally {
      delete process.env.OPENVERSE_CLIENT_ID;
      delete process.env.OPENVERSE_CLIENT_SECRET;
      resetOpenverseCache(); resetRecentPhotos();
    }
  });
  it("falls back to a shorter prefix when every candidate of the longer query fails to load", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    const good = { ...raw, url: "https://x.test/good.jpg", thumbnail: "https://x.test/t-good.jpg" };
    const bad = { ...raw, url: "https://x.test/bad.jpg", thumbnail: "https://x.test/t-bad.jpg" };
    let searches = 0;
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) {
        searches++;
        const q = new URL(u).searchParams.get("q");
        return Response.json({ results: q === "bicycle repair shop" ? [bad] : q === "bicycle repair" ? [good] : [] });
      }
      return u.includes("t-good")
        ? new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } })
        : new Response("no", { status: 404 });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect((await finder.find("bicycle repair shop"))?.url).toBe(good.url);
    expect(searches).toBe(2);
  });
  it("a failed API call does not kill the slot", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    let searches = 0;
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) {
        searches++;
        const q = new URL(u).searchParams.get("q");
        return q === "bicycle repair shop workbench"
          ? new Response("slow down", { status: 429 })
          : Response.json({ results: [raw] });
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect((await finder.find("bicycle repair shop workbench"))?.url).toBe(raw.url);
    // The 429 is retried once (no Retry-After here, so a 1s wait) before
    // the shorter prefix succeeds — the failed call still does not kill
    // the slot.
    expect(searches).toBe(3);
    expect(finder.used()).toBe(1);
  });
  it("shortens an over-specific query that returns nothing, within one lookup slot", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    let searches = 0;
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) {
        searches++;
        const q = new URL(u).searchParams.get("q");
        return Response.json({ results: q === "bicycle repair shop workbench" ? [] : [raw] });
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect((await finder.find("bicycle repair shop workbench"))?.url).toBe(raw.url);
    expect(searches).toBe(2); // full query, then "bicycle repair"
    expect(finder.used()).toBe(1); // one photo slot, however many searches it took
  });
  it("retries a 429 once, honouring Retry-After, then succeeds", async () => {
    // A shared serverless egress can exhaust Openverse's anonymous quota:
    // the live retry (2026-11-29) still failed with the UA fix in place,
    // so a transient 429 must not kill the slot outright.
    resetOpenverseCache(); resetRecentPhotos();
    let searches = 0;
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) {
        searches++;
        if (searches === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
        return Response.json({ results: [raw] });
      }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect((await finder.find("bicycle repair"))?.url).toBe(raw.url);
    expect(searches).toBe(2);
    expect(finder.lastStatus()).toContain("ok");
  });
  it("records the failure mode in lastStatus when every attempt fails", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    const rateLimited = photoFinder((async (u: string) => {
      if (u.includes("api.openverse.org")) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      if (u.includes("commons.wikimedia.org")) return Response.json({ query: { pages: {} } });
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch);
    expect(await rateLimited.find("bicycle repair")).toBeNull();
    // Openverse 429s every prefix, then the Commons fallback finds
    // nothing either — the status names the last failure, Commons.
    expect(rateLimited.lastStatus()).toMatch(/lookups 1\/10; commons: 0 usable results/);
    resetOpenverseCache(); resetRecentPhotos();
    const empty = photoFinder((async (u: string) => {
      if (u.includes("api.openverse.org")) return Response.json({ results: [] });
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch);
    expect(await empty.find("bicycle repair")).toBeNull();
    expect(empty.lastStatus()).toMatch(/0 usable results/);
  });
  it("cleanImage drops non-https or uncredited photos", () => {
    expect(cleanImage({ kind: "photo", url: "http://x/a.jpg", creator: "A", license: "by", sourceUrl: "https://x" })).toBeNull();
  });
});

const sec = (type: PlanSection["type"], title: string, n: number): PlanSection => ({ type, title, body: "b", cta: null, imageQuery: null, items: Array.from({ length: n }, (_, k) => ({ title: `t${k}`, text: "", price: null, imageQuery: "bicycle repair" })) });
const stubPhoto = (url: string) => ({
  kind: "photo" as const, source: "openverse" as const, url, thumbUrl: url, alt: "A bicycle repair photo",
  title: "Bicycle repair", creator: "Bike Lens", creatorUrl: null, license: "by", licenseVersion: "2.0",
  licenseUrl: "https://creativecommons.org/licenses/by/2.0/", sourceUrl: "https://example.com/photo",
});
const stubFinder = (prefix = "https://x.test") => {
  let n = 0;
  return {
    used: () => n,
    lastStatus: () => "ok",
    find: async () => stubPhoto(`${prefix}/photo-${n++}.jpg`),
  };
};
describe("gallery and counts", () => {
  it("drops gallery items that get no photo instead of attaching art", async () => {
    const g = sec("gallery", "Gallery", 3);
    const plan = { pages: [{ key: "home", label: "Home", sections: [g] }], sections: [g] } as unknown as SitePlan;
    const out = await attachImages(plan, { industry: "Bicycle repair", name: "N" }, null);
    // No photo, no tile: the items are gone from the plan, so the preview
    // shows only real photos — the old art tiles were the "some places
    // dont have pics" report (live 2026-12-02), and the built-site
    // converter already dropped the same items.
    expect(out.sections[0]!.items).toHaveLength(0);
    const req = { ...emptyRequest(), features: ["gallery"], description: "We need real photos of the shop" };
    expect(photoRequirementIssue(out, req)).toMatch(/real photos/);
    // A gallery with no real photo fails even without the "real photos"
    // wording: an empty gallery is never rendered, so the drop can never
    // silently ship one.
    expect(photoRequirementIssue(out, { ...req, description: "x" })).toMatch(/gallery.*empty|empty/);
    // A draft with no photo anywhere and none required composes text-first; it says so plainly.
    const noPhoto = { pages: [{ key: "home", label: "Home", sections: [sec("hero", "Hero", 0)] }], sections: [sec("hero", "Hero", 0)] } as unknown as SitePlan;
    const out2 = await attachImages(noPhoto, { industry: "Bicycle repair", name: "N" }, null);
    expect(photoRequirementIssue(out2, { ...emptyRequest(), features: ["contact-form"] })).toBeNull();
    expect(photoFallbackNotice(out2, { ...emptyRequest(), features: ["contact-form"] })).toMatch(/text-first/);
    expect(photoRequirementIssue(out2, { ...emptyRequest(), description: "We want real photos only" })).toMatch(/real photos/);
    expect(photoFallbackNotice(out2, { ...emptyRequest(), description: "We want real photos only" })).toBeNull();
  });
  it("keeps the gallery items that got photos and drops only the ones that did not", async () => {
    const g = sec("gallery", "Gallery", 3);
    const plan = { pages: [{ key: "home", label: "Home", sections: [g] }], sections: [g] } as unknown as SitePlan;
    let n = 0;
    const partial = {
      used: () => n,
      lastStatus: () => "ok",
      find: async () => (++n <= 2 ? stubPhoto(`https://x.test/p-${n}.jpg`) : null),
    };
    const out = await attachImages(plan, { industry: "Bicycle repair", name: "N" }, partial);
    expect(out.sections[0]!.items).toHaveLength(2);
    expect(out.sections[0]!.items.every((i) => i.image?.kind === "photo")).toBe(true);
  });
  it("fetches a hero photo, falling back to the industry when the model omitted the query", async () => {
    const hero = { ...sec("hero", "Same-day repairs", 0), imageQuery: null };
    const plan = { pages: [{ key: "home", label: "Home", sections: [hero] }], sections: [hero] } as unknown as SitePlan;
    const out = await attachImages(plan, { industry: "Bicycle repair", name: "Northside Bike Works" }, stubFinder());
    expect(out.sections[0]!.image?.kind).toBe("photo");
    // The hero query is used when the model wrote one.
    const hero2 = { ...sec("hero", "Same-day repairs", 0), imageQuery: "bicycle mechanic truing a wheel" };
    const plan2 = { pages: [{ key: "home", label: "Home", sections: [hero2] }], sections: [hero2] } as unknown as SitePlan;
    const seen: string[] = [];
    const tracking = { used: () => seen.length, lastStatus: () => "ok", find: async (q: string) => { seen.push(q); return stubPhoto(`https://x.test/h-${seen.length}.jpg`); } };
    await attachImages(plan2, { industry: "Bicycle repair", name: "N" }, tracking);
    expect(seen[0]).toBe("bicycle mechanic truing a wheel");
  });
  it("searches for one hero photo and reuses it on the other pages", async () => {
    // Live failure (2026-11-29): every page opens with a hero, so a
    // 4-page draft burned 4 of the 8 photo lookups on the same business
    // before the gallery got a turn — the last regen died with the
    // budget exhausted and no gallery photo. One business, one hero photo.
    const home = sec("hero", "Same-day repairs", 0);
    const about = sec("hero", "About the shop", 0);
    const gallery = sec("gallery", "Gallery", 3);
    const plan = { pages: [{ key: "home", label: "Home", sections: [home, gallery] }, { key: "about", label: "About", sections: [about] }], sections: [home, gallery, about] } as unknown as SitePlan;
    const seen: string[] = [];
    const tracking = { used: () => seen.length, lastStatus: () => "ok", find: async (q: string) => { seen.push(q); return stubPhoto(`https://x.test/h-${seen.length}.jpg`); } };
    const out = await attachImages(plan, { industry: "Bicycle repair", name: "N" }, tracking);
    const heroes = out.sections.filter((s) => s.type === "hero");
    expect(heroes).toHaveLength(2);
    expect(heroes[0]!.image?.kind).toBe("photo");
    expect(heroes[1]!.image).toBe(heroes[0]!.image);
    // One hero search + three gallery searches; without the reuse the
    // second hero would cost a fifth lookup.
    expect(seen).toHaveLength(4);
  });
  it("gives the about section its own photo, before the gallery", async () => {
    // Brand Motion: the feature section assembles as a scene — the photo
    // swings in from depth — but only the hero and galleries carried
    // photos, so no production about section ever had one and the photo
    // leg never fired. The about lookup runs after the hero and before
    // the gallery, and the finder never serves the same photo twice, so
    // the about photo is a different photo from the hero and the tiles.
    const hero = sec("hero", "Same-day repairs", 0);
    const about = sec("about", "A neighbourhood bike shop", 0);
    const gallery = sec("gallery", "Gallery", 2);
    const plan = { pages: [{ key: "home", label: "Home", sections: [hero, about, gallery] }], sections: [hero, about, gallery] } as unknown as SitePlan;
    const seen: string[] = [];
    const tracking = { used: () => seen.length, lastStatus: () => "ok", find: async (q: string) => { seen.push(q); return stubPhoto(`https://x.test/a-${seen.length}.jpg`); } };
    const out = await attachImages(plan, { industry: "Bicycle repair", name: "N" }, tracking);
    const outAbout = out.sections.find((s) => s.type === "about")!;
    expect(outAbout.image?.kind).toBe("photo");
    // Hero first, about second, gallery after — the gallery never
    // starves the about photo.
    expect(seen[1]).toBe("Bicycle repair");
    expect(seen).toHaveLength(4);
    const urls = out.sections.flatMap((s) => [s.image?.kind === "photo" ? (s.image as { url: string }).url : null, ...s.items.map((i) => (i.image?.kind === "photo" ? (i.image as { url: string }).url : null))]).filter(Boolean);
    expect(new Set(urls).size).toBe(urls.length);
  });
  it("uses the about section's own imageQuery when the model wrote one", async () => {
    const about = { ...sec("about", "A neighbourhood bike shop", 0), imageQuery: "bicycle mechanic repairing a wheel in a workshop" };
    const plan = { pages: [{ key: "home", label: "Home", sections: [about] }], sections: [about] } as unknown as SitePlan;
    const seen: string[] = [];
    const tracking = { used: () => seen.length, lastStatus: () => "ok", find: async (q: string) => { seen.push(q); return stubPhoto(`https://x.test/a-${seen.length}.jpg`); } };
    await attachImages(plan, { industry: "Bicycle repair", name: "N" }, tracking);
    // The query already names the business ("bicycle"), so it is not
    // re-qualified with the industry — same rule as the hero.
    expect(seen).toEqual(["bicycle mechanic repairing a wheel in a workshop"]);
  });
  it("leaves the about section photo-less when its lookup fails", async () => {
    // Fail-open: a failed about lookup must not poison the gallery, and
    // the text-only assembly still runs on the photo-less section.
    const about = sec("about", "A neighbourhood bike shop", 0);
    const gallery = sec("gallery", "Gallery", 1);
    const plan = { pages: [{ key: "home", label: "Home", sections: [about, gallery] }], sections: [about, gallery] } as unknown as SitePlan;
    let n = 0;
    const partial = {
      used: () => n,
      lastStatus: () => "ok",
      find: async () => (++n === 1 ? null : stubPhoto(`https://x.test/p-${n}.jpg`)),
    };
    const out = await attachImages(plan, { industry: "Bicycle repair", name: "N" }, partial);
    expect(out.sections.find((s) => s.type === "about")!.image).toBeFalsy();
    expect(out.sections.find((s) => s.type === "gallery")!.items).toHaveLength(1);
  });
  it("does not search for an about photo when there is no subject to search for", async () => {
    // A legacy brief carries an empty industry, and an about section
    // with no imageQuery either: the fetched photo could never pass
    // the gate's on-topic check (it checks the photo against the query
    // or the industry, and an empty subject matches nothing), so no
    // lookup is spent and the section stays photo-less.
    const about = sec("about", "A neighbourhood bike shop", 0);
    const plan = { pages: [{ key: "home", label: "Home", sections: [about] }], sections: [about] } as unknown as SitePlan;
    const seen: string[] = [];
    const tracking = { used: () => seen.length, lastStatus: () => "ok", find: async (q: string) => { seen.push(q); return stubPhoto(`https://x.test/a-${seen.length}.jpg`); } };
    const out = await attachImages(plan, { industry: "", name: "N" }, tracking);
    expect(seen).toHaveLength(0);
    expect(out.sections.find((s) => s.type === "about")!.image).toBeFalsy();
  });
  it("qualifies a model-written image query with the industry so the photo search names the business", async () => {
    // A model query like "close-up of gears" must not reach the photo
    // libraries as-is: the Commons fallback's anchor rule would match
    // a "close-up" of a beetle. The industry prefix makes the anchor
    // the business word, on both the hero and gallery items.
    const hero = { ...sec("hero", "Same-day repairs", 0), imageQuery: "close-up of gears" };
    const gallery = sec("gallery", "Gallery", 1);
    gallery.items = [{ title: "Precision work", text: "", price: null, imageQuery: "mechanic working on a bike" }];
    const plan = { pages: [{ key: "home", label: "Home", sections: [hero, gallery] }], sections: [hero, gallery] } as unknown as SitePlan;
    const seen: string[] = [];
    const tracking = { used: () => seen.length, lastStatus: () => "ok", find: async (q: string) => { seen.push(q); return stubPhoto(`https://x.test/q-${seen.length}.jpg`); } };
    await attachImages(plan, { industry: "Bicycle repair", name: "N" }, tracking);
    expect(seen).toEqual(["Bicycle repair close-up of gears", "Bicycle repair mechanic working on a bike"]);
  });
  it("synthesises a gallery from the business's services when the brief asks for one and the model wrote none", async () => {
    const services = sec("services", "Repairs", 3);
    services.items = [
      { title: "Standard tune-up", text: "Gears and brakes.", price: null, imageQuery: null },
      { title: "E-bike service", text: "Motor and battery.", price: null, imageQuery: null },
      { title: "Puncture repair", text: "While you wait.", price: null, imageQuery: null },
    ];
    const hero = sec("hero", "Same-day repairs", 0);
    const plan = { pages: [{ key: "home", label: "Home", sections: [hero, services] }], sections: [hero, services] } as unknown as SitePlan;
    const out = await attachImages(plan, { industry: "Bicycle repair", name: "N", features: ["gallery"] }, stubFinder());
    const gallery = out.sections.find((s) => s.type === "gallery")!;
    expect(gallery).toBeTruthy();
    expect(gallery.items).toHaveLength(3);
    expect(gallery.items.every((i) => i.image?.kind === "photo")).toBe(true);
    expect(gallery.items[0]!.imageQuery).toContain("Standard tune-up");
    // No gallery feature, no synthesis.
    const out2 = await attachImages(plan, { industry: "Bicycle repair", name: "N", features: ["contact-form"] }, stubFinder());
    expect(out2.sections.some((s) => s.type === "gallery")).toBe(false);
  });
  it("flags heading counts that disagree with the list", () => {
    expect(countMismatch(sec("process", "Three easy steps", 4))).toMatch(/says 3/);
    expect(countMismatch(sec("process", "Three easy steps", 3))).toBeNull();
  });
});
