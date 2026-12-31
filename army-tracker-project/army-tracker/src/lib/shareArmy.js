// Exporting/importing an army as a standalone JSON file, so one person can
// hand a list to another without any server — the native Share sheet (or a
// browser download when running outside the native app) does the actual
// transport. Deliberately no live sync: this is a one-shot copy, matching
// what was asked for ("just export/send a list to someone else").

import { Capacitor } from "@capacitor/core";
import { Share } from "@capacitor/share";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { uid } from "./id.js";
import { loadArmy, createArmy, saveArmy, setUnitPhoto } from "./armies.js";
import { refreshUnits } from "./catalog.js";
import { armyToRos, rosFileName } from "./yellowscribe.js";

const KIND = "army-tracker-army";
const VERSION = 1;

function slugify(name) {
  return (name || "army").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-+|-+$)/g, "") || "army";
}

// Per-unit fields that are this device's in-game/session state rather than
// part of "the list" (wounds and effects). Leader/support attachments ARE
// part of the list, so they travel with the export and importArmy remaps
// them onto the new instIds, the same way duplicateArmy does. Photos travel WITH the
// export (unlike those) since they're part of what makes a list someone's
// own — they're already downscaled/compressed client-side (compressImage,
// max 500px/JPEG q0.75, ~50-120KB each) before ever reaching storage, so
// embedding them inline as base64 keeps the export a single self-contained
// file without needing a separate asset bundle.
function stripUnit(u) {
  const { woundsRemaining, customEffects, ...rest } = u;
  return rest;
}

export async function armyExportPayload(armyId) {
  const army = await loadArmy(armyId);
  if (!army) throw new Error("Army not found.");
  return {
    kind: KIND,
    version: VERSION,
    army: {
      name: army.name,
      faction: army.faction,
      icon: army.icon,
      detachmentIds: army.detachmentIds,
      detachmentId: army.detachmentId,
      battleSize: army.battleSize,
      warlordInstId: army.warlordInstId,
      units: army.units.map(stripUnit),
    },
  };
}

// Multi-army export for the selection-mode Share action. Same kind marker so
// a single and a multi share are indistinguishable to the receiving app.
export async function armiesExportPayload(armyIds) {
  const armies = [];
  for (const id of armyIds) {
    const army = await loadArmy(id);
    if (!army) continue;
    armies.push({
      name: army.name,
      faction: army.faction,
      icon: army.icon,
      detachmentIds: army.detachmentIds,
      detachmentId: army.detachmentId,
      battleSize: army.battleSize,
      warlordInstId: army.warlordInstId,
      units: (army.units || []).map(stripUnit),
    });
  }
  if (armies.length === 0) throw new Error("No armies to share.");
  return { kind: KIND, version: VERSION, armies };
}

// Hands a JSON file to the native Share sheet, the Web Share API, or a plain
// download, whichever is available. Also used by shareCollection.js.
export async function shareJsonFile(json, title, fileName, dialogTitle = "Share army list") {
  if (Capacitor.isNativePlatform()) {
    const written = await Filesystem.writeFile({ path: fileName, data: json, directory: Directory.Cache, encoding: "utf8" });
    await Share.share({ title, dialogTitle, url: written.uri });
    return;
  }

  if (navigator.share) {
    const file = new File([json], fileName, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title });
      return;
    }
  }

  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Several text files at once (one Share sheet), falling back to one
