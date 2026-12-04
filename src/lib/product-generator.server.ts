import { generateText } from "ai";
import { aiVisitorMessage, fast } from "./ai.server";
import { LIMITS } from "./forge-generate.server";
import type { serverBackend } from "./backend.server";

const KINDS = ["software", "spreadsheet", "social", "dashboards"] as const;
type Kind = (typeof KINDS)[number];

const RULES: Record<Kind, string> = {
  software: `Design a genuinely useful small-business application that can actually run as a working app — not a concept. Return JSON with:
- title, summary, primaryUser.
- entities (2-4): each {name, labelField, fields}. labelField names the text field shown as the record's label. Each field: {name, type, required, options?, entity?}. type is one of: text, number, currency, date, email, phone, select, yesno, textarea, relation. Give each entity 3-6 fields. select fields MUST include options (2-8 values). relation fields MUST include entity (the name of another entity in this spec) and link to one record of that entity. Any entity that moves through stages MUST have a select status field (e.g. Status with options Quoted, Scheduled, In progress, Done).
- relationships: one {from, field, to, kind} entry per relation field, kind "belongsTo".
- workflows (2-3): each {name, description, entity, statusField, stages, actions?, steps?}. entity is an existing entity; statusField is a select field on that entity; stages is an ordered list of {name, allowedNext: [stage names]} that covers EVERY option of the status field — allowedNext lists only stage names from the same workflow. actions are real buttons in the app: {label, type: "moveAll", entity, statusField, from, to} moves every record from one stage to another, or {label, type: "create", entity, preset: {field: value}} opens the add form for that entity pre-filled. steps (optional) are short guidance text shown on the workflow screen.
- screens (3-5): each {name, purpose, components: [at least 1]}. The first screen MUST be "Overview" (live counts and totals). Then one screen per entity, named after the entity in plural (e.g. "Jobs" for the Job entity). Then one screen per workflow, named exactly after the workflow. components name the live pieces in that view (e.g. "Search", "Filters", "Sortable table", "Add/edit form", "Pipeline board", "Metric cards").
- dashboardMetrics (2-4): each {label, entity, aggregation, field?, filter?, format?}. aggregation is count, sum, or average. sum and average need field (a number or currency field on that entity). filter is {field, value} to count only matching records. format is number or currency. If the label names a subset — a status value like Quoted or Open, or a kind of record — the metric MUST carry a filter matching that subset (e.g. label "Quoted value" needs filter {field: "Status", value: "Quoted"}); otherwise the label must state the full scope without using a status word (e.g. "Total price across all jobs").
- sampleRecords: an object keyed by entity name, at least 2 realistic fictional records per entity. Record keys must match the entity's field names exactly. For relation fields, use the label (name/title) of a record from the linked entity.
- acceptanceCriteria (5-8 testable items, e.g. "Add a job and see it in the list", "Move a job from Quoted to Scheduled").
Keep scope realistic. Do not claim integrations, authentication, permissions, cloud persistence, or security controls unless explicitly specified as requirements to be built; label them as implementation requirements, not existing features.`,
  spreadsheet: `Design an Excel workbook. Return JSON with title, summary, sheets (3-5 sheets; include a Read Me/Instructions sheet, a Dashboard sheet, and data/calculation sheets; each has name, purpose, columns array of {header,type}, sampleRows array of objects, and formulas array of {cell,formula,explanation}), validations (array of {sheet,range,rule}; use rule format list:Option A,Option B for dropdowns), dashboardMetrics (3-6 items with label,formula,meaning), and instructions (5-8 steps). Each data sheet gives exactly 2 complete, realistic sampleRows with a value for every non-formula column; when sheets refer to each other use the same ID values in both (e.g. M-001). Write calculated-column formulas on row 2 using only that row's cells on the same sheet (e.g. {cell:"F2",formula:"=C2*E2"}), with headers in row 1 in column order. Include at least 3 working formulas across the workbook. Use valid Excel formulas, explain assumptions, never invent real financial facts.`,
  social: `Create a practical social media starter kit. Return JSON with title, summary, audience, positioning, voice (tone, do, avoid), contentPillars (3-5 items each name, purpose, example), profileCopy (instagram, facebook, linkedin each bio and CTA), posts (8 platform-specific items each platform, format, objective, hook, caption, visualBrief, CTA, hashtags array), and calendar (14 entries each day, platform, pillar, format). Do not invent customer testimonials, performance data, trending claims, or factual business claims.`,
  dashboards: `Design a complete work-management workspace for a real team. Return JSON with title, summary, audience, workspaces (1-3 each name and purpose), projectTypes (2-4 each name, lifecycleStages array, requiredFields array), taskFields (at least 8 each name, type, purpose, required boolean), statuses (5-8 with name, meaning, allowedNext array), roles (3-5 each name and permissions array), views (at least 4 each name, purpose, filters array, visibleFields array), workflows (at least 3 each trigger, conditions array, actions array, humanApproval boolean), reports (4-6 each name, metric, calculation, cadence), dataModel (3-5 datasets each name and fields array), and sampleData (at least 8 safe fictional task/project records, each with title, owner, dueDate, priority, status, and project). Include a clear task lifecycle, ownership, due dates, priority, blockers, and handoffs. Do not claim live collaboration, authentication, or integrations exist until actually connected.`,
};

