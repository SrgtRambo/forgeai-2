// Foundable AI kit: a visitor's video's sound, taken out in their own browser, for a feature that is shown videos on a website
// whose Foundable AI hears sound. Foundable keeps this file and replaces it whole when the kit changes, so never edit it. The
// video never leaves the visitor's device: its sound track is read out of the picked file where it is (an MP4 or a MOV by its
// index, a WebM whole), decoded here at `aiVideoSound.rate`, and cut into short stretches that the page's chat (chat.tsx)
// sends for the route to write down (video.server.ts); its loudness, quiet, clipping and jumps in level are measured here.
import { aiVideoSound } from "./turn";

/** A video's sound as one channel of 16-bit samples at `aiVideoSound.rate` a second, from the video's start. */
export interface AiSoundTrack {
  samples: Int16Array<ArrayBuffer>;
}
/** Why a video's sound was not read: it has none, or this browser could not read it (its container, its codec, its length). */
export type AiSoundMissing = "none" | "unread";
/** A stretch of a video's sound as its request sends it: where it starts and ends in the video, in seconds, and its WAV. */
export interface AiSoundStretch {
  from: number;
  to: number;
  wav: Blob;
}
/** A video's sound measured: the average loudness of its sounding seconds (dBFS), and its quiet and clipped stretches and jumps in level. */
export interface AiSoundMeasures {
  loudness: number | null;
  silences: [number, number][];
  clipped: [number, number][];
  jumps: { at: number; db: number }[];
}

/** What the reader refuses, by name: a fragmented MP4, a file with no index, no sound track, a codec it does not read, a damaged index, a sound too long. */
class Unread extends Error {
  constructor(readonly code: "fragmented" | "no_index" | "no_audio" | "codec" | "malformed" | "too_long", message: string) {
    super(message);
    this.name = "Unread";
  }
}

/** Bytes of the picked file, read a range at a time. */
interface Reader {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}
const fileReader = (file: Blob): Reader => ({
  size: file.size,
  read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
});

/** The largest index (`moov`) read: a long phone video's is a few megabytes. */
const mostIndexBytes = 64 * 1024 * 1024;
/** The most of the file read at once while taking its sound out: chunks close together are read together, never past it. */
const windowBytes = 8 * 1024 * 1024;
/** Chunks of sound this close together in the file are read in one go, the video between them with them. */
const gapBytes = 64 * 1024;
const adtsRates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const fourcc = (bytes: Uint8Array, at: number) => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);

interface Box {
  type: string;
  body: number;
  end: number;
}

/** The boxes in bytes[start, end), in order; a box running past `end` ends the list. */
function boxes(bytes: Uint8Array, start: number, end: number): Box[] {
  const view = viewOf(bytes), found: Box[] = [];
  for (let at = start; at + 8 <= end;) {
    let size = view.getUint32(at), body = at + 8;
    const type = fourcc(bytes, at + 4);
    if (size === 1) {
      if (at + 16 > end) break;
      size = Number(view.getBigUint64(at + 8));
      body = at + 16;
    } else if (size === 0) size = end - at;
    if (size < body - at || at + size > end) break;
    found.push({ type, body, end: at + size });
    at += size;
  }
  return found;
}
const child = (bytes: Uint8Array, box: Box | undefined, type: string) => box && boxes(bytes, box.body, box.end).find(each => each.type === type);
const children = (bytes: Uint8Array, box: Box | undefined, type: string) => box ? boxes(bytes, box.body, box.end).filter(each => each.type === type) : [];
function must(box: Box | undefined, what: string): Box {
  if (!box) throw new Unread("malformed", `The video's index has no ${what}.`);
  return box;
}

/** The file's index (`moov`), found box by box from the file's start, 16 bytes at a time, and read whole. */
async function findIndex(reader: Reader): Promise<Uint8Array> {
  for (let at = 0; at + 8 <= reader.size;) {
    const head = await reader.read(at, Math.min(16, reader.size - at)), view = viewOf(head);
    let size = view.getUint32(0);
    const type = fourcc(head, 4);
    if (size === 1 && head.byteLength >= 16) size = Number(view.getBigUint64(8));
    else if (size === 0) size = reader.size - at;
    if (size < 8) throw new Unread("malformed", `The box at byte ${at} is damaged.`);
    if (type === "moov") {
      if (size > mostIndexBytes || at + size > reader.size) throw new Unread("malformed", "The video's index is too big or cut short.");
      return reader.read(at, size);
    }
    if (type === "moof") break;
    at += size;
  }
  throw new Unread("no_index", "This file has no MP4 or MOV index.");
}

