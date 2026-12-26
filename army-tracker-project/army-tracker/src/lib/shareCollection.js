// Exporting/importing the My Units collection (owned counts + each owned
// unit's library photo) as one standalone JSON file, so a collection can be
// moved from one device to another. Same idea as shareArmy.js: no server, the
// native Share sheet (or a browser download) does the transport, and photos
// travel inline as the compressed data URLs they're already stored as.

import { loadOwned, saveOwned, loadOwnedPhotos, setOwnedPhoto } from "./collection.js";
import { shareJsonFile } from "./shareArmy.js";

const KIND = "army-tracker-collection";
const VERSION = 1;

// Units are keyed by catalog id, but name + faction ride along so the import
// can still find a unit whose id changed between data syncs (or between two
// devices on different data versions).
export async function collectionExportPayload(catalog) {
  const owned = await loadOwned();
  if (owned.size === 0) throw new Error("No owned units to export yet.");
  const photos = await loadOwnedPhotos([...owned.keys()]);
  const units = [...owned.entries()].map(([id, qty]) => {
    const cat = catalog.find((c) => c.id === id);
    const unit = { id, qty };
    if (cat) { unit.name = cat.name; unit.faction = cat.faction; }
    const photo = photos.get(id);
    if (photo) unit.photo = photo;
    return unit;
  });
  return { kind: KIND, version: VERSION, exportedAt: new Date().toISOString(), units };
}

export async function shareCollection(catalog) {
  const payload = await collectionExportPayload(catalog);
  const date = payload.exportedAt.slice(0, 10);
  await shareJsonFile(JSON.stringify(payload), "My Units", `my-units-${date}.armytracker.json`, "Share my units");
  return payload.units.length;
}

export function parseCollectionImport(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("That doesn't look like a valid My Units file.");
  }
  if (!payload || payload.kind !== KIND || !Array.isArray(payload.units)) {
    if (payload && payload.kind === "army-tracker-army") {
      throw new Error("That's an army list. Import it from the Armies tab instead.");
    }
    throw new Error("That file isn't a My Units export.");
  }
  if (payload.units.length === 0) throw new Error("That file has no units in it.");
  return payload.units;
}

const norm = (s) => String(s ?? "").trim().toLowerCase();

// Match imported units against this device's catalog: by id first, then by
// name + faction. Returns { matched: [{ id, qty, photo, name, faction }],
// unmatched: [imported unit] } with duplicate ids folded together.
export function matchCollectionImport(units, catalog) {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  const byName = new Map(catalog.map((c) => [`${norm(c.faction)}|${norm(c.name)}`, c]));
  const merged = new Map();
  const unmatched = [];
  for (const u of units) {
    const qty = Math.max(0, Math.floor(Number(u?.qty) || 0));
    if (!u || qty === 0) continue;
    const cat = byId.get(u.id) || byName.get(`${norm(u.faction)}|${norm(u.name)}`);
    if (!cat) { unmatched.push(u); continue; }
    const photo = typeof u.photo === "string" && u.photo.startsWith("data:") ? u.photo : undefined;
    const prev = merged.get(cat.id);
    merged.set(cat.id, {
      id: cat.id, name: cat.name, faction: cat.faction,
      qty: (prev?.qty || 0) + qty,
      photo: prev?.photo || photo,
    });
  }
  return { matched: [...merged.values()], unmatched };
}

// Merge matched units into this device's collection. Counts keep whichever is
// higher (so importing the same file twice doesn't double anything), and a
// photo in the file replaces the one on this device. Returns the new owned
// Map and a Map of the photos that were written, for App state, plus how many photos
// didn't fit in storage.
export async function importCollection(matched) {
  const owned = await loadOwned();
  const written = new Map();
  let failed = 0;
  for (const u of matched) {
    owned.set(u.id, Math.max(owned.get(u.id) || 0, u.qty));
  }
  await saveOwned(owned);
  for (const u of matched) {
    if (!u.photo) continue;
    if (await setOwnedPhoto(u.id, u.photo)) written.set(u.id, u.photo);
    else failed++;
  }
  return { owned, photos: written, failedPhotos: failed };
}
