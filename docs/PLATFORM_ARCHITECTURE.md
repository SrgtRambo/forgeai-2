# Forge AI platform architecture

Forge AI is the builder and lifecycle manager. A generated deliverable is a separate product with its own deployment, runtime, data, users, and integrations. Forge AI must not silently become the customer's CRM, project manager, or database.

## Product lifecycle

1. **Brief and generate** — gather a structured business brief and create a typed product specification.
2. **Review and edit** — show assumptions, generated files, data model, permissions, and integration requirements before approval.
3. **Validate** — run product-specific checks, dependency/security checks, and generated-app tests in an isolated environment.
4. **Provision** — create a separate deployment and data resources for the generated product. Never reuse Forge AI's own application tables as customer-product storage.
5. **Connect** — customer explicitly authorizes each provider connection. Store provider credentials only on the server, scoped to an organization and product.
6. **Publish** — deploy only after an authorized human approves. Return the product's own URL and operational status.
7. **Operate** — version, monitor, back up, update, roll back, and disconnect integrations independently from Forge AI.

## Connector contract

A connector is a provider adapter, not a prompt instruction. Each implementation must define:

- Provider identity, supported capabilities, and minimum OAuth scopes.
- An authorization flow with state/PKCE validation and exact redirect URI matching.
- Server-side token exchange and encrypted token storage. Never expose access or refresh tokens to browser code, generated source, prompts, logs, or exported ZIP files.
- Organization, product, and user ownership checks on every operation.
- Explicit read/write capabilities, rate limits, pagination, retries, and provider error mapping.
- Disconnect/revoke behavior and token deletion.
- A test suite using mocked provider responses; no real customer credentials in tests.

A connector is not "available" until its OAuth/application credentials, callback URL, token storage, permission checks, and end-to-end tests are configured. Provider APIs, usage, and commercial terms may change; Forge AI must show any external fees rather than promising every integration is free forever.

## Current implementation boundary

- Forge AI projects and business profiles are stored in the Forge AI database under the signed-in owner's account.
- The project share feature is a read-only, expiring link. It does not grant edit access or organization membership.
- Website deployment has a Vercel-specific path. The other product generators are not yet independently deployed multi-user applications.
- The current product exporters are starter deliverables, not a substitute for production provisioning, cloud persistence, backups, or access control.

## Next platform milestones

1. Organization and membership model with owner/admin/member/viewer roles and invitation lifecycle.
2. Provider-neutral deployment adapter and per-product environment/resource manifest.
3. Generated-app runtime templates with tenant-safe authentication, database migrations, backups, and audit events.
4. Connector SDK and first complete OAuth integration (selected based on customer demand and provider terms).
5. Per-product health, deployment history, rollback, and usage/cost visibility.
