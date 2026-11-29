// Owner inbox list for one saved project: the submissions visitors left on
// the generated site. Presentational only — data and the mark-read callback
// come from the page, so this is testable without the API or the router.
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import type { InboxSubmission } from "@/lib/api";

export type InboxTypeFilter = "all" | "contact" | "booking";
export type InboxStatusFilter = "all" | "new" | "read";

export function InboxList({ submissions, onMarkRead }: {
  submissions: InboxSubmission[];
  onMarkRead: (id: string) => void;
}) {
  const [typeFilter, setTypeFilter] = useState<InboxTypeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<InboxStatusFilter>("all");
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
          // plain text — there is nothing left for a click to do.
          return (
            <li key={s.id}>
              {s.status === "new" ? (
                <button
                  type="button"
                  onClick={() => onMarkRead(s.id)}
                  aria-label={`Mark message from ${s.name} as read`}
                  className="block w-full rounded-lg border border-border bg-card/70 p-4 text-left hover:border-primary/50"
                >
                  {body}
                </button>
              ) : (
                <div className="rounded-lg border border-border bg-card/70 p-4">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
