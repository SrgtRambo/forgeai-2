// Collect the image inputs buildSite expects for a brief, mirroring the
// rebuild job: stock slots are resolved (and downloaded) on demand;
// customer uploads and URL images come out of storage as buffers. Used
// by the rebuild path's consumers that need the same assembly — notably
// the ZIP export (transfer) route.

import { resolveAndDownload } from "../images/resolve.js";

export async function collectBriefImages({ db, briefId, spec, unsplash, pexels, openverse, commons, storageGet }) {
  const assetRows = await db.query(
    `select slot_id, source, storage_key, credit from site_image_assets where brief_id = $1`,
    [briefId],
  );
  const images = [];
  for (const asset of assetRows) {
    if (asset.source === "stock") {
      const slot = spec.images?.find((i) => i.id === asset.slot_id);
      if (!slot) continue;
      const result = await resolveAndDownload({
        slot,
        destPath: `/tmp/${briefId}-${asset.slot_id}.jpg`,
        unsplash,
        pexels,
        openverse,
        commons,
      });
      if (result.filePath) {
        images.push({
          id: asset.slot_id,
          slot: asset.slot_id,
          source: "stock",
          filePath: result.filePath,
          credit: result.credit,
        });
      }
    } else if (asset.source === "upload" || asset.source === "url") {
      const obj = await storageGet(asset.storage_key);
      if (obj) {
        images.push({
          id: asset.slot_id,
          slot: asset.slot_id,
          source: asset.source,
          filePath: `assets/images/${asset.slot_id}.jpg`,
          credit: asset.credit || {},
          _buffer: obj.buffer,
        });
      }
    }
  }
  return images;
}
