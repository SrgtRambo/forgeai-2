// Per-site analytics settings (connectors plan §4.1): the owner's GA4
// measurement id + Google site verification string, stored on
// forge_projects and baked into generated sites at build time.
// Pure validation — no server imports — so the Studio card and the
// server handler share exactly one rule. The migration runner refuses
// CHECK constraints on existing tables, so the format is enforced here
// (and again server-side), never in SQL.
export const GA4_MEASUREMENT_ID_PATTERN = /^G-[A-Za-z0-9]{10}$/;
export const GOOGLE_SITE_VERIFICATION_MAX_LENGTH = 200;

export interface ProjectAnalyticsInput {
  ga4MeasurementId?: string | null;
  googleSiteVerification?: string | null;
}

export interface ProjectAnalyticsState {
  ga4MeasurementId: string | null;
  googleSiteVerification: string | null;
}

type FieldResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

/** A GA4 measurement id is `G-` followed by exactly 10 letters/digits.
 *  Blank means no tracking. */
export function validateGa4MeasurementId(value: string): FieldResult {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!GA4_MEASUREMENT_ID_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: "Enter a GA4 measurement id like G-XXXXXXXXXX (G- followed by 10 letters or digits), or leave it blank for no tracking.",
    };
  }
  return { ok: true, value: trimmed };
}

/** The Search Console verification string, as pasted from Google.
 *  Blank means no verification tag. Capped at 200 chars. */
export function validateGoogleSiteVerification(value: string): FieldResult {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > GOOGLE_SITE_VERIFICATION_MAX_LENGTH) {
    return {
      ok: false,
      error: `That verification string is too long (max ${GOOGLE_SITE_VERIFICATION_MAX_LENGTH} characters).`,
    };
  }
  return { ok: true, value: trimmed };
}

export type AnalyticsValidationResult =
  | { ok: true; value: ProjectAnalyticsState }
  | { ok: false; field: "ga4MeasurementId" | "googleSiteVerification"; error: string };

/** Validate a POST body for the analytics route. Non-objects and
 *  non-string fields are rejected with the field named. */
export function validateAnalyticsInput(input: unknown): AnalyticsValidationResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, field: "ga4MeasurementId", error: "That request could not be read." };
  }
  const body = input as Record<string, unknown>;
  const ga4Raw = body.ga4MeasurementId;
  const verRaw = body.googleSiteVerification;
  if (ga4Raw !== undefined && ga4Raw !== null && typeof ga4Raw !== "string") {
    return { ok: false, field: "ga4MeasurementId", error: "The GA4 measurement id must be text." };
  }
  if (verRaw !== undefined && verRaw !== null && typeof verRaw !== "string") {
    return { ok: false, field: "googleSiteVerification", error: "The site verification string must be text." };
  }
  const ga4 = validateGa4MeasurementId(typeof ga4Raw === "string" ? ga4Raw : "");
  if (!ga4.ok) return { ok: false, field: "ga4MeasurementId", error: ga4.error };
  const ver = validateGoogleSiteVerification(typeof verRaw === "string" ? verRaw : "");
  if (!ver.ok) return { ok: false, field: "googleSiteVerification", error: ver.error };
  return { ok: true, value: { ga4MeasurementId: ga4.value, googleSiteVerification: ver.value } };
}