function cleanText(value: unknown, max = 12000): string {
  return typeof value === "string" ? value.replaceAll("\u0000", "").trim().slice(0, max) : "";
}

const asList = (obj: Record<string, unknown>, key: string): unknown[] =>
  Array.isArray(obj[key]) ? (obj[key] as unknown[]) : [];
const asObjects = (obj: Record<string, unknown>, key: string): Record<string, unknown>[] =>
  asList(obj, key).filter((x) => !!x && typeof x === "object" && !Array.isArray(x)) as Record<
    string,
    unknown
  >[];
const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

// Field types the generated app can actually render and edit. A spec that
// leaves a field typeless, a select without options, or a relation pointing
// nowhere cannot become a working app, so it is rejected here — before it
// reaches the Studio — rather than shipping a broken prototype.
const FIELD_TYPES = new Set([
  "text",
  "number",
  "currency",
  "date",
  "email",
  "phone",
  "select",
  "yesno",
  "textarea",
  "relation",
]);

function validSoftware(product: Record<string, unknown>): boolean {
  const entities = asObjects(product, "entities");
  if (entities.length < 2) return false;
  const names = new Set<string>();
  const fieldsByEntity = new Map<string, Record<string, unknown>[]>();
  const labelByEntity = new Map<string, string>();
  for (const e of entities) {
    if (!nonEmpty(e.name) || names.has(e.name)) return false;
    names.add(e.name);
    const fields = asObjects(e, "fields");
    if (fields.length < 2) return false;
    for (const f of fields) {
      if (!nonEmpty(f.name)) return false;
      if (typeof f.type !== "string" || !FIELD_TYPES.has(f.type)) return false;
      if (f.type === "select") {
        if (asList(f, "options").filter((o) => nonEmpty(o)).length < 2) return false;
      }
      if (f.type === "relation" && !nonEmpty(f.entity)) return false;
    }
    if (!nonEmpty(e.labelField) || !fields.some((f) => f.name === e.labelField)) return false;
    fieldsByEntity.set(e.name, fields);
    labelByEntity.set(e.name, e.labelField);
  }
  for (const fields of fieldsByEntity.values())
    for (const f of fields) if (f.type === "relation" && !names.has(String(f.entity))) return false;

  const screens = asObjects(product, "screens");
  if (screens.length < 3) return false;
  if (
    !screens.some(
      (sc) => typeof sc.name === "string" && sc.name.trim().toLowerCase() === "overview",
    )
  )
    return false;
  for (const sc of screens) {
    if (!nonEmpty(sc.name) || !nonEmpty(sc.purpose)) return false;
    if (asList(sc, "components").filter((c) => nonEmpty(c)).length < 1) return false;
  }

  const workflows = asObjects(product, "workflows");
  if (workflows.length < 2) return false;
  for (const w of workflows) {
    if (!nonEmpty(w.name)) return false;
    if (typeof w.entity !== "string" || !names.has(w.entity)) return false;
    const fields = fieldsByEntity.get(w.entity) ?? [];
    if (typeof w.statusField !== "string") return false;
    const status = fields.find((f) => f.name === w.statusField && f.type === "select");
    if (!status) return false;
    const options = asList(status, "options").filter((o) => typeof o === "string");
    const stages = asObjects(w, "stages");
    if (stages.length < 2) return false;
    const stageNames = stages.map((st) => (typeof st.name === "string" ? st.name : ""));
    if (stageNames.some((n) => !n.trim())) return false;
    // Every status option must be a stage, and every transition must name a stage.
    if (!options.every((o) => stageNames.includes(String(o)))) return false;
    for (const st of stages)
      if (!asList(st, "allowedNext").every((n) => typeof n === "string" && stageNames.includes(n)))
        return false;
    for (const a of asObjects(w, "actions")) {
      if (!nonEmpty(a.label)) return false;
      if (a.type === "moveAll") {
        if (typeof a.entity !== "string" || !names.has(a.entity)) return false;
        const af = fieldsByEntity.get(a.entity) ?? [];
        const st = af.find((f) => f.name === a.statusField && f.type === "select");
        if (!st) return false;
        const opts = asList(st, "options").filter((o) => typeof o === "string");
        if (typeof a.from !== "string" || !opts.includes(a.from)) return false;
        if (typeof a.to !== "string" || !opts.includes(a.to)) return false;
      } else if (a.type === "create") {
        if (typeof a.entity !== "string" || !names.has(a.entity)) return false;
        if (a.preset !== undefined) {
          if (!isObj(a.preset)) return false;
          const ef = fieldsByEntity.get(a.entity) ?? [];
          if (!Object.keys(a.preset).every((k) => ef.some((f) => f.name === k))) return false;
        }
      } else return false;
    }
  }

  const metrics = asObjects(product, "dashboardMetrics");
  if (metrics.length < 2) return false;
  for (const m of metrics) {
    if (!nonEmpty(m.label)) return false;
    if (typeof m.entity !== "string" || !names.has(m.entity)) return false;
    if (!["count", "sum", "average"].includes(String(m.aggregation))) return false;
    const fields = fieldsByEntity.get(m.entity) ?? [];
    if (m.aggregation !== "count") {
      if (typeof m.field !== "string") return false;
      const f = fields.find((x) => x.name === m.field);
      if (!f || (f.type !== "number" && f.type !== "currency")) return false;
    }
    if (m.filter !== undefined) {
      if (!isObj(m.filter)) return false;
      const filter = m.filter;
      if (typeof filter.field !== "string" || !fields.some((f) => f.name === filter.field))
        return false;
    }
    // A label that names a subset must carry a filter for that subset —
    // "Quoted value" summing every job is a lie by omission (R32).
    const labelWords = String(m.label).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    for (const f of fields) {
      if (f.type !== "select" || !Array.isArray(f.options)) continue;
      for (const opt of f.options) {
        const optWords = String(opt).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        if (!optWords.length || !optWords.every((w) => labelWords.includes(w))) continue;
        if (!(m.filter && m.filter.field === f.name && String(m.filter.value) === String(opt))) return false;
      }
    }
  }

  // Sample records arrive keyed by entity name, at least two per entity,
  // each carrying the entity's label field so the app can seed real rows.
  const samples = product.sampleRecords;
  if (!isObj(samples)) return false;
  for (const name of names) {
    const rows = asList(samples, name);
    if (rows.length < 2) return false;
    const labelField = labelByEntity.get(name) as string;
    for (const r of rows) {
      if (!isObj(r)) return false;
      if (typeof r[labelField] !== "string" && typeof r[labelField] !== "number") return false;
    }
  }

  if (asList(product, "acceptanceCriteria").filter((c) => nonEmpty(c)).length < 4) return false;
  return true;
}

