// Shared fixture for the plan-to-spec converter and download-route tests:
// a Northside Bike Works-style Studio plan — every page and feature from
// the Northside test answers below, demo mode on, real Openverse-shaped
// photos attached. No live network: photo URLs are never fetched in
// these tests; the caller supplies the bytes.
import { cleanPlan, type SitePlan } from "../lib/site-plan";
import { deriveMustAvoid, emptyRequest, type WebsiteRequest } from "../lib/website-request";

/** The Northside Bike Works request the fixture plan answers. This used
 *  to be the Studio sample (sampleWebsiteRequest); the sample is now a
 *  bakery, so the Northside request lives here, with the fixture. */
export const northsideRequest = (): WebsiteRequest => {
  const features = ["contact-form", "process", "gallery", "hours", "testimonials", "cta"];
  return {
    ...emptyRequest(),
    name: "Northside Bike Works",
    industry: "Bicycle repair",
    description: "Same-day repairs and tune-ups for commuters and e-bike riders. Customers can request a repair appointment online.",
    audience: "Commuters and e-bike riders who need dependable repairs",
    personality: ["Friendly", "Professional"],
    goal: "bookings",
    pages: ["about", "services", "contact"],
    features,
    facts: "Open Mon–Fri 7:30–18:00, Sat 9:00–16:00. Email hello@northsidebikes.example. Phone (555) 014-7780. \"They fixed my commuter in an afternoon and it rides like new.\" — Priya K., regular customer. \"Best tune-up in the city, honest price every time.\" — Marco D., commuter. \"My e-bike was back the same day.\" — Ana R., delivery rider.",
    noPrices: true,
    mustInclude: "Explain how a customer can request a repair appointment.",
    mustAvoid: deriveMustAvoid(features, true),
    style: "bold",
    accent: "teal",
    layout: "multi",
    density: "spacious",
    demoMode: false,
  };
};

const photo = (url: string, alt: string, creator: string) => ({
  kind: "photo",
  source: "openverse",
  url,
  thumbUrl: url,
  alt,
  title: alt,
  creator,
  creatorUrl: "https://www.flickr.com/photos/example/",
  license: "by",
  licenseVersion: "2.0",
  licenseUrl: "https://creativecommons.org/licenses/by/2.0/",
  sourceUrl: "https://www.flickr.com/photos/example/12345678901/",
});

