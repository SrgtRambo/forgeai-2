import { useCallback, useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  connectCalendar,
  connectGmail,
  disconnectCalendar,
  disconnectGmail,
  getCalendarConnectionState,
  getConnectStatus,
  getGmailConnectionState,
  getSlackWebhookState,
  removeSlackWebhook,
  saveSlackWebhook,
  type CalendarConnectionState,
  type ConnectStatusEntry,
  type GmailConnectionState,
} from "@/lib/api";

// Connections panel (Studio home): the owner's real connection state,
// one row per connector. Nothing here ever shows a fake connected
// state — a row is Connected only when a live check says so.
//
// GET /api/connect/status answers one row per catalog entry, so its
// ids are google-workspace, microsoft-365, slack, hubspot — never
// gmail/google_calendar. The Google row is COMBINED: connected when
// Gmail or Calendar is connected, "Partially connected" when only one
// half works, with a message naming each ("Gmail connected as …;
// Google Calendar not connected."). The Gmail and Calendar rows below
// it take their BADGE from that same status entry's per-half fields
// (R38) — one source of truth, so the rows can never contradict the
// Workspace row for the same account. The per-user checks
// (listMyConnections through Foundable) are only the fallback when
// the status service is not available yet, and they drive the
// Connect/Disconnect buttons, which manage the Studio connection
// itself. Owner-level Google OAuth starts in Foundable under Build →
// Tools → Integrations — the panel says that in the status service's
// own words instead of offering a button that cannot work from
// Studio. Slack has three honest states: not connected, webhook saved
// but not verified yet (a real post has not succeeded through it),
// and connected (verified). The webhook URL is stored server-side
// only (forge_connection_secrets) and never echoed back. "Remove
// webhook" appears only when a webhook is actually saved in Studio —
// never for a Foundable-only Slack connection, which can only be
// removed in Foundable.

type RowId = "gmail" | "google_calendar" | "google-workspace" | "slack" | "microsoft-365" | "hubspot";

interface RowDef {
  id: RowId;
  name: string;
  text: string;
}

const ROWS: RowDef[] = [
  { id: "gmail", name: "Gmail", text: "Send email as you — inbox replies and the send-email action." },
  { id: "google_calendar", name: "Google Calendar", text: "Bookings and the book-visit action use your calendar." },
  {
    id: "google-workspace",
    name: "Google Workspace",
    text: "Send mail as the owner's Gmail and create events on the owner's Google Calendar, through the Google account connected in Foundable.",
  },
  {
    id: "slack",
    name: "Slack",
    text: "Post messages to a Slack channel through an incoming webhook the owner pastes in Studio (or a Slack account connected in Foundable, when present).",
  },
  {
    id: "microsoft-365",
    name: "Microsoft 365",
    text: "OneDrive, Excel, Outlook, and Teams connections — planned. No adapter exists yet, so it cannot be connected.",
  },
  {
    id: "hubspot",
    name: "HubSpot",
    text: "CRM contacts, companies, deals, and activity sync — planned. No adapter exists yet, so it cannot be connected.",
  },
];

function statusFor(entries: ConnectStatusEntry[] | null, id: RowId): ConnectStatusEntry | null {
  if (!entries) return null;
  return entries.find((e) => e.id === id) ?? null;
}

