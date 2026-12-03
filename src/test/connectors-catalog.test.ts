import { describe, expect, it } from "vitest";
import { CONNECTOR_CATALOG, getConnectorDefinition } from "../lib/connectors/catalog";

// The connector catalog is the source of truth for what Studio may
// present as connectable. Google Workspace and Slack are `available`
// ONLY because real server adapters exist behind them
// (src/lib/connectors/*); Microsoft 365 and HubSpot stay `planned`
// with no adapter, and the UI must never present them as connected.
// If a new real integration ever ships, this test is the tripwire
// that forces the copy and the architecture to change with it.

describe("connector catalog", () => {
  it("lists exactly the four providers", () => {
    expect(CONNECTOR_CATALOG.map((c) => c.id).sort()).toEqual([
      "google-workspace",
      "hubspot",
      "microsoft-365",
      "slack",
    ]);
  });

  it("marks Google and Slack available, Microsoft 365 and HubSpot planned", () => {
    expect(getConnectorDefinition("google-workspace")?.lifecycle).toBe("available");
    expect(getConnectorDefinition("slack")?.lifecycle).toBe("available");
    expect(getConnectorDefinition("microsoft-365")?.lifecycle).toBe("planned");
    expect(getConnectorDefinition("hubspot")?.lifecycle).toBe("planned");
  });

  it("gives Google real minimum scopes and Slack a webhook auth method", () => {
    const google = getConnectorDefinition("google-workspace");
    expect(google?.authMethod).toBe("oauth2");
    expect(google?.minimumScopes).toContain("https://www.googleapis.com/auth/gmail.send");
    expect(google?.minimumScopes).toContain("https://www.googleapis.com/auth/calendar.events");
    const slack = getConnectorDefinition("slack");
    expect(slack?.authMethod).toBe("webhook_secret");
    expect(slack?.capabilities).toContain("webhook");
  });

  it("keeps planned entries scope-less so nothing claims access it lacks", () => {
    for (const id of ["microsoft-365", "hubspot"]) {
      const entry = getConnectorDefinition(id);
      expect(entry?.lifecycle).toBe("planned");
      expect(entry?.minimumScopes).toEqual([]);
    }
  });

  it("flags possible external costs per entry", () => {
    for (const connector of CONNECTOR_CATALOG) {
      expect(typeof connector.externalCostsPossible).toBe("boolean");
      expect(connector.name.length).toBeGreaterThan(0);
      expect(connector.description.length).toBeGreaterThan(0);
    }
  });

  it("looks a definition up by id and returns null for unknown ids", () => {
    expect(getConnectorDefinition("slack")?.name).toBe("Slack");
    expect(getConnectorDefinition("google-workspace")?.lifecycle).toBe("available");
    expect(getConnectorDefinition("not-a-connector")).toBeNull();
  });
});
