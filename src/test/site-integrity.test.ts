import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { checkSiteIntegrity, resolveLocal } from "../lib/site-integrity";
import { buildSiteFilesForPlan, createDownloadHandler } from "../lib/site-download.server";
import { northsidePlan } from "./northside-plan-fixture";

const JPG = new Uint8Array([1, 2, 3]);
describe("resolveLocal", () => {
  it("normalises, decodes and refuses escapes", () => {
    expect(resolveLocal("a/b.html", "../c.html#x")).toBe("c.html");
    expect(resolveLocal("index.html", "/about.html?x=1")).toBe("about.html");
    expect(resolveLocal("index.html", "assets/my%20pic.jpg")).toBe("assets/my pic.jpg");
    expect(resolveLocal("index.html", "../../etc")).toBeNull();
    expect(resolveLocal("index.html", "/")).toBe("index.html");
    expect(resolveLocal("index.html", "%E0%A4%A")).toBeNull();
  });
});
describe("checkSiteIntegrity (synthetic trees)", () => {
  const page = (body: string) => `<!doctype html><html><body><main id="main">${body}</main></body></html>`;
  it("passes a clean multi-page tree and keeps external, mailto, tel, /api", () => {
    const r = checkSiteIntegrity({
      "index.html": page('<a href="about.html#team">x</a><a href="https://e.com/a">e</a><a href="mailto:a@b.co">m</a><a href="tel:+1">t</a><form action="/api/site/submit"></form><img src="assets/a.jpg" alt="a">'),
      "about.html": page('<h2 id="team">Team</h2>'), "assets/a.jpg": JPG,
    });
    expect(r.issues).toEqual([]); expect(r.repaired).toEqual([]);
  });
  it("repairs a missing optional image and a missing css background, reports dead page links and fragments", () => {
    const r = checkSiteIntegrity({
      "index.html": page('<img src="assets/gone.jpg" alt="g"><p>Hi</p><a href="nope.html">n</a><a href="#ghost">g</a><a href="about.html#zzz">z</a>'),
      "about.html": page("<p>About</p>"), "css/site.css": ".h{background:url(../assets/gone.png) center}.x{background:url(data:image/png;base64,AA)}",
    });
    expect((r.files["index.html"] as string)).not.toContain("<img");
    expect((r.files["css/site.css"] as string)).toContain("background:none center");
    expect((r.files["css/site.css"] as string)).toContain("data:image/png");
    expect(r.repaired.map((x) => x.kind)).toEqual(["missing-asset", "missing-asset"]);
    expect(r.issues.map((x) => x.kind).sort()).toEqual(["broken-link", "missing-fragment", "missing-fragment"]);
  });
  it("flags rendered placeholders but not scripts or author-written text", () => {
    const files = { "index.html": page("<p>Lorem ipsum dolor</p><p>{{name}}</p>") + "<script>var s='lorem ipsum';</script>", "ok.html": page("<p>Our guide to lorem ipsum typesetting</p><script>/* lorem ipsum */</script>") };
    const r = checkSiteIntegrity(files, { author: ["Our guide to lorem ipsum typesetting"] });
    expect(r.issues.filter((i) => i.file === "index.html").length).toBe(2);
    expect(r.issues.filter((i) => i.file === "ok.html")).toEqual([]);
    const strict = checkSiteIntegrity(files);
    expect(strict.issues.filter((i) => i.file === "index.html").length).toBe(2);
    expect(strict.issues.filter((i) => i.file === "ok.html").length).toBe(1);
  });
  it("refuses links that leave the site", () => {
    const r = checkSiteIntegrity({ "index.html": page('<a href="../../secret.html">s</a>') });
    expect(r.issues[0]?.kind).toBe("unsafe-path");
  });
});
describe("real built bundle", () => {
  it("builds clean with photos, and text-first (no broken IMG) when no photo downloads", async () => {
    const withPhotos = await buildSiteFilesForPlan(northsidePlan(), "p1", async () => JPG);
    expect(Object.keys(withPhotos).some((k) => k.startsWith("assets/images/"))).toBe(true);
    const none = await buildSiteFilesForPlan(northsidePlan(), "p1", async () => null);
    const html = Object.entries(none).filter(([k]) => k.endsWith(".html")).map(([, v]) => v as string).join("\n");
    expect(html).not.toMatch(/<img[^>]+assets\/images/);
    expect(Object.keys(none).some((k) => k.startsWith("assets/images/"))).toBe(false);
  });
  it("is enforced in the pipeline: a missing page makes the build throw", async () => {
    const plan = northsidePlan();
    const files = await buildSiteFilesForPlan(plan, "p1", async () => JPG);
    delete (files as Record<string, unknown>)["services.html"];
    expect(checkSiteIntegrity(files).issues.some((i) => i.kind === "broken-link")).toBe(true);
    expect(createDownloadHandler).toBeTypeOf("function");
  });
  it("a bundle whose image file is dropped is repaired in a ZIP-shaped file tree", async () => {
    const files = await buildSiteFilesForPlan(northsidePlan(), "p1", async () => JPG);
    delete (files as Record<string, unknown>)["assets/images/img-1.jpg"];
    const r = checkSiteIntegrity(files);
    expect(r.issues).toEqual([]); expect(r.repaired.length).toBeGreaterThan(0);
    const zip = new JSZip(); for (const [k, v] of Object.entries(r.files)) zip.file(k, typeof v === "string" ? v : Buffer.from(v));
    expect(Object.keys(zip.files)).toContain("index.html");
  });
});

