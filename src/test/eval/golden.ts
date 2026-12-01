// Golden-draft builder for the eval harness: assembles a known-good
// Studio plan from a brief (WebsiteRequest) plus hand-written content.
// Every fact in the copy comes from the brief's own facts — a golden
// draft must pass checkPlan with zero issues and score 100 — so the
// harness measures the scorer and the build, not the model.
import { cleanPlan, type PlanItem, type PlanSection, type SitePlan } from "../../lib/site-plan";
import type { WebsiteRequest } from "../../lib/website-request";

export interface GoldenContent {
  tagline: string;
  heroTitle: string;
  heroBody: string;
  heroCta: string;
  heroQuery: string;
  aboutTitle: string;
  aboutBody: string;
  servicesTitle: string;
  servicesBody: string;
  services: Array<{ title: string; text: string; price?: string | null }>;
  servicesPageTitle: string;
  servicesPageBody: string;
  servicesPageItems: Array<{ title: string; text: string; price?: string | null }>;
  processTitle: string;
  process: Array<{ title: string; text: string }>;
  galleryTitle: string;
  galleryBody: string;
  gallery: Array<{ title: string; text: string; query: string }>;
  portfolio: { title: string; text: string; query: string };
  hours: Array<{ title: string; text: string }>;
  testimonials: Array<{ name: string; text: string }>;
  faq: Array<{ title: string; text: string }>;
  ctaTitle: string;
  ctaBody: string;
  ctaLabel: string;
  contactTitle: string;
  contactBody: string;
  menu?: { title: string; body: string; items: Array<{ title: string; text: string; price?: string | null }> };
}

const photo = (id: string, alt: string, creator: string) => ({
  kind: "photo" as const,
  source: "openverse" as const,
  url: `https://live.staticflickr.com/65535/${id}_abcdef1234_b.jpg`,
  thumbUrl: `https://live.staticflickr.com/65535/${id}_abcdef1234_b.jpg`,
  alt,
  title: alt,
  creator,
  creatorUrl: "https://www.flickr.com/photos/example/",
  license: "by",
  licenseVersion: "2.0",
  licenseUrl: "https://creativecommons.org/licenses/by/2.0/",
  sourceUrl: "https://www.flickr.com/photos/example/12345678901/",
});

const item = (title: string, text: string, price: string | null = null): PlanItem =>
  ({ title, text, price, imageQuery: null });
const sec = (type: PlanSection["type"], title: string, body: string, items: PlanItem[] = [], extra: Partial<PlanSection> = {}): PlanSection =>
  ({ type, title, body, items, cta: null, imageQuery: null, ...extra });

export function buildGoldenPlan(req: WebsiteRequest, c: GoldenContent): SitePlan {
  const galleryItems: PlanItem[] = c.gallery.map((g, i) => ({
    title: g.title, text: g.text, price: null, imageQuery: g.query,
    image: photo(`53123456${90 + i}`, g.title, `${req.name} photos`),
  }));
  const pages: SitePlan["pages"] = [
    {
      key: "home", label: "Home",
      sections: [
        sec("hero", c.heroTitle, c.heroBody, [], { cta: c.heroCta, imageQuery: c.heroQuery, image: photo("5312345680", c.heroTitle, `${req.name} photos`) }),
        sec("about", c.aboutTitle, c.aboutBody),
        ...(c.menu ? [sec("menu", c.menu.title, c.menu.body, c.menu.items.map((m) => item(m.title, m.text, m.price ?? null)))] : []),
        sec("services", c.servicesTitle, c.servicesBody, c.services.map((s) => item(s.title, s.text, s.price ?? null))),
        sec("process", c.processTitle, "", c.process.map((p) => item(p.title, p.text))),
        sec("gallery", c.galleryTitle, c.galleryBody, galleryItems),
        sec("hours", "Opening hours", "", c.hours.map((h) => item(h.title, h.text))),
        sec("testimonials", "What customers say", "", c.testimonials.map((t) => item(t.name, t.text))),
        sec("faq", "Good to know", "", c.faq.map((f) => item(f.title, f.text))),
        sec("cta", c.ctaTitle, c.ctaBody, [], { cta: c.ctaLabel }),
      ],
    },
    {
      key: "about", label: "About",
      sections: [
        sec("about", c.aboutTitle, c.aboutBody),
        sec("portfolio", "Recent work", "", [{ ...item(c.portfolio.title, c.portfolio.text), imageQuery: c.portfolio.query, image: photo("5312345685", c.portfolio.title, `${req.name} photos`) }]),
      ],
    },
    {
      key: "services", label: "Services",
      sections: [
        sec("services", c.servicesPageTitle, c.servicesPageBody, c.servicesPageItems.map((s) => item(s.title, s.text, s.price ?? null))),
        // Inner pages carry supporting sections too (2026-12-01): a
        // one-section services page reads as a stub next to Home.
        sec("testimonials", "What customers say", "", c.testimonials.map((t) => item(t.name, t.text))),
      ],
    },
    ...(c.menu ? [{ key: "menu", label: "Menu", sections: [
      sec("menu", c.menu.title, c.menu.body, c.menu.items.map((m) => item(m.title, m.text, m.price ?? null))),
      sec("testimonials", "What customers say", "", c.testimonials.map((t) => item(t.name, t.text))),
    ] }] : []),
    {
      key: "contact", label: "Contact",
      sections: [
        sec("contact", c.contactTitle, c.contactBody),
        sec("hours", "Opening hours", "", c.hours.map((h) => item(h.title, h.text))),
      ],
    },
  ];
  const plan = cleanPlan({
    businessName: req.name,
    tagline: c.tagline,
    accent: req.accent === "auto" ? "slate" : req.accent,
    style: req.style,
    density: req.density,
    demoMode: true,
    contactForm: true,
    seo: {
      title: `${req.name} — ${c.tagline}`.slice(0, 60),
      description: `${req.name}: ${c.tagline} ${c.heroBody}`.slice(0, 155),
    },
    request: req,
    warnings: [],
    pages,
  });
  if (!plan) throw new Error(`Golden plan for ${req.name} did not clean`);
  return plan;
}