export function validProduct(kind: Kind, product: Record<string, unknown>): boolean {
  const list = (key: string) => (Array.isArray(product[key]) ? (product[key] as unknown[]) : []);
  const objects = (key: string) =>
    list(key).filter((x) => !!x && typeof x === "object" && !Array.isArray(x));
  if (kind === "software") return validSoftware(product);
  if (kind === "spreadsheet") {
    const sheets = objects("sheets");
    const formulaCount = sheets.reduce(
      (total: number, sheet) =>
        total +
        (Array.isArray((sheet as Record<string, unknown>).formulas)
          ? ((sheet as Record<string, unknown>).formulas as unknown[]).length
          : 0),
      0,
    );
    return (
      sheets.length >= 3 &&
      objects("dashboardMetrics").length >= 3 &&
      list("instructions").length >= 4 &&
      formulaCount >= 3 &&
      sheets.every(
        (sheet) =>
          Array.isArray((sheet as Record<string, unknown>).columns) &&
          ((sheet as Record<string, unknown>).columns as unknown[]).length >= 2,
      )
    );
  }
  // The prompt asks the model for `calendar`; accept that key (or the older
  // `contentCalendar` name) so a valid social kit is never rejected on a key
  // mismatch. This was a real bug in the source draft: it validated a key the
  // prompt never asked for, so every social generation would have failed.
  if (kind === "social")
    return (
      objects("posts").length >= 8 &&
      (objects("calendar").length >= 12 || objects("contentCalendar").length >= 12) &&
      !!product.voice &&
      !!product.profileCopy
    );
  return (
    objects("projectTypes").length >= 2 &&
    objects("taskFields").length >= 8 &&
    objects("statuses").length >= 5 &&
    objects("roles").length >= 3 &&
    objects("views").length >= 4 &&
    objects("workflows").length >= 3 &&
    objects("reports").length >= 4 &&
    objects("dataModel").length >= 3 &&
    objects("sampleData").length >= 8
  );
}

