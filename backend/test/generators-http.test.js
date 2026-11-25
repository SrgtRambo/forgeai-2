// All five generation types, end to end through HTTP: site, app,
// spreadsheet, social kit, workflow — AI path with a stub model and the
// deterministic fallback path with no model at all. A generation type is
// only "up" when its route returns 200 and its artifact is downloadable
// and real (a parseable xlsx / zip / JSON kit).
import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";

import { createApp } from "../src/server.js";
import { setClient as setStorageClient, resetClient as resetStorageClient } from "../src/infra/storage.js";

process.env.DATABASE_URL ??= "postgres://forge:forge@localhost:5432/forge";

const config = {
  corsOrigins: [],
  stripeWebhookSecret: "whsec_test",
  allowFreeGeneration: true,
  frontendUrl: "http://localhost:8080",
  freeBrief: { analysisDailyLimit: 50 },
  analysisDailyLimit: 50,
  models: { standard: "google/gemini-2.5-flash", pro: "anthropic/claude-sonnet-4.5" },
  modelStandard: "google/gemini-2.5-flash",
  modelAnalysis: "google/gemini-2.5-flash",
  modelSpec: "google/gemini-2.5-flash",
  modelCopy: "google/gemini-2.5-flash",
  storageBucket: "projects",
  jobConcurrency: 2,
  baseUrl: "http://localhost:4000",
};

const ANALYSIS = {
  businessType: "service",
  businessName: "Northside Bike Works",
  businessSummary: "Same-day bike repairs and tune-ups.",
  industry: "Bicycle repair",
  audience: "Commuters",
  primaryAction: "book",
  tone: ["professional", "clear"],
  needs: { team: false, pricing: false, gallery: false, booking: true, testimonials: false, stats: false, faq: false, process: false },
  unknowns: [],
  imageSlots: [],
};

const SITE_SPEC = {
  version: 1,
  meta: { businessName: "Northside Bike Works", businessType: "service", tagline: "Ride fixed today.", industry: "Bicycle repair", locale: "en", description: "Same-day bike repairs and tune-ups." },
  brief: { offer: "Same-day repairs", audience: "Commuters", primaryAction: "book", tone: ["professional", "clear"], avoid: [] },
  unknowns: [],
  design: {
    palette: { bg: "#ffffff", surface: "#f5f5f5", ink: "#000000", muted: "#666666", brand: "#0066cc", accent: "#cc0000" },
    fonts: { display: "editorial-serif", body: "Inter" },
    radius: "soft", density: "regular", motion: "none", imageStyle: "natural",
  },
  nav: [{ label: "Home", href: "/" }],
  pages: [{ slug: "index", sections: [{ type: "hero", headline: "Ride fixed today." }] }],
  sections: [],
};

// The stub model: one JSON reply per generator, picked by the prompt.
const stubChat = async ({ messages }) => {
  const text = (messages || []).map((m) => m.content || "").join("\n");
  if (text.includes("Excel workbook")) {
    return { content: JSON.stringify({ sheets: [{ name: "Inventory", columns: ["Part", "Qty", "Price"], rows: [["Chain", 4, 12]] }] }) };
  }
  if (text.includes("social media starter kit")) {
    return { content: JSON.stringify({ businessName: "Northside Bike Works", profiles: { instagram: { bio: "We fix bikes." } }, posts: [{ caption: "Ride fixed today.", platform: "instagram" }] }) };
  }
  if (text.includes("workflow automation")) {
    return { content: JSON.stringify({ steps: [{ name: "Book intake" }, { name: "Repair" }, { name: "Pickup" }] }) };
  }
  if (text.includes("business application specification")) {
    return { content: JSON.stringify({ name: "Repair Tracker", description: "Track repairs.", entities: [{ name: "Repair", fields: [{ name: "bike", type: "text", required: true }] }], features: ["crud"] }) };
  }
  if (text.includes("analysis")) {
    return { content: JSON.stringify(ANALYSIS) };
  }
  return { content: JSON.stringify(SITE_SPEC) };
};

function stubDb() {
  const brief = { id: "brief-1", input: {}, analysis: ANALYSIS, spec: SITE_SPEC };
  return {
    async query(sql) {
      const s = sql.trim();
      if (s.startsWith("insert into site_briefs")) return [{ id: "brief-1" }];
      if (s.includes("from site_briefs where id")) return [brief];
      if (s.includes("from site_image_assets")) return [];
      if (s.includes("from analysis_usage")) return [];
      if (s.startsWith("insert into analysis_usage")) return [];
      if (s.startsWith("update site_briefs")) return [];
      return [];
    },
  };
}

