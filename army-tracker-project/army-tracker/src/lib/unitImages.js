// "Export unit images" (Settings): bundles every photo used by an owned unit
// into one .zip, each entry named "<unit name>_preview.<ext>". The photos are
// the per-owned-unit "library" images from collection.js, stored as compressed
// JPEG data URLs — so this is really "name + bytes extraction", not image
// decoding: the filename suffix comes straight from the data URL's own MIME
// type and the body is its base64 payload.

import JSZip from "jszip";
import { loadOwned, loadOwnedPhotos } from "./collection.js";

// Filesystem-safe unit name: strip the characters that break a path on at
// least one of Windows/macOS/Linux (/ : * ? " < > | and control chars), keep
// spaces and everything else. Falls back to "unit" if nothing is left, so the
// entry always keeps its "_preview" suffix.
export function sanitizeUnitName(name) {
  const stripped = String(name ?? "")
    .replace(/[/:*?"<>|\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || "unit";
}

// A data URL ("data:image/jpeg;base64,....") -> { ext, bytes } as a Uint8Array.
// Returns null for anything that isn't a base64 data URL (a stray http(s) URL
// or an unparsable value), so the caller can skip it rather than write junk.
export function decodeDataUrl(dataUrl) {
  const match = /^data:([^;,]+)?(?:;base64)?,/i.exec(String(dataUrl ?? ""));
  if (!match) return null;
  const mime = (match[1] || "").toLowerCase();
  const ext = mime.replace(/^image\//, "") || "img";
  const body = String(dataUrl).slice(match[0].length);
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { ext, bytes };
}

// The zip entries to write: one per owned unit that has a photo. Units sharing
// the exact same image data are deduplicated (first name wins), and names that
// collide after sanitising get " (2)", " (3)"… appended so nothing overwrites
// anything else in the archive.
export function buildImageEntries(catalog, ownedPhotos) {
  const byData = new Map(); // data URL -> first unit name that used it
  const usedNames = new Set();
  const entries = [];

  for (const [catalogId, dataUrl] of ownedPhotos) {
    const unit = catalog.find((c) => c.id === catalogId);
    if (!unit || !dataUrl) continue;
    const decoded = decodeDataUrl(dataUrl);
    if (!decoded) continue;

    let name = sanitizeUnitName(unit.name);
    let bytes = decoded.bytes;
    if (byData.has(dataUrl)) {
      // Same image already in the zip — one entry is enough, first name wins.
      continue;
    }
    byData.set(dataUrl, name);
    const base = name;
    let n = 2;
    while (usedNames.has(name)) name = `${base} (${n++})`;
    usedNames.add(name);
    entries.push({ name: `${name}_preview.${decoded.ext}`, bytes });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

// Builds the zip and returns it as a Blob. Throws when no owned unit has a
// usable photo — Settings shows that as its error line instead of downloading
// an empty archive.
export async function buildUnitImagesZip(catalog, ownedPhotos) {
  const entries = buildImageEntries(catalog, ownedPhotos);
  if (entries.length === 0) throw new Error("No unit images to export yet.");
  const zip = new JSZip();
  for (const entry of entries) zip.file(entry.name, entry.bytes);
  return await zip.generateAsync({ type: "blob" });
}

// One-call version for the UI: reads the owned units + their photos from
// storage and zips them.
export async function exportUnitImagesZip(catalog) {
  const owned = await loadOwned();
  const photos = owned.size ? await loadOwnedPhotos([...owned.keys()]) : new Map();
  return await buildUnitImagesZip(catalog, photos);
}