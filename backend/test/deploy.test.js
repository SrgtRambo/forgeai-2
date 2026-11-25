// One-click deploy: Netlify digest flow and Cloudflare Pages direct
// upload, both against stubbed provider APIs.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { deployToNetlify, deployToCloudflare, pagesAssetHash, sha1Hex } from "../src/site/deploy.js";

const files = { "index.html": "<h1>Hello</h1>", "css/site.css": "body { margin: 0; }" };
const sha = (s) => createHash("sha1").update(s).digest("hex");

function stubFetch(handlers) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    for (const [match, respond] of handlers) {
      if (url.includes(match)) return respond(url, options);
    }
    throw new Error("unexpected fetch: " + url);
  };
  return { fetchImpl, calls };
}
const jsonRes = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

test("netlify: creates a site, deploys digests, uploads only required files", async () => {
  const indexSha = sha(files["index.html"]);
  const { fetchImpl, calls } = stubFetch([
    ["/sites", () => jsonRes({ id: "site-1", ssl_url: "https://x.netlify.app" }, 201)],
    ["/deploys", () => jsonRes({ id: "dep-1", required: [indexSha], ssl_url: "https://x.netlify.app", state: "uploaded" }, 201)],
    ["/files/", () => jsonRes({}, 200)],
  ]);
  // /sites also matches the deploys URL; order matters: deploys handler first
  const { fetchImpl: f2, calls: c2 } = stubFetch([
    ["/deploys", (url, options) => options.method === "PUT" || url.includes("/files/")
      ? jsonRes({}, 200)
      : jsonRes({ id: "dep-1", required: [indexSha], ssl_url: "https://x.netlify.app", state: "uploaded" }, 201)],
    ["/sites", () => jsonRes({ id: "site-1", ssl_url: "https://x.netlify.app" }, 201)],
  ]);
  void fetchImpl; void calls;
  const result = await deployToNetlify({ token: "tok", files, siteName: "hello", fetchImpl: f2 });
  assert.equal(result.provider, "netlify");
  assert.equal(result.siteId, "site-1");
  assert.equal(result.url, "https://x.netlify.app");
  const puts = c2.filter((c) => c.options.method === "PUT");
  assert.equal(puts.length, 1); // only the required file
  assert.match(puts[0].url, /dep-1\/files\/index\.html/);
  const deployCall = c2.find((c) => c.url.endsWith("/deploys"));
  const digests = JSON.parse(deployCall.options.body).files;
  assert.equal(digests["/index.html"], indexSha);
  assert.equal(digests["/css/site.css"], sha(files["css/site.css"]));
});

test("netlify: an existing siteId skips site creation; token is required", async () => {
  const { fetchImpl, calls } = stubFetch([
    ["/deploys", () => jsonRes({ id: "dep-2", required: [], url: "https://y.netlify.app" }, 201)],
  ]);
  const result = await deployToNetlify({ token: "tok", files, siteId: "site-9", fetchImpl });
  assert.equal(result.siteId, "site-9");
  assert.equal(calls.length, 1);
  await assert.rejects(() => deployToNetlify({ files, fetchImpl }), /token is required/);
});

test("cloudflare: full direct-upload flow with manifest", async () => {
  const indexHash = pagesAssetHash(Buffer.from(files["index.html"]), "index.html");
  const cssHash = pagesAssetHash(Buffer.from(files["css/site.css"]), "css/site.css");
  let uploadPayload = null;
  let deploymentForm = null;
  const { fetchImpl } = stubFetch([
    ["/upload-token", () => jsonRes({ result: { jwt: "JWT-1" } })],
    ["check-missing", () => jsonRes({ result: [indexHash] })], // css already cached
    ["/pages/assets/upload", (url, options) => { uploadPayload = JSON.parse(options.body); return jsonRes({ result: {} }); }],
    ["upsert-hashes", () => jsonRes({ result: {} })],
    ["/deployments", (url, options) => { deploymentForm = options.body; return jsonRes({ result: { id: "dep-9", url: "https://hello.pages.dev" } }, 201); }],
    ["/pages/projects/hello", () => jsonRes({ result: { name: "hello" } })],
  ]);
  const result = await deployToCloudflare({
    token: "tok", accountId: "acc-1", projectName: "hello", files, fetchImpl,
  });
  assert.equal(result.provider, "cloudflare");
  assert.equal(result.url, "https://hello.pages.dev");
  assert.equal(uploadPayload.length, 1); // only the missing file uploads
  assert.equal(uploadPayload[0].key, indexHash);
  assert.equal(Buffer.from(uploadPayload[0].value, "base64").toString(), files["index.html"]);
  assert.match(uploadPayload[0].metadata.contentType, /text\/html/);
  const manifest = JSON.parse(deploymentForm.get("manifest"));
  assert.equal(manifest["/index.html"], indexHash);
  assert.equal(manifest["/css/site.css"], cssHash);
});

test("pagesAssetHash is base64 md5 plus the extension", () => {
  const h = pagesAssetHash(Buffer.from("abc"), "css/site.css");
  assert.ok(h.endsWith("css"));
  assert.equal(h, createHash("md5").update("abc").digest("base64") + "css");
  assert.equal(sha1Hex(Buffer.from("abc")), sha("abc"));
});
