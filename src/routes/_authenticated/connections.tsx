import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { listAllProjects } from "@/lib/api";
import {
  IMPORT_KEY, confirmSheetExport, connectApp, disconnectApp, loadMyApps, previewSheetExport, readGoogleDoc,
  type GoogleApp, type MyApps,
} from "@/lib/google-client";

export const Route = createFileRoute("/_authenticated/connections")({
  head: () => ({
    meta: [
      { title: "Connections — Forge AI" },
      { name: "description", content: "Connect your own Google account to import a brief from a Google Doc or send enquiries to a Google Sheet, only when you ask." },
    ],
  }),
  component: ConnectionsPage,
});

const APPS: { id: GoogleApp; name: string; does: string }[] = [
  { id: "google_docs", name: "Google Docs", does: "Read-only. Lets you pick a document to import as a brief." },
  { id: "google_sheets", name: "Google Sheets", does: "Adds enquiry rows to a sheet you name, only when you confirm an export." },
  { id: "google_calendar", name: "Google Calendar", does: "Adds a booking to your calendar from the inbox." },
  { id: "gmail", name: "Gmail", does: "Sends your replies from the inbox as you." },
];

function ModeTag({ mode }: { mode: "live" | "mock" }) {
  return (
    <span className="rounded-sm border border-border px-1.5 py-0.5 text-xs font-medium text-foreground">
      {mode === "live" ? "Live: reads your Google account" : "Mock: sample data, nothing reaches Google"}
    </span>
  );
}

