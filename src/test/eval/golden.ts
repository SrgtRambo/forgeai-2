// Golden-draft builder for the eval harness: assembles a known-good
// Studio plan from a brief (WebsiteRequest) plus hand-written content.
// Every fact in the copy comes from the brief's own facts — a golden
// draft must pass checkPlan with zero issues and score 100 — so the
// harness measures the scorer and the build, not the model.
import { cleanPlan, type PlanItem, type PlanSection, type SitePlan } from "../../lib/site-plan";
import { pickDirection } from "../../lib/variety";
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
    // The photo's title is what the photo is of (its query), not the
    // gallery caption: the strict topicality rule checks the title
    // against the query, and a caption like "Denver airport run"
    // names no taxi.
    image: photo(`53123456${90 + i}`, g.query, `${req.name} photos`),
  }));
  const pages: SitePlan["pages"] = [
    {
      key: "home", label: "Home",
      sections: [
        sec("hero", c.heroTitle, c.heroBody, [], { cta: c.heroCta, imageQuery: c.heroQuery, image: photo("5312345680", c.heroQuery, `${req.name} photos`) }),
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
        sec("portfolio", "Recent work", "", [{ ...item(c.portfolio.title, c.portfolio.text), imageQuery: c.portfolio.query, image: photo("5312345685", c.portfolio.query, `${req.name} photos`) }]),
        // Third section (2026-12-03): every inner page needs three
        // sections and 120+ words to clear pages-filled / pages-deep.
        sec("faq", "Good to know", "", c.faq.map((f) => item(f.title, f.text))),
      ],
    },
    {
      key: "services", label: "Services",
      sections: [
        sec("services", c.servicesPageTitle, c.servicesPageBody, c.servicesPageItems.map((s) => item(s.title, s.text, s.price ?? null))),
        // Inner pages carry supporting sections too (2026-12-01): a
        // one-section services page reads as a stub next to Home.
        sec("testimonials", "What customers say", "", c.testimonials.map((t) => item(t.name, t.text))),
        sec("process", c.processTitle, "", c.process.map((p) => item(p.title, p.text))),
      ],
    },
    ...(c.menu ? [{ key: "menu", label: "Menu", sections: [
      sec("menu", c.menu.title, c.menu.body, c.menu.items.map((m) => item(m.title, m.text, m.price ?? null))),
      sec("testimonials", "What customers say", "", c.testimonials.map((t) => item(t.name, t.text))),
      sec("faq", "Good to know", "", c.faq.map((f) => item(f.title, f.text))),
    ] }] : []),
    {
      key: "contact", label: "Contact",
      sections: [
        sec("contact", c.contactTitle, c.contactBody),
        sec("hours", "Opening hours", "", c.hours.map((h) => item(h.title, h.text))),
        sec("faq", "Good to know", "", c.faq.map((f) => item(f.title, f.text))),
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

/** Golden store plan for the Fern & Field brief (sampleStoreRequest):
 *  8 products at the prices in the facts, 2 collections, Monstera
 *  featured, every product photographed with an on-topic title, and
 *  3-section inner pages with 120+ words — so the store golden clears
 *  the same gate as the site goldens, draft and built. */
export function buildStoreGoldenPlan(req: WebsiteRequest): SitePlan {
  const direction = pickDirection(42, "retail", req.style);
  const storePhoto = (id: string, query: string) => photo(id, query, `${req.name} photos`);
  const product = (name: string, price: string, query: string, collectionId: string, description: string, extra: Record<string, unknown> = {}) => ({
    name, price, imageQuery: query, collectionId,
    description,
    image: storePhoto(`53123456${90 + Math.abs(name.length * 7) % 10}`, query),
    ...extra,
  });
  const plan = cleanPlan({
    businessName: req.name,
    tagline: "Indoor plants, pots and care, for local pickup in Lyons",
    accent: req.accent === "auto" ? "green" : req.accent,
    style: req.style,
    density: req.density,
    demoMode: true,
    contactForm: true,
    seo: {
      title: "Fern & Field Plant Shop — Indoor plants in Lyons",
      description: "Indoor plants, pots and plant care supplies, sold online for local pickup in Lyons and delivery across Boulder County.",
    },
    request: req,
    warnings: [],
    variation: { seed: 42, directionId: direction.id, preset: direction.preset, hero: direction.hero },
    store: {
      currency: "USD",
      announcement: "Free local pickup in Lyons",
      shippingNote: "Free local pickup in Lyons. Delivery across Boulder County, confirmed by the shop after you order.",
      returnsNote: "If a plant arrives damaged, tell the shop and they will make it right.",
      collections: [
        { id: "indoor-plants", label: "Indoor plants", description: "Plants that survive Lyons windowsills." },
        { id: "pots-care", label: "Pots & care", description: "Pots, watering cans and plant food." },
      ],
      products: [
        product("Monstera deliciosa", "$28", "monstera deliciosa plant in pot", "indoor-plants", "Big split leaves. June P. says hers arrived packed like treasure and is thriving.", { badge: "Bestseller", featured: true, variants: [{ name: "Pot", options: ["Ceramic", "Terracotta"] }] }),
        product("Snake plant", "$22", "snake plant in pot", "indoor-plants", "Nearly unkillable. Ana M. says hers survived her holidays."),
        product("Pothos", "$16", "pothos trailing plant in pot", "indoor-plants", "Trails nicely from a shelf or a hanging pot."),
        product("Fiddle-leaf fig", "$48", "fiddle leaf fig tree in pot", "indoor-plants", "A tall statement plant for a bright corner."),
        product("Calathea", "$26", "calathea plant with patterned leaves", "indoor-plants", "Patterned leaves, happiest out of direct sun."),
        product("Ceramic pot", "$18", "ceramic plant pot", "pots-care", "A ceramic pot for repotting, in small or large.", { variants: [{ name: "Size", options: ["Small", "Large"] }] }),
        product("Watering can", "$24", "watering can for indoor plants", "pots-care", "A watering can with a narrow spout for indoor plants."),
        product("Plant food", "$12", "plant food bottle", "pots-care", "Plant food for feeding through the growing season."),
      ],
      featuredId: "monstera-deliciosa",
    },
    pages: [
      {
        key: "home", label: "Home",
        sections: [
          sec("hero", "Plants that survive Lyons windowsills", "Indoor plants, pots and plant care supplies, sold online for local pickup in Lyons.", [], { cta: "Shop plants", imageQuery: "plant shop interior with plants", image: storePhoto("5312345680", "plant shop interior with plants") }),
          sec("about", "A small plant shop in Lyons", "Fern & Field sells indoor plants, pots and plant care supplies for people in Lyons and Boulder County who want plants that survive. Every plant is checked before it leaves the shop, and the shop tells you exactly how much light your flat gets before you buy — June P. says her monstera arrived packed like treasure and is thriving."),
          sec("shop", "Shop plants", "Indoor plants, pots and care, ready for pickup in Lyons.", []),
          sec("testimonials", "What plant people say", "", [
            item("June P.", "My monstera arrived packed like treasure and is thriving."),
            item("Sam R.", "They told me exactly how much light my flat gets before I bought."),
            item("Ana M.", "The snake plant survived my holidays."),
          ]),
          sec("faq", "Good to know", "", [
            item("Is pickup really free?", "Yes — free local pickup in Lyons, every day we are open."),
            item("Do you deliver?", "Delivery across Boulder County, confirmed by the shop after you order."),
          ]),
          sec("cta", "Come and pick a plant", "Open Tuesday to Sunday, 9:00 to 17:00, in Lyons.", [], { cta: "Shop plants" }),
        ],
      },
      {
        key: "about", label: "About",
        sections: [
          sec("about", "A small plant shop in Lyons", "Fern & Field sells indoor plants, pots and plant care supplies for people in Lyons and Boulder County who want plants that survive. Every plant is checked before it leaves the shop, and the shop tells you exactly how much light your flat gets before you buy. Sam R. says they told him exactly how much light his flat gets before he bought; Ana M. says her snake plant survived her holidays."),
          sec("portfolio", "In the shop", "", [{ ...item("Monstera corner", "Monsteras, pothos and calatheas in the shop window."), imageQuery: "plant shop window with monstera", image: storePhoto("5312345685", "plant shop window with monstera") }]),
          sec("gallery", "Around the shop", "Plants in the shop window, ready to go home.", [
            { ...item("Monstera corner", "Monsteras in the shop window.", ), imageQuery: "monstera deliciosa plant in pot", image: storePhoto("5312345686", "monstera deliciosa plant in pot") },
            { ...item("Snake plants", "Snake plants, lined up by the door.", ), imageQuery: "snake plant in pot", image: storePhoto("5312345687", "snake plant in pot") },
          ]),
          sec("faq", "Good to know", "", [
            item("Is pickup really free?", "Yes — free local pickup in Lyons, every day we are open."),
            item("Do you deliver?", "Delivery across Boulder County, confirmed by the shop after you order."),
            item("What if my plant arrives damaged?", "Tell the shop and they will make it right."),
          ]),
        ],
      },
      {
        key: "shop", label: "Shop",
        sections: [
          sec("shop", "Shop all plants", "Indoor plants, pots and care — every plant checked before it leaves the shop, and the shop tells you honestly whether a plant will thrive where you plan to put it. Free local pickup in Lyons, and delivery across Boulder County, confirmed by the shop after you order.", []),
          sec("testimonials", "What plant people say", "", [
            item("June P.", "My monstera arrived packed like treasure and is thriving."),
            item("Sam R.", "They told me exactly how much light my flat gets before I bought."),
            item("Ana M.", "The snake plant survived my holidays."),
          ]),
          sec("process", "How ordering works", "Three steps between you and a plant that survives.", [
            item("Choose a plant", "Pick a plant, a pot and anything it needs to thrive."),
            item("Check out", "Tell us where to send it, or choose free pickup in Lyons — no payment is taken here."),
            item("Pick up or delivery", "Collect it in the shop, or get it delivered across Boulder County."),
          ]),
          sec("faq", "Good to know", "", [
            item("Is pickup really free?", "Yes — free local pickup in Lyons, every day we are open."),
            item("Do you deliver?", "Delivery across Boulder County, confirmed by the shop after you order."),
            item("What if my plant arrives damaged?", "Tell the shop and they will make it right."),
          ]),
        ],
      },
      {
        key: "contact", label: "Contact",
        sections: [
          sec("contact", "Ask about a plant", "Email hello@fernfield.example or call (303) 555-0131 — or send a message below. Tell us how much light your flat gets and what you are looking for, and we will tell you honestly whether a plant will thrive there. Free local pickup in Lyons, and delivery across Boulder County, confirmed by the shop after you order."),
          sec("hours", "Opening hours", "", [item("Tue–Sun", "9:00–17:00"), item("Monday", "Closed")]),
          sec("faq", "Good to know", "", [
            item("Is pickup really free?", "Yes — free local pickup in Lyons, every day we are open."),
            item("Do you deliver?", "Delivery across Boulder County, confirmed by the shop after you order."),
            item("What if my plant arrives damaged?", "Tell the shop and they will make it right."),
            item("Can I ask about a plant before I buy?", "Yes — tell us how much light your flat gets and we will tell you honestly whether a plant will thrive there."),
          ]),
        ],
      },
    ],
  });
  if (!plan) throw new Error(`Store golden plan for ${req.name} did not clean`);
  return plan;
}
