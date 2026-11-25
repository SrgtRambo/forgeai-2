// One-click deploys of a built site to the customer's own host.
//
// Netlify uses its documented digest deploy: sha1 per file, create the
// deploy with the digest map, then PUT only the files Netlify asks for.
// Cloudflare Pages uses the direct-upload protocol from Wrangler's
// open-source implementation: an upload-token JWT, check-missing, a
// base64 asset upload, upsert-hashes, then a deployment whose manifest
// maps each path to base64(md5(content)) + its extension.
//
// Provider tokens arrive per request from the site owner. They are used
// for that one deploy and never stored or logged.

import { createHash } from "node:crypto";
import { contentTypeFor } from "./published.js";

const NETLIFY_API = "https://api.netlify.com/api/v1";
const CF_API = "https://api.cloudflare.com/client/v4";

function toBuffer(value) {
  return Buffer.isBuffer(value) ? value : Buffer.from(String(value));
}

export function sha1Hex(buffer) {
  return createHash("sha1").update(buffer).digest("hex");
}

export function pagesAssetHash(buffer, path) {
  const ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "";
  return createHash("md5").update(buffer).digest("base64") + ext;
}

async function call(fetchImpl, url, options, label) {
  const res = await fetchImpl(url, options);
  if (!res.ok) {
    let detail = "";
    try {
      detail = (await res.text()).slice(0, 200);
    } catch {
      // No body to report; the status alone will do.
    }
    throw new Error(`${label} failed (${res.status}). ${detail}`.trim());
  }
  return res;
}

export async function deployToNetlify({ token, files, siteId, siteName, fetchImpl = fetch }) {
  if (!token) throw new Error("A Netlify API token is required.");
  const entries = Object.entries(files).map(([path, value]) => {
    const buffer = toBuffer(value);
    return { path: "/" + path.replace(/^\//, ""), buffer, sha: sha1Hex(buffer) };
  });

  let id = siteId;
  let siteUrl = null;
  if (!id) {
    const res = await call(
      fetchImpl,
      `${NETLIFY_API}/sites`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(siteName ? { name: siteName } : {}),
      },
      "Netlify site create",
    );
    const site = await res.json();
    id = site.id;
    siteUrl = site.ssl_url || site.url || null;
  }

  const digests = {};
  for (const e of entries) digests[e.path] = e.sha;
  const res = await call(
    fetchImpl,
    `${NETLIFY_API}/sites/${id}/deploys`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ files: digests }),
    },
    "Netlify deploy create",
  );
  const deploy = await res.json();

  const required = new Set(deploy.required || []);
  for (const e of entries) {
    if (!required.has(e.sha)) continue;
    await call(
      fetchImpl,
      `${NETLIFY_API}/deploys/${deploy.id}/files${e.path}`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
        body: e.buffer,
      },
      "Netlify file upload",
    );
  }

  return {
    provider: "netlify",
    siteId: id,
    deployId: deploy.id,
    url: deploy.ssl_url || deploy.url || siteUrl,
    state: deploy.state || "uploaded",
  };
}

export async function deployToCloudflare({ token, accountId, projectName, files, fetchImpl = fetch }) {
  if (!token) throw new Error("A Cloudflare API token is required.");
  if (!accountId) throw new Error("A Cloudflare account id is required.");
  if (!projectName) throw new Error("A Cloudflare Pages project name is required.");
  const auth = { Authorization: `Bearer ${token}` };

  // Direct-upload projects are normally created in the dashboard; create
  // the project when it is missing so the button works first time.
  const projectRes = await fetchImpl(
    `${CF_API}/accounts/${accountId}/pages/projects/${projectName}`,
    { headers: auth },
  );
  if (projectRes.status === 404) {
    await call(
      fetchImpl,
      `${CF_API}/accounts/${accountId}/pages/projects`,
      {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ name: projectName, production_branch: "production" }),
      },
      "Cloudflare project create",
    );
  } else if (!projectRes.ok) {
    throw new Error(`Cloudflare project check failed (${projectRes.status}).`);
  }

  const tokenRes = await call(
    fetchImpl,
    `${CF_API}/accounts/${accountId}/pages/projects/${projectName}/upload-token`,
    { headers: auth },
    "Cloudflare upload token",
  );
  const jwt = (await tokenRes.json())?.result?.jwt;
  if (!jwt) throw new Error("Cloudflare did not return an upload token.");
  const jwtAuth = { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" };

  const entries = Object.entries(files).map(([path, value]) => {
    const buffer = toBuffer(value);
    const clean = path.replace(/^\//, "");
    return { path: clean, buffer, hash: pagesAssetHash(buffer, clean) };
  });
  const hashes = entries.map((e) => e.hash);

  const missingRes = await call(
    fetchImpl,
    `${CF_API}/pages/assets/check-missing`,
    { method: "POST", headers: jwtAuth, body: JSON.stringify({ hashes }) },
    "Cloudflare check-missing",
  );
  const missing = new Set((await missingRes.json())?.result || []);

  const payload = entries
    .filter((e) => missing.has(e.hash))
    .map((e) => ({
      key: e.hash,
      value: e.buffer.toString("base64"),
      metadata: { contentType: contentTypeFor(e.path) },
      base64: true,
    }));
  if (payload.length) {
    await call(
      fetchImpl,
      `${CF_API}/pages/assets/upload`,
      { method: "POST", headers: jwtAuth, body: JSON.stringify(payload) },
      "Cloudflare asset upload",
    );
  }
  // Cache bookkeeping for future deploys; harmless when it fails.
  await call(
    fetchImpl,
    `${CF_API}/pages/assets/upsert-hashes`,
    { method: "POST", headers: jwtAuth, body: JSON.stringify({ hashes }) },
    "Cloudflare upsert-hashes",
  ).catch(() => null);

  const manifest = {};
  for (const e of entries) manifest["/" + e.path] = e.hash;
  const form = new FormData();
  form.set("manifest", JSON.stringify(manifest));
  form.set("branch", "production");
  const depRes = await call(
    fetchImpl,
    `${CF_API}/accounts/${accountId}/pages/projects/${projectName}/deployments`,
    { method: "POST", headers: auth, body: form },
    "Cloudflare deployment create",
  );
  const dep = (await depRes.json())?.result || {};
  return {
    provider: "cloudflare",
    projectName,
    deploymentId: dep.id || null,
    url: dep.url || `https://${projectName}.pages.dev`,
  };
}