export async function respond(request: Request): Promise<Response> {
  if (request.method !== "POST") return Response.json({ error: "Use POST." }, { status: 405 });
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token)
    return Response.json({ error: "Please sign in to generate a product." }, { status: 401 });
  let userId: string | null = null;
  let db: ReturnType<typeof serverBackend> | null = null;
  try {
    const { serverBackend } = await import("./backend.server");
    db = serverBackend();
    const { data, error } = await db.auth.getUser(token);
    if (error && !data.user)
      return Response.json({ error: "Your sign-in could not be verified." }, { status: 401 });
    userId = data.user?.id ?? null;
  } catch {
    return Response.json(
      { error: "Sign-in verification is temporarily unavailable." },
      { status: 503 },
    );
  }
  if (!userId) return Response.json({ error: "Please sign in again." }, { status: 401 });
  let body: Record<string, unknown>;
  try {
    const rawBody = await request.text();
    if (rawBody.length > 8000)
      return Response.json(
        { error: "That product brief is too long. Shorten it and try again." },
        { status: 413 },
      );
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return Response.json({ error: "The request was not valid JSON." }, { status: 400 });
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: "The request was not valid JSON." }, { status: 400 });
  }
  const kind = body.kind;
  if (!KINDS.includes(kind as Kind))
    return Response.json({ error: "Choose a supported product type." }, { status: 400 });
  const name = cleanText(body.name, 100);
  const description = cleanText(body.description, 2200);
  const audience = cleanText(body.audience, 500);
  const goals = cleanText(body.goals, 800);
  const constraints = cleanText(body.constraints, 800);
  if (name.length < 2 || description.length < 20)
    return Response.json(
      { error: "Add a product name and at least 20 characters describing what it should do." },
      { status: 400 },
    );
  if (!db)
    return Response.json(
      { error: "Generation is unavailable right now. Try again shortly." },
      { status: 503 },
    );
  try {
    const { data: claim, error: claimError } = await db.rpc("forge_claim_generation", {
      p_user: userId,
      p_user_limit: LIMITS.perUser,
      p_user_window_minutes: LIMITS.perUserWindowMinutes,
      p_daily_cap: LIMITS.dailyCap,
    });
    if (claimError)
      return Response.json(
        { error: "Generation is unavailable right now. Try again shortly." },
        { status: 503 },
      );
    if (claim === "user_limit")
      return Response.json(
        {
          error: `You have reached the limit of ${LIMITS.perUser} generations per hour. Please try again later.`,
        },
        { status: 429 },
      );
    if (claim === "daily_cap")
      return Response.json(
        { error: "The studio has reached today's generation limit. Please try again tomorrow." },
        { status: 429 },
      );
  } catch {
    return Response.json(
      { error: "Generation is unavailable right now. Try again shortly." },
      { status: 503 },
    );
  }

  const kindLabel = (
    {
      software: "Custom Business Software",
      spreadsheet: "Excel Workbook",
      social: "Social Media Starter Kit",
      dashboards: "Work Management System",
    } as const
  )[kind as Kind];
  const prompt = `Create a high-quality ${kindLabel} for this business.\nBusiness/product name: ${name}\nBusiness description: ${description}\nIntended users: ${audience || "Not specified; infer cautiously from the description"}\nGoals: ${goals || "Make the core workflow clear and useful"}\nConstraints: ${constraints || "Keep the solution practical and easy to maintain"}\n\n${RULES[kind as Kind]}\n\nReturn ONLY one valid JSON object. Use specific, concise content grounded in the brief. If information is missing, mark assumptions clearly rather than inventing facts. Avoid placeholder filler.`;
  try {
    const result = await generateText({
      model: fast(userId),
      prompt,
      // The software spec carries full field types, workflows, screens,
      // metrics and per-entity samples, so it gets more output room.
      maxOutputTokens: kind === "software" ? 6000 : 4500,
    });
    const raw = result.text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.title !== "string" ||
      typeof parsed.summary !== "string" ||
      !validProduct(kind as Kind, parsed)
    ) {
      return Response.json(
        {
          error:
            "The first draft did not meet this product's quality checks. Try again with a more specific brief or simpler requirements.",
        },
        { status: 502 },
      );
    }
    return Response.json(
      { kind, product: parsed, model: "Forge AI" },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json({ error: aiVisitorMessage(error) }, { status: 502 });
  }
}
