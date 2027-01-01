// Multi-army persistence on top of the window.storage key/value API
// (see src/storage.js). Schema:
//   armies:index      -> [{ id, name, faction, icon, points, unitCount }, ...]  (cheap to load for a list screen)
//   army:<id>         -> { id, name, faction, units: [...] }  (units never carry `photo` on disk, see saveArmy)
//   photo:<instId>    -> data URL, stored separately since it's large
//   active-army       -> the id of the army the Units/Game Tracker tabs currently show
//
// The index carries a denormalized points/unitCount snapshot (kept in sync
// by saveArmy) so the army list screen never has to load every army's full
// unit list (and every unit's photo) just to show totals. `faction` is fixed
// at creation (a GW army list doesn't change factions) so it isn't re-synced.
//
// loadArmyIndex() transparently migrates the old single-army schema
// (a lone "army:main" key) into this shape the first time it's called;
// migrated armies get faction: null (unknown) and callers handle that
// gracefully (neutral icon, unfiltered unit search).

import { uid } from "./id.js";
import { armyPoints, armyEnhancementPoints, refreshUnits } from "./catalog.js";
import { forgetArmyGrant } from "./agentAccess.js";

const INDEX_KEY = "armies:index";
const ACTIVE_KEY = "active-army";
const armyKey = (id) => `army:${id}`;
const photoKey = (instId) => `photo:${instId}`;

async function readJson(key, fallback) {
  try {
    const res = await window.storage.get(key);
    return res && res.value ? JSON.parse(res.value) : fallback;
  } catch {
    return fallback;
  }
}

async function writeJson(key, value) {
  await window.storage.set(key, JSON.stringify(value));
}

export async function loadArmyIndex() {
  const existing = await readJson(INDEX_KEY, null);
  if (existing) return existing;

  const legacy = await readJson("army:main", null);
  if (legacy) {
    const index = [{ id: legacy.id, name: legacy.name, faction: legacy.faction ?? null, points: armyPoints(legacy), unitCount: legacy.units.length }];
    await writeJson(armyKey(legacy.id), legacy);
    await writeJson(INDEX_KEY, index);
    try { await window.storage.delete("army:main"); } catch { /* best effort */ }
    return index;
  }

  const index = [];
  await writeJson(INDEX_KEY, index);
  return index;
}

export async function createArmy(name, faction) {
  const army = { id: uid(), name, faction, units: [] };
  const index = await loadArmyIndex();
  index.push({ id: army.id, name: army.name, faction, points: 0, unitCount: 0 });
  await writeJson(INDEX_KEY, index);
  await writeJson(armyKey(army.id), army);
  return army;
}

// Make a fresh copy of an army (new id, new per-unit instIds). Session state
// (wounds/effects/attachments) is dropped like shareArmy's stripUnit, and the
// leader/support attachment ids are remapped onto the copy's new instIds so
// the duplicate's squads stay intact.
export async function duplicateArmy(id) {
  const army = await loadArmy(id);
  if (!army) return null;
  const idMap = {};
  const units = (army.units || []).map((u) => {
    const newId = uid();
    idMap[u.instId] = newId;
    const { woundsRemaining, customEffects, leaderInstId, supportInstId, ...rest } = u;
    return { ...rest, instId: newId };
  });
  (army.units || []).forEach((orig, i) => {
    const copy = units[i];
    if (!copy) return;
    if (orig.leaderInstId && idMap[orig.leaderInstId]) copy.leaderInstId = idMap[orig.leaderInstId];
    if (orig.supportInstId && idMap[orig.supportInstId]) copy.supportInstId = idMap[orig.supportInstId];
  });
  const copy = { ...army, id: uid(), name: `${army.name} (Copy)`, units };
  // Remap the warlord pick onto the copy's new instId, same as attachments.
  if (army.warlordInstId && idMap[army.warlordInstId]) copy.warlordInstId = idMap[army.warlordInstId];
  // saveArmy only updates an existing index entry, so add the copy's entry
  // first (as createArmy does) or the copy vanishes after a restart.
  const index = await loadArmyIndex();
  index.push({ id: copy.id, name: copy.name, faction: copy.faction ?? null, icon: copy.icon, points: 0, unitCount: 0 });
  await writeJson(INDEX_KEY, index);
  await saveArmy(copy);
  // Photos live under photo:<instId>, not in the army record (saveArmy strips
  // them), so the copy's new instIds need their photos written separately or
  // the duplicate shows placeholders. The original's photos are untouched.
  await Promise.all(units.filter((u) => u.photo).map((u) => setUnitPhoto(u.instId, u.photo)));
  return copy;
}

export async function duplicateArmies(ids) {
  const out = [];
  for (const id of ids) {
    const c = await duplicateArmy(id);
    if (c) out.push(c);
  }
  return out;
}

