// Image dimension probing (Brand Motion performance, 2026-12-05).
//
// Generated sites lazy-load their photos, but no <img> carried width or
// height, so every photo that loaded below the fold pushed the page
// down: a measured 0.88 CLS on a regenerated bike-shop site, all of it
// from lazy gallery photos with no reserved space (the new scene-assemble
// motion sets transforms only and contributed 0). The base CSS already
// has `img { max-width: 100%; height: auto }`, so width+height attributes
// reserve the aspect ratio and the shift goes away.
//
// This probes dimensions from the image bytes themselves — no dependency
// (no sharp in the server bundle) and no extra fetch: buildSite already
// holds the buffer for every photo it ships. JPEG, PNG, WebP and GIF
// cover everything Openverse serves; anything else returns null and the
// build ships the <img> without dimensions, exactly as before (fail-open).
// Pure and synchronous: safe to call per image at build time.

/**
 * @param {Uint8Array | Buffer | unknown} buf
 * @returns {{ width: number; height: number } | null}
 */
export function probeImageSize(buf) {
  if (!buf || typeof buf.length !== "number" || buf.length < 10) return null;
  /** @type {Uint8Array} */
  const b = buf;
  const sane = (w, h) => Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 100000 && h <= 100000
    ? { width: w, height: h }
    : null;

  // PNG: 8-byte signature, then IHDR (width BE32 @16, height BE32 @20).
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const w = (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19];
    const h = (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23];
    return sane(w >>> 0, h >>> 0);
  }

  // GIF: "GIF87a"/"GIF89a", width LE16 @6, height LE16 @8.
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    return sane(b[6] | (b[7] << 8), b[8] | (b[9] << 8));
  }

  // WebP: "RIFF" + size + "WEBP", then VP8X / VP8 / VP8L chunks.
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === "VP8X" && b.length >= 30) {
      // Width-1 LE24 @24, height-1 LE24 @27 (canvas size, +1).
      return sane((b[24] | (b[25] << 8) | (b[26] << 16)) + 1, (b[27] | (b[28] << 8) | (b[29] << 16)) + 1);
    }
    if (chunk === "VP8 " && b.length >= 30) {
      // Lossy frame header: 14-bit width/height LE16 @26/@28.
      return sane(b[26] | ((b[27] & 0x3f) << 8), b[28] | ((b[29] & 0x3f) << 8));
    }
    if (chunk === "VP8L" && b.length >= 25) {
      // Lossless header: 32-bit LE @21 packs width-1 (bits 0-13) and
      // height-1 (bits 14-27).
      const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return sane((v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1);
    }
    return null;
  }

  // JPEG: SOI FF D8, then segments until a SOF0/1/2 marker, which
  // carries height BE16 then width BE16 after its length + precision.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let off = 2;
    while (off + 4 <= b.length) {
      if (b[off] !== 0xff) return null;
      const marker = b[off + 1];
      if (marker === 0xda) return null; // SOS: compressed data follows.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { off += 2; continue; } // Standalone markers have no length.
      const len = (b[off + 2] << 8) | b[off + 3];
      if (len < 2 || off + 2 + len > b.length) return null;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        if (len < 7) return null;
        const h = (b[off + 5] << 8) | b[off + 6];
        const w = (b[off + 7] << 8) | b[off + 8];
        return sane(w, h);
      }
      off += 2 + len;
    }
    return null;
  }

  return null;
}
