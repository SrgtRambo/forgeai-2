// Mean luminance of an image, from raw bytes, with no dependency.
//
// The hero-photo picker (R10) needs to know whether a candidate photo is
// a dark close-up before it leads a store. There is no image-processing
// dependency in package.json, and adding one (sharp) just to measure
// brightness would pull a native binary into every generation — so this
// module decodes just enough of the image to estimate brightness:
//
// - JPEG (baseline and progressive): the DC coefficient of each 8x8
//   block is the block's mean, up to quantisation — DC * quant[0] / 8
//   + 128 is the block mean pixel value, so averaging the Y (first)
//   component's DC coefficients over the whole image gives the mean
//   luminance without a full IDCT. A progressive file carries its DC
//   coefficients in a first scan with no AC data (Ss=0, Se=0); that
//   scan decodes the same way, DC-only, with the successive-
//   approximation bit shift applied when the encoder used one.
//   16-bit quant tables and 4-component (CMYK) frames return null
//   instead.
// - PNG: inflate + unfilter, then average the Rec. 601 luma of every
//   pixel. Only 8-bit, non-interlaced PNGs are supported.
//
// Every failure mode returns null (fail open): a photo whose brightness
// cannot be measured is treated as unknown, never as dark. The caller
// decides what null means — the hero/product slots treat it as "no
// measurement, accept", so a parse failure can never block a generation
// that has no other problem.
import { inflateSync } from "node:zlib";

/** Mean luminance 0-255 of the image bytes, or null when it cannot be measured. */
export function meanLuminance(bytes: Uint8Array): number | null {
  if (bytes.length < 2) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegDcMean(bytes);
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return pngMean(bytes);
  }
  return null;
}

// ---------------------------------------------------------------- JPEG ----

interface HuffTable {
  /** Key (length << 16) | code -> symbol. */
  map: Map<number, number>;
}

function buildHuff(counts: Uint8Array, values: Uint8Array): HuffTable | null {
  const map = new Map<number, number>();
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < counts[len - 1]!; i++) {
      if (k >= values.length) return null;
      map.set((len << 16) | code, values[k++]!);
      code++;
    }
    code <<= 1;
  }
  return { map };
}

/** Bit reader over JPEG scan data: 0xFF00 unstuffs to a data 0xFF byte, and
 *  any other 0xFF-prefixed marker ends the stream (returns null). */
class BitReader {
  private pos: number;
  private bitBuf = 0;
  private bitCnt = 0;
  constructor(
    private readonly data: Uint8Array,
    start: number,
  ) {
    this.pos = start;
  }
  private nextByte(): number | null {
    if (this.pos >= this.data.length) return null;
    const b = this.data[this.pos++]!;
    if (b === 0xff) {
      const n = this.data[this.pos];
      if (n === 0x00) {
        this.pos++;
        return 0xff;
      }
      // A marker (EOI, RSTn, …) — rewind so the caller can see it.
      this.pos--;
      return null;
    }
    return b;
  }
  readBit(): number | null {
    if (this.bitCnt === 0) {
      const b = this.nextByte();
      if (b === null) return null;
      this.bitBuf = b;
      this.bitCnt = 8;
    }
    this.bitCnt--;
    return (this.bitBuf >> this.bitCnt) & 1;
  }
  readBits(n: number): number | null {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const bit = this.readBit();
      if (bit === null) return null;
      v = (v << 1) | bit;
    }
    return v;
  }
  align(): void {
    this.bitCnt = 0;
  }
  /** After aligning, expect an RSTn marker; false when it is not there. */
  skipRestart(): boolean {
    this.align();
    if (this.pos + 1 >= this.data.length) return false;
    if (this.data[this.pos] !== 0xff) return false;
    const m = this.data[this.pos + 1]!;
    if (m < 0xd0 || m > 0xd7) return false;
    this.pos += 2;
    return true;
  }
}

function decodeSymbol(reader: BitReader, table: HuffTable): number | null {
  let code = 0;
  for (let len = 1; len <= 16; len++) {
    const bit = reader.readBit();
    if (bit === null) return null;
    code = (code << 1) | bit;
    const sym = table.map.get((len << 16) | code);
    if (sym !== undefined) return sym;
  }
  return null;
}

function extend(v: number, size: number): number {
  if (size === 0) return 0;
  return v < 1 << (size - 1) ? v - (1 << size) + 1 : v;
}

interface JpegComponent {
  id: number;
  h: number;
  v: number;
  q: number;
}

