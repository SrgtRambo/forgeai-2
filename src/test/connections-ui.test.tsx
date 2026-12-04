// Tests for the Studio connections panel: honest states per connector —
// connected (account + Disconnect), not connected (Connect), planned
// ("Coming later", no fake button) — plus the Slack webhook form,
// which never shows the URL again.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConnectionsPanel } from "@/components/studio/connections-panel";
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
} from "@/lib/api";

vi.mock("@/lib/api", () => ({
  getConnectStatus: vi.fn(),
  getGmailConnectionState: vi.fn(),
  getCalendarConnectionState: vi.fn(),
  connectGmail: vi.fn(),
  disconnectGmail: vi.fn(),
  connectCalendar: vi.fn(),
  disconnectCalendar: vi.fn(),
  getSlackWebhookState: vi.fn(),
  saveSlackWebhook: vi.fn(),
  removeSlackWebhook: vi.fn(),
}));

const mocked = {
  getConnectStatus: vi.mocked(getConnectStatus),
  getGmailConnectionState: vi.mocked(getGmailConnectionState),
  getCalendarConnectionState: vi.mocked(getCalendarConnectionState),
  connectGmail: vi.mocked(connectGmail),
  disconnectGmail: vi.mocked(disconnectGmail),
  connectCalendar: vi.mocked(connectCalendar),
  disconnectCalendar: vi.mocked(disconnectCalendar),
  getSlackWebhookState: vi.mocked(getSlackWebhookState),
  saveSlackWebhook: vi.mocked(saveSlackWebhook),
  removeSlackWebhook: vi.mocked(removeSlackWebhook),
};

let slackConfigured = false;

beforeEach(() => {
  vi.clearAllMocks();
  slackConfigured = false;
  mocked.getConnectStatus.mockResolvedValue(null);
  mocked.getGmailConnectionState.mockResolvedValue({ connected: false, account: null, connectedAt: null });
  mocked.getCalendarConnectionState.mockResolvedValue({
    connected: false, account: null, connectedAt: null, watchingCalendar: false,
  });
  mocked.getSlackWebhookState.mockImplementation(async () => ({ configured: slackConfigured, verified: false, available: true }));
  mocked.connectGmail.mockResolvedValue(true);
  mocked.connectCalendar.mockResolvedValue(true);
  mocked.disconnectGmail.mockResolvedValue(true);
  mocked.disconnectCalendar.mockResolvedValue(true);
  mocked.saveSlackWebhook.mockImplementation(async () => {
    slackConfigured = true;
    return { configured: true, verified: false, available: true };
  });
  mocked.removeSlackWebhook.mockImplementation(async () => {
    slackConfigured = false;
    return { configured: false, verified: false, available: true };
  });
});

