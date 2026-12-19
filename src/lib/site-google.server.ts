// Per-user Google Docs brief import and Google Sheets lead export (owner-initiated only).
// Uses the kit's myConnectionFetch with the signed-in owner's session: no business-wide account, no
// background sync. Docs import is read-only. Sheets export only writes when the request carries
// confirm:true; without it, the route answers a preview of what would be written and writes nothing.
// `mode` is "live" only when Foundable's connection door is configured; otherwise "mock": nothing
// reaches Google and the answers are labelled as sample data.
import type { CalendarConnectionFetch } from "./site-availability.server";
import type { SubmissionsDb } from "./site-submissions.server";

export interface GoogleHandlerDeps {
  db: SubmissionsDb;
  authenticate?: (token: string) => Promise<string | null>;
  myConnectionFetch?: CalendarConnectionFetch;
  /** "live" when the connection door is configured, else "mock". */
  mode: "live" | "mock";
}

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

export function googleDocId(input: string): string | null {
  const text = input.trim();
  const m = /\/document\/d\/([A-Za-z0-9_-]{10,})/.exec(text);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{20,}$/.test(text) ? text : null;
}

export function googleSheetId(input: string): string | null {
  const text = input.trim();
  const m = /\/spreadsheets\/d\/([A-Za-z0-9_-]{10,})/.exec(text);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{20,}$/.test(text) ? text : null;
}

type DocElement = { textRun?: { content?: string } };
type DocBlock = { paragraph?: { elements?: DocElement[] }; table?: { tableRows?: { tableCells?: { content?: DocBlock[] }[] }[] } };

export function docText(blocks: DocBlock[] | undefined): string {
  const out: string[] = [];
  const walk = (list: DocBlock[] | undefined) => {
    for (const b of list ?? []) {
      if (b.paragraph) out.push((b.paragraph.elements ?? []).map((e) => e.textRun?.content ?? "").join("").replace(/\n$/, ""));
      else if (b.table) for (const r of b.table.tableRows ?? []) for (const c of r.tableCells ?? []) walk(c.content);
    }
  };
  walk(blocks);
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export const SHEET_HEADER = ["Received", "Type", "Name", "Email", "Phone", "Message", "Booking date", "Booking time"];
export const MAX_EXPORT_ROWS = 100;

export function createGoogleHandler(deps: GoogleHandlerDeps) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!token || !deps.authenticate) return json(401, { error: "Please sign in first." });
    let userId: string | null;
    try { userId = await deps.authenticate(token); } catch { return json(503, { error: "Sign-in could not be checked right now." }); }
    if (!userId) return json(401, { error: "Please sign in first." });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return json(400, { error: "That request could not be read." });
    const action = body.action;

    if (action === "docs-read") {
      const id = googleDocId(typeof body.doc === "string" ? body.doc : "");
      if (!id) return json(400, { error: "Paste the link of a Google Doc (docs.google.com/document/d/…)." });
      if (deps.mode === "mock") {
        return json(200, { mode: "mock", title: "Sample brief (mock)", text: "Hartley & Finch Joinery — bespoke kitchens and fitted wardrobes in Leeds.\nWe want a site that shows finished projects and lets visitors request a free measure-up visit." });
      }
      if (!deps.myConnectionFetch) return json(503, { error: "Connections are not available right now." });
      let answer;
      try { answer = await deps.myConnectionFetch(token, "google_docs", `https://docs.googleapis.com/v1/documents/${id}`); }
      catch { return json(502, { error: "Google Docs could not be reached. Try again shortly." }); }
      if (answer === null) return json(409, { error: "Connect Google Docs first." });
      if (!answer.ok) return json(502, { error: "Google would not open that document. Check the link and that your connected account can read it." });
      const doc = (await answer.json().catch(() => null)) as { title?: string; body?: { content?: DocBlock[] } } | null;
      const text = docText(doc?.body?.content);
      if (!text) return json(422, { error: "That document has no text to import." });
      return json(200, { mode: "live", title: doc?.title ?? "Google Doc", text: text.slice(0, 6000), truncated: text.length > 6000 });
    }

    if (action === "sheets-export") {
      const projectId = typeof body.projectId === "string" ? body.projectId : "";
      const sheet = googleSheetId(typeof body.sheet === "string" ? body.sheet : "");
      if (!projectId) return json(400, { error: "Choose a project." });
      if (!sheet) return json(400, { error: "Paste the link of a Google Sheet (docs.google.com/spreadsheets/d/…)." });
      const tab = (typeof body.tab === "string" && /^[\w .-]{1,60}$/.test(body.tab.trim()) ? body.tab.trim() : "Sheet1");
      const { data: project } = await deps.db.from("forge_projects").select("id, user_id").eq("id", projectId).maybeSingle();
      if (!project || (project as { user_id: string }).user_id !== userId) return json(404, { error: "That project could not be found." });
      const { data, error } = await deps.db.from("forge_site_submissions")
        .select("id, type, name, email, phone, message, booking_date, booking_time, created_at")
        .eq("project_id", projectId).order("created_at", { ascending: true }).limit(MAX_EXPORT_ROWS);
      if (error) return json(503, { error: "The inbox is unavailable right now." });
      const rows = ((data ?? []) as Record<string, unknown>[]).map((r) => [r.created_at, r.type, r.name, r.email, r.phone, r.message, r.booking_date, r.booking_time].map((v) => (v == null ? "" : String(v))));
      const last = rows.length ? rows[rows.length - 1]![0] : "";
      if (body.confirm !== true) return json(200, { mode: deps.mode, written: false, count: rows.length, columns: SHEET_HEADER, sample: rows.slice(0, 3) });
      if (!rows.length) return json(422, { error: "There are no enquiries to export yet." });
      if (deps.mode === "mock") return json(200, { mode: "mock", written: false, count: rows.length, note: "Mock mode: nothing was sent to Google." });
      if (!deps.myConnectionFetch) return json(503, { error: "Connections are not available right now." });
      let answer;
      try {
        answer = await deps.myConnectionFetch(token, "google_sheets",
          `https://sheets.googleapis.com/v4/spreadsheets/${sheet}/values/${encodeURIComponent(tab)}!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
          { method: "POST", body: { values: [SHEET_HEADER, ...rows] },
            actionKey: `sheet-export:${projectId}:${sheet}:${rows.length}:${last}` });
      } catch { return json(502, { error: "Google Sheets could not be reached. Nothing was confirmed; try again." }); }
      if (answer === null) return json(409, { error: "Connect Google Sheets first." });
      if (answer.repeated === "done") return json(200, { mode: "live", written: true, count: rows.length, note: "This exact export was already sent." });
      if (!answer.ok) return json(502, { error: "Google would not add the rows. Check the link, the tab name and that your account can edit the sheet." });
      return json(200, { mode: "live", written: true, count: rows.length });
    }
    return json(400, { error: "Unknown action." });
  };
}
