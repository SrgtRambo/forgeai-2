// Bounded, validated workbook specification. Everything a brief or an AI draft contributes
// is data (literal text); formulas come only from the trusted templates.
export type Archetype = "recipe" | "jobs" | "custom";
export const ARCHETYPE_LABEL: Record<Archetype, string> = {
  recipe: "Recipe costing & stock",
  jobs: "Jobs & projects tracker",
  custom: "Custom tracker from your draft",
};
export type ColType = "text" | "number" | "currency" | "percent" | "date" | "list";
export interface CustomColumn { header: string; type: ColType; options?: string[] }
export interface CustomTable { name: string; purpose: string; columns: CustomColumn[]; rows: (string | number | null)[][] }
export interface WorkbookSpec {
  version: 1;
  archetype: Archetype;
  title: string;
  businessName: string;
  summary: string;
  audience: string;
  goals: string;
  constraints: string;
  notes: string[];
  custom?: CustomTable[];
  builtAt: string;
}
export const SPEC_LIMITS = { sheets: 6, columns: 12, rows: 30, text: 160, long: 600, notes: 10 } as const;

export interface Brief { name: string; description: string; audience: string; goals: string; constraints: string }
type Obj = Record<string, unknown>;

const clean = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "";

const KEYWORDS: Record<Exclude<Archetype, "custom">, RegExp[]> = {
  recipe: [/recipe/, /ingredient/, /menu/, /\bcaf[eé]s?\b/, /restaurant/, /bakery/, /kitchen/, /food cost/, /coffee/, /pastr/, /\bbar\b/, /catering/, /reorder/, /stock/, /margin/],
  jobs: [/\bjobs?\b/, /\bprojects?\b/, /\btasks?\b/, /clients?/, /technician/, /schedul/, /quote/, /invoice/, /work order/, /contractor/, /repair/, /install/, /appointment/, /renovation/, /agency/, /deadline/],
};
export function detectArchetype(b: Brief): { archetype: Archetype; scores: Record<string, number> } {
  const text = `${b.name} ${b.description} ${b.goals} ${b.constraints}`.toLowerCase();
  const scores: Record<string, number> = {};
  for (const [k, list] of Object.entries(KEYWORDS)) scores[k] = list.filter((r) => r.test(text)).length;
  // a recipe workbook needs food-costing words; stock/margin alone are too generic
  const foodWords = /recipe|ingredient|menu|caf[eé]|restaurant|bakery|kitchen|food cost|coffee|pastr|catering/.test(text);
  if (foodWords && (scores.recipe ?? 0) >= 2 && (scores.recipe ?? 0) >= (scores.jobs ?? 0)) return { archetype: "recipe", scores };
  if ((scores.jobs ?? 0) >= 2 && !foodWords) return { archetype: "jobs", scores };
  if ((scores.jobs ?? 0) >= 3 && (scores.jobs ?? 0) > (scores.recipe ?? 0)) return { archetype: "jobs", scores };
  return { archetype: "custom", scores };
}

const typeOf = (raw: string, header: string): ColType => {
  const t = `${raw} ${header}`.toLowerCase();
  if (/percent|%|rate|margin/.test(raw.toLowerCase())) return "percent";
  if (/currency|money|price|cost|amount|\$|revenue|budget/.test(t)) return "currency";
  if (/date|deadline|due/.test(t)) return "date";
  if (/number|integer|qty|quantity|count|hours|units|stock|level|score|decimal|numeric/.test(t)) return "number";
  if (/list|dropdown|select|status|stage|category|priority|type/.test(t)) return "list";
  return "text";
};
const sheetNameOk = (n: string) => !/^(read ?me|instructions?|guide|dashboard|summary|overview|how to|settings|lists?)$/i.test(n.trim());

