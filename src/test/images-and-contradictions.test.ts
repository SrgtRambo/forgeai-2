import { describe, expect, it } from "vitest";
import { findContradictions, reconcile } from "../lib/website-request";
import { toPhoto, photoFinder, resetOpenverseCache } from "../lib/openverse.server";
import { attachImages } from "../lib/forge-generate.server";
import { countMismatch, photoRequirementIssue } from "../lib/site-validate";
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
  it("is bounded, cached and checks that images load", async () => {
    resetOpenverseCache();
    let searches = 0;
    const f = (async (u: string) => {
      if (u.includes("api.openverse.org")) { searches++; return Response.json({ results: [raw] }); }
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as unknown as typeof fetch;
    const finder = photoFinder(f);
    expect((await finder.find("bicycle repair"))?.url).toBe(raw.url);
    expect(await finder.find("bicycle repair")).toBeNull(); // same photo is never reused
    expect(searches).toBe(1);
    const broken = photoFinder((async (u: string) => u.includes("api.openverse.org") ? Response.json({ results: [{ ...raw, thumbnail: "https://x.test/t2.jpg" }] }) : new Response("no", { status: 404 })) as unknown as typeof fetch);
    resetOpenverseCache();
    expect(await broken.find("bicycle wheel")).toBeNull();
  });
  it("cleanImage drops non-https or uncredited photos", () => {
    expect(cleanImage({ kind: "photo", url: "http://x/a.jpg", creator: "A", license: "by", sourceUrl: "https://x" })).toBeNull();
  });
});

const sec = (type: PlanSection["type"], title: string, n: number): PlanSection => ({ type, title, body: "b", cta: null, imageQuery: null, items: Array.from({ length: n }, (_, k) => ({ title: `t${k}`, text: "", price: null, imageQuery: "bicycle repair" })) });
describe("gallery and counts", () => {
  it("attaches art when no photo is found and never leaves a bare tile", async () => {
    const g = sec("gallery", "Gallery", 3);
    const plan = { pages: [{ key: "home", label: "Home", sections: [g] }], sections: [g] } as unknown as SitePlan;
    const out = await attachImages(plan, { industry: "Bicycle repair", name: "N" }, null);
    expect(out.sections[0]!.items.every((i) => i.image?.kind === "art")).toBe(true);
    const req = { ...emptyRequest(), features: ["gallery"], description: "We need real photos of the shop" };
    expect(photoRequirementIssue(out, req)).toMatch(/real photos/);
    expect(photoRequirementIssue(out, { ...req, description: "x" })).toBeNull();
  });
  it("flags heading counts that disagree with the list", () => {
    expect(countMismatch(sec("process", "Three easy steps", 4))).toMatch(/says 3/);
    expect(countMismatch(sec("process", "Three easy steps", 3))).toBeNull();
  });
});
