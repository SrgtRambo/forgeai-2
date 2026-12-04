import type { WebsiteRequest } from "./website-request";

export const SITE_DESIGN_CHOICES = {
  primaryAction: ["contact", "book", "view_work", "visit", "learn_more", "shop"],
  hierarchy: ["action_first", "story_first", "portfolio_first", "service_first"],
  layout: ["editorial", "split", "gallery", "grid"],
  typography: ["sans", "serif", "display"],
  spacing: ["compact", "balanced", "airy"],
  palette: ["light", "warm", "dark", "muted"],
  imagery: ["none", "portfolio", "lifestyle", "product", "workspace"],
  motion: ["none", "subtle", "expressive"],
} as const;

type ChoiceKey = keyof typeof SITE_DESIGN_CHOICES;
type Choice<K extends ChoiceKey> = (typeof SITE_DESIGN_CHOICES)[K][number];

export interface SiteDesignPlan {
  audience: string;
  primaryAction: Choice<"primaryAction">;
  hierarchy: Choice<"hierarchy">;
  layout: Choice<"layout">;
  typography: Choice<"typography">;
  spacing: Choice<"spacing">;
  palette: Choice<"palette">;
  imagery: Choice<"imagery">;
  motion: Choice<"motion">;
}

export type SiteComposition = "editorial" | "showcase";

export const SITE_DESIGN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    audience: { type: "string" },
    primaryAction: { type: "string", enum: [...SITE_DESIGN_CHOICES.primaryAction] },
    hierarchy: { type: "string", enum: [...SITE_DESIGN_CHOICES.hierarchy] },
    layout: { type: "string", enum: [...SITE_DESIGN_CHOICES.layout] },
    typography: { type: "string", enum: [...SITE_DESIGN_CHOICES.typography] },
    spacing: { type: "string", enum: [...SITE_DESIGN_CHOICES.spacing] },
    palette: { type: "string", enum: [...SITE_DESIGN_CHOICES.palette] },
    imagery: { type: "string", enum: [...SITE_DESIGN_CHOICES.imagery] },
    motion: { type: "string", enum: [...SITE_DESIGN_CHOICES.motion] },
  },
};

const ACTION_BY_GOAL: Record<string, SiteDesignPlan["primaryAction"]> = {
  leads: "contact",
  bookings: "book",
  showcase: "view_work",
  visit: "visit",
  inform: "learn_more",
  sell: "shop",
};

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "";

function isChoice<K extends ChoiceKey>(key: K, value: unknown): value is Choice<K> {
  return typeof value === "string" && (SITE_DESIGN_CHOICES[key] as readonly string[]).includes(value);
}

export function defaultSiteDesign(request: WebsiteRequest | null): SiteDesignPlan {
  const style = request?.style ?? "clean";
  const goal = request?.goal ?? "leads";
  const portfolio = request?.pages.includes("portfolio") || request?.features.includes("gallery");
  return {
    audience: text(request?.audience, 120) || "customers",
    primaryAction: ACTION_BY_GOAL[goal] ?? "contact",
    hierarchy: goal === "showcase" ? "portfolio_first" : goal === "inform" ? "story_first" : "action_first",
    layout: goal === "showcase" ? "gallery" : style === "bold" ? "split" : "editorial",
    typography: style === "elegant" ? "serif" : style === "bold" ? "display" : "sans",
    spacing: request?.density === "compact" ? "compact" : request?.density === "spacious" ? "airy" : "balanced",
    palette: style === "warm" ? "warm" : style === "bold" ? "dark" : style === "muted" ? "muted" : "light",
    imagery: portfolio ? "portfolio" : request?.industry ? "workspace" : "none",
    // Motion is always on: a "muted" style used to default to "none",
    // which shipped motionless sites (2026-12-01).
    motion: "subtle",
  };
}

/** Model output is descriptive data only; unknown choices fall back locally. */
export function cleanSiteDesign(raw: unknown, request: WebsiteRequest | null): SiteDesignPlan {
  const fallback = defaultSiteDesign(request);
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    audience: text(value.audience, 120) || fallback.audience,
    primaryAction: isChoice("primaryAction", value.primaryAction) ? value.primaryAction : fallback.primaryAction,
    hierarchy: isChoice("hierarchy", value.hierarchy) ? value.hierarchy : fallback.hierarchy,
    layout: isChoice("layout", value.layout) ? value.layout : fallback.layout,
    typography: isChoice("typography", value.typography) ? value.typography : fallback.typography,
    spacing: isChoice("spacing", value.spacing) ? value.spacing : fallback.spacing,
    palette: isChoice("palette", value.palette) ? value.palette : fallback.palette,
    imagery: isChoice("imagery", value.imagery) ? value.imagery : fallback.imagery,
    motion: isChoice("motion", value.motion) ? value.motion : fallback.motion,
  };
}

export function defaultComposition(design: SiteDesignPlan, hasPortfolio: boolean): SiteComposition {
  return hasPortfolio && (design.hierarchy === "portfolio_first" || design.imagery === "portfolio" || design.layout === "gallery")
    ? "showcase"
    : "editorial";
}

/** Locally vary information order without changing the generated copy. */
export function composeSections<T extends { type: string }>(
  sections: T[],
  composition: SiteComposition,
  action: SiteDesignPlan["primaryAction"],
): T[] {
  const editorialRank: Record<string, number> = {
    hero: 0, cta: action === "contact" || action === "book" ? 1 : 8,
    about: 2, services: 3, menu: 3, shop: 3, pricing: 3, team: 4, process: 4, portfolio: 5, gallery: 5,
    faq: 6, contact: 7, hours: 7, testimonials: 8,
  };
  const showcaseRank: Record<string, number> = {
    hero: 0, portfolio: 1, gallery: 1, shop: 1, menu: 2, services: 2, pricing: 2, process: 3,
    about: 4, team: 4, testimonials: 5, faq: 6, hours: 6,
    cta: action === "view_work" ? 2 : 8, contact: 7,
  };
  const rank = composition === "showcase" ? showcaseRank : editorialRank;
  return sections
    .map((section, index) => ({ section, index }))
    .sort((a, b) => (rank[a.section.type] ?? 7) - (rank[b.section.type] ?? 7) || a.index - b.index)
    .map(({ section }) => section);
}
