// QA render + critic gate for Forge AI websites.
// Renders built pages in a headless browser, runs axe accessibility checks,
// and optionally critiques screenshots with a vision model.

import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const require = createRequire(import.meta.url);
import { loadAxeSource, runAxeOnPage } from "./axe.js";

let playwright;
try {
  playwright = require("playwright");
} catch {}

const BANNED_PATTERNS =
  /lorem ipsum|click here|unlock|seamless|revolutionary|game changer|\{\{[^}]*\}\}|\[insert[^\]]*\]/i;
const BANNED_PATTERNS_GLOBAL = new RegExp(BANNED_PATTERNS.source, "gi");

const VIEWPORTS = [
  { width: 390, height: 844, label: "mobile" },
  { width: 1440, height: 900, label: "desktop" },
];

/** Check if Chromium is available for Playwright. */
export function chromiumAvailable() {
  try {
    require.resolve("playwright-chromium");
    return true;
  } catch {}
  try {
    execSync("npx playwright --version", { stdio: "pipe", timeout: 10000 });
    return true;
  } catch {}
  return false;
}

/** Serve a directory of static files on a random localhost port. */
function serveStatic(dir) {
  const http = require("http");
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, `http://localhost`);
      let filePath = path.join(dir, url.pathname);
      if (filePath === dir) filePath = path.join(dir, "index.html");
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end();
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const types = {
        ".html": "text/html",
        ".css": "text/css",
        ".js": "application/javascript",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".xml": "application/xml",
        ".txt": "text/plain",
        ".json": "application/json",
      };
      res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      resolve({ server, port, url: `http://127.0.0.1:${port}` });
    });
    server.on("error", reject);
  });
}

/** Run QA against built files. Returns { passed, report, screenshots }. */
/**
 * Advisory tap-target summary: interactive controls smaller than the
 * 44px guideline on the mobile viewport. Pure — boxes come from the
 * page evaluation in runQA.
 */
export function summarizeTapTargets(boxes, minSize = 44) {
  return (boxes || [])
    .filter((b) => b && (b.width < minSize || b.height < minSize))
    .slice(0, 10)
    .map((b) => ({ tag: b.tag, text: b.text || "", width: b.width, height: b.height }));
}