export function northsidePlan(): SitePlan {
  const request = { ...northsideRequest(), demoMode: true };
  const plan = cleanPlan({
    businessName: "Northside Bike Works",
    tagline: "Same-day repairs and tune-ups for commuters and e-bike riders.",
    accent: "teal",
    style: "bold",
    density: "spacious",
    demoMode: true,
    contactForm: true,
    seo: {
      title: "Northside Bike Works — Same-day bike repairs",
      description: "Same-day repairs and tune-ups for commuters and e-bike riders.",
    },
    request,
    warnings: [],
    pages: [
      {
        key: "home",
        label: "Home",
        sections: [
          {
            type: "hero",
            title: "Same-day repairs, back on the road fast",
            body: "Repairs and tune-ups for commuters and e-bike riders, done the same day you drop in.",
            items: [],
            cta: "Book a repair",
            imageQuery: "bicycle repair shop workbench",
            image: photo(
              "https://live.staticflickr.com/65535/53123456789_abcdef1234_b.jpg",
              "A mechanic truing a wheel at a workbench",
              "Bike Lens",
            ),
          },
          {
            type: "about",
            title: "A neighbourhood bike shop",
            body: "We have fixed commuters, cargo bikes and e-bikes from the same corner shop for nine years. No appointment needed for a quick look.",
            items: [],
            cta: null,
            imageQuery: null,
          },
          {
            type: "services",
            title: "Repairs and tune-ups",
            body: "Everything below is checked over before your bike leaves the stand.",
            items: [
              { title: "Standard tune-up", text: "Gears, brakes, chain and tyres checked and adjusted.", price: null, imageQuery: null },
              { title: "E-bike service", text: "Motor, battery and electrics checked by a certified mechanic.", price: null, imageQuery: null },
              { title: "Puncture repair", text: "Tube replaced and tyre inspected while you wait.", price: null, imageQuery: null },
            ],
            cta: null,
            imageQuery: null,
          },
          {
            type: "process",
            title: "How a repair works",
            body: "",
            items: [
              { title: "Drop it off", text: "Bring the bike in, or book a time online.", price: null, imageQuery: null },
              { title: "We look it over", text: "A mechanic checks the bike and confirms the work with you.", price: null, imageQuery: null },
              { title: "Ride it home", text: "Collect the same day, tested on the stand before you leave.", price: null, imageQuery: null },
            ],
            cta: null,
            imageQuery: null,
          },
          {
            type: "gallery",
            title: "From the stand",
            body: "Recent repairs and builds.",
            items: [
              {
                title: "Commuter rebuild",
                text: "New drivetrain and brakes.",
                price: null,
                imageQuery: "rebuilt commuter bicycle",
                image: photo(
                  "https://live.staticflickr.com/65535/53123456790_abcdef1235_b.jpg",
                  "A rebuilt commuter bicycle",
                  "Bike Lens",
                ),
              },
              {
                title: "E-bike check",
                text: "Battery and motor inspection.",
                price: null,
                imageQuery: "electric bike on a repair stand",
                image: photo(
                  "https://live.staticflickr.com/65535/53123456791_abcdef1236_b.jpg",
                  "An e-bike on a repair stand",
                  "Bike Lens",
                ),
              },
            ],
            cta: null,
            imageQuery: null,
          },
          {
            type: "hours",
            title: "Opening hours",
            body: "",
            items: [
              { title: "Mon–Fri", text: "7:30–18:00", price: null, imageQuery: null },
              { title: "Saturday", text: "9:00–16:00", price: null, imageQuery: null },
            ],
            cta: null,
            imageQuery: null,
          },
          {
            type: "testimonials",
            title: "What riders say",
            body: "",
            items: [
              { title: "Priya K.", text: "They fixed my commuter in an afternoon and it rides like new.", price: null, imageQuery: null },
              { title: "Marco D.", text: "Best tune-up in the city, honest price every time.", price: null, imageQuery: null },
              { title: "Ana R.", text: "My e-bike was back the same day.", price: null, imageQuery: null },
            ],
            cta: null,
            imageQuery: null,
          },
          {
            type: "faq",
            title: "Good to know",
            body: "",
            items: [
              { title: "Do I need to book?", text: "No — walk-ins are welcome for a quick look. Booking holds a slot for bigger jobs.", price: null, imageQuery: null },
              { title: "How long does a tune-up take?", text: "Most tune-ups are done the same day.", price: null, imageQuery: null },
            ],
            cta: null,
            imageQuery: null,
          },
          {
            type: "cta",
            title: "Ready to ride again?",
            body: "Book a repair slot and bring the bike in.",
            items: [],
            cta: "Book now",
            imageQuery: null,
          },
        ],
      },
      {
        key: "about",
        label: "About",
        sections: [
          {
            type: "about",
            title: "Nine years on the same corner",
            body: "Northside started as two mechanics and a borrowed stand. Today the shop fixes commuters, cargo bikes and e-bikes for riders across the north side.",
            items: [],
            cta: null,
            imageQuery: null,
          },
          {
            type: "portfolio",
            title: "Recent builds",
            body: "Bikes we have rebuilt or set up this season.",
            items: [
              {
                title: "Winter commuter",
                text: "Mudguards, lights and studded tyres.",
                price: null,
                imageQuery: "winter commuter bicycle with mudguards",
                image: photo(
                  "https://live.staticflickr.com/65535/53123456792_abcdef1237_b.jpg",
                  "A winter commuter bicycle",
                  "Bike Lens",
                ),
              },
            ],
            cta: null,
            imageQuery: null,
          },
        ],
      },
      {
        key: "services",
        label: "Services",
        sections: [
          {
            type: "services",
            title: "Everything we fix",
            body: "If it has two wheels, we can look at it.",
            items: [
              { title: "Brake service", text: "Pads, cables and hydraulic bleeds.", price: null, imageQuery: null },
              { title: "Wheel builds", text: "Trueing, spokes and full custom builds.", price: null, imageQuery: null },
            ],
            cta: null,
            imageQuery: null,
          },
          {
            // Inner pages carry supporting sections too (2026-12-01):
            // a one-section services page reads as a stub next to Home.
            type: "testimonials",
            title: "What riders say",
            body: "",
            items: [
              { title: "Priya K.", text: "They fixed my commuter in an afternoon and it rides like new.", price: null, imageQuery: null },
              { title: "Marco D.", text: "Best tune-up in the city, honest price every time.", price: null, imageQuery: null },
              { title: "Ana R.", text: "My e-bike was back the same day.", price: null, imageQuery: null },
            ],
            cta: null,
            imageQuery: null,
          },
        ],
      },
      {
        key: "contact",
        label: "Contact",
        sections: [
          {
            type: "contact",
            title: "Tell us what your bike needs",
            body: "Email hello@northsidebikes.example or call (555) 014-7780 — or send a message below.",
            items: [],
            cta: null,
            imageQuery: null,
          },
          {
            // Inner pages carry supporting sections too (2026-12-01).
            type: "hours",
            title: "Opening hours",
            body: "",
            items: [
              { title: "Mon–Fri", text: "7:30–18:00", price: null, imageQuery: null },
              { title: "Saturday", text: "9:00–16:00", price: null, imageQuery: null },
            ],
            cta: null,
            imageQuery: null,
          },
        ],
      },
    ],
  });
  if (!plan) throw new Error("Northside fixture plan did not clean");
  return plan;
}
