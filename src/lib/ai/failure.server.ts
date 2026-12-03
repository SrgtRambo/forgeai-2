// Foundable AI kit: failure diagnostics for a managed website feature. The provider helper may be an earlier or customized copy.
import { APICallError, RetryError } from "ai";
import { aiVisitorMessage } from "../ai.server";

// The managed kit applies this even when the website's own provider helper predates the SDK warning opt-out.
globalThis.AI_SDK_LOG_WARNINGS = false;

/** A failed call's HTTP status and a known provider or door code, which Build reads to classify a try. */
const diagnosticCodes: readonly string[] = ["app_ai_daily_limit","app_ai_call_too_big","app_ai_off","app_ai_unavailable","app_ai_file_unavailable","invalid_file","context_length_exceeded","insufficient_quota","rate_limit_exceeded","model_not_found","unsupported_parameter","unsupported_value","invalid_api_key","request_too_large","server_error","file_unprocessable","unknown_parameter"];
export function logAiFailure(status: unknown, code: unknown): void {
  console.error("Foundable AI: the call failed " + JSON.stringify({
    status: typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    code: typeof code === "string" && diagnosticCodes.includes(code) ? code : null,
  }));
}

/** Report a call's bounded diagnostics and give the visitor the localized sentence for that same error. */
export function aiFailureMessage(error: unknown): string {
  const failure = RetryError.isInstance(error) ? error.lastError : error;
  const call = APICallError.isInstance(failure) ? failure : null;
  logAiFailure(call?.statusCode, (call?.data as { error?: { code?: unknown } } | undefined)?.error?.code);
  return aiVisitorMessage(error);
}
