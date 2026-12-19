// Foundable AI kit: a visitor's recording written down, in the website's own page. Foundable keeps this file and replaces it
// whole when the kit changes, so never edit it. The recording never leaves the visitor's device: its sound is read out of the
// picked file a piece at a time and cut into short stretches as it is read (sound.ts), and each stretch goes to the website's
// transcription route (recording.server.ts's `aiTranscription`), `aiVideoSound.atOnce` at a time, which answers what is
// said in it, so the page holds only a few stretches at once and the first words come while the rest is still being read.
import type { AiVisitorSessions } from "./chat";
import { openAiRecording, type AiSoundStretch } from "./sound";
import { aiChatWords, aiRecordingHeader, aiRecordingTypes, aiTurnWords, aiVideoSeconds, aiVideoSound, aiVisitorTokenHeader } from "./turn";

/** A stretch of a recording written down: where it starts and ends in the recording, in seconds, and what is said in it, "" where nothing is. */
export interface AiRecordingWords {
  from: number;
  to: number;
  words: string;
}
/** A recording written down: its length in seconds, and each stretch's words in the recording's order. */
export interface AiTranscript {
  seconds: number;
  said: AiRecordingWords[];
}
/**
 * What `transcribeAiRecording` is told: the website's transcription route (its path); the website's backend client, so a
 * signed-in visitor's stretches carry their sign-in (which the route needs where it says `signedIn`); what stops it; and what
 * hears each stretch's words as they come, with the share of the recording written down so far (0 to 1), stretches coming in
 * any order.
 */
export interface AiRecordingOptions {
  route: string;
  backend?: AiVisitorSessions;
  signal?: AbortSignal;
  onWords?: (words: AiRecordingWords, done: number) => void;
}

/** A recording the kit could not write down: its message is the sentence the visitor reads, in the website's words. */
export class AiRecordingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiRecordingError";
  }
}

/** What a file picker for recordings accepts (`accept={aiRecordingAccept}`): each ending and type the kit writes down. */
export const aiRecordingAccept = [...new Set(Object.entries(aiRecordingTypes).flat())].join(",");

/** How long the browser's own player has to tell a recording's length, in milliseconds. */
const openMs = 20_000;
/**
 * How long one send of a stretch may take, in milliseconds: a minute and a second for each 16 KB to send it, slower than any
 * connection a visitor still uses, and two minutes for Foundable AI to write it down.
 */
const stretchTime = (bytes: number) => (180 + bytes / (16 * 1024)) * 1_000;
/** The longest wait between sends Foundable AI may ask while busy, and the most of them for one stretch, in seconds. */
const waitSeconds = 10, patienceSeconds = 60;
/**
 * How many times a stretch is sent again after its connection broke or another passing failure came (`again`, or the
 * website's own server failing with no sentence of the route's) before the recording stops: a phone's connection drops and
 * comes back.
 */
const retries = 2;

/** Waits `ms`, or less where `signal` aborts first: whether it waited them out. */
function waitedOut(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve(false);
    const stopped = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stopped);
      resolve(true);
    }, ms);
    signal.addEventListener("abort", stopped, { once: true });
  });
}

/**
 * A recording's length in seconds as the browser's own player tells it, or null where it cannot play the recording or
 * tell its length within `openMs`, or where it is past a day. Asked only for a recording decoded whole (`openAiRecording`).
 */
