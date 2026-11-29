// Types for the plain-JS CTA/audit helpers (./cta-targets.js), so
// TypeScript callers in src/ can import them. The .js file stays the
// single source of truth; this file only describes its exports.
export function isRealHref(href: unknown): boolean;
export function extractContact(text: string): {
  phone: string | null;
  email: string | null;
  telHref: string | null;
};
export function collectContact(spec: unknown): {
  phone: string | null;
  email: string | null;
  telHref: string | null;
};
export function findSectionTarget(
  spec: unknown,
  type: string,
  fromSlug: string,
): { slug: string; anchor: string; href: string } | null;
export function resolveHeroCtas(options: {
  primaryAction: string;
  contact: { phone: string | null; email: string | null; telHref: string | null };
  findTarget: (type: string) => { slug: string; anchor: string; href: string } | null;
  labels?: { primary?: string; secondary?: string };
}): {
  primary: { label: string; href: string; focusForm?: boolean } | null;
  secondary: { label: string; href: string; focusForm?: boolean } | null;
};
export const HONEST_SUCCESS: Record<string, string>;
export function resolveSuccessMessage(
  form: Record<string, unknown> | undefined,
  kind: string,
  hasEndpoint: boolean,
): string;
export function honeypotFieldHtml(id: string): string;
export const FORM_TYPES: string[];
export function extractForgeSite(html: string): {
  siteKey: string;
  submitUrl: string;
} | null;
export function auditBuiltFiles(
  files: Record<string, string | Uint8Array | Buffer>,
): string[];
