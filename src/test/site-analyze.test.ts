import { describe, expect, it } from "vitest";
import {
  ANALYZE_TEXT_MAX,
  analyzeSiteUrl,
  extractSite,
  handleAnalyzeSite,
  improvementNotes,
  isPrivateIp,
  parseSiteUrl,
  summarizeForBrief,
  SiteAnalyzeError,
} from "../lib/site-analyze.server";
import { cleanPlan } from "../lib/site-plan";
import { checkPlan } from "../lib/site-validate";
import { cleanRequest, emptyRequest, requestToMessage } from "../lib/website-request";

// Offline fixture: a fictional bike repair shop's live site.
const SITE_HTML = `<!doctype html>
<html lang="en"><head>
<title>Northside Bike Works | Same-day repairs in Lyons</title>
<meta name="description" content="Same-day bike repairs and tune-ups in Lyons. Drop off before 9, ride home after 5.">
</head><body>
<nav><a href="/">Home</a><a href="/repairs">Repairs</a><a href="/tune-ups">Tune-ups</a><a href="/contact">Contact</a></nav>
<main>
<h1>Back on the road by five</h1>
<p>Same-day repairs and tune-ups for commuters in Lyons. Drop off before 9, ride home after 5. Our tune-up is $45 and includes gears and brakes.</p>
<h2>Repairs</h2>
<p>We fix flats, gears, brakes and e-bikes. Call (303) 555-0147 or email hello@northside.example.</p>
<h2>What customers say</h2>
<p>"Fixed my gears in an hour." — Ruth B.</p>
<img src="/stand.jpg" alt="Mechanic truing a wheel">
<img src="/shop.jpg">
</main>
<footer>123 Main Street, Lyons · Open Mon–Fri 7:30–18:00</footer>
</body></html>`;

const htmlResponse = (html: string, status = 200, contentType = "text/html; charset=utf-8") =>
  new Response(html, { status, headers: { "content-type": contentType } });

const publicResolve = async () => ["93.184.216.34"];

describe("extractSite — fixture HTML", () => {
  const a = extractSite(SITE_HTML, "https://northside.example/");
  it("reads the title, meta description and business name", () => {
    expect(a.title).toBe("Northside Bike Works | Same-day repairs in Lyons");
    expect(a.businessName).toBe("Northside Bike Works");
    expect(a.description).toBe(
      "Same-day bike repairs and tune-ups in Lyons. Drop off before 9, ride home after 5.",
    );
  });
  it("reads headings and nav labels", () => {
    expect(a.headings).toEqual(["Back on the road by five", "Repairs", "What customers say"]);
    expect(a.nav).toEqual(["Home", "Repairs", "Tune-ups", "Contact"]);
  });
  it("reads the main text, not the footer", () => {
    expect(a.text).toContain("Same-day repairs and tune-ups");
    expect(a.text).not.toContain("123 Main Street");
    expect(a.textLength).toBeLessThanOrEqual(ANALYZE_TEXT_MAX);
  });
  it("counts images and alt text", () => {
    expect(a.imageCount).toBe(2);
    expect(a.imagesWithAlt).toBe(1);
  });
  it("finds contact details, including the footer address", () => {
    expect(a.contact.emails).toEqual(["hello@northside.example"]);
    expect(a.contact.phones).toEqual(["(303) 555-0147"]);
    expect(a.contact.addresses.length).toBe(1);
    expect(a.contact.addresses[0]).toContain("123 Main Street");
  });
  it("does not mistake a date for a phone number", () => {
    const dated = extractSite(
      `<html><body><main><p>Posted on 2026-12-01. Open since 2019, serving Lyons for years.</p><p>${"word ".repeat(60)}</p></main></body></html>`,
      "https://x.example/",
    );
    expect(dated.contact.phones).toEqual([]);
  });
  it("detects a call to action, reviews and prices", () => {
    expect(a.hasCta).toBe(true);
    expect(a.hasReviews).toBe(true);
    expect(a.hasPrices).toBe(true);
  });
  it("writes grounded improvement notes — and only grounded ones", () => {
    const notes = improvementNotes(a);
    expect(notes.join(" ")).toContain("alt text");
    expect(notes.join(" ")).toContain("says very little");
    expect(notes.join(" ")).toContain("paste 2–3 quotes");
    expect(notes.join(" ")).not.toContain("No clear primary action");
    expect(notes.join(" ")).not.toContain("No email or phone");
  });
  it("summarizes the site for the brief, bounded", () => {
    const facts = summarizeForBrief(a);
    expect(facts).toContain("Source website: https://northside.example/");
    expect(facts).toContain("Northside Bike Works");
    expect(facts).toContain("hello@northside.example");
    expect(facts).toContain("(303) 555-0147");
    expect(facts.length).toBeLessThanOrEqual(1200);
  });
});

