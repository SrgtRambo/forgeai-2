import { generateText } from "ai";
import { aiVisitorMessage, fast } from "./ai.server";
import { LIMITS } from "./forge-generate.server";
import type { serverBackend } from "./backend.server";

const KINDS = ["software", "spreadsheet", "social", "dashboards"] as const;
type Kind = (typeof KINDS)[number];

const RULES: Record<Kind, string> = {
  software: `Design a genuinely useful small-business application. Return JSON with title, summary, primaryUser, entities (2-4 objects with name and fields array; each field has name,type,required), workflows (3-6 objects with name and steps array), screens (3-5 screens with name,purpose,components array), sampleRecords (2-4 safe fictional records), and acceptanceCriteria (5-8 testable items). Keep scope realistic. Do not claim integrations, authentication, permissions, cloud persistence, or security controls unless explicitly specified as requirements to be built; label them as implementation requirements, not existing features.`,
  spreadsheet: `Design an Excel workbook. Return JSON with title, summary, sheets (3-5 sheets; include a Read Me/Instructions sheet, a Dashboard sheet, and data/calculation sheets; each has name, purpose, columns array of {header,type}, sampleRows array of objects, and formulas array of {cell,formula,explanation}), validations (array of {sheet,range,rule}; use rule format list:Option A,Option B for dropdowns), dashboardMetrics (3-6 items with label,formula,meaning), and instructions (5-8 steps). Each data sheet gives exactly 2 complete, realistic sampleRows with a value for every non-formula column; when sheets refer to each other use the same ID values in both (e.g. M-001). Write calculated-column formulas on row 2 using only that row's cells on the same sheet (e.g. {cell:"F2",formula:"=C2*E2"}), with headers in row 1 in column order. Include at least 3 working formulas across the workbook. Use valid Excel formulas, explain assumptions, never invent real financial facts.`,
  social: `Create a practical social media starter kit. Return JSON with title, summary, audience, positioning, voice (tone, do, avoid), contentPillars (3-5 items each name, purpose, example), profileCopy (instagram, facebook, linkedin each bio and CTA), posts (8 platform-specific items each platform, format, objective, hook, caption, visualBrief, CTA, hashtags array), and calendar (14 entries each day, platform, pillar, format). Do not invent customer testimonials, performance data, trending claims, or factual business claims.`,
  dashboards: `Design a complete work-management workspace for a real team. Return JSON with title, summary, audience, workspaces (1-3 each name and purpose), projectTypes (2-4 each name, lifecycleStages array, requiredFields array), taskFields (at least 8 each name, type, purpose, required boolean), statuses (5-8 with name, meaning, allowedNext array), roles (3-5 each name and permissions array), views (at least 4 each name, purpose, filters array, visibleFields array), workflows (at least 3 each trigger, conditions array, actions array, humanApproval boolean), reports (4-6 each name, metric, calculation, cadence), dataModel (3-5 datasets each name and fields array), and sampleData (at least 8 safe fictional task/project records, each with title, owner, dueDate, priority, status, and project). Include a clear task lifecycle, ownership, due dates, priority, blockers, and handoffs. Do not claim live collaboration, authentication, or integrations exist until actually connected.`,
};

function cleanText(value: unknown, max = 12000): string {
  return typeof value === "string" ? value.replaceAll("\u0000", "").trim().slice(0, max) : "";
}

export function validProduct(kind: Kind, product: Record<string, unknown>): boolean {
  const list = (key: string) => (Array.isArray(product[key]) ? (product[key] as unknown[]) : []);
  const objects = (key: string) =>
    list(key).filter((x) => !!x && typeof x === "object" && !Array.isArray(x));
  if (kind === "software")
    return (
      objects("entities").length >= 2 &&
      objects("screens").length >= 3 &&
      objects("workflows").length >= 3 &&
      list("acceptanceCriteria").length >= 4
    );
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
    const result = await generateText({ model: fast(userId), prompt, maxOutputTokens: 4500 });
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