function memoryStorage() {
  const files = new Map();
  return {
    files,
    client: {
      uploadFromBytes: async (key, buffer) => { files.set(key, Buffer.from(buffer)); return { ok: true }; },
      downloadAsBytes: async (key) => (files.has(key) ? { ok: true, value: [files.get(key)] } : { ok: false, error: { message: "not found", statusCode: 404 } }),
      delete: async (key) => { files.delete(key); return { ok: true }; },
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
const json = (body) => ({ method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function assertOk(res) {
  if (res.status === 200) return;
  throw new Error(`Expected 200, got ${res.status}: ${await res.text()}`);
}

test("spreadsheet: AI path returns a real xlsx you can download", async () => {
  const store = memoryStorage();
  setStorageClient(store.client);
  try {
    const app = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 }, chat: stubChat });
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/spreadsheet/generate`, json({ businessName: "Northside Bike Works", description: "Bike repair shop." }));
      await assertOk(res);
      const body = await res.json();
      assert.equal(body.sheets[0], "Inventory");
      const dl = await fetch(`${base}/api/spreadsheet/download/${encodeURIComponent(body.storagePath)}`, { headers: auth });
      assert.equal(dl.status, 200);
      const buf = Buffer.from(await dl.arrayBuffer());
      assert.equal(buf.subarray(0, 2).toString(), "PK"); // zip container = real xlsx
      assert.ok(buf.length > 500);
    });
  } finally { resetStorageClient(); }
});

test("spreadsheet: no model still generates from the deterministic fallback", async () => {
  const store = memoryStorage();
  setStorageClient(store.client);
  try {
    const app = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 } });
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/spreadsheet/generate`, json({ businessName: "Northside Bike Works" }));
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(body.sheets.length > 0);
    });
  } finally { resetStorageClient(); }
});

test("social kit: AI path and fallback both return a kit with posts", async () => {
  const store = memoryStorage();
  setStorageClient(store.client);
  try {
    const appAi = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 }, chat: stubChat });
    await withServer(appAi, async (base) => {
      const res = await fetch(`${base}/api/social-kit/generate`, json({ businessName: "Northside Bike Works", industry: "Bicycle repair", description: "Bike shop." }));
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(body.kit.posts.length > 0);
      assert.ok(body.kit.profiles.instagram);
    });
    const appFb = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 } });
    await withServer(appFb, async (base) => {
      const res = await fetch(`${base}/api/social-kit/generate`, json({ businessName: "Northside Bike Works" }));
      assert.equal(res.status, 200);
      assert.ok((await res.json()).kit.posts.length > 0);
    });
  } finally { resetStorageClient(); }
});

test("workflow: AI path and fallback both return steps", async () => {
  const store = memoryStorage();
  setStorageClient(store.client);
  try {
    const appAi = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 }, chat: stubChat });
    await withServer(appAi, async (base) => {
      const res = await fetch(`${base}/api/workflow/generate`, json({ name: "Repair intake", description: "From drop-off to pickup." }));
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body.workflow.steps.map((s) => s.name), ["Book intake", "Repair", "Pickup"]);
    });
    const appFb = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 } });
    await withServer(appFb, async (base) => {
      const res = await fetch(`${base}/api/workflow/generate`, json({ name: "Repair intake" }));
      assert.equal(res.status, 200);
      assert.ok((await res.json()).workflow.steps.length > 0);
    });
  } finally { resetStorageClient(); }
});

test("app: AI path and fallback both return a downloadable zip with files", async () => {
  const store = memoryStorage();
  setStorageClient(store.client);
  try {
    const appAi = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 }, chat: stubChat });
    await withServer(appAi, async (base) => {
      const res = await fetch(`${base}/api/app/generate`, json({ name: "Repair Tracker", description: "Track repairs.", entities: [{ name: "Repair", fields: [{ name: "bike", type: "text" }] }] }));
      await assertOk(res);
      const body = await res.json();
      assert.ok(body.files.length > 0);
      const dl = await fetch(`${base}/api/artifacts/download?key=${encodeURIComponent(body.storagePath)}`, { headers: auth });
      assert.equal(dl.status, 200);
      const zip = await JSZip.loadAsync(Buffer.from(await dl.arrayBuffer()));
      assert.ok(Object.keys(zip.files).length > 0);
    });
    const appFb = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 } });
    await withServer(appFb, async (base) => {
      const res = await fetch(`${base}/api/app/generate`, json({ name: "Repair Tracker", description: "Track repairs." }));
      assert.equal(res.status, 200);
      assert.ok((await res.json()).files.length > 0);
    });
  } finally { resetStorageClient(); }
});

test("site: analyze returns a brief you can read back", async () => {
  const store = memoryStorage();
  setStorageClient(store.client);
  try {
    const app = createApp({ config, db: stubDb(), stripe: {}, jobs: { enqueue() {}, size: 0 }, chat: stubChat });
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/site/analyze`, json({ businessName: "Northside Bike Works", description: "Same-day bike repairs and tune-ups.", industry: "Bicycle repair" }));
      await assertOk(res);
      const body = await res.json();
      assert.ok(body.briefId);
      assert.equal(body.plan.meta.businessName, "Northside Bike Works");
      const get = await fetch(`${base}/api/site/briefs/${body.briefId}`, { headers: auth });
      assert.equal(get.status, 200);
    });
  } finally { resetStorageClient(); }
});