describe("parseSiteUrl + isPrivateIp — SSRF guard", () => {
  it("accepts public http(s) URLs", () => {
    expect(parseSiteUrl("https://northside.example/repairs?x=1")?.href).toBe(
      "https://northside.example/repairs?x=1",
    );
    expect(parseSiteUrl("http://example.com")?.protocol).toBe("http:");
  });
  it("rejects non-http(s), localhost and missing URLs", () => {
    for (const bad of [
      "ftp://example.com",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "http://localhost:3000",
      "http://foo.localhost",
      "not a url",
      "",
      "   ",
    ]) {
      expect(parseSiteUrl(bad)).toBeNull();
    }
  });
  it("rejects literal private IPs", () => {
    for (const bad of [
      "http://127.0.0.1/",
      "http://10.0.0.5/",
      "http://172.16.0.9/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://[fc00::1]/",
    ]) {
      expect(parseSiteUrl(bad)).toBeNull();
    }
  });
  it("classifies private and public addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "169.254.1.1",
      "100.64.0.1",
      "::1",
      "::",
      "fc00::1",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "224.0.0.1",
    ]) {
      expect(isPrivateIp(ip)).toBe(true);
    }
    for (const ip of [
      "8.8.8.8",
      "93.184.216.34",
      "172.32.0.1",
      "192.169.0.1",
      "2001:db8::1",
      "2606:4700:4700::1111",
    ]) {
      expect(isPrivateIp(ip)).toBe(false);
    }
  });
  it("blocks a hostname that resolves to a private address, without fetching", async () => {
    const seen: string[] = [];
    const fetchSpy = (async (u: string) => {
      seen.push(u);
      return htmlResponse(SITE_HTML);
    }) as unknown as typeof fetch;
    await expect(
      analyzeSiteUrl("https://internal.example/", {
        fetch: fetchSpy,
        resolveHost: async () => ["10.1.2.3"],
      }),
    ).rejects.toMatchObject({ code: "blocked" });
    expect(seen).toHaveLength(0);
  });
  it("blocks a redirect to a private address", async () => {
    const fetchSpy = (async (u: string) => {
      if (u === "https://example.com/")
        return new Response("", { status: 301, headers: { location: "http://169.254.169.254/" } });
      return htmlResponse(SITE_HTML);
    }) as unknown as typeof fetch;
    await expect(
      analyzeSiteUrl("https://example.com/", { fetch: fetchSpy, resolveHost: publicResolve }),
    ).rejects.toMatchObject({ code: "blocked" });
  });
  it("stops after too many redirects", async () => {
    const fetchSpy = (async () =>
      new Response("", {
        status: 301,
        headers: { location: "https://example.com/loop" },
      })) as unknown as typeof fetch;
    await expect(
      analyzeSiteUrl("https://example.com/", { fetch: fetchSpy, resolveHost: publicResolve }),
    ).rejects.toMatchObject({ code: "unreachable" });
  });
});

