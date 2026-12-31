import { describe, it, expect, beforeAll } from "vitest";

// armies.js and shareArmy.js read window.storage at call time (not import
// time), so a simple in-memory stub is enough — set it up before any test runs.
beforeAll(() => {
  const store = new Map();
  globalThis.window = {
    storage: {
      async get(key) { return store.has(key) ? { key, value: store.get(key) } : null; },
      async set(key, value) { store.set(key, value); return { key, value }; },
      async delete(key) { store.delete(key); return { key, deleted: true }; },
      async list(prefix = "") {
        const keys = [];
        for (const k of store.keys()) if (k.startsWith(prefix)) keys.push(k);
        return { keys, prefix };
      },
    },
  };
});

import { createArmy, saveArmy, loadArmy, duplicateArmy, setUnitPhoto, loadArmyIndex } from "./armies.js";
import { parseArmyImport, importArmy, armiesExportPayload } from "./shareArmy.js";

// A squad with a leader + support attachment and some session state, to prove
// duplicateArmy remaps attachments onto the copy's new instIds and resets the
// per-session fields.
async function makeArmyWithAttachments() {
  const army = await createArmy("Test Squad", "Adeptus Astartes");
  const leader = { instId: "L1", name: "Captain", points: 200, woundsRemaining: 1, customEffects: ["Blessed"] };
  const support = { instId: "S1", name: "Ancient", points: 150 };
  const marine = { instId: "M1", name: "Marine", points: 100, leaderInstId: "L1", supportInstId: "S1" };
  await saveArmy({ ...army, units: [leader, support, marine] });
  return army;
}

describe("duplicateArmy", () => {
  it("creates a copy with a new id and name", async () => {
    const orig = await makeArmyWithAttachments();
    const copy = await duplicateArmy(orig.id);
    expect(copy.id).not.toBe(orig.id);
    expect(copy.name).toBe("Test Squad (Copy)");
  });

  it("gives every unit a new instId and remaps attachments", async () => {
    const orig = await makeArmyWithAttachments();
    const copy = await duplicateArmy(orig.id);
    const byName = Object.fromEntries(copy.units.map((u) => [u.name, u]));

    // New instIds, none colliding with the original.
    expect(byName.Captain.instId).not.toBe("L1");
    expect(byName.Ancient.instId).not.toBe("S1");
    expect(byName.Marine.instId).not.toBe("M1");

    // Attachments point at the copy's own new ids, not the original's.
    expect(byName.Marine.leaderInstId).toBe(byName.Captain.instId);
    expect(byName.Marine.supportInstId).toBe(byName.Ancient.instId);
  });

  it("resets per-session state on the copy", async () => {
    const orig = await makeArmyWithAttachments();
    const copy = await duplicateArmy(orig.id);
    const captain = copy.units.find((u) => u.name === "Captain");
    expect(captain.woundsRemaining).toBeUndefined();
    expect(captain.customEffects).toBeUndefined();
  });

  it("leaves the original army untouched", async () => {
    const orig = await makeArmyWithAttachments();
    await duplicateArmy(orig.id);
    const reloaded = await loadArmy(orig.id);
    const marine = reloaded.units.find((u) => u.name === "Marine");
    expect(marine.leaderInstId).toBe("L1");
    expect(marine.supportInstId).toBe("S1");
  });

  it("lists the copy in the army index so it survives a restart", async () => {
    const orig = await makeArmyWithAttachments();
    const copy = await duplicateArmy(orig.id);
    const entry = (await loadArmyIndex()).find((a) => a.id === copy.id);
    expect(entry).toBeDefined();
    expect(entry.name).toBe("Test Squad (Copy)");
    expect(entry.unitCount).toBe(3);
  });

  it("keeps unit photos on both the copy and the original", async () => {
    const army = await createArmy("Photo Squad", "Adeptus Astartes");
    await saveArmy({ ...army, units: [{ instId: "P1", name: "Marine", points: 100 }, { instId: "P2", name: "Scout", points: 70 }] });
    const photo = "data:image/jpeg;base64,AAAA";
    await setUnitPhoto("P1", photo);
    const copy = await duplicateArmy(army.id);
    const reloadedCopy = await loadArmy(copy.id);
    expect(reloadedCopy.units[0].photo).toBe(photo);
    expect(reloadedCopy.units[1].photo).toBeUndefined();
    const reloadedOrig = await loadArmy(army.id);
    expect(reloadedOrig.units[0].photo).toBe(photo);
  });
});