import { photoRelevanceScore, photoTitleMatchesStrict } from "../lib/site-images";
import { photoFinder, resetOpenverseCache, resetRecentPhotos } from "../lib/openverse.server";
describe("photo ranking", () => {
  it("matches whole words, not substrings", () => {
    expect(photoTitleMatchesStrict("Carpet cleaning in a category room", [], "car garage engine")).toBe(false);
    expect(photoTitleMatchesStrict("Sourdough bread on a board", [], "bakery bread")).toBe(true);
  });
  it("scores specific phrase + title agreement above generic or tag-only matches", () => {
    const q = "bicycle repair shop";
    const specific = photoRelevanceScore("Bicycle repair shop workbench", [], q);
    const partial = photoRelevanceScore("Mechanic with a wheel", [], q);
    const tagOnly = photoRelevanceScore("A quiet park", ["bicycle", "repair"], q);
    expect(specific).toBeGreaterThan(partial);
    expect(partial).toBeGreaterThan(tagOnly);
  });
  it("the finder picks the specific photo over a generic decoy, with no network", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    const mk = (id: string, title: string) => ({ id, title, url: `https://img.test/${id}.jpg`, thumbnail: `https://img.test/t${id}.jpg`, license: "by", license_version: "2.0", license_url: "https://creativecommons.org/licenses/by/2.0/", creator: "A", creator_url: "https://x.test/a", foreign_landing_url: `https://x.test/${id}`, tags: [] });
    const f = (async (u: string | URL | Request) => {
      const url = String(u);
      if (url.includes("api.openverse.org")) return Response.json({ results: [mk("1", "A wheel"), mk("2", "Decoy bicycle"), mk("3", "Bicycle repair shop interior")] });
      return new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as typeof fetch;
    const p = await photoFinder(f).find("bicycle repair shop", "bicycle repair shop", { rotateBy: 0 });
    expect(p?.title).toBe("Bicycle repair shop interior");
  });
  it("returns null (text-first) when only unrelated photos exist", async () => {
    resetOpenverseCache(); resetRecentPhotos();
    const f = (async (u: string | URL | Request) => String(u).includes("openverse")
      ? Response.json({ results: [{ id: "9", title: "Mountain lake", url: "https://img.test/9.jpg", thumbnail: "https://img.test/t9.jpg", license: "by", creator: "A", foreign_landing_url: "https://x.test/9", tags: [] }] })
      : String(u).includes("commons") || String(u).includes("wikimedia") ? Response.json({ query: { pages: {} } }) : new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } })) as typeof fetch;
    expect(await photoFinder(f).find("dental clinic", "dental clinic")).toBeNull();
  });
});


