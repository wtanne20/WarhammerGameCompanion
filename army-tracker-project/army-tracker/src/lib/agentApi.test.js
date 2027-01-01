import { describe, it, expect, beforeEach } from "vitest";

// In-memory window.storage, reset per test; `writes` records every key set
// so tests can prove agents never touch owned units.
let store;
let writes;
beforeEach(() => {
  store = new Map();
  writes = [];
  globalThis.window = {
    storage: {
      async get(key) { return store.has(key) ? { key, value: store.get(key) } : null; },
      async set(key, value) { writes.push(key); store.set(key, value); return { key, value }; },
      async delete(key) { writes.push(key); store.delete(key); return { key, deleted: true }; },
      async list(prefix = "") { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)), prefix }; },
    },
  };
});

import { AGENT_TOOLS, callAgentTool, onAgentChange } from "./agentApi.js";
import { saveAgentAccess, loadAgentAccess } from "./agentAccess.js";
import { createArmy, loadArmy, deleteArmy } from "./armies.js";
import { saveOwned } from "./collection.js";

// Synthetic fixtures, not live data.
const captain = {
  id: "captain", name: "Captain", faction: "Adeptus Astartes", role: "Characters", keywords: ["Infantry", "Character"],
  models: [{ name: "Captain", W: 5 }], compositionText: "1 Captain", composition: [{ description: "1 model", points: 80 }],
  ranged: [{ name: "Bolt Pistol" }], melee: [{ name: "Power Weapon" }], abilities: [{ name: "Leader", type: "Core", text: "Leads." }],
  canLead: ["intercessors"], canBeLedBy: [],
};
const intercessors = {
  id: "intercessors", name: "Intercessor Squad", faction: "Adeptus Astartes", role: "Battleline", keywords: ["Infantry"],
  models: [{ name: "Intercessor", W: 2 }], compositionText: "5 models, 10 models",
  composition: [{ description: "5 models", points: 80 }, { description: "10 models", points: 160 }],
  ranged: [{ name: "Bolt Rifle" }], melee: [{ name: "Close Combat Weapon" }], abilities: [], canLead: [], canBeLedBy: ["captain"],
};
const boyz = {
  id: "boyz", name: "Boyz", faction: "Orks", role: "Battleline", keywords: ["Infantry"], models: [{ name: "Boy", W: 1 }],
  compositionText: "10 models", composition: [{ description: "10 models", points: 80 }], ranged: [], melee: [{ name: "Choppa" }], abilities: [],
};
const gladius = {
  id: "gladius", faction: "Space Marines", name: "Gladius Task Force", dp: 2, type: "", tags: [], abilities: [{ name: "Doctrines", text: "…" }],
  enhancements: [{ id: "e1", name: "Artificer Armour", points: 10 }],
};
const ironstorm = { id: "ironstorm", faction: "Space Marines", name: "Ironstorm", dp: 2, type: "", tags: [], abilities: [], enhancements: [] };
const data = {
  catalog: [captain, intercessors, boyz],
  detachments: [gladius, ironstorm],
  stratagems: { core: [{ id: "s1", name: "COMMAND RE-ROLL", cpCost: 1, phase: "Any phase", text: "Re-roll." }], byDetachment: { gladius: [{ id: "s2", name: "ARMOUR OF CONTEMPT", cpCost: 1, phase: "Shooting phase", text: "…" }] } },
};
const getData = () => data;
const call = (name, input) => callAgentTool(name, input, getData);

async function enable(extra = {}) {
  return saveAgentAccess({ enabled: true, allowCreate: true, editableArmyIds: [], ...extra });
}