/** An MPEG-4 descriptor's tag and size (one to four bytes of seven bits each), and where its body starts. */
function descriptor(bytes: Uint8Array, start: number): { tag: number; size: number; body: number } {
  let at = start;
  const tag = bytes[at++]!;
  let size = 0;
  for (let read = 0; read < 4; read++) {
    const byte = bytes[at++]!;
    size = (size << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) break;
  }
  return { tag, size, body: at };
}

/** `esds`: the stream's object type and its decoder's own bytes (an AAC AudioSpecificConfig). */
function readEsds(bytes: Uint8Array, esds: Box): { objectType: number; config: Uint8Array | null } {
  let found = descriptor(bytes, esds.body + 4);
  if (found.tag !== 3) throw new Unread("malformed", "The sound track's esds has no ES descriptor.");
  let at = found.body + 2;
  const flags = bytes[at++]!;
  if (flags & 0x80) at += 2;
  if (flags & 0x40) at += 1 + bytes[at]!;
  if (flags & 0x20) at += 2;
  found = descriptor(bytes, at);
  if (found.tag !== 4) throw new Unread("malformed", "The sound track's esds has no decoder configuration.");
  const objectType = bytes[found.body]!;
  const specific = found.body + 13 < found.body + found.size ? descriptor(bytes, found.body + 13) : null;
  return { objectType, config: specific?.tag === 5 ? bytes.slice(specific.body, specific.body + specific.size) : null };
}

interface AacConfig {
  objectType: number;
  index: number;
  rate: number;
  channelConfig: number;
  sbr: boolean;
}

/** An AAC AudioSpecificConfig: object type, sampling index and rate, channel configuration, and whether it is HE-AAC (SBR). */
function readAudioSpecificConfig(config: Uint8Array): AacConfig {
  let bit = 0;
  const take = (count: number) => {
    let value = 0;
    for (let each = 0; each < count; each++, bit++) value = (value << 1) | ((config[bit >> 3]! >> (7 - (bit & 7))) & 1);
    return value;
  };
  const objectType = () => {
    const type = take(5);
    return type === 31 ? 32 + take(6) : type;
  };
  let type = objectType();
  const index = take(4);
  const rate = index === 15 ? take(24) : adtsRates[index] ?? 0;
  const channelConfig = take(4);
  let sbr = false;
  if (type === 5 || type === 29) {
    // Explicit SBR: the rate above is the core's; the output's follows, then the core's own object type.
    sbr = true;
    if (take(4) === 15) take(24);
    type = objectType();
  }
  return { objectType: type, index, rate, channelConfig, sbr };
}

interface SampleTable {
  count: number;
  fixed: number;
  sizes: Uint32Array | null;
  offsets: Float64Array;
  runs: { firstChunk: number; perChunk: number }[];
  times: { count: number; delta: number }[];
}