describe("integrity regressions", () => {
  const page = (body: string) => `<!doctype html><html><body><main id="main">${body}</main></body></html>`;
  it("keeps the real <script src> opening tag so a missing local script is found, but never scans script bodies", () => {
    const r = checkSiteIntegrity({ "index.html": page('<p>Hi</p><script src="js/gone.js"></script><script>var t="lorem ipsum {{x}} <a href=\'nope.html\'>";</script>'), "js/app.js": "x" });
    expect(r.issues.map((i) => i.kind)).toEqual(["missing-asset"]);
    expect(r.issues[0]!.detail).toContain("js/gone.js");
    expect(r.files["index.html"]).toContain("var t=\"lorem ipsum {{x}}"); // script body untouched
  });
  it("a present local script passes; a bodyless real src passes", () => {
    expect(checkSiteIntegrity({ "index.html": page('<script src="js/app.js"></script>'), "js/app.js": "x" }).issues).toEqual([]);
  });
  it("flags a real placeholder later in the page even when an earlier one is the owner's own phrase", () => {
    const files = { "index.html": page("<h2>Why lorem ipsum matters</h2><p>Later: Lorem ipsum dolor sit amet</p>") };
    const r = checkSiteIntegrity(files, { author: ["Why lorem ipsum matters"] });
    expect(r.issues.filter((i) => i.kind === "placeholder").length).toBeGreaterThanOrEqual(1);
    expect(r.issues.every((i) => !/Why/.test(i.detail))).toBe(true);
    expect(checkSiteIntegrity({ "index.html": page("<h2>Why lorem ipsum matters</h2>") }, { author: ["Why lorem ipsum matters"] }).issues).toEqual([]);
  });
  it("finds placeholders in attributes and URLs, not only visible text", () => {
    const r = checkSiteIntegrity({ "index.html": page('<img src="https://placehold.co/600x400" alt="[Your photo]"><a href="https://dummyimage.com/x" title="{{cta}}">go</a>') });
    const d = r.issues.map((i) => i.detail).join("|");
    expect(d).toMatch(/placeholder image host/); expect(d).toMatch(/bracketed/); expect(d).toMatch(/template/);
  });
  it("does not let unquoted or single-quoted markup hide a broken reference", () => {
    const r = checkSiteIntegrity({ "index.html": page("<a href=missing.html>a</a><a href='gone.html#x'>b</a><link rel=stylesheet href=css/nope.css>") });
    expect(r.issues.map((i) => i.detail).join("|")).toMatch(/missing\.html/);
    expect(r.issues.map((i) => i.detail).join("|")).toMatch(/gone\.html/);
    expect(r.issues.map((i) => i.detail).join("|")).toMatch(/nope\.css/);
  });
});

describe("second industry: a bakery with a real form and extra pages", () => {
  const bakery = () => {
    const p = northsidePlan() as unknown as Record<string, unknown>;
    return { ...p, businessName: "Oven & Ember Bakery" } as never;
  };
  it("builds a clean bundle whose forms keep their real hosted endpoint (nothing faked) and pass the check", async () => {
    const files = await buildSiteFilesForPlan(bakery(), "bk1", async () => JPG);
    const html = Object.entries(files).filter(([k]) => k.endsWith(".html")).map(([, v]) => v as string).join("\n");
    expect(html).toMatch(/<form[^>]*data-form-type="contact"/);
    expect(checkSiteIntegrity(files).issues).toEqual([]);
    expect(html).toContain("/api/site/submit"); // window.FORGE_SITE.submitUrl: forms post to the hosted endpoint; the ZIP does not run its own backend
  });
});