describe("ConnectionsPanel", () => {
  it("shows Gmail connected with its account and a Disconnect, Calendar not connected with a Connect", async () => {
    mocked.getGmailConnectionState.mockResolvedValue({
      connected: true, account: "owner@gmail.com", connectedAt: "2026-12-03T10:00:00.000Z",
    });
    render(<ConnectionsPanel />);

    const gmailRow = await screen.findByTestId("connector-row-gmail");
    expect(within(gmailRow).getByText("Connected")).toBeInTheDocument();
    expect(within(gmailRow).getByText(/Connected as owner@gmail.com/)).toBeInTheDocument();
    expect(within(gmailRow).getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
    expect(within(gmailRow).queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();

    const calendarRow = screen.getByTestId("connector-row-google_calendar");
    expect(within(calendarRow).getByText("Not connected")).toBeInTheDocument();
    expect(within(calendarRow).getByRole("button", { name: "Connect" })).toBeInTheDocument();
  });

  it("says plainly when the status service is not available yet, and still shows the local Gmail/Calendar state", async () => {
    render(<ConnectionsPanel />);
    await screen.findByTestId("connections-panel");
    expect(await screen.findByText(/connection-status service is not available yet/)).toBeInTheDocument();
    expect(screen.getByText(/Microsoft 365 and HubSpot are still planned/)).toBeInTheDocument();
    expect(screen.queryByText(/Google Workspace are still planned/)).not.toBeInTheDocument();
    expect(screen.getByTestId("connector-row-gmail")).toBeInTheDocument();
    expect(screen.getByTestId("connector-row-google_calendar")).toBeInTheDocument();
  });

  it("uses the connect-status entries when they are available: one combined Google row, one Slack row", async () => {
    mocked.getConnectStatus.mockResolvedValue({
      connectors: [
        {
          id: "google-workspace",
          lifecycle: "available",
          connected: true,
          partial: true,
          gmailConnected: true,
          calendarConnected: false,
          account: "status@gmail.com",
          message: "Gmail connected as status@gmail.com; Google Calendar not connected.",
        },
        { id: "slack", lifecycle: "available", connected: false, message: "Slack is not connected. Paste an incoming-webhook URL in Studio, or connect Slack in Foundable." },
        { id: "microsoft-365", lifecycle: "planned", connected: false, message: "Microsoft 365 is not available yet — planned connector." },
        { id: "hubspot", lifecycle: "planned", connected: false, message: "HubSpot is not available yet — planned connector." },
      ],
    });
    render(<ConnectionsPanel />);
    const googleRow = await screen.findByTestId("connector-row-google-workspace");
    expect(within(googleRow).getByText("Partially connected")).toBeInTheDocument();
    expect(within(googleRow).queryByText("Connected")).not.toBeInTheDocument();
    expect(within(googleRow).getByText(/Gmail connected as status@gmail.com; Google Calendar not connected\./)).toBeInTheDocument();
    const slackRow = screen.getByTestId("connector-row-slack");
    expect(within(slackRow).getByText(/Paste an incoming-webhook URL in Studio/)).toBeInTheDocument();
    expect(screen.queryByText(/connection-status service is not available yet/)).not.toBeInTheDocument();
  });

  it("Gmail/Calendar badges follow the status entry, not the per-user checks, when they disagree (R38)", async () => {
    // The per-user checks say Gmail connected, Calendar not — the
    // status service's live probes say the opposite. One source of
    // truth wins: the badges follow the status entry.
    mocked.getGmailConnectionState.mockResolvedValue({
      connected: true, account: "owner@gmail.com", connectedAt: "2026-12-03T10:00:00.000Z",
    });
    mocked.getCalendarConnectionState.mockResolvedValue({
      connected: false, account: null, connectedAt: null, watchingCalendar: false,
    });
    mocked.getConnectStatus.mockResolvedValue({
      connectors: [
        {
          id: "google-workspace",
          lifecycle: "available",
          connected: true,
          partial: true,
          gmailConnected: false,
          calendarConnected: true,
          account: "owner@gmail.com",
          message: "Gmail not connected; Google Calendar connected (owner@gmail.com).",
        },
        { id: "slack", lifecycle: "available", connected: false, message: "Slack is not connected." },
        { id: "microsoft-365", lifecycle: "planned", connected: false, message: "Microsoft 365 is not available yet — planned connector." },
        { id: "hubspot", lifecycle: "planned", connected: false, message: "HubSpot is not available yet — planned connector." },
      ],
    });
    render(<ConnectionsPanel />);
    const gmailRow = await screen.findByTestId("connector-row-gmail");
    expect(within(gmailRow).getByText("Not connected")).toBeInTheDocument();
    const calendarRow = screen.getByTestId("connector-row-google_calendar");
    expect(within(calendarRow).getByText("Connected")).toBeInTheDocument();
  });

  it("shows a saved-but-unverified Slack webhook as saved, not connected", async () => {
    // The API reports a saved webhook as configured — the mock here
    // mirrors what getSlackWebhookState returns in production.
    slackConfigured = true;
    mocked.getConnectStatus.mockResolvedValue({
      connectors: [
        {
          id: "google-workspace",
          lifecycle: "available",
          connected: false,
          message: "Google is not connected. Connect it in Foundable under Build → Tools → Integrations, or in Studio.",
        },
        {
          id: "slack",
          lifecycle: "available",
          connected: false,
          message: "Slack webhook saved but not verified yet — send a test message to verify it.",
        },
        { id: "microsoft-365", lifecycle: "planned", connected: false, message: "Microsoft 365 is not available yet — planned connector." },
        { id: "hubspot", lifecycle: "planned", connected: false, message: "HubSpot is not available yet — planned connector." },
      ],
    });
    render(<ConnectionsPanel />);
    const googleRow = await screen.findByTestId("connector-row-google-workspace");
    expect(within(googleRow).getByText("Not connected")).toBeInTheDocument();
    expect(within(googleRow).getByText(/Connect it in Foundable under Build → Tools → Integrations, or in Studio\./)).toBeInTheDocument();
    const slackRow = screen.getByTestId("connector-row-slack");
    expect(within(slackRow).getByText("Saved — not verified")).toBeInTheDocument();
    expect(within(slackRow).getByText(/Slack webhook saved but not verified yet/)).toBeInTheDocument();
    expect(within(slackRow).queryByRole("button", { name: "Save webhook" })).not.toBeInTheDocument();
    expect(within(slackRow).getByRole("button", { name: "Remove webhook" })).toBeInTheDocument();
  });

  it("never offers Remove webhook when Slack is connected through Foundable only", async () => {
    mocked.getConnectStatus.mockResolvedValue({
      connectors: [
        {
          id: "google-workspace",
          lifecycle: "available",
          connected: false,
          message: "Google is not connected. Connect it in Foundable under Build → Tools → Integrations, or in Studio.",
        },
        {
          id: "slack",
          lifecycle: "available",
          connected: true,
          webhookSaved: false,
          account: "Acme · jones",
          message: "Slack connected (Acme · jones).",
        },
        { id: "microsoft-365", lifecycle: "planned", connected: false, message: "Microsoft 365 is not available yet — planned connector." },
        { id: "hubspot", lifecycle: "planned", connected: false, message: "HubSpot is not available yet — planned connector." },
      ],
    });
    render(<ConnectionsPanel />);
    const slackRow = await screen.findByTestId("connector-row-slack");
    expect(within(slackRow).getByText("Connected")).toBeInTheDocument();
    expect(within(slackRow).queryByRole("button", { name: "Remove webhook" })).not.toBeInTheDocument();
    expect(within(slackRow).queryByRole("button", { name: "Save webhook" })).not.toBeInTheDocument();
    expect(within(slackRow).getByText(/Slack is connected through Foundable/)).toBeInTheDocument();
    expect(mocked.removeSlackWebhook).not.toHaveBeenCalled();
  });

  it("shows planned connectors as Coming later with no Connect button", async () => {
    render(<ConnectionsPanel />);
    await screen.findByTestId("connections-panel");
    // Google Workspace is available, not planned: without a status
    // answer it reports "Not checked", with the Gmail/Calendar rows
    // above as the fallback.
    const googleRow = screen.getByTestId("connector-row-google-workspace");
    expect(within(googleRow).getByText("Not checked")).toBeInTheDocument();
    expect(within(googleRow).getByText(/Connection status is not available yet/)).toBeInTheDocument();
    for (const id of ["microsoft-365", "hubspot"]) {
      const row = screen.getByTestId(`connector-row-${id}`);
      expect(within(row).getByText("Coming later")).toBeInTheDocument();
      expect(within(row).queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
      expect(within(row).getByText(/is not available yet — planned connector/)).toBeInTheDocument();
    }
  });

  it("says owner-level Google connections live in Foundable Build → Tools → Integrations", async () => {
    render(<ConnectionsPanel />);
    expect(await screen.findByText(/Owner-level Google connections live in Foundable under Build → Tools → Integrations/)).toBeInTheDocument();
  });

  it("connects Gmail from the row and disconnects it again", async () => {
    mocked.getGmailConnectionState
      .mockResolvedValueOnce({ connected: false, account: null, connectedAt: null })
      .mockResolvedValue({ connected: true, account: "owner@gmail.com", connectedAt: "2026-12-03T10:00:00.000Z" });
    render(<ConnectionsPanel />);
    const gmailRow = await screen.findByTestId("connector-row-gmail");
    fireEvent.click(within(gmailRow).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(mocked.connectGmail).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(within(screen.getByTestId("connector-row-gmail")).getByText(/Connected as owner@gmail.com/)).toBeInTheDocument(),
    );
    fireEvent.click(within(screen.getByTestId("connector-row-gmail")).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(mocked.disconnectGmail).toHaveBeenCalledTimes(1));
  });

  it("saves a Slack webhook and shows it as saved without ever showing the URL", async () => {
    render(<ConnectionsPanel />);
    const slackRow = await screen.findByTestId("connector-row-slack");
    expect(within(slackRow).getByText("Not connected")).toBeInTheDocument();
    const input = within(slackRow).getByLabelText("Incoming webhook URL");
    fireEvent.change(input, { target: { value: "https://hooks.slack.com/services/T/1/abc" } });
    fireEvent.click(within(slackRow).getByRole("button", { name: "Save webhook" }));

    await waitFor(() =>
      expect(mocked.saveSlackWebhook).toHaveBeenCalledWith("https://hooks.slack.com/services/T/1/abc"),
    );
    await waitFor(() =>
      expect(within(screen.getByTestId("connector-row-slack")).getByText("Saved — not verified")).toBeInTheDocument(),
    );
    const rowAfter = screen.getByTestId("connector-row-slack");
    expect(within(rowAfter).getByText(/The URL is never shown again/)).toBeInTheDocument();
    expect(within(rowAfter).queryByText(/hooks\.slack\.com\/services/)).not.toBeInTheDocument();
    expect(within(rowAfter).getByRole("button", { name: "Remove webhook" })).toBeInTheDocument();
  });

  it("says the checks only prove read access — a Connected badge does not prove a send will work (R22)", async () => {
    render(<ConnectionsPanel />);
    await screen.findByTestId("connections-panel");
    expect(screen.getByText(/only prove we can read your account/)).toBeInTheDocument();
    expect(screen.getByText(/does not prove a send will work/)).toBeInTheDocument();
  });
});