export function sanitizeSheetName(raw: string, used: Set<string>): string {
  let base = raw.replace(/[\\/?*:[\]'"]/g, " ").replace(/\s+/g, " ").trim().slice(0, 26) || "Data";
  if (/^(guide|dashboard|settings)$/i.test(base)) base = `${base} Data`;
  let name = base;
  let i = 2;
  while (used.has(name.toLowerCase())) name = `${base.slice(0, 24)} ${i++}`;
  used.add(name.toLowerCase());
  return name;
}
const sanitizeHeader = (raw: string, used: Set<string>, i: number) => {
  let h = raw.replace(/[[\]#']/g, "").replace(/\s+/g, " ").trim().slice(0, 36) || `Column ${i + 1}`;
  let n = 2;
  const base = h;
  while (used.has(h.toLowerCase())) h = `${base.slice(0, 32)} ${n++}`;
  used.add(h.toLowerCase());
  return h;
};

export function customTablesFromProduct(product: Obj | null | undefined): CustomTable[] {
  const sheets = Array.isArray(product?.sheets) ? (product!.sheets as unknown[]) : [];
  const validations = Array.isArray(product?.validations) ? (product!.validations as unknown[]) : [];
  const usedSheets = new Set<string>(["guide", "dashboard", "settings"]);
  const out: CustomTable[] = [];
  for (const raw of sheets) {
    if (!raw || typeof raw !== "object" || out.length >= SPEC_LIMITS.sheets - 2) continue;
    const sh = raw as Obj;
    const rawName = clean(sh.name, 40);
    if (!rawName || !sheetNameOk(rawName)) continue;
    const cols = (Array.isArray(sh.columns) ? sh.columns : []).filter((c) => c && typeof c === "object").slice(0, SPEC_LIMITS.columns) as Obj[];
    if (cols.length < 2) continue;
    const usedH = new Set<string>();
    const rawHeaders = cols.map((c) => clean(c.header, 60));
    const columns: CustomColumn[] = cols.map((c, i) => ({ header: sanitizeHeader(rawHeaders[i] ?? "", usedH, i), type: typeOf(clean(c.type, 30), rawHeaders[i] ?? "") }));
    const srcRows = (Array.isArray(sh.sampleRows) ? sh.sampleRows : []).filter((r) => r && typeof r === "object" && !Array.isArray(r)).slice(0, SPEC_LIMITS.rows) as Obj[];
    const rows = srcRows.map((r) =>
      columns.map((col, ci) => {
        const v = r[rawHeaders[ci] ?? ""];
        if (v === null || v === undefined || v === "") return null;
        if (typeof v === "number" && Number.isFinite(v)) return v;
        const str = clean(String(v), SPEC_LIMITS.text);
        if (col.type === "number" || col.type === "currency" || col.type === "percent") {
          const n = Number(str.replace(/[$,%\s]/g, ""));
          if (str && Number.isFinite(n)) return col.type === "percent" && /%/.test(str) ? n / 100 : n;
        }
        return str;
      }),
    );
    // dropdown options from sample values and from list: validations on this sheet
    columns.forEach((col, ci) => {
      const distinct = [...new Set(rows.map((r) => r[ci]).filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 30))];
      let opts: string[] = [];
      for (const v of validations) {
        if (!v || typeof v !== "object") continue;
        const o = v as Obj;
        if (clean(o.sheet, 40) !== rawName) continue;
        const m = /^([A-Z]{1,3})\d*/i.exec(clean(o.range, 20));
        const rule = clean(o.rule, 300);
        if (!m || !/^list:/i.test(rule)) continue;
        const letterIdx = [...(m[1] ?? "").toUpperCase()].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        if (letterIdx === ci) opts = rule.slice(5).split(",").map((x) => clean(x, 30)).filter(Boolean);
      }
      if (opts.length) col.type = "list";
      if (col.type === "list" || (col.type === "text" && rows.length >= 5 && distinct.length >= 2 && distinct.length <= 5 && /status|stage|category|type|priority|owner/i.test(col.header))) {
        const all = [...new Set([...opts, ...distinct])].slice(0, 12);
        if (all.length >= 2 && all.join(",").length <= 250 && !all.some((x) => /[",]/.test(x))) {
          col.type = "list";
          col.options = all;
        } else col.type = "text";
      }
    });
    out.push({ name: sanitizeSheetName(rawName, usedSheets), purpose: clean(sh.purpose, SPEC_LIMITS.long), columns, rows });
  }
  return out;
}

export interface SpecProblem { field: string; message: string }

/** Build and validate a spec. Never substitutes a different business: the archetype is the one detected from
 *  (or chosen for) the brief, and a custom tracker without usable sheets is an error, not a café fallback. */
export function buildSpec(brief: Brief, product: Obj | null, archetype: Archetype | "auto", now = new Date()): { spec?: WorkbookSpec; problems: SpecProblem[] } {
  const problems: SpecProblem[] = [];
  const businessName = clean(brief.name, 100);
  if (businessName.length < 2) problems.push({ field: "name", message: "Add a business or product name (at least 2 characters)." });
  if (clean(brief.description, 2200).length < 20) problems.push({ field: "description", message: "Describe what the workbook should track in at least 20 characters." });
  if (problems.length) return { problems };
  const chosen = archetype === "auto" ? detectArchetype(brief).archetype : archetype;
  const notes = (Array.isArray(product?.instructions) ? (product!.instructions as unknown[]) : []).map((x) => clean(x, 240)).filter(Boolean).slice(0, SPEC_LIMITS.notes);
  const spec: WorkbookSpec = {
    version: 1,
    archetype: chosen,
    title: clean(product?.title, 100) || `${businessName} workbook`,
    businessName,
    summary: clean(product?.summary, SPEC_LIMITS.long) || clean(brief.description, SPEC_LIMITS.long),
    audience: clean(brief.audience, 300),
    goals: clean(brief.goals, 500),
    constraints: clean(brief.constraints, 500),
    notes,
    builtAt: now.toISOString(),
  };
  if (chosen === "custom") {
    const custom = customTablesFromProduct(product);
    if (!custom.length)
      problems.push({ field: "draft", message: "A custom tracker is shaped by the AI draft, and no usable data sheets were found. Click Generate first (or choose a different workbook type), then Build again." });
    spec.custom = custom;
  }
  return problems.length ? { problems } : { spec, problems };
}

export function validateSpec(spec: WorkbookSpec): SpecProblem[] {
  const p: SpecProblem[] = [];
  if (spec.version !== 1) p.push({ field: "version", message: "Unsupported specification version." });
  if (!["recipe", "jobs", "custom"].includes(spec.archetype)) p.push({ field: "archetype", message: "Unknown workbook type." });
  if (spec.businessName.length < 2) p.push({ field: "name", message: "Business name is missing." });
  if (spec.archetype === "custom") {
    const c = spec.custom ?? [];
    if (!c.length || c.length > SPEC_LIMITS.sheets) p.push({ field: "custom", message: "A custom workbook needs 1 to 4 data sheets." });
    for (const t of c) {
      if (t.columns.length < 2 || t.columns.length > SPEC_LIMITS.columns) p.push({ field: t.name, message: `Sheet "${t.name}" needs 2 to ${SPEC_LIMITS.columns} columns.` });
      if (t.rows.length > SPEC_LIMITS.rows) p.push({ field: t.name, message: `Sheet "${t.name}" has too many sample rows.` });
      if (t.name.length > 31 || /[\\/?*:[\]]/.test(t.name)) p.push({ field: t.name, message: `Sheet name "${t.name}" is not valid in Excel.` });
    }
  }
  return p;
}
