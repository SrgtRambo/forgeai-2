import type { ConnectorDefinition } from "./types";

/** Planning catalog only. These entries are intentionally not presented as
 * connectable until their server-side OAuth adapters and credentials exist. */
export const CONNECTOR_CATALOG: readonly ConnectorDefinition[] = [
  {
    id: "google-workspace",
    name: "Google Workspace",
    description: "Potential Drive, Sheets, and Calendar data access for generated products.",
    authMethod: "oauth2",
    capabilities: ["read", "write", "sync"],
    minimumScopes: [],
    lifecycle: "planned",
    externalCostsPossible: true,
  },
  {
    id: "microsoft-365",
    name: "Microsoft 365",
    description: "Potential OneDrive, Excel, Outlook, and Teams connections.",
    authMethod: "oauth2",
    capabilities: ["read", "write", "sync"],
    minimumScopes: [],
    lifecycle: "planned",
    externalCostsPossible: true,
  },
  {
    id: "slack",
    name: "Slack",
    description: "Potential notifications and workflow handoffs for company teams.",
    authMethod: "oauth2",
    capabilities: ["read", "write", "webhook"],
    minimumScopes: [],
    lifecycle: "planned",
    externalCostsPossible: true,
  },
  {
    id: "hubspot",
    name: "HubSpot",
    description: "Potential CRM contacts, companies, deals, and activity sync.",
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