// download each in a browser that can't share files.
async function shareTextFiles(files, title, dialogTitle, mime) {
  if (Capacitor.isNativePlatform()) {
    const uris = [];
    for (const f of files) {
      const written = await Filesystem.writeFile({ path: f.name, data: f.text, directory: Directory.Cache, encoding: "utf8" });
      uris.push(written.uri);
    }
    await Share.share({ title, dialogTitle, files: uris });
    return;
  }

  if (navigator.share) {
    const list = files.map((f) => new File([f.text], f.name, { type: mime }));
    if (navigator.canShare && navigator.canShare({ files: list })) {
      await navigator.share({ files: list, title });
      return;
    }
  }

  for (const f of files) {
    const url = URL.createObjectURL(new Blob([f.text], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
}

// One BattleScribe roster (.ros) per army, for uploading to Yellowscribe
// (yellowscribe.link) to play the list in Tabletop Simulator. Yellowscribe
// takes one roster at a time, so a multi-army share is several files.
export async function yellowscribeFiles(armyIds, { catalog = [], detachments = [] } = {}) {
  const files = [];
  const used = new Set();
  for (const id of armyIds) {
    const army = await loadArmy(id);
    if (!army) continue;
    // Stored units are snapshots; bring them up to the current datasheets
    // first, as opening the army in the app would.
    const units = catalog.length ? refreshUnits(army.units || [], catalog) : army.units || [];
    let name = rosFileName(army);
    for (let n = 2; used.has(name); n++) name = rosFileName(army).replace(/\.ros$/, `-${n}.ros`);
    used.add(name);
    files.push({ name, text: armyToRos({ ...army, units }, { detachments }), army });
  }
  if (files.length === 0) throw new Error("No armies to export.");
  return files;
}

export async function shareArmiesYellowscribe(armyIds, opts) {
  const files = await yellowscribeFiles(armyIds, opts);
  const title = files.length === 1 ? `${files[0].army.name} (Yellowscribe)` : `${files.length} Yellowscribe rosters`;
  await shareTextFiles(files, title, "Export for Yellowscribe", "application/xml");
}

export async function shareArmy(armyId) {
  const payload = await armyExportPayload(armyId);
  await shareJsonFile(JSON.stringify(payload, null, 2), payload.army.name, `${slugify(payload.army.name)}.armytracker.json`);
}

export async function shareArmies(armyIds) {
  const payload = await armiesExportPayload(armyIds);
  const n = payload.armies.length;
  const title = n === 1 ? payload.armies[0].name : `${n} army lists`;
  await shareJsonFile(JSON.stringify(payload, null, 2), title, `army-tracker-${n}-armies.armytracker.json`);
}

export function parseArmyImport(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("That doesn't look like a valid army file.");
  }
  if (!payload || payload.kind !== KIND) {
    throw new Error("That file isn't an Army Tracker export.");
  }
  // Single-army exports (the old format) and multi-army exports both use this
  // kind marker; normalize to the multi shape so callers get one array either way.
  if (payload.army) return [payload.army];
  if (Array.isArray(payload.armies)) {
    if (payload.armies.length === 0) throw new Error("That file has no armies in it.");
    return payload.armies;
  }
  throw new Error("That file isn't an Army Tracker export.");
}

// Accepts one army object or an array (parseArmyImport always returns an
// array) and returns the freshly-created armies as an array.
export async function importArmy(armyData) {
  const list = Array.isArray(armyData) ? armyData : [armyData];
  const out = [];
  for (const data of list) {
    const created = await createArmy(data.name, data.faction ?? null);
    // instIds are regenerated so they can't collide with this device's own
    // data, so the attachment links (which point at the source army's
    // instIds) are remapped onto the new ones. A link to a unit that isn't in
    // the file is dropped rather than left dangling.
    const idMap = {};
    const units = (data.units || []).map((u) => {
      const instId = uid();
      if (u.instId) idMap[u.instId] = instId;
      return { ...u, instId };
    });
    for (const u of units) {
      for (const slot of ["leaderInstId", "supportInstId"]) {
        if (u[slot] == null) continue;
        if (idMap[u[slot]]) u[slot] = idMap[u[slot]];
        else delete u[slot];
      }
    }
    // Photos live in their own per-instId storage key, not inline on the army
    // record (see armies.js's saveArmy, which strips `photo` before writing)
    // — so a freshly-generated instId needs its photo persisted separately,
    // same as setPhoto() does for a photo taken/picked normally.
    await Promise.all(units.filter((u) => u.photo).map((u) => setUnitPhoto(u.instId, u.photo)));
    // Remap the warlord pick to its new instance too.
    const army = { ...created, icon: data.icon, detachmentId: data.detachmentId, detachmentIds: data.detachmentIds, battleSize: data.battleSize, units };
    if (data.warlordInstId && idMap[data.warlordInstId]) army.warlordInstId = idMap[data.warlordInstId];
    await saveArmy(army);
    out.push(army);
  }
  return out;
}