/** A sample table's sizes, chunk offsets, samples per chunk and durations, each list held to the box that holds it. */
function readSampleTable(bytes: Uint8Array, stbl: Box): SampleTable {
  const view = viewOf(bytes);
  const listed = (box: Box, header: number, entry: number) => {
    const count = view.getUint32(box.body + 4 + header - 8);
    if (box.body + header + count * entry > box.end) throw new Unread("malformed", "A sample table runs past its box.");
    return count;
  };
  const stsz = child(bytes, stbl, "stsz");
  if (!stsz) throw new Unread("codec", "The sound track's samples are listed in a form this reader does not read.");
  const fixed = view.getUint32(stsz.body + 4), count = view.getUint32(stsz.body + 8);
  let sizes: Uint32Array | null = null;
  if (!fixed) {
    if (stsz.body + 12 + count * 4 > stsz.end) throw new Unread("malformed", "The sound track's sample sizes run past their box.");
    sizes = new Uint32Array(count);
    for (let each = 0; each < count; each++) sizes[each] = view.getUint32(stsz.body + 12 + 4 * each);
  }
  const stco = child(bytes, stbl, "stco"), co64 = child(bytes, stbl, "co64");
  const offsetsBox = must(stco ?? co64, "chunk offsets");
  const chunks = listed(offsetsBox, 8, stco ? 4 : 8), offsets = new Float64Array(chunks);
  for (let each = 0; each < chunks; each++)
    offsets[each] = stco ? view.getUint32(offsetsBox.body + 8 + 4 * each) : Number(view.getBigUint64(offsetsBox.body + 8 + 8 * each));
  const stsc = must(child(bytes, stbl, "stsc"), "samples per chunk"), runs: SampleTable["runs"] = [];
  for (let each = 0, runCount = listed(stsc, 8, 12); each < runCount; each++)
    runs.push({ firstChunk: view.getUint32(stsc.body + 8 + 12 * each), perChunk: view.getUint32(stsc.body + 12 + 12 * each) });
  const stts = must(child(bytes, stbl, "stts"), "sample durations"), times: SampleTable["times"] = [];
  for (let each = 0, timeCount = listed(stts, 8, 8); each < timeCount; each++)
    times.push({ count: view.getUint32(stts.body + 8 + 8 * each), delta: view.getUint32(stts.body + 12 + 8 * each) });
  return { count, fixed, sizes, offsets, runs, times };
}

/** The edit list's first edits: an empty one delays the sound (`leadSeconds`), a media time skips its start (`skipSeconds`). */
function readEdits(bytes: Uint8Array, trak: Box, movieScale: number, mediaScale: number): { leadSeconds: number; skipSeconds: number } {
  const elst = child(bytes, child(bytes, trak, "edts"), "elst");
  if (!elst) return { leadSeconds: 0, skipSeconds: 0 };
  const view = viewOf(bytes), longTimes = bytes[elst.body] === 1;
  let at = elst.body + 8, leadSeconds = 0;
  for (let each = 0, entries = view.getUint32(elst.body + 4); each < entries && at + (longTimes ? 20 : 12) <= elst.end; each++) {
    const duration = longTimes ? Number(view.getBigUint64(at)) : view.getUint32(at);
    const mediaTime = longTimes ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
    at += longTimes ? 20 : 12;
    if (mediaTime === -1) leadSeconds += duration / movieScale;
    else return { leadSeconds, skipSeconds: mediaTime / mediaScale };
  }
  return { leadSeconds, skipSeconds: 0 };
}

/** A sound track as the reader takes it out: AAC frames as ADTS, integer PCM as WAV, MP3 frames as they are. */
interface Track {
  kind: "aac" | "pcm" | "mp3";
  channels: number;
  sampleRate: number;
  mediaScale: number;
  durationSeconds: number;
  leadSeconds: number;
  skipSeconds: number;
  table: SampleTable;
  aac?: AacConfig;
  bits?: number;
  bigEndian?: boolean;
  bytesPerFrame?: number;
}

