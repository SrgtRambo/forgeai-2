// Types for the plain-JS site builder (./build.js), so TypeScript
// callers in src/ can import it. The .js file stays the single source
// of truth; this file only describes its exports.
export const DEFAULT_SUBMIT_URL: string;
export interface BuildImage {
  id: string;
  credit?: {
    photographer?: string;
    provider?: string;
    sourceUrl?: string;
    license?: string;
  };
  source?: string;
  filePath?: string;
  slot?: string;
  _buffer?: Uint8Array | Buffer;
}
export interface BuildOptions {
  baseUrl?: string;
  qaStatus?: unknown;
  imageContents?: Record<string, string | Uint8Array>;
  siteKey?: string;
  submitUrl?: string;
}
export interface BuiltSite {
  files: Record<string, string | Uint8Array | Buffer>;
  usedSections: Array<{ type: string; variant: string }>;
  imageCredits: BuildImage[];
}
export function fxEnabled(spec: unknown): boolean;
export function assertFxKitAvailable(): void;
export function buildFxCss(spec: unknown): string;
export function buildFxJs(spec: unknown): string;
/** Override the kit assets read from disk (see build.js). Empty strings never override. */
export function setFxKitAssets(assets: {
  css?: string;
  js?: string;
  vendor?: Record<string, string>;
}): void;
/** Directory of build.js for the fs fallback reads. A missing or
 *  invalid URL (bundled runtimes without import.meta.url) returns ""
 *  instead of throwing — the kit then comes only from setFxKitAssets. */
export function moduleDir(url: unknown): string;
export function dedupeIds(html: string): string;
export function buildSite(
  spec: Record<string, unknown>,
  images?: BuildImage[],
  options?: BuildOptions,
): Promise<BuiltSite>;