describe("analyzeSiteUrl — fetching", () => {
  const deps = {
    fetch: (async () => htmlResponse(SITE_HTML)) as unknown as typeof fetch,
    resolveHost: publicResolve,
  };
  it("analyzes a public site end to end", async () => {
    const a = await analyzeSiteUrl("https://northside.example/", deps);
    expect(a.url).toBe("https://northside.example/");
    expect(a.businessName).toBe("Northside Bike Works");
    expect(a.improvements.length).toBeGreaterThan(0);
    expect(a.facts).toContain("hello@northside.example");
  });
  it("sends a browser User-Agent and does not auto-follow redirects", async () => {
    const seen: Array<{ u: string; init: RequestInit }> = [];
    const fetchSpy = (async (u: string, init: RequestInit) => {
      seen.push({ u, init });
      return htmlResponse(SITE_HTML);
    }) as unknown as typeof fetch;
    await analyzeSiteUrl("https://northside.example/", {
      fetch: fetchSpy,
      resolveHost: publicResolve,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.init.headers).toMatchObject({
      "user-agent": expect.stringMatching(/^Mozilla\/5\.0/),
    });
    expect(seen[0]!.init.redirect).toBe("manual");
  });
  it("follows one redirect to a new final URL", async () => {
    const fetchSpy = (async (u: string) => {
      if (u === "https://old.example/")
        return new Response("", {
          status: 301,
          headers: { location: "https://northside.example/" },
        });
      return htmlResponse(SITE_HTML);
    }) as unknown as typeof fetch;
    const a = await analyzeSiteUrl("https://old.example/", {
      fetch: fetchSpy,
      resolveHost: publicResolve,
    });
    expect(a.url).toBe("https://northside.example/");
  });
  it("reports unreachable, non-HTML and thin pages with distinct codes", async () => {
    await expect(
      analyzeSiteUrl("https://northside.example/", {
        fetch: (async () => {
          throw new Error("down");
        }) as unknown as typeof fetch,
        resolveHost: publicResolve,
      }),
    ).rejects.toMatchObject({ code: "unreachable" });
    await expect(
      analyzeSiteUrl("https://northside.example/", {
        fetch: (async () => new Response("%PDF-1.4", { status: 404 })) as unknown as typeof fetch,
        resolveHost: publicResolve,
      }),
    ).rejects.toMatchObject({ code: "unreachable" });
    await expect(
      analyzeSiteUrl("https://northside.example/", {
        fetch: (async () =>
          htmlResponse(SITE_HTML, 200, "application/pdf")) as unknown as typeof fetch,
        resolveHost: publicResolve,
      }),
    ).rejects.toMatchObject({ code: "not_html" });
    await expect(
      analyzeSiteUrl("https://northside.example/", {
        fetch: (async () =>
          htmlResponse(
            "<html><head><title>Hi</title></head><body><div id='app'></div></body></html>",
          )) as unknown as typeof fetch,
        resolveHost: publicResolve,
      }),
    ).rejects.toMatchObject({ code: "thin" });
    let thin: SiteAnalyzeError | null = null;
    try {
      await analyzeSiteUrl("https://northside.example/", {
        fetch: (async () =>
          htmlResponse(
            "<html><head><title>Hi</title></head><body><div id='app'></div></body></html>",
          )) as unknown as typeof fetch,
        resolveHost: publicResolve,
      });
    } catch (e) {
      thin = e as SiteAnalyzeError;
    }
    expect(thin?.message).toContain("Describe the business instead");
  });
});

describe("handleAnalyzeSite — the route handler", () => {
  const body = (url: string) =>
    new Request("http://x/api", {
      method: "POST",
      headers: { authorization: "Bearer t", "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
  const deps = {
    fetch: (async () => htmlResponse(SITE_HTML)) as unknown as typeof fetch,
    resolveHost: publicResolve,
    authenticate: async () => "u1",
  };
  it("refuses without auth before fetching", async () => {
    const seen: string[] = [];
    const fetchSpy = (async (u: string) => {
      seen.push(u);
      return htmlResponse(SITE_HTML);
    }) as unknown as typeof fetch;
    const noAuth = new Request("http://x/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://northside.example/" }),
    });
    expect((await handleAnalyzeSite(noAuth, { ...deps, fetch: fetchSpy })).status).toBe(401);
    expect(seen).toHaveLength(0);
  });
  it("returns the analysis for a good URL", async () => {
    const res = await handleAnalyzeSite(body("https://northside.example/"), deps);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; analysis: { businessName: string } };
    expect(data.ok).toBe(true);
    expect(data.analysis.businessName).toBe("Northside Bike Works");
  });
  it("returns a user-facing error for a bad URL", async () => {
    const res = await handleAnalyzeSite(body("http://127.0.0.1/"), deps);
    expect(res.status).toBe(400);
    const data = (await res.json()) as { ok: boolean; error: string; code: string };
    expect(data.ok).toBe(false);
    expect(data.code).toBe("invalid_url");
    expect(data.error).toContain("website address");
  });
});