export async function deleteArmy(id) {
  const army = await loadArmy(id);
  const index = (await loadArmyIndex()).filter((a) => a.id !== id);
  await writeJson(INDEX_KEY, index);
  try { await window.storage.delete(armyKey(id)); } catch { /* best effort */ }
  if ((await getActiveArmyId()) === id) await setActiveArmyId(null);
  await Promise.all((army?.units || []).map((u) => deleteUnitPhoto(u.instId)));
  // A deleted army's agent grant goes with it.
  try { await forgetArmyGrant(id); } catch { /* best effort */ }
}

export async function loadArmy(id) {
  const army = await readJson(armyKey(id), null);
  if (!army) return null;
  await Promise.all(
    army.units.map(async (u) => {
      try {
        const p = await window.storage.get(photoKey(u.instId));
        // Only real image data URLs count as photos. Builds before 0.9.4
        // saved the unit's instId string here instead of the image (see
        // Datasheet's onPhoto), so ignore anything else and fall back to
        // the placeholder rather than a broken image.
        if (p && typeof p.value === "string" && p.value.startsWith("data:")) u.photo = p.value;
      } catch { /* no photo yet */ }
    })
  );
  return army;
}

export async function saveArmy(army) {
  const slim = { ...army, units: army.units.map(({ photo, ...rest }) => rest) };
  await writeJson(armyKey(army.id), slim);

  const index = await loadArmyIndex();
  const entry = index.find((a) => a.id === army.id);
  const points = armyPoints(army) + armyEnhancementPoints(army);
  if (entry && (entry.name !== army.name || entry.points !== points || entry.unitCount !== army.units.length || entry.icon !== army.icon)) {
    entry.name = army.name;
    entry.points = points;
    entry.unitCount = army.units.length;
    entry.icon = army.icon;
    await writeJson(INDEX_KEY, index);
  }
}

// Refreshes every stored army against the current catalog — not just
// whichever one happens to be active — and persists any that actually
// changed. Run once on app boot so a data sync (fresh stats, points, or
// rules) reaches every army the moment the app opens, not lazily deferred
// until you happen to open that particular army. Returns how many armies
// had at least one unit change, for the "data updated" notification.
export async function refreshAllArmies(catalog) {
  if (!catalog || catalog.length === 0) return 0;
  const index = await loadArmyIndex();
  let changedArmies = 0;
  for (const entry of index) {
    const army = await loadArmy(entry.id);
    if (!army || army.units.length === 0) continue;
    const refreshed = refreshUnits(army.units, catalog);
    if (JSON.stringify(refreshed) !== JSON.stringify(army.units)) {
      await saveArmy({ ...army, units: refreshed });
      changedArmies++;
    }
  }
  return changedArmies;
}

export async function getActiveArmyId() {
  try {
    const res = await window.storage.get(ACTIVE_KEY);
    return res && res.value ? res.value : null;
  } catch {
    return null;
  }
}

export async function setActiveArmyId(id) {
  try {
    if (id) await window.storage.set(ACTIVE_KEY, id);
    else await window.storage.delete(ACTIVE_KEY);
  } catch { /* best effort */ }
}

// localStorage is a shared ~5MB budget: one oversized photo can push it over
// and make set() throw. Retry once with a smaller/recompressed copy before
// giving up, so the photo usually still lands. Returns true if stored.
async function setPhotoWithRetry(key, dataUrl) {
  try {
    await window.storage.set(key, dataUrl);
    return true;
  } catch (err) {
    // Not a quota error? Nothing sensible to retry with — report and bail.
    if (!/quota|storage/i.test(String(err && err.name))) {
      console.error("Photo save failed", err);
      return false;
    }
    try {
      const { compressImage } = await import("./image.js");
      // Decode the data URL by hand: fetch() on a data: URL is unreliable in
      // some WebViews (the Capacitor Android WebView rejects it with "URL
      // scheme \"data\" is not supported"), which would send every quota
      // retry down the catch and save nothing.
      const comma = dataUrl.indexOf(",");
      const meta = dataUrl.slice(0, comma);
      const blob = meta.includes(";base64")
        ? b64ToBlob(dataUrl.slice(comma + 1), meta.slice(5, meta.indexOf(";")))
        : new Blob([decodeURIComponent(dataUrl.slice(comma + 1))], { type: meta.slice(5) });
      const smaller = await compressImage(blob, 400, 0.7);
      await window.storage.set(key, smaller);
      return true;
    } catch (err2) {
      console.error("Photo save failed even after recompressing", err2);
      return false;
    }
  }
}

function b64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function setUnitPhoto(instId, dataUrl) {
  return setPhotoWithRetry(photoKey(instId), dataUrl);
}

export async function deleteUnitPhoto(instId) {
  try { await window.storage.delete(photoKey(instId)); } catch { /* best effort */ }
}
