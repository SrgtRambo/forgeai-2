// Owner inbox list for one saved project: the submissions visitors left on
// the generated site. Presentational only — data and the mark-read callback
// come from the page, so this is testable without the API or the router.
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import type { InboxSubmission } from "@/lib/api";

export type InboxTypeFilter = "all" | "contact" | "booking";
export type InboxStatusFilter = "all" | "new" | "read";

export function InboxList({ submissions, onMarkRead, onAddToCalendar, calendarConnected = false, calendarAddingId = null, calendarAddedIds = [], onReply, gmailConnected = false }: {
  submissions: InboxSubmission[];
  onMarkRead: (id: string) => void;
  /** Add one booking to the owner's Google Calendar (inbox page wires
   *  this to the server route). Only shown on booking rows, and only
   *  when a calendar is connected. */
  onAddToCalendar?: (id: string) => void;
  calendarConnected?: boolean;
  /** The booking currently being added (its button is disabled). */
  calendarAddingId?: string | null;
  /** Bookings already added to the calendar (their buttons read done). */
  calendarAddedIds?: string[];
  /** Reply to one submission as the owner's Gmail (inbox page wires
   *  this to the server route). The reply box is shown only on rows
   *  with an email, and only when Gmail is connected. A row whose
   *  reply already sent (s.replied) shows "Replied" instead. */
  onReply?: (id: string, text: string) => Promise<void> | void;
  gmailConnected?: boolean;
}) {
  const [typeFilter, setTypeFilter] = useState<InboxTypeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<InboxStatusFilter>("all");
  // One reply draft per submission, plus the send in flight and its
  // error (shown beside the box it belongs to).
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replyErrorId, setReplyErrorId] = useState<string | null>(null);

  async function handleSendReply(id: string) {
    const text = (drafts[id] ?? "").trim();
    if (!text || !onReply) return;
    setSendingId(id);
    setReplyError(null);
    setReplyErrorId(null);
    try {
      await onReply(id, text);
      setDrafts((d) => {
        const next = { ...d };
        delete next[id];
        return next;
      });
    } catch (e) {
      setReplyError(e instanceof Error ? e.message : "Could not send that reply.");
      setReplyErrorId(id);
    } finally {
      setSendingId(null);
    }
  }
  const visible = useMemo(
    () =>
      submissions.filter(
        (s) =>
          (typeFilter === "all" || s.type === typeFilter) &&
          (statusFilter === "all" || s.status === statusFilter),
      ),
    [submissions, typeFilter, statusFilter],
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-3">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Type
          <select
            aria-label="Filter by type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as InboxTypeFilter)}
            className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">All types</option>
            <option value="contact">Contact</option>
            <option value="booking">Booking</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Status
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as InboxStatusFilter)}
            className="rounded-md border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">All statuses</option>
            <option value="new">New</option>
            <option value="read">Read</option>
          </select>
        </label>
      </div>

      {visible.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">No submissions match these filters.</p>
      )}

      <ul className="space-y-3">
        {visible.map((s) => {
          const body = (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{s.name}</span>
                <Badge variant="outline">{s.type === "booking" ? "Booking" : "Contact"}</Badge>
                {s.status === "new" ? (
                  <Badge className="bg-primary/15 text-primary hover:bg-primary/15">New</Badge>
                ) : (
                  <Badge variant="outline">Read</Badge>
                )}
                <span className="ml-auto text-xs text-muted-foreground">
                  {new Date(s.createdAt).toLocaleString()}
                </span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {s.email ?? "No email given"}
                {s.phone ? ` · ${s.phone}` : ""}
              </p>
              {s.bookingDate && (
                <p className="mt-1 text-sm">
                  Booking: {s.bookingDate}
                  {s.bookingTime ? ` at ${s.bookingTime}` : ""}
                </p>
              )}
              <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap">{s.message}</p>
              {s.status === "new" && (
                <p className="mt-2 text-xs text-muted-foreground">Select this message to mark it as read.</p>
              )}
            </>
          );
          // A new row is a button: selecting it marks it read. A read row is
          // plain text — there is nothing left for a click to do. The
          // "Add to calendar" action sits outside the row button (a
          // button inside a button is invalid), below the row.
          return (
            <li key={s.id}>
              {s.status === "new" ? (
                <button
                  type="button"
                  onClick={() => onMarkRead(s.id)}
                  aria-label={`Mark message from ${s.name} as read`}
                  className="block w-full rounded-lg border border-border bg-card/70 p-4 text-left shadow-sm hover:border-primary/50 active:scale-[0.97]"
                >
                  {body}
                </button>
              ) : (
                <div className="rounded-lg border border-border bg-card/70 p-4">{body}</div>
              )}
              {s.type === "booking" && calendarConnected && onAddToCalendar && (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onAddToCalendar(s.id)}
                    disabled={calendarAddingId === s.id || calendarAddedIds.includes(s.id)}
                    aria-label={`Add booking from ${s.name} to your calendar`}
                    className="rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground shadow-sm hover:border-primary/50 disabled:opacity-50 active:scale-[0.97]"
                  >
                    {calendarAddedIds.includes(s.id)
                      ? "Added to calendar"
                      : calendarAddingId === s.id
                        ? "Adding…"
                        : "Add to calendar"}
                  </button>
                </div>
              )}
              {s.replied ? (
                <p className="mt-2 text-xs text-muted-foreground" role="status">
                  Replied — sent from your Gmail.
                </p>
              ) : (
                s.email && gmailConnected && onReply && (
                  <div className="mt-2 space-y-2">
                    <label htmlFor={`reply-${s.id}`} className="sr-only">
                      Reply to {s.name}
                    </label>
                    <textarea
                      id={`reply-${s.id}`}
                      aria-label={`Reply to ${s.name}`}
                      value={drafts[s.id] ?? ""}
                      onChange={(e) => setDrafts((d) => ({ ...d, [s.id]: e.target.value }))}
                      rows={3}
                      placeholder="Write your reply…"
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
                    />
                    {replyErrorId === s.id && replyError && (
                      <p className="text-xs text-destructive" role="alert">{replyError}</p>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleSendReply(s.id)}
                        disabled={sendingId === s.id || !(drafts[s.id] ?? "").trim()}
                        aria-label={`Send reply to ${s.name}`}
                        className="rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground shadow-sm hover:border-primary/50 disabled:opacity-50 active:scale-[0.97]"
                      >
                        {sendingId === s.id ? "Sending…" : "Send reply"}
                      </button>
                    </div>
                  </div>
                )
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