/** The file's sound track: the first enabled one, else the first, with what it takes to read and place its samples. */
async function openTrack(reader: Reader): Promise<Track> {
  const bytes = await findIndex(reader), view = viewOf(bytes);
  const moov = must(boxes(bytes, 0, bytes.byteLength)[0], "movie box");
  const mvhd = must(child(bytes, moov, "mvhd"), "movie header");
  const movieScale = view.getUint32(mvhd.body + (bytes[mvhd.body] === 1 ? 20 : 12));
  const sound: { trak: Box; mdia: Box; enabled: boolean }[] = [];
  for (const trak of children(bytes, moov, "trak")) {
    const mdia = child(bytes, trak, "mdia"), hdlr = child(bytes, mdia, "hdlr");
    if (!mdia || !hdlr || fourcc(bytes, hdlr.body + 8) !== "soun") continue;
    const tkhd = child(bytes, trak, "tkhd");
    sound.push({ trak, mdia, enabled: tkhd ? (view.getUint32(tkhd.body) & 1) === 1 : true });
  }
  const picked = sound.find(each => each.enabled) ?? sound[0];
  if (!picked) throw new Unread("no_audio", "This video has no sound track.");
  const { trak, mdia } = picked;
  const mdhd = must(child(bytes, mdia, "mdhd"), "media header"), longTimes = bytes[mdhd.body] === 1;
  const mediaScale = view.getUint32(mdhd.body + (longTimes ? 20 : 12));
  const mediaDuration = longTimes ? Number(view.getBigUint64(mdhd.body + 24)) : view.getUint32(mdhd.body + 16);
  if (!movieScale || !mediaScale) throw new Unread("malformed", "The video's index names no timescale.");
  const stbl = must(child(bytes, child(bytes, mdia, "minf"), "stbl"), "sample table");
  const stsd = must(child(bytes, stbl, "stsd"), "sound description");
  const entry = must(boxes(bytes, stsd.body + 8, stsd.end)[0], "sound description entry");
  const codec = entry.type, start = entry.body;
  // The sound description's fields: ISO's AudioSampleEntry, and QuickTime's versions 1 and 2 with their extra fields.
  const version = view.getUint16(start + 8);
  let channels = view.getUint16(start + 16), bits = view.getUint16(start + 18), sampleRate = view.getUint32(start + 24) >>> 16;
  let bytesPerFrame = 0, floatSamples = false, bigEndian = codec === "twos", extensions = start + 28;
  if (version === 1) {
    bytesPerFrame = view.getUint32(start + 36);
    extensions = start + 44;
  } else if (version === 2) {
    sampleRate = view.getFloat64(start + 32);
    channels = view.getUint32(start + 40);
    bits = view.getUint32(start + 48);
    const flags = view.getUint32(start + 52);
    floatSamples = (flags & 1) === 1;
    bigEndian = (flags & 2) === 2;
    bytesPerFrame = view.getUint32(start + 56);
    extensions = start + 64;
  }
  if (child(bytes, moov, "mvex")) throw new Unread("fragmented", "This video is stored in fragments, which this reader does not read.");
  const table = readSampleTable(bytes, stbl);
  if (!table.count) throw new Unread("fragmented", "This video's samples are stored in fragments, which this reader does not read.");
  const track = { channels, sampleRate, mediaScale, durationSeconds: mediaDuration / mediaScale, ...readEdits(bytes, trak, movieScale, mediaScale), table };
  if (codec === "mp4a") {
    const found = boxes(bytes, extensions, entry.end), wave = found.find(box => box.type === "wave");
    const esds = must(found.find(box => box.type === "esds") ?? child(bytes, wave, "esds"), "AAC description");
    const { objectType, config } = readEsds(bytes, esds);
    if (objectType === 0x69 || objectType === 0x6b) return { ...track, kind: "mp3" };
    if (objectType !== 0x40 && objectType !== 0x66 && objectType !== 0x67)
      throw new Unread("codec", `The sound is MPEG-4 object type 0x${objectType.toString(16)}, which this reader does not read.`);
    const aac = config ? readAudioSpecificConfig(config) : null;
    if (!aac || aac.objectType < 1 || aac.objectType > 4) throw new Unread("codec", "The sound is an AAC that ADTS cannot carry.");
    if (aac.channelConfig === 0) throw new Unread("codec", "The AAC track names its channels in a way this reader does not read.");
    if (aac.index === 15) throw new Unread("codec", "The AAC track's sample rate has no ADTS index.");
    // HE-AAC can be signalled implicitly: an AAC-LC configuration whose track runs at twice its rate, as Apple's encoder writes it.
    return { ...track, kind: "aac", aac: { ...aac, sbr: aac.sbr || mediaScale === 2 * aac.rate }, sampleRate: aac.rate };
  }
  if (["sowt", "twos", "lpcm", "in24", "in32", "fl32", "fl64"].includes(codec)) {
    if (codec === "in24") bits = 24;
    if (codec === "in32") bits = 32;
    if (codec === "fl32" || codec === "fl64") floatSamples = true;
    if (codec === "in24" || codec === "in32") {
      // These QuickTime codecs are big-endian unless an `enda` box says little.
      const enda = child(bytes, boxes(bytes, extensions, entry.end).find(box => box.type === "wave"), "enda");
      bigEndian = !(enda && view.getUint16(enda.body) === 1);
    }
    if (floatSamples || ![16, 24, 32].includes(bits) || !channels)
      throw new Unread("codec", `The sound is ${bits}-bit ${floatSamples ? "float" : "integer"} PCM, which this reader does not read.`);
    return { ...track, kind: "pcm", bits, bigEndian, bytesPerFrame: bytesPerFrame || channels * bits / 8 };
  }
  throw new Unread("codec", `The sound is '${codec}', which this reader does not read.`);
}

