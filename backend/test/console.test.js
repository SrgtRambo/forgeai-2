// Backend console: the static page at /console and the briefs list
// endpoint that feeds it.
import test from "node:test";
import assert from "node:assert/strict";

import { createApp } from "../src/server.js";

process.env.DATABASE_URL ??= "postgres://forge:forge@localhost:5432/forge";

const config = {
  corsOrigins: [],
  stripeWebhookSecret: "whsec_test",
  allowFreeGeneration: true,
  frontendUrl: "http://localhost:8080",
  freeBrief: { analysisDailyLimit: 50 },
  analysisDailyLimit: 50,
  models: { standard: "google/gemini-2.5-flash", pro: "anthropic/claude-sonnet-4.5" },
  storageBucket: "projects",
  jobConcurrency: 2,
  baseUrl: "http://localhost:4000",
};

function stubDb() {
  return {
    async query(sql) {
      const s = sql.trim();
      if (s.includes("from site_briefs") && s.includes("order by updated_at")) {
        return [
          { id: "b1", updated_at: "2026-11-24T00:00:00.000Z", business_name: "Sunrise Bakery", hosting: { slug: "sunrise-bakery" } },
          { id: "b2", updated_at: "2026-11-23T00:00:00.000Z", business_name: "Pedal Works", hosting: null },
        ];
      }
      return [];
    },
  };
}

async function withServer(app, fn) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    server.close();
  }
}

const auth = { Authorization: "Bearer test-token" };

test("GET /console serves the console page", async () => {
  const app = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 } });
  await withServer(app, async (base) => {
    const res = await fetch(`${base}/console/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Forge Console/);
    assert.match(html, /\/api\/site\/briefs/);
    assert.match(html, /\/deploy\//);
    assert.match(html, /\/talk/);
  });
});

test("GET /api/site/briefs lists the user's sites and requires auth", async () => {
  const app = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 } });
  await withServer(app, async (base) => {
    const anon = await fetch(`${base}/api/site/briefs`);
    assert.equal(anon.status, 401);
    const res = await fetch(`${base}/api/site/briefs`, { headers: auth });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.briefs.length, 2);
    assert.equal(body.briefs[0].business_name, "Sunrise Bakery");
    assert.equal(body.briefs[0].hosting.slug, "sunrise-bakery");
  });
});
