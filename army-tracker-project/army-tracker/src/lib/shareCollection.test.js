import { describe, it, expect, beforeEach } from "vitest";

// collection.js reads window.storage at call time, so an in-memory stub that's
// reset before each test is enough.
let store;
beforeEach(() => {
  store = new Map();
  globalThis.window = {
    storage: {
      async get(key) { return store.has(key) ? { key, value: store.get(key) } : null; },
      async set(key, value) { store.set(key, value); return { key, value }; },
      async delete(key) { store.delete(key); return { key, deleted: true }; },
      async list() { return { keys: [...store.keys()] }; },
    },
  };
});

import { saveOwned, setOwnedPhoto, loadOwned, getOwnedPhoto } from "./collection.js";
import { collectionExportPayload, parseCollectionImport, matchCollectionImport, importCollection } from "./shareCollection.js";

const catalog = [
  { id: "sm-intercessors", name: "Intercessor Squad", faction: "Space Marines" },
  { id: "sm-captain", name: "Captain", faction: "Space Marines" },
  { id: "ork-boyz", name: "Boyz", faction: "Orks" },
];
const PHOTO = "data:image/jpeg;base64,AAAA";

describe("My Units export/import", () => {
  it("round-trips counts and photos through a file", async () => {
    await saveOwned(new Map([["sm-intercessors", 2], ["sm-captain", 1]]));
    await setOwnedPhoto("sm-intercessors", PHOTO);
    const payload = await collectionExportPayload(catalog);
    const text = JSON.stringify(payload);

    // A fresh "other device".
    store.clear();
    const { matched, unmatched } = matchCollectionImport(parseCollectionImport(text), catalog);
    expect(unmatched).toEqual([]);
    const result = await importCollection(matched);

    expect([...(await loadOwned()).entries()].sort()).toEqual([["sm-captain", 1], ["sm-intercessors", 2]]);
    expect(await getOwnedPhoto("sm-intercessors")).toBe(PHOTO);
    expect(result.photos.get("sm-intercessors")).toBe(PHOTO);
    expect(result.failedPhotos).toBe(0);
  });

  it("refuses to export an empty collection", async () => {
    await expect(collectionExportPayload(catalog)).rejects.toThrow(/No owned units/);
  });

  it("falls back to name + faction when an id isn't in the catalog", () => {
    const { matched, unmatched } = matchCollectionImport([
      { id: "old-id", name: "boyz", faction: "Orks", qty: 3 },
      { id: "gone", name: "Squat Thing", faction: "Leagues", qty: 1 },
    ], catalog);
    expect(matched).toEqual([{ id: "ork-boyz", name: "Boyz", faction: "Orks", qty: 3, photo: undefined }]);
    expect(unmatched.map((u) => u.id)).toEqual(["gone"]);
  });

  it("ignores non-image photo values and zero counts", () => {
    const { matched } = matchCollectionImport([
      { id: "sm-captain", qty: 1, photo: "sm-captain" },
      { id: "ork-boyz", qty: 0 },
    ], catalog);
    expect(matched).toHaveLength(1);
    expect(matched[0].photo).toBeUndefined();
  });

  it("keeps the higher count when merging, so re-importing doesn't double", async () => {
    await saveOwned(new Map([["sm-captain", 3], ["ork-boyz", 1]]));
    await importCollection([{ id: "sm-captain", qty: 1 }, { id: "ork-boyz", qty: 4 }]);
    await importCollection([{ id: "sm-captain", qty: 1 }, { id: "ork-boyz", qty: 4 }]);
    const owned = await loadOwned();
    expect(owned.get("sm-captain")).toBe(3);
    expect(owned.get("ork-boyz")).toBe(4);
  });

  it("rejects army files and junk with a clear message", () => {
    expect(() => parseCollectionImport("nope")).toThrow(/valid/);
    expect(() => parseCollectionImport(JSON.stringify({ kind: "army-tracker-army", army: {} }))).toThrow(/Armies tab/);
    expect(() => parseCollectionImport(JSON.stringify({ kind: "army-tracker-collection", units: [] }))).toThrow(/no units/);
  });
});