/** Each chunk of the track: where it is in the file, its first sample, how many samples it holds and its bytes, in file order. */
function chunkList(track: Track): { offset: number; firstSample: number; samples: number; length: number }[] {
  const { table } = track, list = [];
  for (let chunk = 0, sample = 0, run = 0; chunk < table.offsets.length; chunk++) {
    while (run + 1 < table.runs.length && table.runs[run + 1]!.firstChunk <= chunk + 1) run++;
    const perChunk = table.runs[run]?.perChunk ?? 0;
    let length = 0;
    if (track.kind === "pcm") length = perChunk * track.bytesPerFrame!;
    else for (let each = 0; each < perChunk; each++) length += table.fixed || (table.sizes![sample + each] ?? 0);
    list.push({ offset: table.offsets[chunk]!, firstSample: sample, samples: perChunk, length });
    sample += perChunk;
  }
  return list;
}

function adtsHeader(aac: AacConfig, payload: number): Uint8Array {
  const length = payload + 7, profile = aac.objectType - 1;
  return Uint8Array.of(0xff, 0xf1, (profile << 6) | (aac.index << 2) | (aac.channelConfig >> 2),
    ((aac.channelConfig & 3) << 6) | (length >> 11), (length >> 3) & 0xff, ((length & 7) << 5) | 0x1f, 0xfc);
}

/** A WAV header for `dataBytes` of little-endian integer PCM. */
function wavHeader(channels: number, rate: number, bits: number, dataBytes: number): Uint8Array<ArrayBuffer> {
  const header = new DataView(new ArrayBuffer(44)), block = channels * bits / 8;
  const text = (at: number, value: string) => { for (let each = 0; each < 4; each++) header.setUint8(at + each, value.charCodeAt(each)); };
  text(0, "RIFF");
  header.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, channels, true);
  header.setUint32(24, Math.round(rate), true);
  header.setUint32(28, Math.round(rate) * block, true);
  header.setUint16(32, block, true);
  header.setUint16(34, bits, true);
  text(36, "data");
  header.setUint32(40, dataBytes, true);
  return new Uint8Array(header.buffer);
}

