// Foundable AI kit: a visitor's recording written down, for the website's own route. Foundable keeps this file and replaces
// it whole when the kit changes, so never edit it. The page (recording.ts) reads the recording in the visitor's own browser
// and sends its sound a short stretch at a time, each a WAV; here each stretch is written down by Foundable AI's
// transcription, as a video's sound is (video.server.ts's `hearSound`), and answered as its words.
import { APICallError, RetryError } from "ai";
import { aiFailureMessage } from "./failure.server";
import { aiRecordingHeader, aiRecordingSeconds, aiTurnWords, aiVideoSound, aiVideoSoundBytes, type AiVideoRefusal } from "./turn";
import { hearSound, videoSound, writesSoundDown } from "./video.server";
import { visitorOf } from "./visitor.server";

/** The longest stretch of sound the page cuts, in seconds. */
const longestSound = aiVideoSound.stretchSeconds + aiVideoSound.cutSlackSeconds;
/** The AI feature id a recording's calls are tagged with, so the website's AI page lists them as its recordings. */
const recordingsFeature = "recordings";
/** A recording's own id, as its page makes one (`crypto.randomUUID()`), which tags its calls as one turn. */
const recordingId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** A stretch as its request names it (`aiRecordingHeader`): its place in its recording, in seconds, and the recording's id; or null. */
function stretchOf(header: string | null): { from: number; to: number; recording: string } | null {
  let value: unknown = null;
  try { value = header === null ? null : JSON.parse(decodeURIComponent(header)); } catch { return null; }
  if (typeof value !== "object" || value === null) return null;
  const { from, to, recording } = value as Record<string, unknown>;
  return typeof from === "number" && typeof to === "number" && Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to > from
    && to - from <= longestSound + 0.001 && to <= aiRecordingSeconds + 0.001 && typeof recording === "string" && recordingId.test(recording)
    ? { from, to, recording } : null;
}

/** A request's body, read whole, or null past `most` bytes. */
async function bodyWithin(request: Request, most: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get("content-length")) > most) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

const refuse = (status: number, error: string) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

/**
 * A failure as the page reads it: the visitor's sentence (`aiFailureMessage`, which logs its cause), with the wait
 * Foundable AI asked for where it was busy (`retryAfter`), or `again` for another passing one (Foundable AI or OpenAI busy
 * with no wait named, or down for a moment, a lost or cut answer), which the page sends again a few times. Any other (a
 * paused website, a spent day, a refused request) stops the recording.
 */
function refused(error: unknown): AiVideoRefusal & { again?: true } {
  const failure = RetryError.isInstance(error) ? error.lastError : error;
  const status = APICallError.isInstance(failure) ? failure.statusCode : undefined;
  const asked = APICallError.isInstance(failure) && status === 429 ? Number(failure.responseHeaders?.["retry-after"]) : NaN;
  if (asked > 0) return { error: aiFailureMessage(error), retryAfter: asked };
  const passing = status === undefined || status === 408 || status === 429 || status >= 500;
  return { error: aiFailureMessage(error), ...(passing ? { again: true as const } : {}) };
}

/** Who may have a recording written down: anyone, or (`signedIn`) only a visitor the website's backend has signed in. */
export interface AiTranscriptionSetup {
  signedIn?: boolean;
}

/**
 * The website's transcription route, for the page's `transcribeAiRecording` (recording.ts): a stretch of a visitor's
 * recording, written down by Foundable AI and answered at once as JSON kept busy until the words come (`AiVideoHeard`), or
 * the visitor's sentence why not, with the wait Foundable AI asked for where it was busy (`AiVideoRefusal`) or, for another
 * passing failure, `again` (`refused`). Each call is tagged as the website's recordings and the recording's own turn. Where
 * `signedIn`, a visitor the backend has not signed in (by the token their page sends, `aiVisitorTokenHeader`) is refused
 * first; what is not a stretch of the kit's own WAV is refused next, all before any call. Each minute written down spends
 * the owner's credits, so a website that lets only some people write recordings down says `signedIn`, and checks anything
 * more it needs of who asks before calling this.
 */
export async function aiTranscription(request: Request, setup: AiTranscriptionSetup = {}): Promise<Response> {
  if (request.method !== "POST") return refuse(405, aiTurnWords.method);
  // A key of the owner's own reaches OpenAI, never the door, so nothing is written down and nothing is sent again.
  if (!writesSoundDown()) return refuse(503, aiFailureMessage(new Error("Foundable AI writes down no sound for this website.")));
  if (setup.signedIn) {
    let visitor: Awaited<ReturnType<typeof visitorOf>>;
    try {
      visitor = await visitorOf(request);
    } catch (error) {
      // The website's sign-in service could not be reached: a passing failure, sent again.
      return Response.json({ error: aiFailureMessage(error), again: true }, { status: 503, headers: { "cache-control": "no-store" } });
    }
    if (!visitor) return refuse(401, aiTurnWords.signInAgain);
    if (!visitor.userId) return refuse(401, aiTurnWords.signIn);
  }
  const sound = stretchOf(request.headers.get(aiRecordingHeader));
  if (!sound) return refuse(400, aiTurnWords.malformed);
  const bytes = await bodyWithin(request, aiVideoSoundBytes);
  const wav = bytes && videoSound(bytes, sound);
  if (!wav) return refuse(bytes === null ? 413 : 400, aiTurnWords.malformed);
  return hearSound(sound, wav, refused, { ["x-app-ai-feature"]: recordingsFeature, ["x-app-ai-turn"]: sound.recording });
}
