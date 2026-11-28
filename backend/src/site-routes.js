// Site brief routes: analyze, brief CRUD, talk-to-your-site edits, and
// image slots. Extracted from server.js, which outgrew the GitHub
// connector's single-push size limit; createApp registers these with
// its runtime dependencies. Behavior is identical to the inline version.

import multer from "multer";
import sharp from "sharp";
import { put as storagePut, get as storageGet, remove as storageRemove } from "./infra/storage.js";
import { requireUser } from "./infra/auth.js";
import { createAnalyzer } from "./site/analyze.js";
import { enforcePresetDesign, hasBrandColors, alternateDesigns } from "./site/design/presets.js";
import { applyReferenceDesign, parseReferenceUrl } from "./site/reference.js";
import { applyAspectChange, parseAspectInstruction } from "./site/revise.js";
import { applyRevisionAI } from "./revision-ai.js";
import { createMultiProviderChat } from "./ai-client.js";
import { validateSpec } from "./site/spec.js";
import { createUnsplashProvider } from "./images/unsplash.js";
import { createPexelsProvider } from "./images/pexels.js";
import { createOpenverseProvider } from "./images/openverse.js";
import { createCommonsProvider } from "./images/commons.js";
import { buildSite } from "./site/build.js";
import { collectBriefImages } from "./site/brief-images.js";
import { deployToNetlify, deployToCloudflare } from "./site/deploy.js";
import { isPrivateAddress, processImageUrl } from "./images/resolve.js";
import JSZip from "jszip";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export function safeSlot(slot) {
  return /^[a-zA-Z0-9_.\-]+$/.test(slot) ? slot : null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

function contentTypeFromExt(filename) {
  const ext = filename.toLowerCase().slice(filename.lastIndexOf("."));
  const types = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "application/javascript",
    ".json": "application/json",
    ".xml": "application/xml",
    ".txt": "text/plain",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".zip": "application/zip",
  };
  return types[ext] || "application/octet-stream";
}

function isImageMagic(buffer) {
  if (buffer.length < 4) return false;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "png";
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer.length >= 12 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return "webp";
  }
  return false;
}