function joined(parts: Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

/** WAV holds integer PCM little-endian: big-endian samples are turned around. */
function littleEndian(track: Track, payload: Uint8Array): Uint8Array {
  if (!track.bigEndian) return payload;
  const step = track.bits! / 8, turned = new Uint8Array(payload.byteLength);
  for (let at = 0; at + step <= payload.byteLength; at += step) for (let each = 0; each < step; each++) turned[at + each] = payload[at + step - 1 - each]!;
  return turned;
}

/** A piece of the track a decoder takes on its own: its bytes, and where it starts and how long it lasts in the track's own time. */
interface Piece {
  bytes: Uint8Array;
  startSeconds: number;
  durationSeconds: number;
}

/**
 * The track's frames in pieces of at most `aiVideoSound.pieceBytes` each, every one placed by its start in the track's own
 * time (before the edit list), since each engine trims or pads a piece's edges in its own way. Chunks close together in the
 * file are read together, in windows of at most `windowBytes`, so at most one window of the video is held at a time.
 */
async function* pieces(reader: Reader, track: Track): AsyncGenerator<Piece> {
  const chunks = chunkList(track), stts = track.table.times;
  let run = 0, runLeft = stts[0]?.count ?? 0, mediaTime = 0;
  const advance = () => {
    while (runLeft === 0 && run + 1 < stts.length) runLeft = stts[++run]!.count;
    mediaTime += stts[run]?.delta ?? 0;
    runLeft--;
  };
  let parts: Uint8Array[] = [], total = 0, startSeconds = 0, frames = 0;
  const flush = (): Piece => {
    const payload = joined(parts, total);
    const bytes = track.kind === "pcm"
      ? joined([wavHeader(track.channels, track.sampleRate, track.bits!, payload.byteLength), littleEndian(track, payload)], payload.byteLength + 44) : payload;
    // How long the piece lasts in the track's own time: a decoder that returns fewer samples dropped them from its start.
    const durationSeconds = track.kind === "pcm" ? frames / track.mediaScale : mediaTime / track.mediaScale - startSeconds;
    parts = [];
    total = 0;
    frames = 0;
    return { bytes, startSeconds, durationSeconds };
  };
  for (let first = 0; first < chunks.length;) {
    let end = first + 1;
    while (end < chunks.length && chunks[end]!.offset >= chunks[end - 1]!.offset
      && chunks[end]!.offset - (chunks[end - 1]!.offset + chunks[end - 1]!.length) <= gapBytes
      && chunks[end]!.offset + chunks[end]!.length - chunks[first]!.offset <= windowBytes) end++;
    const from = chunks[first]!.offset, last = chunks[end - 1]!;
    // A window holds one chunk at the least, which a damaged index could make as big as the file.
    if (last.offset + last.length > reader.size || last.offset + last.length - from > 4 * windowBytes)
      throw new Unread("malformed", "The sound track's chunks run past the file.");
    const window = await reader.read(from, last.offset + last.length - from);
    for (; first < end; first++) {
      const chunk = chunks[first]!;
      let at = chunk.offset - from;
      if (track.kind === "pcm") {
        if (total + chunk.length > aiVideoSound.pieceBytes && total) yield flush();
        if (!total) startSeconds = chunk.firstSample / track.mediaScale;
        parts.push(window.subarray(at, at + chunk.length));
        total += chunk.length;
        frames += chunk.samples;
        continue;
      }
      for (let sample = 0; sample < chunk.samples; sample++) {
        const size = track.table.fixed || (track.table.sizes![chunk.firstSample + sample] ?? 0);
        // An ADTS header counts its frame in 13 bits.
        if (track.kind === "aac" && size + 7 > 0x1fff) throw new Unread("codec", "An AAC frame is larger than ADTS can carry.");
        const frame = window.subarray(at, at + size);
        at += size;
        const wrapped = track.kind === "aac" ? [adtsHeader(track.aac!, size), frame] : [frame];
        const length = wrapped.reduce((sum, part) => sum + part.byteLength, 0);
        if (total + length > aiVideoSound.pieceBytes && total) yield flush();
        if (!total) startSeconds = mediaTime / track.mediaScale;
        parts.push(...wrapped);
        total += length;
        frames++;
        advance();
      }
    }
  }
  if (total) yield flush();
}

/** The browser's offline audio context, where it has one: what decodes a piece, at the rate it is made with. */
const Offline: typeof OfflineAudioContext | undefined = typeof window === "undefined" ? undefined
  : window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;

/** One piece decoded at `aiVideoSound.rate`, by the browser's own decoder (Safari's older one answers by callback alone). */
function decode(bytes: Uint8Array): Promise<AudioBuffer> {
  const context = new Offline!(1, 1, aiVideoSound.rate);
  // The decoder takes its buffer over, so it gets one of its own.
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => {
    const decoding = context.decodeAudioData(buffer, resolve, error => reject(error ?? new Error("The browser could not decode the sound.")));
    decoding?.then(resolve, (error: unknown) => reject(error ?? new Error("The browser could not decode the sound.")));
  });
}

/** Mixes a decoded buffer to one channel into `samples`, its first sample at `at`. */
function place(samples: Int16Array, buffer: AudioBuffer, at: number): void {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel));
  const from = Math.max(0, -at), to = Math.min(buffer.length, samples.length - at);
  for (let each = from; each < to; each++) {
    let sum = 0;
    for (const channel of channels) sum += channel[each]!;
    const value = Math.max(-1, Math.min(1, sum / channels.length));
    samples[at + each] = value < 0 ? value * 32768 : value * 32767;
  }
}

/**
 * An MP4's or a MOV's sound, read out of the file by its index and decoded a piece at a time, each piece placed by its own
 * time. A decoder that answers a piece shorter than its frames last has dropped the codec's start padding itself (Safari
 * drops Apple's 2,112 samples whatever the file says), so that piece starts that much later; not for HE-AAC, whose decoders
 * each shorten or delay a piece in their own way.
 */