async function lengthOf(file: Blob, signal: AbortSignal): Promise<number | null> {
  const address = URL.createObjectURL(file), player = document.createElement("audio");
  player.preload = "metadata";
  player.muted = true;
  const told = (events: readonly string[]) => new Promise<string | null>(resolve => {
    const done = (event: Event | null) => {
      clearTimeout(timer);
      for (const name of events) player.removeEventListener(name, done);
      signal.removeEventListener("abort", stopped);
      resolve(event?.type ?? null);
    };
    const stopped = () => done(null);
    const timer = setTimeout(stopped, openMs);
    for (const name of events) player.addEventListener(name, done);
    signal.addEventListener("abort", stopped);
  });
  try {
    // Listening before the address is set, so a small file's length is never missed.
    const opened = told(["loadedmetadata", "error"]);
    player.src = address;
    player.load();
    if (await opened !== "loadedmetadata") return null;
    // A recording a browser made itself says its length only once the player has been sent past its end.
    if (!Number.isFinite(player.duration)) {
      const moved = told(["durationchange", "error"]);
      player.currentTime = Number.MAX_SAFE_INTEGER;
      if (await moved !== "durationchange") return null;
    }
    const seconds = player.duration;
    return Number.isFinite(seconds) && seconds > 0 && seconds <= aiVideoSeconds ? seconds : null;
  } finally {
    player.removeAttribute("src");
    // Without this the player keeps the file open until the page goes.
    player.load();
    URL.revokeObjectURL(address);
  }
}

/** A signed-in visitor's access token from the website's backend client, or null for anyone else. */
async function accessToken(backend: AiVisitorSessions | undefined): Promise<string | null> {
  if (!backend) return null;
  const { data } = await backend.auth.getSession();
  return data.session?.access_token ?? null;
}

/** A stretch's answer as the route sends it: its words, or the visitor's sentence with Foundable AI's wait or `again`. */
interface Answer {
  words?: unknown;
  error?: unknown;
  retryAfter?: unknown;
  again?: unknown;
}

/** What every stretch of one recording is sent with: the route, the recording's own id, the backend client and what stops it. */
interface Sending {
  route: string;
  recording: string;
  backend: AiVisitorSessions | undefined;
  signal: AbortSignal;
}

/**
 * One send of a stretch, within `stretchTime`: its status, the wait a refusal at once asks, and its answer read whole; null
 * where it stopped, ran past its time or lost its connection, before its answer began or after.
 */
async function sent(stretch: AiSoundStretch, sending: Sending): Promise<{ status: number; wait: number; answer: Answer | null } | null> {
  const { signal } = sending, cut = new AbortController(), give = () => cut.abort();
  const late = setTimeout(give, stretchTime(stretch.wav.size));
  signal.addEventListener("abort", give, { once: true });
  try {
    if (signal.aborted) return null;
    const token = await accessToken(sending.backend);
    const response = await fetch(sending.route, { method: "POST", body: stretch.wav, signal: cut.signal, headers: {
      [aiRecordingHeader]: encodeURIComponent(JSON.stringify({ from: stretch.from, to: stretch.to, recording: sending.recording })),
      "content-type": "audio/wav", ...(token ? { [aiVisitorTokenHeader]: token } : {}) } });
    const answer = await response.json().catch(() => null) as Answer | null;
    // The route begins a stretch's answer at once and writes it whole only once the words come, so a successful answer
    // that cannot be read lost its connection meanwhile: only this stretch goes again.
    if (response.ok && answer === null) return null;
    return { status: response.status, wait: Number(response.headers.get("retry-after")), answer };
  } catch {
    return null;
  } finally {
    clearTimeout(late);
    signal.removeEventListener("abort", give);
  }
}

/**
 * A stretch sent until it is answered: again after the wait asked for while Foundable AI is busy, within `patienceSeconds`
 * of waits in all, at least a second each; and again where its connection broke or another passing failure came, `retries`
 * times in all. Its words, or the sentence why not.
 */
async function written(stretch: AiSoundStretch, sending: Sending): Promise<AiRecordingWords | { error: string }> {
  const { signal } = sending;
  for (let waited = 0, broken = 0; ;) {
    const reply = await sent(stretch, sending);
    if (signal.aborted) return { error: aiChatWords.disconnected };
    const status = reply?.status ?? 0, answer = reply?.answer ?? null;
    if (status >= 200 && status < 300 && typeof answer?.words === "string") return { from: stretch.from, to: stretch.to, words: answer.words };
    if (!reply || answer?.again === true || status >= 500 && typeof answer?.error !== "string") {
      if (++broken > retries || !await waitedOut(2_000 * broken, signal))
        return { error: typeof answer?.error === "string" ? answer.error : reply ? aiChatWords.failed : aiChatWords.disconnected };
      continue;
    }
    // Busy is said by the status of a request refused at once, or in the answer of one that had begun.
    const asked = status === 429 ? reply.wait : Number(answer?.retryAfter);
    const wait = asked > 0 ? Math.max(1, Math.min(asked, waitSeconds)) : NaN;
    if (wait > 0 && waited + wait <= patienceSeconds) {
      waited += wait;
      if (!await waitedOut(wait * 1_000, signal)) return { error: aiChatWords.disconnected };
      continue;
    }
    return { error: typeof answer?.error === "string" && answer.error ? answer.error : aiChatWords.failed };
  }
}