function jpegDcMean(bytes: Uint8Array): number | null {
  const quant = new Map<number, number[]>();
  const huffDC = new Map<number, HuffTable>();
  const huffAC = new Map<number, HuffTable>();
  let frame: { width: number; height: number; components: JpegComponent[] } | null = null;
  let restartInterval = 0;
  let scan: { components: { id: number; dc: number; ac: number }[]; start: number; dcOnly: boolean; dcScale: number } | null = null;

  let pos = 2;
  while (pos + 1 < bytes.length) {
    if (bytes[pos] !== 0xff) return null;
    let marker = bytes[pos + 1]!;
    while (marker === 0xff) {
      pos++;
      marker = bytes[pos + 1]!;
    }
    if (marker === 0xd8) {
      pos += 2;
      continue;
    }
    if (marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pos += 2;
      continue;
    }
    if (pos + 4 > bytes.length) return null;
    const len = (bytes[pos + 2]! << 8) | bytes[pos + 3]!;
    if (len < 2 || pos + 2 + len > bytes.length) return null;
    const seg = bytes.subarray(pos + 4, pos + 2 + len);
    if (marker === 0xdb) {
      // Quantisation tables (possibly several in one segment).
      let i = 0;
      while (i < seg.length) {
        const pq = seg[i]! >> 4;
        const tq = seg[i]! & 15;
        if (pq !== 0) return null; // 16-bit tables: fail open
        if (i + 65 > seg.length) return null;
        quant.set(tq, Array.from(seg.subarray(i + 1, i + 65)));
        i += 65;
      }
    } else if (marker === 0xc0 || marker === 0xc2) {
      // Baseline (SOF0) and progressive (SOF2) share the frame layout;
      // the scans differ, and the SOS below tells them apart.
      if (seg.length < 6) return null;
      const precision = seg[0]!;
      if (precision !== 8) return null;
      const height = (seg[1]! << 8) | seg[2]!;
      const width = (seg[3]! << 8) | seg[4]!;
      const n = seg[5]!;
      if (n < 1 || n > 3 || seg.length < 6 + n * 3) return null;
      const components: JpegComponent[] = [];
      for (let j = 0; j < n; j++) {
        components.push({
          id: seg[6 + j * 3]!,
          h: seg[7 + j * 3]! >> 4,
          v: seg[7 + j * 3]! & 15,
          q: seg[8 + j * 3]!,
        });
      }
      frame = { width, height, components };
    } else if (marker === 0xc4) {
      let i = 0;
      while (i < seg.length) {
        if (i + 17 > seg.length) return null;
        const tc = seg[i]! >> 4;
        const th = seg[i]! & 15;
        const counts = seg.subarray(i + 1, i + 17);
        let total = 0;
        for (const c of counts) total += c;
        if (i + 17 + total > seg.length) return null;
        const table = buildHuff(counts, seg.subarray(i + 17, i + 17 + total));
        if (!table) return null;
        (tc === 0 ? huffDC : huffAC).set(th, table);
        i += 17 + total;
      }
    } else if (marker === 0xdd) {
      if (seg.length < 2) return null;
      restartInterval = (seg[0]! << 8) | seg[1]!;
    } else if (marker === 0xda) {
      const n = seg[0]!;
      if (seg.length < 4 + n * 2) return null;
      const components = [];
      for (let j = 0; j < n; j++) {
        components.push({
          id: seg[1 + j * 2]!,
          dc: seg[2 + j * 2]! >> 4,
          ac: seg[2 + j * 2]! & 15,
        });
      }
      // Spectral selection: Ss>0 means this scan carries AC data only
      // (a progressive refinement scan) — the DC coefficients live in
      // an earlier scan we did not decode, so fail open. Se==0 is a
      // DC-only scan (baseline has Se=63, progressive DC has Se=0):
      // decode DC coefficients and skip the AC pass. Al is the
      // successive-approximation shift on the DC values.
      const ss = seg[1 + n * 2]!;
      const se = seg[2 + n * 2]!;
      const ahAl = seg[3 + n * 2]!;
      if (ss > 0) return null;
      scan = {
        components,
        start: pos + 2 + len,
        dcOnly: se === 0,
        dcScale: se === 0 ? 1 << (ahAl & 15) : 1,
      };
      break;
    }
    pos += 2 + len;
  }
  if (!frame || !scan) return null;

  const reader = new BitReader(bytes, scan.start);
  const prevDc = new Array<number>(scan.components.length).fill(0);
  const hMax = Math.max(...frame.components.map((c) => c.h));
  const vMax = Math.max(...frame.components.map((c) => c.v));
  const mcusX = Math.ceil(frame.width / (8 * hMax));
  const mcusY = Math.ceil(frame.height / (8 * vMax));
  let ySum = 0;
  let yBlocks = 0;
  let mcu = 0;
  for (let my = 0; my < mcusY; my++) {
    for (let mx = 0; mx < mcusX; mx++) {
      if (restartInterval > 0 && mcu > 0 && mcu % restartInterval === 0) {
        if (!reader.skipRestart()) return null;
        prevDc.fill(0);
      }
      for (let ci = 0; ci < scan.components.length; ci++) {
        const sc = scan.components[ci]!;
        const fc = frame.components.find((c) => c.id === sc.id);
        if (!fc) return null;
        const dcTable = huffDC.get(sc.dc);
        const q = quant.get(fc.q);
        if (!dcTable || !q) return null;
        for (let b = 0; b < fc.h * fc.v; b++) {
          const cat = decodeSymbol(reader, dcTable);
          if (cat === null) return null;
          let diff = 0;
          if (cat > 0) {
            const bits = reader.readBits(cat);
            if (bits === null) return null;
            diff = extend(bits, cat);
          }
          prevDc[ci] = prevDc[ci]! + diff;
          if (ci === 0) {
            // DC is the level-shifted block mean: mean = DC*Q/8 + 128.
            // In a progressive DC scan the stored DC is shifted right
            // by Al (successive approximation), so scale it back.
            ySum += (prevDc[ci]! * scan.dcScale * q[0]!) / 8 + 128;
            yBlocks++;
          }
          // Skip the AC coefficients of this block — a DC-only scan
          // (progressive first scan) has none, and its AC tables are
          // defined in DHT segments after this SOS, so they are only
          // looked up here, on the path that needs them.
          if (scan.dcOnly) continue;
          const acTable = huffAC.get(sc.ac);
          if (!acTable) return null;
          let k = 1;
          while (k < 64) {
            const sym = decodeSymbol(reader, acTable);
            if (sym === null) return null;
            const run = sym >> 4;
            const size = sym & 15;
            if (size === 0) {
              if (run === 15) {
                k += 16;
                continue;
              }
              break; // end of block
            }
            k += run + 1;
            if (k > 64) return null;
            if (reader.readBits(size) === null) return null;
          }
        }
      }
      mcu++;
    }
  }
  if (yBlocks === 0) return null;
  return Math.round(Math.max(0, Math.min(255, ySum / yBlocks)));
}