async function containerSound(file: Blob, signal: AbortSignal): Promise<AiSoundTrack> {
  const reader = fileReader(file), track = await openTrack(reader), rate = aiVideoSound.rate;
  const seconds = track.durationSeconds - track.skipSeconds + track.leadSeconds;
  if (seconds > aiVideoSound.mostSeconds) throw new Unread("too_long", "This video is too long to hear here.");
  const samples = new Int16Array(Math.max(0, Math.round(seconds * rate)));
  for await (const piece of pieces(reader, track)) {
    if (signal.aborted) throw signal.reason;
    const buffer = await decode(piece.bytes), expected = Math.round(piece.durationSeconds * rate);
    const dropped = !track.aac?.sbr && expected > buffer.length && expected - buffer.length < rate * 0.2 ? expected - buffer.length : 0;
    place(samples, buffer, Math.round((piece.startSeconds - track.skipSeconds + track.leadSeconds) * rate) + dropped);
  }
  return { samples };
}

/** A WebM's sound, which has no index to read it by: the whole file decoded at once, held to `aiVideoSound.wholeBytes` and `wholeSeconds`. */
async function wholeSound(file: Blob, seconds: number): Promise<AiSoundTrack> {
  if (file.size > aiVideoSound.wholeBytes || seconds > aiVideoSound.wholeSeconds) throw new Unread("too_long", "This video is too long to hear here.");
  const buffer = await decode(new Uint8Array(await file.arrayBuffer()));
  const samples = new Int16Array(buffer.length);
  place(samples, buffer, 0);
  return { samples };
}

/** Whether a file starts as a WebM (Matroska's EBML header) does. */
async function isWebm(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
}

/**
 * The picked video's sound, `seconds` long as its player says, as one channel at `aiVideoSound.rate`, or why not: `none`
 * where it has no sound track, `unread` where this browser cannot read it (no audio decoder, a fragmented MP4, a codec the
 * reader does not take, a sound past `aiVideoSound.mostSeconds`, a damaged index or a decoder that refused it). Rejects only
 * where `signal` aborts.
 */
export async function readAiVideoSound(file: Blob, seconds: number, signal: AbortSignal): Promise<AiSoundTrack | AiSoundMissing> {
  if (!Offline) return "unread";
  try {
    return await isWebm(file) ? await wholeSound(file, seconds) : await containerSound(file, signal);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof Unread && error.code === "no_audio") return "none";
    // WebKit refuses a sound it cannot decode with null, not an error.
    console.warn("Foundable AI: this video's sound could not be read here.", error instanceof Unread ? error.code : "decode");
    return "unread";
  }
}

/** Each sound's frame powers, worked out once for both its stretches and its measures. */
const powers = new WeakMap<Int16Array, Float32Array>();

/** The 10 ms frames' power of `samples` (`aiVideoSound.rate` a second), in dBFS. */
function framePower(samples: Int16Array): Float32Array {
  const known = powers.get(samples);
  if (known) return known;
  const frame = aiVideoSound.rate / 100, frames = Math.floor(samples.length / frame), power = new Float32Array(frames);
  for (let each = 0; each < frames; each++) {
    let sum = 0;
    for (let at = each * frame; at < (each + 1) * frame; at++) sum += (samples[at]! / 32768) ** 2;
    power[each] = 10 * Math.log10(sum / frame + 1e-12);
  }
  powers.set(samples, power);
  return power;
}

/** The loudness in dBFS of `count` 10 ms frames from `from`. */
function windowPower(power: Float32Array, from: number, count: number): number {
  let sum = 0;
  for (let each = from; each < from + count; each++) sum += 10 ** (power[each]! / 10);
  return 10 * Math.log10(sum / count + 1e-12);
}

/**
 * Where a stretch ending near `around` (in samples) is cut: the start of the quietest 100 ms within `aiVideoSound.cutSlackSeconds`
 * of it, so a word is seldom cut in two.
 */
function quietest(power: Float32Array, around: number): number {
  const frame = aiVideoSound.rate / 100, slack = aiVideoSound.cutSlackSeconds * 100, centre = Math.round(around / frame);
  let best = centre, bestPower = Infinity;
  for (let each = Math.max(0, centre - slack); each <= Math.min(power.length - 10, centre + slack); each++) {
    const level = windowPower(power, each, 10);
    if (level < bestPower) {
      best = each;
      bestPower = level;
    }
  }
  return best * frame;
}