export async function runQA({
  files,
  modelCritic,
  chat,
  outDir = path.join(os.tmpdir(), "forge-qa-"),
}) {
  const report = {
    pages: [],
    errors: [],
    critic: null,
    repairApplied: false,
    qaStatus: "failed",
  };

  const tmpDir = fs.mkdtempSync(outDir);
  for (const [filePath, content] of Object.entries(files)) {
    const fullPath = path.join(tmpDir, filePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content);
  }

  if (!chromiumAvailable() || !playwright) {
    report.errors.push("Playwright/Chromium not available; QA skipped.");
    report.qaStatus = "skipped";
    return { passed: false, report, screenshots: [], tmpDir };
  }

  const axeSource = loadAxeSource();

  const { server, port, url } = await serveStatic(tmpDir);
  const browser = await playwright.chromium.launch({ headless: true });

  try {
    for (const pageSpec of Object.keys(files).filter((f) => f.endsWith(".html"))) {
      const pageUrl = `${url}/${pageSpec}`;
      const pageResult = {
        page: pageUrl,
        viewports: [],
        errors: [],
        axeViolations: [],
        tapTargets: [],
        bannedText: [],
        overflow: false,
      };

      let axeDone = false;
      let tapDone = false;

      for (const vp of VIEWPORTS) {
        const page = await browser.newPage();
        const consoleErrors = [];
        const failedRequests = [];

        page.on("console", (msg) => {
          if (msg.type() === "error") consoleErrors.push(msg.text());
        });
        page.on("requestfailed", (req) => {
          failedRequests.push(req.url());
        });

        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(pageUrl, { waitUntil: "networkidle" });

        // Screenshot
        const shotPath = path.join(tmpDir, `qa-${pageSpec.replace(/\//g, "-")}-${vp.width}.png`);
        await page.screenshot({ path: shotPath, fullPage: true });
        pageResult.viewports.push({ width: vp.width, height: vp.height, screenshot: shotPath });

        // Horizontal overflow check
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        if (overflow) pageResult.overflow = true;

        // Collect console errors and failed requests
        pageResult.errors.push(...consoleErrors, ...failedRequests);

        // Banned text check
        const visibleText = await page.evaluate(() => document.body.innerText || "");
        const bannedMatches = [...visibleText.matchAll(BANNED_PATTERNS_GLOBAL)].map((m) => m[0]);
        if (bannedMatches.length) pageResult.bannedText.push(...bannedMatches);

        // Axe accessibility — once per page, on the first viewport.
        // Violations land in pageResult.axeViolations, which the gate
        // below already treats as needs-review.
        if (!axeDone && axeSource) {
          axeDone = true;
          try {
            pageResult.axeViolations.push(...(await runAxeOnPage(page, axeSource)));
          } catch (err) {
            pageResult.axeError = err.message;
          }
        }

        // Tap targets — once per page, on the first (mobile) viewport.
        // Advisory only: small controls are listed in the report, they
        // never fail the gate. Inline text links are excluded (WCAG
        // exempts them); buttons, inputs, tabs, and button-styled
        // links are measured against the 44px guideline.
        if (!tapDone) {
          tapDone = true;
          try {
            const boxes = await page.evaluate(() => {
              const els = document.querySelectorAll('button, input, select, textarea, [role="button"], [role="tab"], a.btn, a[class*="button"]');
              const out = [];
              els.forEach((el) => {
                const r = el.getBoundingClientRect();
                const style = window.getComputedStyle(el);
                if (!r.width || !r.height || style.visibility === "hidden" || style.display === "none") return;
                out.push({
                  tag: el.tagName.toLowerCase(),
                  text: (el.textContent || el.value || "").trim().slice(0, 30),
                  width: Math.round(r.width),
                  height: Math.round(r.height),
                });
              });
              return out;
            });
            pageResult.tapTargets = summarizeTapTargets(boxes);
          } catch (err) {
            pageResult.tapTargetError = err.message;
          }
        }

        await page.close();
      }

      report.pages.push(pageResult);
    }

    // Critique with vision model
    if (modelCritic && chat) {
      const screenshots = report.pages.flatMap((p) => p.viewports.map((v) => v.screenshot));
      try {
        const critique = await runCritic({ chat, model: modelCritic, screenshots });
        report.critic = critique;
      } catch (err) {
        report.errors.push(`Critic failed: ${err.message}`);
      }
    }

    // Gate logic
    const allOk = report.pages.every(
      (p) => !p.errors.length && !p.overflow && !p.axeViolations.length && !p.bannedText.length,
    );
    const criticOk = report.critic
      ? Object.values(report.critic.scores || {}).every((s) => s >= 7)
      : false;

    if (allOk && criticOk) {
      report.qaStatus = "passed";
    } else {
      report.qaStatus = "needs-review";
    }
  } finally {
    await browser.close();
    server.close();
  }

  return {
    passed: report.qaStatus === "passed",
    report,
    screenshots: report.pages.flatMap((p) => p.viewports.map((v) => v.screenshot)),
    tmpDir,
  };
}

/** Run the vision critic on screenshots. */
export async function runCritic({ chat, model, screenshots }) {
  // Screenshots are PNG file paths on disk; the chat client passes messages
  // verbatim to an OpenAI-compatible endpoint, so encode each shot as a
  // base64 data URL in the standard image_url part format. The previous
  // { type: "image", image: { path } } shape is not a real API format and
  // the provider rejected it, so the critic could never succeed.
  const imageParts = screenshots.map((s) => ({
    type: "image_url",
    image_url: { url: `data:image/png;base64,${fs.readFileSync(s).toString("base64")}` },
  }));

  const response = await chat({
    model,
    messages: [
      {
        role: "system",
        content:
          "You are a senior design critic. Score the website screenshots 1-10 for layout, typography, imagery, originality, professionalism. List issues as {section, problem, fix} where fix is one of: change-variant, change-palette-role, change-font-pairing, change-density, rewrite-copy, swap-image-query, remove-section, move-section. Also flag AI-slop tells by name when you see them: gradient text, glow blobs behind content, emoji used as icons, uppercase tracked-out labels, generic hills-and-sun illustrations, identical card grids with no hierarchy. Return JSON only.",
      },
      {
        role: "user",
        content: ["Here are screenshots of a generated website:", ...imageParts],
      },
    ],
    json: true,
    maxTokens: 2000,
  });

  return JSON.parse(response.content);
}

export { BANNED_PATTERNS };
