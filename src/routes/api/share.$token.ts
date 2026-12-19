import { createFileRoute } from "@tanstack/react-router";

const HEADERS = { "content-type": "application/json", "cache-control": "no-store" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: HEADERS });

// Read-only share lookup for the public /share/:token page. The browser never
// reads the share table or calls the lookup itself: this route validates the
// token shape, calls only the parameterized lookup on the server key, and
// answers the allowlisted shape (or a plain 404 for wrong, expired, revoked).
export const Route = createFileRoute("/api/share/$token")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const token = params.token;
        if (typeof token !== "string" || token.length < 32 || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) {
          return reply({ error: "not_found" }, 404);
        }
        try {
          const { serverBackend } = await import("../../lib/backend.server");
          const { data, error } = await serverBackend().rpc("get_forge_shared_project", { p_token: token });
          if (error) {
            console.error("share lookup failed", error.code);
            return reply({ error: "unavailable" }, 503);
          }
          if (!data) return reply({ error: "not_found" }, 404);
          return reply(data);
        } catch {
          return reply({ error: "unavailable" }, 503);
        }
      },
    },
  },
});