export function ConnectionsPanel() {
  const [loading, setLoading] = useState(true);
  const [statusEntries, setStatusEntries] = useState<ConnectStatusEntry[] | null>(null);
  const [statusAvailable, setStatusAvailable] = useState(true);
  const [gmail, setGmail] = useState<GmailConnectionState>({ connected: false, account: null, connectedAt: null });
  const [calendar, setCalendar] = useState<CalendarConnectionState>({
    connected: false, account: null, connectedAt: null, watchingCalendar: false,
  });
  const [slackConfigured, setSlackConfigured] = useState(false);
  const [slackVerified, setSlackVerified] = useState(false);
  const [slackMessage, setSlackMessage] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [status, gmailState, calendarState, slackState] = await Promise.all([
      getConnectStatus(),
      getGmailConnectionState(),
      getCalendarConnectionState(),
      getSlackWebhookState(),
    ]);
    setStatusEntries(status?.connectors ?? null);
    setStatusAvailable(status !== null);
    setGmail(gmailState);
    setCalendar(calendarState);
    setSlackConfigured(slackState.configured);
    setSlackVerified(slackState.verified);
    setSlackMessage(slackState.message ?? null);
    return status?.connectors ?? null;
  }, []);

  useEffect(() => {
    refresh()
      .catch(() => setNotice("Connections could not be loaded right now. Try again shortly."))
      .finally(() => setLoading(false));
  }, [refresh]);

  async function act(key: string, fn: () => Promise<unknown>, done: string, failed: string) {
    setBusy(key);
    setNotice(null);
    try {
      const ok = await fn();
      if (ok === false) {
        setNotice(failed);
        return;
      }
      await refresh();
      if (done) setNotice(done);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : failed);
    } finally {
      setBusy(null);
    }
  }

  const googleStatus = statusFor(statusEntries, "google-workspace");
  const slackStatus = statusFor(statusEntries, "slack");
  // Gmail / Calendar badges: the status entry's per-half fields when
  // it answered (R38), the per-user checks only as the fallback. The
  // entry may not carry the fields (an older server) — then the
  // per-user check is the answer, as before.
  const gmailBadge =
    statusAvailable && googleStatus && typeof googleStatus.gmailConnected === "boolean"
      ? googleStatus.gmailConnected
      : gmail.connected;
  const calendarBadge =
    statusAvailable && googleStatus && typeof googleStatus.calendarConnected === "boolean"
      ? googleStatus.calendarConnected
      : calendar.connected;
  // Slack's state comes from the status entry when it answered
  // (connected, or saved-but-unverified in its slackState field); the
  // webhook state read is the fallback, and the local save below.
  const slackConnected = slackStatus?.connected ?? slackVerified;
  const slackNote = slackStatus?.message ?? slackMessage;
  // "Saved" for the badge is broad — a webhook saved, or Slack
  // connected some other way. "Remove webhook" is narrower: only a
  // webhook saved in Studio can be removed here. A Foundable-only
  // connection must never show a Remove button for a webhook that
  // does not exist.
  const slackWebhookSaved = slackConfigured;
  const slackSaved = slackConnected || slackWebhookSaved;

  // Removing a webhook only removes the webhook. When Slack is also
  // connected through Foundable, the refresh still shows Connected —
  // the notice says so instead of claiming a disconnect that did not
  // happen.
  async function removeSlack() {
    setBusy("disconnect-slack");
    setNotice(null);
    try {
      await removeSlackWebhook();
      const entries = await refresh();
      const still = entries?.find((e) => e.id === "slack");
      setNotice(
        still?.connected
          ? "Slack webhook removed. Slack is still connected through Foundable."
          : "Slack webhook removed.",
      );
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not remove the Slack webhook. Try again.");
    } finally {
      setBusy(null);
    }
  }

  // Status entries for connectors this panel has no row for are still
  // shown, honestly, rather than dropped.
  const knownIds = new Set(ROWS.map((r) => r.id));
  const extraEntries = (statusEntries ?? []).filter((e) => !knownIds.has(e.id as RowId));

  if (loading) {
    return (
      <div data-testid="connections-panel" className="rounded-2xl border border-border bg-card/70 p-5">
        <p className="text-sm text-muted-foreground" role="status">Loading connections…</p>
      </div>
    );
  }

  return (
    <div data-testid="connections-panel" className="rounded-2xl border border-border bg-card/70 p-5">
      <h3 className="text-base font-semibold">Connections</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Connect the apps your workflows and generated sites can act on. Nothing here is connected until it really is.
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        These checks only prove we can read your account. Sending mail and creating events need the matching write
        permission too — a Connected badge does not prove a send will work.
      </p>
      {!statusAvailable && (
        <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          The connection-status service is not available yet, so this panel shows your Gmail and Calendar connections
          directly. Microsoft 365 and HubSpot are still planned.
        </p>
      )}
      <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
        Owner-level Google connections live in Foundable under Build → Tools → Integrations. Studio can also connect
        your own Gmail and Google Calendar accounts, below. The site never sees the provider&apos;s credentials.
      </p>
      {notice && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {notice}
        </p>
      )}

      <ul className="mt-4 flex flex-col gap-4">
        {ROWS.map((row) => {
          const status = statusFor(statusEntries, row.id);

          if (row.id === "gmail" || row.id === "google_calendar") {
            // Badge: the single source (status entry, per-user fallback).
            // Button: the Studio connection this row manages — it can
            // read "Connect" under a "Connected" badge when Gmail works
            // through the owner connection in Foundable instead.
            const connected = row.id === "gmail" ? gmailBadge : calendarBadge;
            const userConnected = row.id === "gmail" ? gmail.connected : calendar.connected;
            const account = row.id === "gmail" ? gmail.account : calendar.account;
            const isGmail = row.id === "gmail";
            const checkFailed = (isGmail ? gmail.checkFailed : calendar.checkFailed) === true && !connected;
            return (
              <li key={row.id} data-testid={`connector-row-${row.id}`} className="flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{row.name}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{row.text}</p>
                    {connected && account && <p className="mt-1 text-sm text-muted-foreground">Connected as {account}</p>}
                  </div>
                  <Badge className={connected ? "bg-success/15 text-success hover:bg-success/15" : "bg-muted text-muted-foreground hover:bg-muted"}>
                    {connected ? "Connected" : checkFailed ? "Couldn't check" : "Not connected"}
                  </Badge>
                </div>
                {checkFailed && (
                  <div>
                    <p className="text-xs text-destructive" role="alert">
                      We couldn&apos;t check {row.name} just now, so its state is unknown — it may well be connected.
                    </p>
                    <Button type="button" variant="outline" size="sm" className="mt-1.5" disabled={busy !== null} onClick={() => void refresh().catch(() => setNotice("Connections could not be loaded right now. Try again shortly."))}>
                      Check again
                    </Button>
                  </div>
                )}
                {checkFailed ? null : userConnected ? (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() =>
                        act(
                          `disconnect-${row.id}`,
                          () => (isGmail ? disconnectGmail() : disconnectCalendar()),
                          `${row.name} disconnected.`,
                          `Could not disconnect ${row.name}. Try again.`,
                        )
                      }
                    >
                      {busy === `disconnect-${row.id}` ? "Disconnecting…" : "Disconnect"}
                    </Button>
                  </div>
                ) : (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() =>
                        act(
                          `connect-${row.id}`,
                          () => (isGmail ? connectGmail() : connectCalendar()),
                          "",
                          `Could not start the ${row.name} connect. Try again.`,
                        )
                      }
                    >
                      {busy === `connect-${row.id}` ? "Opening…" : "Connect"}
                    </Button>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Opens Google sign-in in a new tab, as your own account.
                    </p>
                  </div>
                )}
              </li>
            );
          }

          if (row.id === "google-workspace") {
            // Combined Google row: the status service reports Gmail +
            // Calendar together. Without it, say so — the Gmail and
            // Calendar rows above are the fallback.
            return (
              <li key={row.id} data-testid={`connector-row-${row.id}`} className="flex flex-col gap-2 border-t border-border pt-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{row.name}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{row.text}</p>
                    {status?.account && <p className="mt-1 text-sm text-muted-foreground">Connected as {status.account}</p>}
                    {status?.message ? (
                      <p className="mt-1 text-sm text-muted-foreground">{status.message}</p>
                    ) : (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Connection status is not available yet — see the Gmail and Google Calendar rows above.
                      </p>
                    )}
                  </div>
                  <Badge
                    className={
                      status?.connected
                        ? status.partial
                          ? "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15"
                          : "bg-success/15 text-success hover:bg-success/15"
                        : "bg-muted text-muted-foreground hover:bg-muted"
                    }
                  >
                    {status ? (status.connected ? (status.partial ? "Partially connected" : "Connected") : "Not connected") : "Not checked"}
                  </Badge>
                </div>
              </li>
            );
          }

          if (row.id === "slack") {
            return (
              <li key={row.id} data-testid="connector-row-slack" className="flex flex-col gap-2 border-t border-border pt-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{row.name}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{row.text}</p>
                    {slackNote && <p className="mt-1 text-sm text-muted-foreground">{slackNote}</p>}
                    {slackSaved && !slackConnected && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        The URL is never shown again. Send a test message — for example, run a workflow with a Post
                        to Slack step — to verify it.
                      </p>
                    )}
                  </div>
                  <Badge className={slackConnected ? "bg-success/15 text-success hover:bg-success/15" : "bg-muted text-muted-foreground hover:bg-muted"}>
                    {slackConnected ? "Connected" : slackSaved ? "Saved — not verified" : "Not connected"}
                  </Badge>
                </div>
                {slackWebhookSaved ? (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void removeSlack()}
                    >
                      {busy === "disconnect-slack" ? "Removing…" : "Remove webhook"}
                    </Button>
                  </div>
                ) : slackConnected ? (
                  <p className="text-sm text-muted-foreground">
                    Slack is connected through Foundable. To disconnect it, remove Slack in Foundable
                    under Build → Tools → Integrations.
                  </p>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!webhookUrl.trim()) {
                        setNotice("Paste your Slack webhook URL.");
                        return;
                      }
                      setBusy("save-slack");
                      setNotice(null);
                      saveSlackWebhook(webhookUrl.trim())
                        .then(async () => {
                          setWebhookUrl("");
                          await refresh();
                          setNotice("Slack webhook saved. The URL will not be shown again.");
                        })
                        .catch((err: Error) => setNotice(err.message))
                        .finally(() => setBusy(null));
                    }}
                    className="flex flex-col gap-2"
                  >
                    <Label htmlFor="slack-incoming-webhook-url" className="text-sm">
                      Incoming webhook URL
                    </Label>
                    <Input
                      id="slack-incoming-webhook-url"
                      type="password"
                      autoComplete="off"
                      placeholder="https://hooks.slack.com/services/…"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      disabled={busy !== null}
                    />
                    <p className="text-xs text-muted-foreground">
                      Owner only. Create it in Slack under Apps → Incoming Webhooks; it is sent to the server and never
                      displayed again.
                    </p>
                    <div>
                      <Button type="submit" variant="outline" size="sm" disabled={busy !== null}>
                        {busy === "save-slack" ? "Saving…" : "Save webhook"}
                      </Button>
                    </div>
                  </form>
                )}
              </li>
            );
          }

          // Planned connectors: honest "coming later", no fake button.
          // The status service's own message is the wording when it
          // answered ("Microsoft 365 is not available yet — planned
          // connector."); otherwise the same words, from the catalog.
          return (
            <li key={row.id} data-testid={`connector-row-${row.id}`} className="flex flex-col gap-2 border-t border-border pt-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">{row.name}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{row.text}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {status?.message ?? `${row.name} is not available yet — planned connector.`}
                  </p>
                </div>
                <Badge className="bg-muted text-muted-foreground hover:bg-muted">
                  {status?.connected ? "Connected" : "Coming later"}
                </Badge>
              </div>
            </li>
          );
        })}

        {extraEntries.map((e) => (
          <li key={e.id} data-testid={`connector-row-${e.id}`} className="flex flex-col gap-2 border-t border-border pt-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">{e.id}</p>
                {e.account && <p className="mt-0.5 text-sm text-muted-foreground">Connected as {e.account}</p>}
                {e.message && <p className="mt-1 text-sm text-muted-foreground">{e.message}</p>}
              </div>
              <Badge className={e.connected ? "bg-success/15 text-success hover:bg-success/15" : "bg-muted text-muted-foreground hover:bg-muted"}>
                {e.connected ? "Connected" : e.lifecycle === "planned" ? "Coming later" : "Not connected"}
              </Badge>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
