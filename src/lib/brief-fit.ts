// Deterministic "does the draft's offering match the brief's industry" check, and the thin-brief test.
// Pure: no network, no model. Patterns use only distinctive industry terms, never generic words,
// and are read from the brief's name, industry and description only (never facts or quotes).
import type { SitePlan } from "./site-plan";
import type { WebsiteRequest } from "./website-request";

interface Industry {
  id: string;
  label: string;
  /** Terms in the brief that name the industry. */
  named: RegExp;
  /** Terms an offering section of this industry uses (any one satisfies the match). */
  offers: RegExp;
  /** Distinctive terms that mark an offering as belonging to this industry. */
  strong: RegExp;
}

const INDUSTRIES: Industry[] = [
  {
    id: "bakery", label: "bakery",
    named: /\b(bakery|bakeries|bakehouse|baker|bakers|patisserie|pâtisserie|sourdough|croissants?)\b/i,
    offers: /\b(bread|loaf|loaves|sourdough|pastr(?:y|ies)|croissants?|cakes?|baguettes?|buns?|cookies?|muffins?|scones?|pies?|tarts?|bagels?|doughnuts?|donuts?)\b/i,
    strong: /\b(bread|loaf|loaves|sourdough|pastr(?:y|ies)|croissants?|baguettes?|cakes?|muffins?|scones?)\b/gi,
  },
  {
    id: "bike", label: "bike shop",
    named: /\b(bikes?|bicycles?|cycle shop|cycling shop|e-?bikes?|bike shop)\b/i,
    offers: /\b(bikes?|bicycles?|e-?bikes?|tune-?ups?|wheels?|brakes?|drivetrains?|gears?|chains?|tyres?|tires?|punctures?|flats?)\b/i,
    strong: /\b(bikes?|bicycles?|e-?bikes?|tune-?ups?|drivetrains?|derailleurs?|brakes?|punctures?|wheel (?:truing|build))\b/gi,
  },
  {
    id: "joinery", label: "joinery",
    named: /\b(joinery|joiner|joiners|carpentry|carpenters?|cabinet-?makers?|cabinet-?making|woodwork(?:ing|er|ers)?)\b/i,
    offers: /\b(kitchens?|wardrobes?|cabinet(?:s|ry)?|joinery|carpentry|woodwork|furniture|shelving|bespoke|staircases?|doors?|tables?|fitted)\b/i,
    strong: /\b(wardrobes?|cabinetry|joinery|carpentry|bespoke kitchens?|fitted kitchens?|staircases?|woodwork)\b/gi,
  },
];

const briefText = (r: WebsiteRequest) => [r.name, r.industry, r.description].join("\n");

/** The recognized industries a brief names (name, industry, description only). */
export function briefIndustries(req: WebsiteRequest): string[] {
  const t = briefText(req);
  return INDUSTRIES.filter((i) => i.named.test(t)).map((i) => i.id);
}

/** Text of the offering content: services, menu and pricing sections, and store product names. */
function offeringText(plan: SitePlan): string {
  const parts: string[] = [];
  for (const s of plan.sections) {
    if (s.type !== "services" && s.type !== "menu" && s.type !== "pricing") continue;
    parts.push(s.title, s.body, ...s.items.flatMap((i) => [i.title, i.text]));
  }
  for (const p of plan.store?.products ?? []) parts.push(p.name);
  return parts.join("\n");
}

/** An issue when the offering content does not fit the brief's industry, else null. */
export function briefFitIssue(plan: SitePlan, req: WebsiteRequest): string | null {
  const named = briefIndustries(req);
  // A brief naming several recognized industries is a legitimate hybrid.
  if (named.length > 1) return null;
  const offering = offeringText(plan);
  if (!offering.trim()) return null;
  const mine = INDUSTRIES.find((i) => i.id === named[0]);
  if (mine && !mine.offers.test(offering)) {
    return `This is a ${mine.label}, but its services/menu have no ${mine.label} offerings. Replace cross-industry offerings with ones grounded in this brief.`;
  }
  const text = briefText(req);
  for (const other of INDUSTRIES) {
    if (other === mine || other.named.test(text) || other.offers.test(text)) continue;
    const hits = new Set((offering.match(other.strong) ?? []).map((m) => m.toLowerCase()));
    if (hits.size >= 2) {
      const want = mine ? `a ${mine.label}` : "this business";
      return `The services/menu read as a ${other.label}'s, but the brief is for ${want}. Replace cross-industry offerings with offerings grounded in this brief.`;
    }
  }
  return null;
}

/** A brief too thin to make a custom draft from: a short description, or fewer than two supporting details. */
export function isThinBrief(req: WebsiteRequest): boolean {
  const desc = req.description.trim().length;
  if (desc < 40) return true;
  const signals = [
    req.audience.trim().length > 0,
    req.facts.trim().length > 0,
    req.references.trim().length > 0 || req.mustInclude.trim().length > 0,
    desc >= 80,
  ].filter(Boolean).length;
  return signals < 2;
}