function ConnectionsPage() {
  const navigate = useNavigate();
  const [apps, setApps] = useState<MyApps | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function refresh() {
    try {
      const got = await loadMyApps();
      setApps(got?.apps ?? null);
      if (got?.returned === "connected") setNotice("Connected.");
      if (got?.returned === "failed") setNotice("The connection was not completed. Nothing was connected.");
    } catch { setApps(null); }
    setLoaded(true);
  }
  useEffect(() => { void refresh(); }, []);

  async function toggle(app: GoogleApp, connected: boolean) {
    setBusy(app); setNotice(null);
    try {
      const ok = connected ? await disconnectApp(app) : await connectApp(app);
      setNotice(ok ? (connected ? "Disconnected." : "Finish signing in to Google in the new tab, then return here.") : `${connected ? "Could not disconnect" : "Could not start the connection for"} that app. It may not be available on this plan yet.`);
      if (connected && ok) await refresh();
    } catch (e) { setNotice((e as Error).message); }
    setBusy(null);
  }

  // Docs import
  const [doc, setDoc] = useState("");
  const [imported, setImported] = useState<{ mode: "live" | "mock"; title: string; text: string; truncated?: boolean } | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [reviewText, setReviewText] = useState("");
  async function fetchDoc() {
    setDocError(null); setImported(null); setBusy("doc");
    try { const r = await readGoogleDoc(doc); setImported(r); setReviewText(r.text.slice(0, 500)); }
    catch (e) { setDocError((e as Error).message); }
    setBusy(null);
  }
  function insertIntoBrief() {
    sessionStorage.setItem(IMPORT_KEY, JSON.stringify({ title: imported?.title ?? "", text: reviewText }));
    void navigate({ to: "/studio" });
  }

  // Sheets export
  const { data: projects } = useQuery({ queryKey: ["projects", "all"], queryFn: listAllProjects });
  const websites = (projects ?? []).filter((p) => p.category === "website");
  const [projectId, setProjectId] = useState("");
  const [sheet, setSheet] = useState("");
  const [tab, setTab] = useState("Sheet1");
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewSheetExport>> | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  async function doPreview() {
    setExportError(null); setExportMsg(null); setPreview(null); setBusy("preview");
    try { setPreview(await previewSheetExport(projectId, sheet, tab)); } catch (e) { setExportError((e as Error).message); }
    setBusy(null);
  }
  async function doExport() {
    setExportError(null); setBusy("export");
    try {
      const r = await confirmSheetExport(projectId, sheet, tab);
      setExportMsg(r.written ? `Added ${r.count} enquiries to your sheet.${r.note ? ` ${r.note}` : ""}` : `Mock export checked ${r.count} enquiries. Nothing was sent to Google.`);
      setPreview(null);
    } catch (e) { setExportError((e as Error).message); }
    setBusy(null);
  }

  const docsOn = !!apps?.google_docs, sheetsOn = !!apps?.google_sheets;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 lg:py-12">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Personal connections</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Connections</h1>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">
        These connect your own Google account, visible only to you. Forge AI reads or writes only when you press a button below. Nothing syncs or sends by itself.
      </p>
      {notice && <p className="mt-4 border-l-2 border-primary pl-3 text-sm" role="status">{notice}</p>}

      <section aria-labelledby="accounts" className="mt-10">
        <h2 id="accounts" className="text-lg font-semibold">Your accounts</h2>
        <ul className="mt-3 divide-y divide-border border-y border-border">
          {APPS.map((a) => {
            const c = apps?.[a.id];
            const unknown = loaded && apps === null;
            return (
              <li key={a.id} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium">{a.name} <span className="ml-2 text-sm font-normal text-muted-foreground">{!loaded ? "Checking…" : unknown ? "Couldn't check" : c ? `Connected${c.account ? ` as ${c.account}` : ""}` : "Not connected"}</span></p>
                  <p className="text-sm text-muted-foreground">{a.does}</p>
                </div>
                <Button type="button" variant={c ? "outline" : "default"} size="sm" disabled={!loaded || unknown || busy === a.id} onClick={() => void toggle(a.id, !!c)} aria-label={`${c ? "Disconnect" : "Connect"} ${a.name}`}>
                  {c ? "Disconnect" : "Connect"}
                </Button>
              </li>
            );
          })}
        </ul>
        {loaded && apps === null && <p className="mt-3 text-sm text-muted-foreground">Your connections could not be read right now, so their state is unknown, not necessarily disconnected. <button type="button" className="text-primary underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { setLoaded(false); void refresh(); }}>Check again</button></p>}
      </section>

      <section aria-labelledby="import" className="mt-12 grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <h2 id="import" className="text-lg font-semibold">Import a brief from Google Docs</h2>
          <p className="mt-2 text-sm text-muted-foreground">Choose the document by pasting its link. You review the text before anything goes into a brief.</p>
          <div className="mt-4 space-y-2">
            <Label htmlFor="doc">Google Doc link</Label>
            <Input id="doc" value={doc} onChange={(e) => setDoc(e.target.value)} placeholder="https://docs.google.com/document/d/…" />
            <Button type="button" disabled={!doc.trim() || busy === "doc"} onClick={() => void fetchDoc()}>{busy === "doc" ? "Reading…" : "Read document"}</Button>
            {!docsOn && loaded && <p className="text-xs text-muted-foreground">Connect Google Docs above first.</p>}
            {docError && <p className="text-sm text-destructive" role="alert">{docError}</p>}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-card p-4" aria-live="polite">
          {imported ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium">Review: {imported.title}</h3>
                <ModeTag mode={imported.mode} />
              </div>
              <Label htmlFor="review" className="mt-3 block text-xs text-muted-foreground">Edit before inserting. A brief description holds up to 500 characters, so longer documents are cut to fit.</Label>
              <Textarea id="review" rows={9} maxLength={500} value={reviewText} onChange={(e) => setReviewText(e.target.value)} className="mt-1" />
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" disabled={!reviewText.trim()} onClick={insertIntoBrief}>Insert into a new brief</Button>
                <Button type="button" variant="outline" onClick={() => setImported(null)}>Discard</Button>
              </div>
            </>
          ) : <p className="text-sm text-muted-foreground">The imported text appears here for review.</p>}
        </div>
      </section>

      <section aria-labelledby="export" className="mt-12 grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <h2 id="export" className="text-lg font-semibold">Export enquiries to Google Sheets</h2>
          <p className="mt-2 text-sm text-muted-foreground">Sends the bookings and contact messages from one of your websites to a sheet you name. You see what will be written first.</p>
          <div className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="proj">Website</Label>
              <select id="proj" value={projectId} onChange={(e) => { setProjectId(e.target.value); setPreview(null); }} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Choose a website…</option>
                {websites.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5"><Label htmlFor="sheet">Google Sheet link</Label><Input id="sheet" value={sheet} onChange={(e) => { setSheet(e.target.value); setPreview(null); }} placeholder="https://docs.google.com/spreadsheets/d/…" /></div>
            <div className="space-y-1.5"><Label htmlFor="tab">Tab name</Label><Input id="tab" value={tab} onChange={(e) => { setTab(e.target.value); setPreview(null); }} /></div>
            <Button type="button" variant="outline" disabled={!projectId || !sheet.trim() || busy === "preview"} onClick={() => void doPreview()}>Preview export</Button>
            {!sheetsOn && loaded && <p className="text-xs text-muted-foreground">Connect Google Sheets above before exporting.</p>}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-card p-4" aria-live="polite">
          {exportError && <p className="text-sm text-destructive" role="alert">{exportError}</p>}
          {exportMsg && <p className="text-sm" role="status">{exportMsg}</p>}
          {preview ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium">{preview.count} {preview.count === 1 ? "enquiry" : "enquiries"} ready</h3>
                <ModeTag mode={preview.mode} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">Columns: {preview.columns.join(", ")}</p>
              <ul className="mt-2 space-y-1 text-sm">
                {preview.sample.map((r, i) => <li key={i} className="truncate">{r[2] || "(no name)"} · {r[1]} · {r[3] || r[4] || "no contact"}</li>)}
              </ul>
              <Button type="button" className="mt-4" disabled={preview.count === 0 || busy === "export"} onClick={() => void doExport()}>
                {preview.mode === "live" ? `Confirm: add ${preview.count} rows to my sheet` : "Run mock export (writes nothing)"}
              </Button>
              {preview.count === 0 && <p className="mt-2 text-xs text-muted-foreground">There are no enquiries to export yet.</p>}
            </>
          ) : !exportMsg && !exportError ? <p className="text-sm text-muted-foreground">The preview of what will be written appears here. Nothing is sent until you confirm.</p> : null}
        </div>
      </section>
      <p className="mt-10 text-sm text-muted-foreground">Looking for your drafts? <Link to="/projects" className="text-primary underline underline-offset-4">Open Projects</Link>.</p>
    </div>
  );
}