describe("agent access", () => {
  it("is off by default and every tool refuses until the owner turns it on", async () => {
    expect((await loadAgentAccess()).enabled).toBe(false);
    await expect(call("list_armies", {})).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("reads any army but only edits the ones the owner ticked", async () => {
    const mine = await createArmy("Mine", "Adeptus Astartes");
    const other = await createArmy("Other", "Adeptus Astartes");
    await enable({ editableArmyIds: [mine.id] });

    const list = await call("list_armies", {});
    expect(list.find((a) => a.armyId === other.id).editableByAgent).toBe(false);
    expect((await call("get_army", { armyId: other.id })).name).toBe("Other");

    await expect(call("add_unit", { armyId: other.id, unitId: "intercessors" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(call("rename_army", { armyId: other.id, name: "Hacked" })).rejects.toMatchObject({ code: "permission_denied" });
    expect((await loadArmy(other.id)).units).toHaveLength(0);

    const res = await call("add_unit", { armyId: mine.id, unitId: "intercessors" });
    expect(res.army.units).toHaveLength(1);
  });

  it("stops editing the moment the owner unticks an army", async () => {
    const army = await createArmy("Mine", "Adeptus Astartes");
    await enable({ editableArmyIds: [army.id] });
    await call("rename_army", { armyId: army.id, name: "Renamed" });
    await enable({ editableArmyIds: [] });
    await expect(call("rename_army", { armyId: army.id, name: "Again" })).rejects.toMatchObject({ code: "permission_denied" });
    expect((await loadArmy(army.id)).name).toBe("Renamed");
  });

  it("makes an agent-created army editable, and respects allowCreate", async () => {
    await enable();
    const created = await call("create_army", { name: "Agent list", faction: "Adeptus Astartes", battleSize: "incursion" });
    expect(created.editableByAgent).toBe(true);
    expect(created.battleSize.id).toBe("incursion");
    expect((await loadAgentAccess()).editableArmyIds).toContain(created.armyId);

    await enable({ allowCreate: false });
    await expect(call("create_army", { faction: "Orks" })).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("forgets a grant when the army is deleted", async () => {
    const army = await createArmy("Mine", "Adeptus Astartes");
    await enable({ editableArmyIds: [army.id] });
    await deleteArmy(army.id);
    expect((await loadAgentAccess()).editableArmyIds).not.toContain(army.id);
  });

  it("offers no tool that deletes armies or changes owned units", () => {
    const names = AGENT_TOOLS.map((t) => t.name);
    expect(names.some((n) => /delete|owned/.test(n) && !/^list_owned_units$/.test(n))).toBe(false);
    expect(AGENT_TOOLS.find((t) => t.name === "list_owned_units").effect).toBe("none");
  });
});

describe("owned units stay read-only", () => {
  it("lists owned units without writing them, even while building armies", async () => {
    await saveOwned(new Map([["intercessors", 2]]));
    const before = store.get("owned-units");
    await enable();
    writes = [];

    const owned = await call("list_owned_units", {});
    expect(owned).toEqual([expect.objectContaining({ unitId: "intercessors", owned: 2 })]);
    const created = await call("create_army", { faction: "Adeptus Astartes" });
    const { addedInstId } = await call("add_unit", { armyId: created.armyId, unitId: "intercessors" });
    await call("add_unit", { armyId: created.armyId, unitId: "captain" });
    await call("remove_unit", { armyId: created.armyId, instId: addedInstId });

    expect(store.get("owned-units")).toBe(before);
    expect(writes.some((k) => k.startsWith("owned"))).toBe(false);
  });
});

describe("army editing", () => {
  async function armyWithSquad() {
    await enable();
    const army = await call("create_army", { name: "Test", faction: "Adeptus Astartes" });
    const { addedInstId: cap } = await call("add_unit", { armyId: army.armyId, unitId: "captain" });
    const { addedInstId: squad } = await call("add_unit", { armyId: army.armyId, unitId: "intercessors" });
    return { armyId: army.armyId, cap, squad };
  }

  it("refuses units from another faction", async () => {
    const { armyId } = await armyWithSquad();
    await expect(call("add_unit", { armyId, unitId: "boyz" })).rejects.toThrow(/Orks/);
  });

  it("sets size, weapons, leader, warlord and enhancement with the app's rules", async () => {
    const { armyId, cap, squad } = await armyWithSquad();
    let view = await call("set_unit_size", { armyId, instId: squad, sizeOption: 1 });
    expect(view.units.find((u) => u.instId === squad).points).toBe(160);

    await expect(call("set_unit_weapons", { armyId, instId: squad, ranged: ["Lascannon"], melee: [] })).rejects.toThrow(/no ranged profile/);

    view = await call("attach_character", { armyId, characterInstId: cap, squadInstId: squad });
    expect(view.units.find((u) => u.instId === squad).ledBy).toEqual({ instId: cap, name: "Captain" });

    await expect(call("set_warlord", { armyId, instId: squad })).rejects.toThrow(/isn't a Character/);
    view = await call("set_warlord", { armyId, instId: cap });
    expect(view.warlord.name).toBe("Captain");

    await expect(call("set_enhancement", { armyId, instId: cap, enhancementId: "e1" })).rejects.toThrow(/isn't an enhancement/);
    await call("set_detachments", { armyId, detachmentIds: ["gladius"] });
    await expect(call("set_enhancement", { armyId, instId: squad, enhancementId: "e1" })).rejects.toThrow(/Character-only/);
    view = await call("set_enhancement", { armyId, instId: cap, enhancementId: "e1" });
    expect(view.points).toBe(80 + 160 + 10);

    // Dropping the detachment takes its enhancement off.
    view = await call("set_detachments", { armyId, detachmentIds: [] });
    expect(view.units.find((u) => u.instId === cap).enhancement).toBeNull();
  });

  it("checks the detachment point budget", async () => {
    const { armyId } = await armyWithSquad();
    await expect(call("set_detachments", { armyId, detachmentIds: ["gladius", "ironstorm"] })).rejects.toThrow(/Needs 2 DP/);
  });

  it("clears attachments and the warlord when a unit is removed", async () => {
    const { armyId, cap, squad } = await armyWithSquad();
    await call("attach_character", { armyId, characterInstId: cap, squadInstId: squad });
    await call("set_warlord", { armyId, instId: cap });
    const view = await call("remove_unit", { armyId, instId: cap });
    expect(view.warlord).toBeNull();
    expect(view.units[0].ledBy).toBeNull();
  });

  it("rejects bad input and tells the app what changed", async () => {
    const { armyId } = await armyWithSquad();
    await expect(call("rename_army", { armyId, name: "x", extra: 1 })).rejects.toThrow(/Unknown field/);
    await expect(call("set_unit_size", { armyId, instId: "nope", sizeOption: "1" })).rejects.toThrow(/whole number/);
    const seen = [];
    const off = onAgentChange((c) => seen.push(c));
    await call("rename_army", { armyId, name: "New name" });
    off();
    expect(seen).toEqual([{ armyId, armyName: "New name", summary: 'renamed to "New name"' }]);
  });
});

describe("rules and datasheets", () => {
  it("searches units, reads datasheets, detachments and stratagems", async () => {
    await enable();
    expect((await call("search_units", { query: "intercessor" })).units.map((u) => u.unitId)).toEqual(["intercessors"]);
    expect((await call("get_unit", { unitId: "captain" })).canLead).toEqual(["intercessors"]);
    expect((await call("list_detachments", { faction: "Adeptus Astartes" })).map((d) => d.name)).toEqual(["Gladius Task Force", "Ironstorm"]);
    const strats = await call("list_stratagems", { detachmentId: "gladius", phase: "Shooting" });
    expect(strats.map((s) => s.name)).toEqual(["COMMAND RE-ROLL", "ARMOUR OF CONTEMPT"]);
    const rules = await call("search_rules", { query: "battle-shock" });
    expect(rules.dictionary.some((e) => e.name === "Battle-shock")).toBe(true);
    expect((await call("lookup_rule", { term: "FLY" })).found).toBe(true);
  });
});
