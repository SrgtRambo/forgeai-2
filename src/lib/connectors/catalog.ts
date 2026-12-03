import type { ConnectorDefinition } from "./types";

/**
 * Connector catalog. An entry is `available` ONLY when a real
 * server-side adapter exists behind it (src/lib/connectors/*) — a
 * catalog entry alone never makes a connector connectable.
 *
 * Available now: Google Workspace (Gmail send + Google Calendar
 * events, via the owner's Foundable connection) and Slack (incoming
 * webhook posting, plus a Foundable Slack connection when present).
 * Microsoft 365 and HubSpot stay `planned`: no adapter, no
 * credentials, and the Studio UI must present them as coming soon,
 * never as connected.
 */
export const CONNECTOR_CATALOG: readonly ConnectorDefinition[] = [
  {
    id: "google-workspace",
    name: "Google Workspace",
    description:
      "Send mail as the owner's Gmail and create events on the owner's Google Calendar, through the Google account connected in Foundable.",
    authMethod: "oauth2",
    capabilities: ["read", "write"],
    minimumScopes: [
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.readonly",
    ],
    lifecycle: "available",
    externalCostsPossible: true,
  },
  {
    id: "microsoft-365",
    name: "Microsoft 365",
    description:
      "OneDrive, Excel, Outlook, and Teams connections — planned. No adapter exists yet, so it cannot be connected.",
    authMethod: "oauth2",
    capabilities: ["read", "write", "sync"],
    minimumScopes: [],
    lifecycle: "planned",
    externalCostsPossible: true,
  },
  {
    id: "slack",
    name: "Slack",
    description:
      "Post messages to a Slack channel through an incoming webhook the owner pastes in Studio (or a Slack account connected in Foundable, when present).",
    authMethod: "webhook_secret",
    capabilities: ["write", "webhook"],
    minimumScopes: [],
    lifecycle: "available",
    externalCostsPossible: false,
  },
  {
    id: "hubspot",
    name: "HubSpot",
    description:
      "CRM contacts, companies, deals, and activity sync — planned. No adapter exists yet, so it cannot be connected.",
    authMethod: "oauth2",
    capabilities: ["read", "write", "sync"],
    minimumScopes: [],
    lifecycle: "planned",
    externalCostsPossible: true,
  },
] as const;

export function getConnectorDefinition(id: string) {
  return CONNECTOR_CATALOG.find((connector) => connector.id === id) ?? null;
}