/**
 * A video's sound cut into stretches of about `aiVideoSound.stretchSeconds`, each at its quietest moment near its end, the
 * last taking what is left (at most `stretchSeconds` and `cutSlackSeconds` together): each one's place in the video and its
 * 16-bit mono WAV, which is what the route has written down.
 */
export function aiSoundStretches(track: AiSoundTrack): AiSoundStretch[] {
  const { samples } = track, rate = aiVideoSound.rate, power = framePower(samples), stretches: AiSoundStretch[] = [];
  const longest = (aiVideoSound.stretchSeconds + aiVideoSound.cutSlackSeconds) * rate;
  for (let start = 0; start < samples.length;) {
    const end = samples.length - start <= longest ? samples.length
      : Math.min(start + longest, Math.max(start + rate, quietest(power, start + aiVideoSound.stretchSeconds * rate)));
    const data = samples.subarray(start, end);
    stretches.push({ from: start / rate, to: end / rate, wav: new Blob([wavHeader(1, rate, 16, data.byteLength), data], { type: "audio/wav" }) });
    start = end;
  }
  return stretches;
}

/**
 * A video's sound measured: the average loudness of its sounding seconds; each quiet stretch (100 ms windows under -50 dBFS
 * for a second or more); each clipped one (100 ms windows where at least 5% of samples reach 90% of full scale, as a
 * clipped wave's flat tops still do once a codec and a resampler round them, where speech reaches it only in single peaks);
 * and each jump in level (the median loudness of 5 s against the 5 s before, quiet seconds left out, 10 dB or more). At
 * most `aiVideoSound.listed` of each.
 */
export function aiSoundMeasures(track: AiSoundTrack): AiSoundMeasures {
  const { samples } = track, rate = aiVideoSound.rate, power = framePower(samples), windows = Math.floor(power.length / 10);
  const perSecond: number[] = [];
  for (let second = 0; second < Math.floor(power.length / 100); second++) perSecond.push(windowPower(power, second * 100, 100));
  const sounding = perSecond.filter(level => level > -50);
  const loudness = sounding.length ? Math.round(10 * Math.log10(sounding.reduce((sum, level) => sum + 10 ** (level / 10), 0) / sounding.length) * 10) / 10 : null;
  const silences: [number, number][] = [], clipped: [number, number][] = [];
  const span = rate / 10;
  for (let window = 0, quietFrom = -1, hotFrom = -1; window <= windows; window++) {
    const quiet = window < windows && windowPower(power, window * 10, 10) < -50;
    if (quiet && quietFrom < 0) quietFrom = window;
    if (!quiet && quietFrom >= 0) {
      if (window - quietFrom >= 10 && silences.length < aiVideoSound.listed) silences.push([quietFrom / 10, window / 10]);
      quietFrom = -1;
    }
    let hot = false;
    if (window < windows) {
      let loud = 0;
      for (let at = window * span; at < (window + 1) * span; at++) if (Math.abs(samples[at]!) >= 0.9 * 32768) loud++;
      hot = loud >= span * 0.05;
    }
    if (hot && hotFrom < 0) hotFrom = window;
    if (!hot && hotFrom >= 0) {
      if (clipped.length < aiVideoSound.listed) clipped.push([hotFrom / 10, window / 10]);
      hotFrom = -1;
    }
  }
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const jumps: AiSoundMeasures["jumps"] = [];
  for (let second = 5, last = -Infinity; second + 5 <= perSecond.length && jumps.length < aiVideoSound.listed; second++) {
    const before = perSecond.slice(second - 5, second).filter(level => level > -50);
    const after = perSecond.slice(second, second + 5).filter(level => level > -50);
    if (before.length < 3 || after.length < 3) continue;
    const was = median(before), change = median(after) - was;
    if (Math.abs(change) < 10 || second - last < 5) continue;
    // The medians move as soon as most of the 5 s after have changed, up to two seconds early: the jump is at the first
    // sounding second that moved at least half of it.
    let at = second;
    while (at < second + 4 && !(perSecond[at]! > -50 && Math.abs(perSecond[at]! - was) >= Math.abs(change) / 2)) at++;
    jumps.push({ at, db: Math.round(change * 10) / 10 });
    last = at;
  }
  return { loudness, silences, clipped, jumps };
}