/**
 * A picked recording written down: its sound read here a piece at a time and cut as it is read (sound.ts), each stretch
 * written down by the website's transcription route, `aiVideoSound.atOnce` at a time, its words handed to `onWords` as they
 * come. Rejects with an `AiRecordingError` whose message is the visitor's sentence: a file of another kind, an empty one,
 * one this browser cannot read or decode (also part way through), one with no sound or past the longest the kit reads, or
 * the route's own sentence for a stretch it could not write down (Foundable AI busy past its waits, paused or out of the
 * website's daily limit, or a visitor the route does not take), which stops the rest; and with `signal`'s reason where it
 * aborts.
 */
export async function transcribeAiRecording(file: File, options: AiRecordingOptions): Promise<AiTranscript> {
  const { onWords, signal: given } = options, stop = new AbortController();
  if (given?.aborted) throw given.reason;
  const halt = () => stop.abort(given?.reason);
  given?.addEventListener("abort", halt, { once: true });
  try {
    const dot = file.name.lastIndexOf(".");
    if (dot < 0 || !Object.hasOwn(aiRecordingTypes, file.name.slice(dot).toLowerCase())) throw new AiRecordingError(aiTurnWords.fileType);
    if (!file.size) throw new AiRecordingError(aiTurnWords.fileEmpty);
    const opened = await openAiRecording(file, stop.signal, () => lengthOf(file, stop.signal));
    if (opened === "none") throw new AiRecordingError(aiTurnWords.recordingSilent);
    if (opened === "long") throw new AiRecordingError(aiTurnWords.recordingTooLong);
    if (opened === "unread") throw new AiRecordingError(aiTurnWords.recordingUnreadable);
    const { seconds, stretches } = opened, said: AiRecordingWords[] = [];
    const sending: Sending = { route: options.route, recording: crypto.randomUUID(), backend: options.backend, signal: stop.signal };
    // Set by what stops the recording before its end, which the stretches running beside it never see.
    let heard = 0, refusal = null as string | null;
    const one = async (): Promise<void> => {
      while (!stop.signal.aborted) {
        let next: IteratorResult<AiSoundStretch>;
        try {
          next = await stretches.next();
        } catch {
          // A piece this browser could not decode, part way through.
          if (!stop.signal.aborted) {
            refusal = aiTurnWords.recordingUnreadable;
            stop.abort();
          }
          return;
        }
        if (next.done || stop.signal.aborted) return;
        const answer = await written(next.value, sending);
        if (stop.signal.aborted) return;
        if ("error" in answer) {
          // The first stretch that could not be written down stops the rest: a transcript with a hole in it reads as whole.
          refusal = answer.error;
          stop.abort();
          return;
        }
        said.push(answer);
        heard += answer.to - answer.from;
        try {
          onWords?.(answer, seconds > 0 ? Math.min(1, heard / seconds) : 1);
        } catch (error) {
          // The page could not take these words: the stretches beside it stop too.
          stop.abort();
          throw error;
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: aiVideoSound.atOnce }, one));
    } finally {
      // Whatever is left of the recording is let go, unread.
      void stretches.return(undefined).catch(() => {});
    }
    if (given?.aborted) throw given.reason;
    if (refusal !== null) throw new AiRecordingError(refusal);
    return { seconds, said: said.sort((one, other) => one.from - other.from) };
  } finally {
    given?.removeEventListener("abort", halt);
  }
}
