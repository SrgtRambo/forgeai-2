import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { InboxList } from "@/components/studio/inbox";
import { addBookingToCalendar, getCalendarConnectionState, getGmailConnectionState, getProject, getProjectDeployState, getProjectNotifyState, getProjectPaymentsState, listInbox, markSubmissionRead, replyToSubmission, type InboxSubmission } from "@/lib/api";

export const Route = createFileRoute("/_authenticated/inbox/$projectId")({
  head: () => ({
    meta: [
      { title: "Inbox — Forge AI" },
      { name: "description", content: "Messages and booking requests visitors left on your generated site." },
    ],
  }),
  component: InboxRoute,
});

function InboxRoute() {
  const { projectId } = Route.useParams();
  return <InboxPage projectId={projectId} />;
}

// Kept separate from the route wrapper so tests can render the page with a
// plain projectId, without a router.
export function InboxPage({ projectId }: { projectId: string }) {
  const [projectName, setProjectName] = useState<string | null>(null);
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [notifyEmail, setNotifyEmail] = useState<string | null>(null);
  const [notifyLoaded, setNotifyLoaded] = useState(false);
  const [paymentsConfigured, setPaymentsConfigured] = useState<boolean | null>(null);
  const [calendarConnected, setCalendarConnected] = useState<boolean | null>(null);
  const [calendarAddingId, setCalendarAddingId] = useState<string | null>(null);
  const [calendarAddedIds, setCalendarAddedIds] = useState<string[]>([]);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [gmailConnected, setGmailConnected] = useState<boolean | null>(null);
  const [submissions, setSubmissions] = useState<InboxSubmission[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [markError, setMarkError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // getProject goes through the browser client (RLS): a project that
        // is not yours comes back null, which is the friendly not-owner
        // error below — never a crash, and never another owner's name.
        // The calendar and Gmail checks ride along but never block
        // the inbox: a failed check reads as not connected (see api.ts).
        const [project, inbox, deployState, notifyState, paymentsState, calendarState, gmailState] = await Promise.all([getProject(projectId), listInbox(projectId), getProjectDeployState(projectId), getProjectNotifyState(projectId), getProjectPaymentsState(projectId), getCalendarConnectionState(), getGmailConnectionState()]);
        if (cancelled) return;
        if (!project) {
          setError("This project could not be found, or it belongs to someone else.");
          return;
        }
        setProjectName(project.name);
        setLiveUrl(deployState.liveUrl);
        setNotifyEmail(notifyState.notifyEmail);
        setNotifyLoaded(true);
        setPaymentsConfigured(paymentsState.paymentsConfigured);
        setCalendarConnected(calendarState.connected);
        setGmailConnected(gmailState.connected);
        setSubmissions(inbox);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Could not load the inbox.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  async function handleMarkRead(id: string) {
    setMarkError(null);
    try {
      await markSubmissionRead(id, "read");
      setSubmissions((list) => list?.map((s) => (s.id === id ? { ...s, status: "read" } : s)) ?? null);
    } catch {
      setMarkError("Could not mark that message as read. Try again.");
    }
  }

  async function handleAddToCalendar(id: string) {
    setCalendarError(null);
    setCalendarAddingId(id);
    try {
      await addBookingToCalendar(id);
      // The server marks the submission read on success; mirror that
      // here, and remember the booking as added so its button reads done.
      setSubmissions((list) => list?.map((s) => (s.id === id ? { ...s, status: "read" } : s)) ?? null);
      setCalendarAddedIds((list) => (list.includes(id) ? list : [...list, id]));
    } catch (e) {
      setCalendarError(e instanceof Error ? e.message : "Could not add that booking to your calendar.");
    } finally {
      setCalendarAddingId(null);
    }
  }

  // Reply to one submission as the owner's Gmail. The server marks
  // the submission read and records the Gmail message id on success;
  // mirror both here so the row shows "Replied". A failure is thrown
  // back to the reply box, which shows it beside the box.
  async function handleReply(id: string, text: string) {
    await replyToSubmission(id, text);
    setSubmissions((list) => list?.map((s) => (s.id === id ? { ...s, status: "read", replied: true } : s)) ?? null);
  }

  return (
    <div className="mx-auto max-w-3xl p-6 text-foreground">
      <h1 className="text-2xl font-bold">{projectName ? `${projectName} inbox` : "Inbox"}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Messages and booking requests visitors left on this site.
      </p>
      {liveUrl && (
        <p className="mt-2 text-sm">
          Live site:{" "}
          <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4">{liveUrl}</a>
        </p>
      )}
      {notifyLoaded && (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {notifyEmail
            ? `Email notifications on — new submissions are emailed to ${notifyEmail}.`
            : "Email notifications off — add a notification email in the website builder to get emailed about new submissions."}
        </p>
      )}
      {paymentsConfigured !== null && (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {paymentsConfigured
            ? "Stripe payments on (test mode) — visitors can pay through Checkout on this site."
            : "Stripe payments not configured — add a Stripe test key in the website builder to take payments."}
        </p>
      )}
      {calendarConnected === false && (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          Google Calendar not connected — connect it in the website builder to add bookings to your calendar.
        </p>
      )}
      {gmailConnected === false && (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          Gmail not connected — connect it in the website builder to reply to messages from the inbox.
        </p>
      )}

      {!submissions && !error && (
        <p className="mt-8 text-sm text-muted-foreground" role="status">Loading inbox…</p>
      )}

      {error && (
        <div className="mt-8 rounded-xl border border-destructive/40 bg-destructive/10 p-4" role="alert">
          <p className="text-sm">{error}</p>
          <Button variant="outline" size="sm" className="mt-3" asChild>
            <Link to="/projects">Back to projects</Link>
          </Button>
        </div>
      )}

      {submissions && submissions.length === 0 && (
        <div className="mt-8 rounded-xl border border-border bg-card/70 p-6">
          <p className="font-medium">No submissions yet</p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Submissions appear here once this site is downloaded or deployed with its key attached.
            Forms on an unsaved draft — or on a site exported before its key was attached — only
            save on the visitor&apos;s own device, so nothing reaches this inbox.
          </p>
          <Button variant="outline" size="sm" className="mt-4" asChild>
            <Link to="/projects">Back to projects</Link>
          </Button>
        </div>
      )}

      {markError && (
        <p className="mt-4 text-sm text-destructive" role="alert">{markError}</p>
      )}

      {calendarError && (
        <p className="mt-4 text-sm text-destructive" role="alert">{calendarError}</p>
      )}

      {submissions && submissions.length > 0 && (
        <div className="mt-6">
          <InboxList
            submissions={submissions}
            onMarkRead={(id) => void handleMarkRead(id)}
            onAddToCalendar={(id) => void handleAddToCalendar(id)}
            calendarConnected={calendarConnected === true}
            calendarAddingId={calendarAddingId}
            calendarAddedIds={calendarAddedIds}
            onReply={(id, text) => handleReply(id, text)}
            gmailConnected={gmailConnected === true}
          />
        </div>
      )}
    </div>
  );
}