// ----------------------------------------------------------------- PNG ----

function u32be(bytes: Uint8Array, off: number): number {
  return (
    ((bytes[off]! << 24) |
      (bytes[off + 1]! << 16) |
      (bytes[off + 2]! << 8) |
      bytes[off + 3]!) >>>
    0
  );
}

function pngMean(bytes: Uint8Array): number | null {
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (pos + 8 <= bytes.length) {
    const len = u32be(bytes, pos);
    const type = String.fromCharCode(
      bytes[pos + 4]!,
      bytes[pos + 5]!,
      bytes[pos + 6]!,
      bytes[pos + 7]!,
    );
    if (pos + 12 + len > bytes.length) return null;
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      if (data.length < 13) return null;
      width = u32be(data, 0);
      height = u32be(data, 4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      if (data[12] !== 0) return null; // interlaced: fail open
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }
  if (!width || !height || bitDepth !== 8) return null;
  const channelsByType: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsByType[colorType];
  if (!channels) return null;
  if (colorType === 3 && !palette) return null;
  let raw: Buffer;
  try {
    const joined = Buffer.concat(idat.map((d) => Buffer.from(d)));
    raw = inflateSync(joined);
  } catch {
    return null;
  }
  const stride = width * channels;
  const rowBytes = stride + 1;
  if (raw.length < rowBytes * height) return null;
  let sum = 0;
  let count = 0;
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const row = raw.subarray(y * rowBytes, (y + 1) * rowBytes);
    const filter = row[0]!;
    const out = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels]! : 0;
      const b = prev[x]!;
      const c = x >= channels ? prev[x - channels]! : 0;
      const v = row[1 + x]!;
      let p: number;
      switch (filter) {
        case 0:
          p = v;
          break;
        case 1:
          p = (v + a) & 255;
          break;
        case 2:
          p = (v + b) & 255;
          break;
        case 3:
          p = (v + ((a + b) >> 1)) & 255;
          break;
        case 4: {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          p = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
          break;
        }
        default:
          return null;
      }
      out[x] = p;
    }
    prev = out;
    for (let x = 0; x < width; x++) {
      if (colorType === 0 || colorType === 4) {
        sum += out[x * channels]!;
        count++;
      } else if (colorType === 3) {
        const idx = out[x]! * 3;
        if (idx + 2 >= palette!.length) return null;
        sum +=
          0.299 * palette![idx]! +
          0.587 * palette![idx + 1]! +
          0.114 * palette![idx + 2]!;
        count++;
      } else {
        sum +=
          0.299 * out[x * channels]! +
          0.587 * out[x * channels + 1]! +
          0.114 * out[x * channels + 2]!;
        count++;
      }
    }
  }
  if (count === 0) return null;
  return Math.round(sum / count);
}
