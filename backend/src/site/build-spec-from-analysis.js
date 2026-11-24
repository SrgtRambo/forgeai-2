// Builds a valid site spec from a business analysis object.
// Used by tests and by the mock model in the analyzer pipeline.

import { defaultPresetFor, hasBrandColors, presetDesign } from "./design/presets.js";
import { derivePalette } from "./design/palette.js";

/**
 * The spec's design. Presets rule by default: only colors the customer
 * actually supplied (analysis.brandColors, a role-keyed object) become the
 * palette, repaired for contrast by derivePalette. A palette the model
 * merely proposed is ignored — that is how sites ended up default-blue.
 */
function buildDesign(analysis, preset) {
  if (hasBrandColors(analysis.brandColors) && !Array.isArray(analysis.brandColors)) {
    const derived = derivePalette(analysis.brandColors);
    if (derived) {
      return {
        palette: {
          bg: derived.bg,
          surface: derived.surface,
          ink: derived.ink,
          muted: derived.muted,
          brand: derived.brand,
          accent: derived.accent,
        },
        fonts: analysis.fonts || preset.fonts,
        radius: analysis.radius || preset.radius,
        density: analysis.density || preset.density,
        motion: "subtle",
        imageStyle: analysis.imageStyle || preset.imageStyle,
      };
    }
  }
  return presetDesign(preset);
}

export function buildSpecFromAnalysis(analysis) {
  const businessType = analysis.businessType || "service";
  const businessName = analysis.businessName || "Test Business";
  const primaryAction = analysis.primaryAction || "contact";
  const preset = defaultPresetFor({ businessType });
  // The hero may only reference an image that actually exists in the
  // analysis slots. Hardcoding "hero-1" produced specs that failed
  // validation whenever the slots used different ids (or there were none).
  const slots = Array.isArray(analysis.imageSlots) ? analysis.imageSlots : [];
  const heroSlot = slots.find((s) => s.slot === "hero") || slots[0] || null;
  const heroImageId = heroSlot ? heroSlot.id : null;

  const pages = [
    {
      slug: "index",
      title: businessName,
      description: analysis.businessSummary || "",
      sections: [
        { type: "nav", variant: "split", content: {} },
        {
          type: "hero",
          variant: "split-image",
          content: {
            heading: businessName,
            body: analysis.businessSummary || "Welcome.",
            ...(heroImageId ? { imageId: heroImageId, imageAlt: heroSlot.alt || "Hero image" } : {}),
          },
        },
        {
          type: "services",
          variant: "grid-cards",
          content: { heading: "Our services", body: "We help you." },
        },
        {
          type: "contact",
          variant: "form-split",
          content: {
            heading: "Get in touch",
            body: "Reach out today.",
            form: {
              id: "contact-1",
              fields: [{ name: "name", label: "Your name", type: "text", required: true }],
              submitLabel: "Send",
              successMessage: "Thanks!",
            },
          },
        },
        { type: "footer", variant: "minimal", content: {} },
      ],
    },
  ];

  const team = [];
  const galleryImageIds = new Set();
  let sectionIndex = 3;
  if (analysis.needs?.team) {
    team.push({ name: "Founder", role: "Owner", bio: "", photoImageId: null });
    pages[0].sections.splice(sectionIndex, 0, {
      type: "team",
      variant: "initial-cards",
      content: { heading: "Our team", body: "Meet our team." },
    });
    sectionIndex++;
  }

  if (primaryAction === "book" || analysis.needs?.booking) {
    pages[0].sections.splice(pages[0].sections.length - 1, 0, {
      type: "booking",
      variant: "inline-form",
      content: {
        heading: "Book now",
        body: "Reserve your spot.",
        form: {
          id: "booking-1",
          fields: [{ name: "date", label: "Date", type: "date", required: true }],
          submitLabel: "Request",
          successMessage: "Booking received!",
        },
      },
    });
  }

  if (businessType === "restaurant") {
    pages[0].sections.splice(sectionIndex, 0, {
      type: "menu",
      variant: "categories-tabs",
      content: { heading: "Menu", body: "Our dishes." },
    });
  }

  if (analysis.needs?.gallery) {
    const gallerySlots = (Array.isArray(analysis.imageSlots) ? analysis.imageSlots : [])
      .filter((slot) => slot.slot && slot.slot.includes("gallery"))
      .slice(0, 6);
    if (gallerySlots.length) {
      for (const slot of gallerySlots) galleryImageIds.add(slot.id);
      pages[0].sections.splice(pages[0].sections.length - 1, 0, {
        type: "gallery",
        variant: "carousel",
        content: {
          heading: "Our work",
          body: "",
          items: gallerySlots.map((slot) => ({ imageId: slot.id, alt: slot.alt || "", caption: "" })),
        },
      });
    }
  }

  if (analysis.needs?.testimonials) {
    pages[0].sections.splice(pages[0].sections.length - 1, 0, {
      type: "testimonials",
      variant: "cards",
      content: {
        heading: "What people say",
        body: "Happy clients.",
        quotes: [{ text: "Great!", name: "Sam", role: "Client" }],
      },
    });
  }

  // Collect image ids referenced in the spec.
  const referencedIds = new Set(heroImageId ? [heroImageId] : []);
  for (const member of team) {
    if (member.photoImageId) referencedIds.add(member.photoImageId);
  }

  const spec = {
    version: 1,
    meta: {
      businessName,
      tagline: (analysis.businessSummary || "").slice(0, 120),
      industry: analysis.industry || "",
      businessType,
      locale: "en",
      description: analysis.businessSummary || "",
    },
    brief: {
      offer: analysis.businessSummary || "",
      audience: analysis.audience || "",
      primaryAction,
      tone: Array.isArray(analysis.tone) ? analysis.tone : ["professional", "clear"],
      avoid: [],
    },
    unknowns: Array.isArray(analysis.unknowns) ? analysis.unknowns : [],
    design: buildDesign(analysis, preset),
    nav: [{ label: "Home", href: "/" }],
    pages,
    images: (Array.isArray(analysis.imageSlots) ? analysis.imageSlots : [])
      .filter((slot) => referencedIds.has(slot.id) || galleryImageIds.has(slot.id))
      .map((slot) => ({
        ...slot,
        source: "stock",
        purpose: slot.purpose || `Photo for ${slot.slot} slot`,
      })),
    forms: [
      {
        id: "contact-1",
        purpose: "General enquiry",
        fields: [{ name: "name", label: "Your name", type: "text", required: true }],
        submitLabel: "Send",
        successMessage: "Thanks!",
      },
    ],
    team,
    seo: { keywords: [businessName], localBusiness: false },
  };

  return spec;
}
