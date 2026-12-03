import { describe, expect, it } from "vitest";
import { CONNECTOR_CATALOG, getConnectorDefinition } from "../lib/connectors/catalog";

// The connector catalog is planning scaffolding, not working integrations.
// These tests pin that: every entry must stay `planned`, nothing may claim
// to be available, and no adapter exists to call. If a real integration
// ever ships, this test is the tripwire that forces the copy and the
// architecture to change with it — the UI must never present a planned
// connector as connected.

describe("connector catalog", () => {
  it("lists exactly the four planned providers", () => {
    expect(CONNECTOR_CATALOG.map((c) => c.id).sort()).toEqual([
      "google-workspace",
      "hubspot",
      "microsoft-365",
      "slack",
    ]);
  });

  it("marks every connector as planned, never available", () => {
    for (const connector of CONNECTOR_CATALOG) {
      expect(connector.lifecycle).toBe("planned");
      expect(connector.lifecycle).not.toBe("available");
      expect(connector.lifecycle).not.toBe("configuring");
    }
  });

  it("requires OAuth for every entry and flags possible external costs", () => {
    for (const connector of CONNECTOR_CATALOG) {
      expect(connector.authMethod).toBe("oauth2");
      expect(typeof connector.externalCostsPossible).toBe("boolean");
      expect(connector.name.length).toBeGreaterThan(0);
      expect(connector.description.length).toBeGreaterThan(0);
    }
  });

  it("looks a definition up by id and returns null for unknown ids", () => {
    expect(getConnectorDefinition("slack")?.name).toBe("Slack");
    expect(getConnectorDefinition("google-workspace")?.lifecycle).toBe("planned");
    expect(getConnectorDefinition("not-a-connector")).toBeNull();
  });
});