export function registerSiteRoutes(app, { config, db, jobs, chat, analyzer, unsplash, pexels, handle }) {

  app.post(
    "/api/site/analyze",
    requireUser,
    handle(async (req, res) => {
      const { description, businessName, industry, location, brandColors, referenceUrl } = req.body || {};

      if (!businessName || typeof businessName !== "string" || businessName.trim().length === 0) {
        return res.status(400).json({ error: "businessName is required." });
      }
      if (!description || typeof description !== "string" || description.trim().length < 20) {
        return res
          .status(400)
          .json({ error: "description must be at least 20 characters." });
      }
      if (brandColors && Array.isArray(brandColors)) {
        if (brandColors.length > 6) {
          return res.status(400).json({ error: "brandColors accepts at most 6 entries." });
        }
        const hexRe = /^#[0-9a-fA-F]{6}$/;
        for (const c of brandColors) {
          if (typeof c !== "string" || !hexRe.test(c)) {
            return res.status(400).json({ error: "brandColors must be hex colors (#rrggbb)." });
          }
        }
      }

      if (referenceUrl !== undefined && referenceUrl !== null && referenceUrl !== "" && !parseReferenceUrl(referenceUrl)) {
        return res.status(400).json({ error: "referenceUrl must be a public http(s) URL." });
      }

      const today = new Date().toISOString().slice(0, 10);
      const usageRows = await db.query(
        `select count from analysis_usage where user_id = $1 and day = $2`,
        [req.user.id, today],
      );
      const count = usageRows[0]?.count ?? 0;
      if (count >= config.analysisDailyLimit) {
        return res.status(429).json({
          error: "Daily analysis limit reached. Try again tomorrow.",
        });
      }

      const modelChat = chat ?? createMultiProviderChat({ referer: config.frontendUrl });
      const modelAnalyzer = analyzer ?? createAnalyzer({
        chat: modelChat,
        modelAnalysis: config.modelAnalysis,
        modelSpec: config.modelSpec,
        modelCopy: config.modelCopy,
      });

      const input = { description, businessName, industry, location, brandColors, referenceUrl: referenceUrl || undefined };
      const { analysis, spec: modelSpec } = await modelAnalyzer.run(input);
      // Presets rule here, at the route — not inside the analyzer. Unless
      // the customer supplied brand colors, the model's design is replaced
      // with the business type's preset before the brief is saved, so a
      // model-chosen palette can't ship a default-blue site. Keeping this
      // out of the analyzer matters: behavior changes inside the model
      // path are what broke Studio generation on Nov 24.
      let spec = enforcePresetDesign(modelSpec, {
        businessType: modelSpec?.meta?.businessType,
        brandColors,
      });

      // Reference-site design: when the customer pointed at a site they
      // admire (and didn't supply their own brand colors), borrow that
      // site's palette and fonts. Deterministic extraction at the
      // route — the analyzer is untouched, and a dead link just keeps
      // the preset design.
      if (referenceUrl && !hasBrandColors(brandColors)) {
        spec = await applyReferenceDesign(spec, referenceUrl);
      }

      // Two alternate directions ride along with the brief so the
      // Studio can offer one-tap design swaps (talk route preset
      // change). No extra model calls.
      spec = {
        ...spec,
        designAlternates: alternateDesigns(spec, {
          businessType: modelSpec?.meta?.businessType,
        }),
      };

      let briefId;
      const briefRows = await db.query(
        `insert into site_briefs (user_id, input, analysis, spec)
         values ($1, $2, $3, $4)
         returning id`,
        [req.user.id, JSON.stringify(input), JSON.stringify(analysis), JSON.stringify(spec)],
      );
      briefId = briefRows[0].id;

      await db.query(
        `insert into analysis_usage (user_id, day, count)
         values ($1, $2, 1)
         on conflict (user_id, day) do update set count = analysis_usage.count + 1`,
        [req.user.id, today],
      );

      res.json({ briefId, plan: spec });
    }),
  );

  // The signed-in user's sites, newest first — the console's list.
  app.get(
    "/api/site/briefs",
    requireUser,
    handle(async (req, res) => {
      const rows = await db.query(
        `select id, updated_at,
                spec->'meta'->>'businessName' as business_name,
                spec->'hosting' as hosting
           from site_briefs
          where user_id = $1
          order by updated_at desc
          limit 50`,
        [req.user.id],
      );
      res.json({ briefs: rows });
    }),
  );

  app.get(
    "/api/site/briefs/:id",
    requireUser,
    handle(async (req, res) => {
      const rows = await db.query(
        `select id, input, analysis, spec from site_briefs where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!rows[0]) return res.status(404).json({ error: "Brief not found." });

      const imageRows = await db.query(
        `select slot_id, source, credit from site_image_assets where brief_id = $1 order by slot_id`,
        [req.params.id],
      );

      res.json({
        briefId: rows[0].id,
        analysis: rows[0].analysis,
        spec: rows[0].spec,
        images: imageRows.map((r) => ({ slot_id: r.slot_id, source: r.source, credit: r.credit })),
      });
    }),
  );

  app.patch(
    "/api/site/briefs/:id",
    requireUser,
    handle(async (req, res) => {
      const rows = await db.query(
        `select spec from site_briefs where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!rows[0]) return res.status(404).json({ error: "Brief not found." });

      const storedSpec = rows[0].spec;
      const updates = req.body || {};

      const allowedRootKeys = new Set(["unknowns", "meta", "brief", "design", "pages"]);
      const allowedPaletteKeys = new Set(["bg", "surface", "ink", "muted", "brand", "accent"]);
      const allowedMetaKeys = new Set(["businessName", "tagline", "industry", "locale", "description"]);
      const allowedBriefKeys = new Set(["offer", "audience", "primaryAction", "tone", "avoid"]);
      const allowedSectionKeys = new Set(["variant", "content", "type"]);

      const errors = [];

      for (const key of Object.keys(updates)) {
        if (!allowedRootKeys.has(key)) {
          errors.push(`spec.${key} is not a permitted edit.`);
        }
      }

      function rejectUnknownKeys(obj, path, allowed) {
        for (const key of Object.keys(obj)) {
          if (!allowed.has(key)) {
            errors.push(`${path}.${key} is not a permitted edit.`);
          }
        }
      }

      if (updates.unknowns !== undefined) {
        if (!Array.isArray(updates.unknowns) || !updates.unknowns.every((u) => typeof u === "string")) {
          errors.push("unknowns must be an array of strings.");
        } else {
          storedSpec.unknowns = updates.unknowns;
        }
      }

      if (updates.meta !== undefined) {
        rejectUnknownKeys(updates.meta, "spec.meta", allowedMetaKeys);
        storedSpec.meta = { ...storedSpec.meta, ...updates.meta };
      }

      if (updates.brief !== undefined) {
        rejectUnknownKeys(updates.brief, "spec.brief", allowedBriefKeys);
        storedSpec.brief = { ...storedSpec.brief, ...updates.brief };
      }

      if (updates.design !== undefined) {
        rejectUnknownKeys(updates.design, "spec.design", new Set(["palette", "fonts", "radius", "density", "motion", "imageStyle"]));
        if (updates.design.palette !== undefined) {
          rejectUnknownKeys(updates.design.palette, "spec.design.palette", allowedPaletteKeys);
          storedSpec.design.palette = { ...storedSpec.design.palette, ...updates.design.palette };
        }
        for (const k of ["fonts", "radius", "density", "motion", "imageStyle"]) {
          if (updates.design[k] !== undefined) {
            storedSpec.design[k] = updates.design[k];
          }
        }
      }

      if (updates.pages !== undefined) {
        if (!Array.isArray(updates.pages)) {
          errors.push("pages must be an array.");
        } else {
          storedSpec.pages = updates.pages.map((page) => {
            rejectUnknownKeys(page, "spec.pages[]", new Set(["slug", "title", "description", "sections"]));
            if (Array.isArray(page.sections)) {
              page.sections = page.sections.map((section) => {
                rejectUnknownKeys(section, "spec.pages[].sections[]", allowedSectionKeys);
                return { ...section, variant: section.variant, type: section.type, content: section.content };
              });
            }
            return page;
          });
        }
      }

      if (errors.length) {
        return res.status(422).json({ error: "Invalid spec update.", errors });
      }

      const result = validateSpec(storedSpec);
      if (!result.ok) {
        return res.status(422).json({ error: "Spec validation failed.", errors: result.errors });
      }

      await db.query(
        `update site_briefs set spec = $1, updated_at = now() where id = $2 and user_id = $3`,
        [JSON.stringify(storedSpec), req.params.id, req.user.id],
      );

      res.json({ briefId: req.params.id, spec: storedSpec });
    }),
  );

  // Talk to the site: change aspects from a plain instruction without
  // regenerating. Deterministic changes (presets, colors, corners,
  // spacing, motion, section variants) apply instantly with no model
  // call; anything else falls back to the AI revision path. Either way
  // the result must pass validateSpec before it is saved, and a rebuild
  // (images + build + QA only, no generation) refreshes the preview.
  // One-click deploy: build the brief and push it to the owner's own
  // Netlify or Cloudflare Pages account. The provider token arrives in
  // the request body and is never stored.
  app.post(
    "/api/site/briefs/:id/deploy/:provider",
    requireUser,
    handle(async (req, res) => {
      const provider = req.params.provider;
      if (provider !== "netlify" && provider !== "cloudflare") {
        return res.status(400).json({ error: "provider must be netlify or cloudflare." });
      }
      const { token, siteId, siteName, accountId, projectName } = req.body || {};
      if (!token) return res.status(400).json({ error: "A provider API token is required." });
      if (provider === "cloudflare" && !accountId) {
        return res.status(400).json({ error: "accountId is required for Cloudflare deploys." });
      }
      if (provider === "cloudflare" && !projectName) {
        return res.status(400).json({ error: "projectName is required for Cloudflare deploys." });
      }

      const rows = await db.query(
        `select spec from site_briefs where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!rows[0]) return res.status(404).json({ error: "Brief not found." });
      const spec = rows[0].spec;

      const unsplashProvider = unsplash ?? createUnsplashProvider({ accessKey: process.env.UNSPLASH_ACCESS_KEY });
      const pexelsProvider = pexels ?? createPexelsProvider({ accessKey: process.env.PEXELS_API_KEY });
      const commonsProvider = createCommonsProvider();
      const openverseProvider = createOpenverseProvider();
      const images = await collectBriefImages({
        db,
        briefId: req.params.id,
        spec,
        unsplash: unsplashProvider,
        pexels: pexelsProvider,
        openverse: openverseProvider,
        commons: commonsProvider,
        storageGet,
      });
      const { files } = await buildSite(spec, images, { baseUrl: config.baseUrl });

      let result;
      try {
        result =
          provider === "netlify"
            ? await deployToNetlify({ token, files, siteId, siteName })
            : await deployToCloudflare({ token, files, accountId, projectName });
      } catch (err) {
        return res.status(502).json({ error: err.message });
      }

      spec.hosting = {
        ...(spec.hosting || {}),
        deployment: {
          provider,
          url: result.url,
          ref: result.siteId || result.projectName,
          deployedAt: new Date().toISOString(),
        },
      };
      if (validateSpec(spec).ok) {
        await db.query(`update site_briefs set spec = $1 where id = $2`, [
          JSON.stringify(spec),
          req.params.id,
        ]);
      }
      return res.json({ briefId: req.params.id, ...result });
    }),
  );

  app.post(
    "/api/site/briefs/:id/talk",
    requireUser,
    handle(async (req, res) => {
      const { instruction, change: rawChange } = req.body || {};
      if (!instruction && !rawChange) {
        return res.status(400).json({ error: "instruction or change is required." });
      }

      const rows = await db.query(
        `select spec from site_briefs where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!rows[0]) return res.status(404).json({ error: "Brief not found." });
      const spec = rows[0].spec;

      let nextSpec = null;
      let applied = null;

      const change = rawChange || (instruction ? parseAspectInstruction(instruction) : null);
      if (change) {
        try {
          const out = applyAspectChange(spec, change);
          nextSpec = out.spec;
          applied = out.applied;
        } catch (err) {
          return res.status(422).json({ error: err.message });
        }
      } else if (instruction) {
        const modelChat = chat ?? createMultiProviderChat({ referer: config.frontendUrl });
        const aiResult = await applyRevisionAI(
          modelChat,
          config.models?.standard || config.modelStandard,
          spec,
          instruction,
        );
        if (aiResult) {
          nextSpec = aiResult;
          applied = "AI revision applied.";
        }
      }

      if (!nextSpec) {
        return res
          .status(422)
          .json({ error: "That instruction could not be applied. Try a design change (preset, color, corners, spacing) or a clearer edit." });
      }

      const check = validateSpec(nextSpec);
      if (!check.ok) {
        return res
          .status(422)
          .json({ error: "The change would make the site invalid, so it was not applied.", errors: check.errors });
      }

      await db.query(
        `update site_briefs set spec = $1, updated_at = now() where id = $2 and user_id = $3`,
        [JSON.stringify(nextSpec), req.params.id, req.user.id],
      );
      jobs.enqueueRebuild(req.params.id);

      res.json({ briefId: req.params.id, applied, spec: nextSpec });
    }),
  );

  app.post(
    "/api/site/briefs/:id/images/:slot",
    requireUser,
    upload.single("file"),
    handle(async (req, res) => {
      const slot = safeSlot(req.params.slot);
      if (!slot) return res.status(400).json({ error: "Invalid slot name." });

      const briefRows = await db.query(
        `select id, spec from site_briefs where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!briefRows[0]) return res.status(404).json({ error: "Brief not found." });

      if (!req.file) return res.status(400).json({ error: "No file uploaded." });
      if (req.file.size > MAX_UPLOAD_BYTES) {
        return res.status(413).json({ error: "File exceeds 10 MB limit." });
      }

      const format = isImageMagic(req.file.buffer);
      if (!format) {
        return res.status(400).json({ error: "File must be a JPEG, PNG, or WebP image." });
      }

      const processed = await sharp(req.file.buffer)
        .resize({ width: 2000, withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();

      const storageKey = `briefs/${req.params.id}/${slot}.jpg`;
      await storagePut(storageKey, processed, "image/jpeg");

      await db.query(
        `insert into site_image_assets (brief_id, slot_id, source, storage_key, credit)
         values ($1, $2, 'upload', $3, $4)
         on conflict (brief_id, slot_id) do update set source = 'upload', storage_key = $3, credit = $4, created_at = now()`,
        [req.params.id, slot, storageKey, JSON.stringify({ provider: "customer", photographer: "Provided by customer", license: "Customer upload" })],
      );

      jobs.enqueueRebuild(req.params.id);

      res.status(201).json({ briefId: req.params.id, slot, source: "upload", storageKey });
    }),
  );

  app.post(
    "/api/site/briefs/:id/images/:slot/search",
    requireUser,
    handle(async (req, res) => {
      const slot = safeSlot(req.params.slot);
      if (!slot) return res.status(400).json({ error: "Invalid slot name." });
      const { query: searchQuery } = req.body || {};
      if (!searchQuery || typeof searchQuery !== "string") {
        return res.status(400).json({ error: "query is required." });
      }

      const briefRows = await db.query(
        `select spec from site_briefs where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!briefRows[0]) return res.status(404).json({ error: "Brief not found." });

      const unsplashProvider = unsplash ?? createUnsplashProvider({ accessKey: process.env.UNSPLASH_ACCESS_KEY });
      const pexelsProvider = pexels ?? createPexelsProvider({ accessKey: process.env.PEXELS_API_KEY });
      const commonsProvider = createCommonsProvider();
      const openverseProvider = createOpenverseProvider();

      const slotSpec = briefRows[0].spec.images?.find((i) => i.id === slot);
      if (!slotSpec) return res.status(404).json({ error: "Slot not found in spec." });

      const { resolveAndDownload } = await import("./images/resolve.js");
      const result = await resolveAndDownload({
        slot: { ...slotSpec, query: searchQuery },
        destPath: `/tmp/${req.params.id}-${slot}.jpg`,
        unsplash: unsplashProvider,
        pexels: pexelsProvider,
        openverse: openverseProvider,
        commons: commonsProvider,
      });

      if (!result.filePath) {
        return res.status(422).json({ error: "No usable stock image found.", error: result.error });
      }

      const buffer = await import("node:fs/promises").then((fs) => fs.readFile(result.filePath));
      const storageKey = `briefs/${req.params.id}/${slot}.jpg`;
      await storagePut(storageKey, buffer, "image/jpeg");

      await db.query(
        `insert into site_image_assets (brief_id, slot_id, source, storage_key, credit)
         values ($1, $2, 'stock', $3, $4)
         on conflict (brief_id, slot_id) do update set source = 'stock', storage_key = $3, credit = $4, created_at = now()`,
        [req.params.id, slot, storageKey, JSON.stringify(result.credit)],
      );

      jobs.enqueueRebuild(req.params.id);

      res.json({ briefId: req.params.id, slot, source: "stock", credit: result.credit });
    }),
  );

  app.post(
    "/api/site/briefs/:id/images/:slot/url",
    requireUser,
    handle(async (req, res) => {
      const slot = safeSlot(req.params.slot);
      if (!slot) return res.status(400).json({ error: "Invalid slot name." });
      const { url } = req.body || {};
      if (!url || typeof url !== "string") return res.status(400).json({ error: "url is required." });

      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        return res.status(400).json({ error: "Invalid URL." });
      }
      if (parsed.protocol !== "https:") {
        return res.status(400).json({ error: "URL must use https." });
      }

      if (isPrivateAddress(parsed.hostname)) {
        return res.status(400).json({ error: "Private, loopback, or link-local addresses are not allowed." });
      }

      const briefRows = await db.query(
        `select spec from site_briefs where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!briefRows[0]) return res.status(404).json({ error: "Brief not found." });

      try {
        const result = await processImageUrl(url, `/tmp/${req.params.id}-${slot}.jpg`);
        const buffer = await import("node:fs/promises").then((fs) => fs.readFile(result.filePath));
        const storageKey = `briefs/${req.params.id}/${slot}.jpg`;
        await storagePut(storageKey, buffer, "image/jpeg");

        await db.query(
          `insert into site_image_assets (brief_id, slot_id, source, storage_key, credit)
           values ($1, $2, 'url', $3, $4)
           on conflict (brief_id, slot_id) do update set source = 'url', storage_key = $3, credit = $4, created_at = now()`,
          [req.params.id, slot, storageKey, JSON.stringify(result.credit)],
        );

        jobs.enqueueRebuild(req.params.id);

        res.json({ briefId: req.params.id, slot, source: "url", credit: result.credit });
      } catch (err) {
        return res.status(422).json({ error: err.message || "Failed to fetch image." });
      }
    }),
  );

  app.delete(
    "/api/site/briefs/:id/images/:slot",
    requireUser,
    handle(async (req, res) => {
      const slot = safeSlot(req.params.slot);
      if (!slot) return res.status(400).json({ error: "Invalid slot name." });

      const briefRows = await db.query(
        `select id from site_briefs where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!briefRows[0]) return res.status(404).json({ error: "Brief not found." });

      const assetRows = await db.query(
        `select storage_key from site_image_assets where brief_id = $1 and slot_id = $2`,
        [req.params.id, slot],
      );
      if (assetRows[0]) {
        await storageRemove(assetRows[0].storage_key).catch(() => {});
        await db.query(
          `delete from site_image_assets where brief_id = $1 and slot_id = $2`,
          [req.params.id, slot],
        );
      }

      // Revert to stock search for this slot during next rebuild.
      jobs.enqueueRebuild(req.params.id);

      res.json({ briefId: req.params.id, slot, source: "stock" });
    }),
  );

  app.get(
    "/api/purchases/:id/preview/*",
    requireUser,
    handle(async (req, res) => {
      if (req.path.includes("..")) {
        return res.status(400).json({ error: "Invalid path." });
      }
      let filePath = req.params[0];
      if (!filePath || filePath.startsWith("/")) {
        return res.status(400).json({ error: "Invalid path." });
      }

      const rows = await db.query(
        `select storage_path from purchases where id = $1 and user_id = $2`,
        [req.params.id, req.user.id],
      );
      if (!rows[0] || !rows[0].storage_path) {
        return res.status(404).json({ error: "Purchase not found or not ready." });
      }

      const obj = await storageGet(rows[0].storage_path);
      if (!obj) return res.status(404).json({ error: "Purchase file not found." });

      const zip = await JSZip.loadAsync(obj.buffer);
      const entry = zip.file(filePath);
      if (!entry) return res.status(404).json({ error: "File not found in package." });

      const content = await entry.async("nodebuffer");
      res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", contentTypeFromExt(filePath));
      res.send(content);
    }),
  );

}