describe("parseArmyImport", () => {
  it("returns an array for the old single-army format", () => {
    const text = JSON.stringify({ kind: "army-tracker-army", version: 1, army: { name: "Solo", units: [] } });
    const out = parseArmyImport(text);
    expect(Array.isArray(out)).toBe(true);
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe("Solo");
  });

  it("returns an array for the multi-army format", () => {
    const text = JSON.stringify({ kind: "army-tracker-army", version: 1, armies: [{ name: "A" }, { name: "B" }] });
    const out = parseArmyImport(text);
    expect(out.map((a) => a.name)).toEqual(["A", "B"]);
  });

  it("rejects non-army JSON and empty armies", () => {
    expect(() => parseArmyImport(JSON.stringify({ kind: "other" }))).toThrow();
    expect(() => parseArmyImport(JSON.stringify({ kind: "army-tracker-army", armies: [] }))).toThrow();
  });
});

describe("importArmy (multi)", () => {
  it("creates one army per entry with fresh instIds", async () => {
    const created = await importArmy([
      { name: "First", faction: "Adeptus Astartes", units: [{ instId: "x", name: "U1" }, { instId: "x", name: "U2" }] },
      { name: "Second", faction: "Inquisition", units: [{ instId: "y", name: "U3" }] },
    ]);
    expect(created).toHaveLength(2);
    expect(created[0].id).not.toBe(created[1].id);
    // The two units that shared instId "x" now have distinct ids.
    const ids = created[0].units.map((u) => u.instId);
    expect(new Set(ids).size).toBe(2);
  });

  it("still accepts a single army object for backward compatibility", async () => {
    const created = await importArmy({ name: "Legacy", faction: null, units: [{ instId: "a", name: "U" }] });
    expect(created).toHaveLength(1);
    expect(created[0].name).toBe("Legacy");
  });
});

describe("armiesExportPayload", () => {
  it("exports each selected army without session state", async () => {
    const orig = await makeArmyWithAttachments();
    const payload = await armiesExportPayload([orig.id]);
    expect(payload.armies).toHaveLength(1);
    const captain = payload.armies[0].units.find((u) => u.name === "Captain");
    expect(captain.woundsRemaining).toBeUndefined();
    expect(captain.customEffects).toBeUndefined();
  });

  it("throws when no armies can be loaded", async () => {
    await expect(armiesExportPayload(["does-not-exist"])).rejects.toThrow();
  });
});

describe("share/import round trip keeps attachments", () => {
  it("exports leader and support links", async () => {
    const orig = await makeArmyWithAttachments();
    const payload = await armiesExportPayload([orig.id]);
    const marine = payload.armies[0].units.find((u) => u.name === "Marine");
    expect(marine.leaderInstId).toBe("L1");
    expect(marine.supportInstId).toBe("S1");
  });

  it("remaps attachments and the warlord onto the imported army's new instIds", async () => {
    const orig = await makeArmyWithAttachments();
    await saveArmy({ ...(await loadArmy(orig.id)), warlordInstId: "L1" });
    const payload = await armiesExportPayload([orig.id]);
    const [imported] = await importArmy(parseArmyImport(JSON.stringify(payload)));
    const reloaded = await loadArmy(imported.id);
    const byName = Object.fromEntries(reloaded.units.map((u) => [u.name, u]));
    expect(byName.Captain.instId).not.toBe("L1");
    expect(byName.Marine.leaderInstId).toBe(byName.Captain.instId);
    expect(byName.Marine.supportInstId).toBe(byName.Ancient.instId);
    expect(reloaded.warlordInstId).toBe(byName.Captain.instId);
  });

  it("drops a link to a unit that isn't in the file", async () => {
    const [imported] = await importArmy({
      name: "Orphan", faction: "Adeptus Astartes",
      units: [{ instId: "M9", name: "Marine", points: 100, leaderInstId: "GONE" }],
    });
    expect(imported.units[0].leaderInstId).toBeUndefined();
  });
});
