// Fictional starter briefs for the four product builders. Fill-sample never overwrites what a person typed.
export type ProductSampleKind = "software" | "spreadsheet" | "social" | "dashboards";
export interface ProductFields { name: string; description: string; audience: string; goals: string; constraints: string }

export const PRODUCT_SAMPLES: Record<ProductSampleKind, ProductFields> = {
  software: {
    name: "Summit Plumbing Job Tracker",
    description: "A job tracker for a five-person plumbing company. Office staff log each customer call, schedule a technician, record parts used and mark jobs as quoted, booked, in progress or invoiced. Today this lives in paper notes and text messages, so jobs get missed.",
    audience: "Office manager and four field technicians",
    goals: "Stop missed callbacks, see today's jobs at a glance, track parts and labour per job.",
    constraints: "Must work on a phone, keep it simple, no paid integrations.",
  },
  spreadsheet: {
    name: "Harbor Street Cafe Stock & Margin Workbook",
    description: "A workbook for a small cafe that tracks weekly stock counts for coffee, milk, pastries and packaging, calculates usage and reorder levels, and shows the margin on each menu item from ingredient cost and selling price, with a monthly KPI summary sheet.",
    audience: "Cafe owner and shift supervisors",
    goals: "Reduce waste, know when to reorder, see which drinks earn the best margin.",
    constraints: "Use plain formulas that work in Excel and Google Sheets, with dropdowns for categories.",
  },
  social: {
    name: "Willow & Thread Knitting Studio",
    description: "A fictional neighbourhood yarn shop that sells hand-dyed wool, runs weekly knitting circles and offers beginner workshops. Social media should bring local knitters into workshops and grow the newsletter, with a warm, encouraging voice.",
    audience: "Local hobby knitters aged 25 to 60, and beginners curious to learn",
    goals: "Fill weekend workshops, grow Instagram followers, promote new yarn drops.",
    constraints: "Instagram and Facebook only, no more than four posts a week, no discount-led posts.",
  },
  dashboards: {
    name: "Brightline Renovations Operations Workspace",
    description: "A team workspace for a ten-person renovation company to coordinate projects from quote to handover. Each project has a lead, tasks owned by site managers and tradespeople, deadlines, a status, handoffs between trades, and a weekly report on what is late or blocked.",
    audience: "Project leads, site managers and the office coordinator",
    goals: "See what is late or blocked, make handoffs between trades clear, produce a weekly status report.",
    constraints: "Starter interface only, no live data connections, usable on tablets on site.",
  },
};

/** Fills only empty fields; returns the merged values and how many were filled or kept. */
export function mergeProductSample(kind: ProductSampleKind, cur: ProductFields): { next: ProductFields; filled: number; kept: number } {
  const s = PRODUCT_SAMPLES[kind];
  const next = { ...cur };
  let filled = 0, kept = 0;
  for (const k of Object.keys(s) as (keyof ProductFields)[]) {
    if (cur[k].trim()) kept++; else { next[k] = s[k]; filled++; }
  }
  return { next, filled, kept };
}
