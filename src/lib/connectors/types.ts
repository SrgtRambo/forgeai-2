/** Shared contract for provider integrations. A catalog entry is descriptive only;
 * it must not be treated as a working connector until a server adapter is registered. */
export type ConnectorCapability = "read" | "write" | "webhook" | "sync";
export type ConnectorAuthMethod = "oauth2" | "api_key" | "webhook_secret";
export type ConnectorLifecycle = "planned" | "configuring" | "available" | "disabled";

export interface ConnectorDefinition {
  id: string;
  name: string;
  description: string;
  authMethod: ConnectorAuthMethod;
  capabilities: ConnectorCapability[];
  minimumScopes: string[];
  lifecycle: ConnectorLifecycle;
  externalCostsPossible: boolean;
}

export interface ConnectorContext {
  organizationId: string;
  productId: string;
  actorUserId: string;
}

/** Server-only adapter contract. Implementations must enforce context ownership
 * and must never return provider tokens to the browser. */
export interface ConnectorAdapter {
  readonly definition: ConnectorDefinition;
  connect(
    context: ConnectorContext,
    authorizationCode: string,
    state: string,
  ): Promise<{ connectionId: string }>;
  disconnect(context: ConnectorContext, connectionId: string): Promise<void>;
  health(
    context: ConnectorContext,
    connectionId: string,
  ): Promise<{ connected: boolean; checkedAt: string; message?: string }>;
}