describe("analysis flows into generation — grounded, not invented", () => {
  it("carries the read into the brief and stays inside the generation cap", async () => {
    const a = await analyzeSiteUrl("https://northside.example/", {
      fetch: (async () => htmlResponse(SITE_HTML)) as unknown as typeof fetch,
      resolveHost: publicResolve,
    });
    const req = cleanRequest({
      ...emptyRequest(),
      name: a.businessName,
      description: "Same-day repairs and tune-ups for commuters.",
      sourceSite: { url: a.url, summary: a.facts, improvements: a.improvements },
    });
    expect(req?.sourceSite?.url).toBe("https://northside.example/");
    const msg = requestToMessage(req!);
    expect(msg).toContain("## Source website — read from https://northside.example/, never edited");
    expect(msg).toContain("hello@northside.example");
    expect(msg).toContain("Improvements the owner approved");
    expect(msg.length).toBeLessThanOrEqual(4000);
  });
  it("drops a half-stored source read instead of briefing from it", () => {
    const req = cleanRequest({
      ...emptyRequest(),
      name: "Bare Co",
      description: "A bare business description.",
      sourceSite: { url: "https://x.example/", summary: "" },
    });
    expect(req?.sourceSite).toBeUndefined();
  });
  it("the checker keeps contact details that came from the owner's own site — and strips them without it", () => {
    const plan = cleanPlan({
      businessName: "Northside Bike Works",
      tagline: "Ride in, ride home",
      accent: "teal",
      seo: { title: "Northside Bike Works", description: "Same-day bike repairs." },
      pages: [
        {
          key: "home",
          label: "Home",
          sections: [
            {
              type: "hero",
              title: "Back on the road by five",
              body: "Drop your bike before work.",
              items: [],
              cta: "Book a repair",
            },
          ],
        },
        {
          key: "contact",
          label: "Contact",
          sections: [
            {
              type: "contact",
              title: "Get in touch",
              body: "Email hello@northside.example or call (303) 555-0147.",
              items: [],
              cta: null,
            },
          ],
        },
      ],
    })!;
    const sourced = {
      ...emptyRequest(),
      name: "Northside Bike Works",
      industry: "Bicycle repair",
      description: "Same-day repairs and tune-ups for commuters.",
      audience: "Commuters",
      pages: ["contact"],
      features: ["contact-form"],
      sourceSite: {
        url: "https://northside.example/",
        summary:
          "Source website: https://northside.example/\nBusiness: Northside Bike Works\nContact: hello@northside.example, (303) 555-0147",
        improvements: [],
      },
    };
    const kept = checkPlan(plan, sourced);
    expect(JSON.stringify(kept.plan)).toContain("hello@northside.example");
    expect(kept.fixes.join(" ")).not.toContain("contact detail");
    const unsourced = checkPlan(plan, { ...sourced, sourceSite: undefined });
    expect(JSON.stringify(unsourced.plan)).not.toContain("hello@northside.example");
    expect(unsourced.fixes.join(" ")).toContain("contact detail");
  });
});
