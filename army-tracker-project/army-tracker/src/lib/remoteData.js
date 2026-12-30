// Keeps the native (Capacitor) app's rules data current without needing a
// new APK build every time Wahapedia/40kdc-data changes. The catalog/
// detachments/stratagems/dispositions JSON bundled into the APK is frozen
// at build time, but scripts/sync-data.mjs already keeps the GitHub Pages
// deploy fresh (weekly, see .github/workflows/sync-data.yml) — so on native
// platforms this fetches that same live data on each app open and, if it's
// newer than what's currently loaded, swaps it in and caches it so the
// next launch starts from the fresher copy even offline. The web/PWA build
// doesn't need this: it's already served fresh on every visit.
//
// The cache lives in app-private files (@capacitor/filesystem), not
// window.storage: on native that's the WebView's localStorage, capped at
// ~5MB, and catalog.json alone is over that — writes failed silently, which
// left an older cached copy in place that then shadowed even a newer APK's
// bundled data. A cached copy is only used when it's newer than what this
// APK bundles, so installing a new build always starts from at least its
// own data.

import { Capacitor } from "@capacitor/core";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { withBase } from "./paths.js";

const REMOTE_BASE = "https://wtanne20.github.io/WarhammerGameCompanion";
const CACHE_DIR = "remote-data";
const LEGACY_CACHE_PREFIX = "remote-data:";

const FILES = {
  catalog: "catalog.json",
  detachments: "detachments.json",
  stratagems: "stratagems.json",
  dispositions: "dispositions.json",
  layouts: "layouts.json",
};

async function readCache(key) {
  try {
    const res = await Filesystem.readFile({ path: `${CACHE_DIR}/${key}.json`, directory: Directory.Data, encoding: "utf8" });
    return JSON.parse(res.data);
  } catch {
    return null;
  }
}

async function writeCache(key, value) {
  await Filesystem.writeFile({
    path: `${CACHE_DIR}/${key}.json`, data: JSON.stringify(value),
    directory: Directory.Data, encoding: "utf8", recursive: true,
  });
}

// Earlier builds cached into window.storage; drop those copies so they stop
// eating the localStorage quota that army photos share.
let legacyCleared = false;
async function clearLegacyCache() {
  if (legacyCleared) return;
  legacyCleared = true;
  try {
    for (const key of ["meta", ...Object.keys(FILES)]) await window.storage.delete(LEGACY_CACHE_PREFIX + key);
  } catch { /* best effort */ }
}

// Whether the cached remote pull is newer than this APK's bundled data
// (compared on meta.json's ISO `syncedAt`). Memoized per cache generation —
// reset whenever refreshDataFromRemote writes a new one.
let cacheUsable = null;
function isCacheUsable() {
  if (!cacheUsable) {
    cacheUsable = (async () => {
      await clearLegacyCache();
      const cachedMeta = await readCache("meta");
      if (!cachedMeta?.syncedAt) return false;
      try {
        const res = await fetch(withBase("/data/meta.json"));
        const bundledMeta = res.ok ? await res.json() : null;
        return !bundledMeta?.syncedAt || cachedMeta.syncedAt > bundledMeta.syncedAt;
      } catch {
        return true;
      }
    })();
  }
  return cacheUsable;
}

// Exported so the individual fetchCatalog()/fetchDetachments()/
// fetchStratagems()/fetchDispositions() functions (in catalog.js/
// detachments.js/stratagems.js/dispositions.js — some of which, like
// dispositions, are fetched lazily by their own component rather than
// through App.jsx's boot sequence) can each prefer a previously-cached
// remote pull over the APK-bundled copy, without needing to know anything
// about Capacitor. Always null on web, which is served fresh anyway.
export async function getCachedRemote(key) {
  if (!Capacitor.isNativePlatform()) return null;
  if (!(await isCacheUsable())) return null;
  return readCache(key);
}

// GitHub Pages serves these with a 10-minute max-age, so a plain fetch can
// hand back the WebView's stale copy of meta.json for a while after a
// deploy and miss the update. Always ask the server.
async function fetchRemoteJson(fileName) {
  const res = await fetch(`${REMOTE_BASE}/data/${fileName}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Remote fetch failed for ${fileName}`);
  return res.json();
}

// --- layout PNGs (Wahapedia terrain images) ---------------------------
// The Maps tab's official layout PNGs, cached in a 'maps' directory under
// Directory.Data so they work offline on native. A small manifest
// (maps/index.json: filename -> size) records what's already cached; only
// missing/size-mismatched files are re-downloaded from REMOTE_BASE. Entirely
// best-effort — every failure just means the Maps tab falls back to its SVG
// rendering or shows the image on next open.

const MAPS_DIR = "maps";

async function readMapsManifest() {
  try {
    const res = await Filesystem.readFile({ path: `${MAPS_DIR}/index.json`, directory: Directory.Data, encoding: "utf8" });
    return JSON.parse(res.data);
  } catch {
    return {};
  }
}

async function downloadLayoutImages() {
  const layoutsRes = await fetch(withBase("/data/layouts.json"));
  if (!layoutsRes.ok) throw new Error("Failed to load bundled layouts.json");
  const images = (await layoutsRes.json()).layouts
    .filter((l) => l.image)
    .map((l) => ({ name: l.image.replace(/^images\/layouts\//, ""), size: null }));
  if (!images.length) return;

  const manifest = await readMapsManifest();
  const stale = images.filter((f) => !manifest[f.name]);
  if (!stale.length) return;

  for (const f of stale) {
    const res = await fetch(`${REMOTE_BASE}/images/layouts/${f.name}`);
    if (!res.ok) throw new Error(`Remote fetch failed for ${f.name}`);
    const blob = await res.blob();
    f.size = blob.size;
    await Filesystem.writeFile({ path: `${MAPS_DIR}/${f.name}`, data: await fileToBase64(blob), directory: Directory.Data, recursive: true });
  }
  await Filesystem.writeFile({
    path: `${MAPS_DIR}/index.json`,
    data: JSON.stringify({ ...manifest, ...Object.fromEntries(stale.map((f) => [f.name, f.size])) }),
    directory: Directory.Data, recursive: true,
  });
}

function fileToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// Checks whether the live GitHub Pages data is newer than `currentMeta`; if
// so, pulls it all down, caches it (so fetchCatalog()/etc. pick it up via
// getCachedRemote() from here on), and returns the fresh meta for the
// caller to feed into checkForDataUpdate()'s existing "data updated" notice.
// Returns null if unreachable (offline) or already up to date — safe to
// call on every app open without its own "should I bother" check upstream.
export async function refreshDataFromRemote(currentMeta) {
  // Failures throw (rather than reading as "already up to date") so the
  // Settings "Check now" button can say the check didn't work.
  const remoteMeta = await fetchRemoteJson("meta.json");
  if (!remoteMeta?.syncedAt || remoteMeta.syncedAt === currentMeta?.syncedAt) return null;

  const entries = await Promise.all(
    Object.entries(FILES).map(async ([key, fileName]) => [key, await fetchRemoteJson(fileName)])
  );
  // Data files first, meta last: meta is what marks the cache as complete
  // and current, so a failed or interrupted write never leaves a new meta
  // pointing at old data.
  for (const [key, value] of entries) await writeCache(key, value);
  await writeCache("meta", remoteMeta);
  cacheUsable = null;
  // Layout PNGs for offline use — after the data files, and best-effort:
  // a failed image download shouldn't discard the fresh data above.
  try { await downloadLayoutImages(); } catch { /* best effort */ }
  return remoteMeta;
}
