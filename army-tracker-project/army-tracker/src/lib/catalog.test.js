import { describe, it, expect } from "vitest";
import {
  unitPoints,
  armyPoints,
  cheapestPoints,
  compositionOption,
  unitModels,
  maxWounds,
  modelWounds,
  modelMixEditable,
  modelMix,
  currentWounds,
  refreshUnits,
  isSupportUnit,
  attachmentRole,
  applyAttach,
  assignEnhancement,
  isEnhancementSelected,
  armyEnhancementPoints,
  defaultWeaponSelection,
  wargearPoints,
  unitWargearCosts,
  wargearCostItems,
} from "./catalog.js";

// ---------------------------------------------------------------------------
// Fixtures
//
// These are hand-written, synthetic units. They deliberately do NOT depend on
// the live catalog data (public/data/catalog.json), which changes every time
// `npm run sync-data` runs. The point of this suite is to pin down the
// *algorithm* — the points math and the model/wound derivation — so a change
// to the logic fails loudly, while a routine data refresh (new points, new
// units) does not.
// ---------------------------------------------------------------------------

// A squad with a distinct leader profile and a fixed composition.
const INTERCESSORS = {
  id: "intercessors",
  name: "Intercessor Squad",
  faction: "Adeptus Astartes",
  compositionIndex: 1,
  composition: [
    { description: "5 models", points: 85 },
    { description: "10 models", points: 170 },
  ],
  compositionText: "1 Intercessor Sergeant model, 4-9 Intercessor models",
  models: [
    { name: "Intercessor", W: "2" },
    { name: "Intercessor Sergeant", W: "3" },
  ],
};

// A single-model character: no composition text to parse, one profile.
const CHARACTER = {
  id: "grimnar",
  name: "Logan Grimnar",
  faction: "Adeptus Astartes",
  compositionIndex: 0,
  composition: [{ description: "1 model", points: 150 }],
  compositionText: "1 Logan Grimnar model",
  models: [{ name: "Logan Grimnar", W: "8" }],
};

// A unit whose composition text can't be matched to its model profiles —
// this exercises the "N copies of the first profile" fallback path.
const UNPARSEABLE = {
  id: "mystery",
  name: "Mystery Unit",
  faction: "Unknown",
  compositionIndex: 0,
  composition: [{ description: "3 models", points: 60 }],
  compositionText: "one weird thing, two other things",
  models: [{ name: "Weird Model", W: "4" }],
};

describe("compositionOption", () => {
  it("returns the option at compositionIndex", () => {
    expect(compositionOption(INTERCESSORS)).toEqual({ description: "10 models", points: 170 });
  });

  it("falls back to the first option when compositionIndex is out of range", () => {
    const u = { ...INTERCESSORS, compositionIndex: 99 };
    expect(compositionOption(u)).toEqual({ description: "5 models", points: 85 });
  });

  it("returns undefined when there is no composition", () => {
    expect(compositionOption({ id: "x", models: [] })).toBeUndefined();
  });
});

describe("unitPoints / armyPoints / cheapestPoints", () => {
  it("uses the selected composition's points", () => {
    expect(unitPoints(INTERCESSORS)).toBe(170);
    expect(unitPoints({ ...INTERCESSORS, compositionIndex: 0 })).toBe(85);
  });

  it("adds the frozen enhancement points on top", () => {
    expect(unitPoints({ ...INTERCESSORS, enhancementPoints: 25 })).toBe(195);
    // A unit with no enhancement at all still totals correctly.
    expect(unitPoints(CHARACTER)).toBe(150);
  });

  it("treats a missing enhancement as 0", () => {
    expect(unitPoints({ ...INTERCESSORS, enhancementPoints: undefined })).toBe(170);
  });

  it("sums the army's unit points", () => {
    const army = { units: [INTERCESSORS, { ...CHARACTER, instId: "c" }] };
    expect(armyPoints(army)).toBe(170 + 150);
  });

  it("returns 0 for an empty army", () => {
    expect(armyPoints({ units: [] })).toBe(0);
  });

  it("cheapestPoints is the minimum across all composition options", () => {
    expect(cheapestPoints(INTERCESSORS)).toBe(85);
    expect(cheapestPoints(CHARACTER)).toBe(150);
  });
});

describe("unitModels (composition-text parsing)", () => {
  it("splits a mixed squad into the right count of each profile", () => {
    // 10 models total, text says "1 Sergeant, 4-9 Intercessors" -> 1 + 9.
    const models = unitModels(INTERCESSORS);
    expect(models).toHaveLength(10);
    const sergeants = models.filter((m) => m.name === "Intercessor Sergeant");
    const troopers = models.filter((m) => m.name === "Intercessor");
    expect(sergeants).toHaveLength(1);
    expect(troopers).toHaveLength(9);
  });

  it("assigns each model the Wounds of its own profile", () => {
    const models = unitModels(INTERCESSORS);
    expect(models.find((m) => m.name === "Intercessor Sergeant").W).toBe(3);
    expect(models.find((m) => m.name === "Intercessor").W).toBe(2);
  });

  it("respects a single-model character", () => {
    const models = unitModels(CHARACTER);
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({ name: "Logan Grimnar", W: 8 });
  });

  it("falls back to N copies of the first profile when the text is unparseable", () => {
    const models = unitModels(UNPARSEABLE);
    expect(models).toHaveLength(3);
    expect(models.every((m) => m.name === "Weird Model" && m.W === 4)).toBe(true);
  });

  it("gives an Aspect Exarch its own Wounds (Dark Reapers: 1x2W + 4x1W)", () => {
    const reapers = {
      compositionIndex: 0,
      composition: [{ description: "5 models", points: 95 }, { description: "6-10 models", points: 200 }],
      compositionText: "1 Dark Reaper Exarch, 4-9 Dark Reapers",
      models: [{ name: "Dark Reaper Exarch", W: 2 }, { name: "Dark Reaper", W: 1 }],
    };
    expect(unitModels(reapers).map((m) => m.W)).toEqual([2, 1, 1, 1, 1]);
    expect(maxWounds(reapers)).toBe(6);
  });

  it("matches -men plurals and gives an unnamed line the one unclaimed profile", () => {
    const squad = {
      compositionIndex: 0,
      composition: [{ description: "5 models", points: 60 }],
      compositionText: "1 Cadian Commander, 4 Cadian Veteran Guardsmen",
      models: [{ name: "Cadian Commander", W: 3 }, { name: "Cadian Veteran Guardsman", W: 1 }],
    };
    expect(unitModels(squad).map((m) => m.W)).toEqual([3, 1, 1, 1, 1]);
    const lesk = {
      compositionIndex: 0,
      composition: [{ description: "5 models", points: 90 }],
      compositionText: '1 Minka Lesk - <span class="kwb">EPIC</span> <span class="kwb">HERO</span>, 4 Lesk’s Heroes',
      models: [{ name: "MINKA LESK", W: 3 }, { name: "LESK’S VETERANS", W: 2 }],
    };
    expect(unitModels(lesk).map((m) => m.W)).toEqual([3, 2, 2, 2, 2]);
  });
});

describe("wounds math", () => {
  it("maxWounds is the sum of every model's Wounds", () => {
    // 1 x 3W sergeant + 9 x 2W troopers = 21.
    expect(maxWounds(INTERCESSORS)).toBe(3 + 9 * 2);
    expect(maxWounds(CHARACTER)).toBe(8);
  });

  it("currentWounds defaults to max when nothing is tracked", () => {
    expect(currentWounds(INTERCESSORS)).toBe(maxWounds(INTERCESSORS));
  });

  it("currentWounds clamps a stored value to the max", () => {
    expect(currentWounds({ ...INTERCESSORS, woundsRemaining: 999 })).toBe(maxWounds(INTERCESSORS));
    expect(currentWounds({ ...INTERCESSORS, woundsRemaining: 5 })).toBe(5);
  });

  it("modelWounds spreads damage from the back of the list", () => {
    const max = maxWounds(INTERCESSORS); // 21
    // Take 2 damage: the last trooper (2W) drops to 0, no one else is touched.
    const models = modelWounds({ ...INTERCESSORS, woundsRemaining: max - 2 });
    expect(models).toHaveLength(10);
    const dead = models.filter((m) => m.remaining === 0);
    expect(dead).toHaveLength(1);
    expect(dead[0].name).toBe("Intercessor"); // a trooper, not the sergeant
    // The sergeant is still at full wounds.
    expect(models.find((m) => m.name === "Intercessor Sergeant").remaining).toBe(3);
  });

  it("modelWounds can kill multiple models and wound the next one", () => {
    const max = maxWounds(INTERCESSORS); // 21
    // Take 5 damage: back-to-front -> 2W, 2W, then 1 into the next 2W trooper.
    const models = modelWounds({ ...INTERCESSORS, woundsRemaining: max - 5 });
    const remaining = models.reduce((s, m) => s + m.remaining, 0);
    expect(remaining).toBe(max - 5);
    expect(models.filter((m) => m.remaining === 0)).toHaveLength(2);
    expect(models.some((m) => m.remaining === 1)).toBe(true);
  });

  it("a fully destroyed unit has zero remaining wounds across all models", () => {
    const models = modelWounds({ ...INTERCESSORS, woundsRemaining: 0 });
    expect(models.every((m) => m.remaining === 0)).toBe(true);
  });
});

describe("refreshUnits (re-merging a stored army onto the current catalog)", () => {
  const FRESH = {
    id: "intercessors",
    name: "Intercessor Squad",
    faction: "Adeptus Astartes",
    composition: [
      { description: "5 models", points: 90 }, // points changed upstream
      { description: "10 models", points: 180 },
    ],
    compositionText: "1 Intercessor Sergeant model, 4-9 Intercessor models",
    models: [{ name: "Intercessor", W: "2" }, { name: "Intercessor Sergeant", W: "3" }],
  };

  it("keeps instance fields while adopting fresh catalog data", () => {
    const stored = {
      id: "intercessors",
      name: "Intercessor Squad",
      instId: "inst-1",
      compositionIndex: 1,
      woundsRemaining: 12,
      customEffects: [{ id: "e1", text: "battle-shocked" }],
      enhancementPoints: 25,
    };
    const [out] = refreshUnits([stored], [FRESH]);
    // Fresh data adopted:
    expect(out.composition[1].points).toBe(180);
    // Instance state preserved:
    expect(out.instId).toBe("inst-1");
    expect(out.compositionIndex).toBe(1);
    expect(out.woundsRemaining).toBe(12);
    expect(out.customEffects).toEqual([{ id: "e1", text: "battle-shocked" }]);
    expect(out.enhancementPoints).toBe(25);
  });

  it("clamps compositionIndex when the catalog now has fewer options", () => {
    const fewer = { ...FRESH, composition: [{ description: "5 models", points: 90 }] };
    const stored = { id: "intercessors", name: "Intercessor Squad", instId: "i", compositionIndex: 5 };
    const [out] = refreshUnits([stored], [fewer]);
    expect(out.compositionIndex).toBe(0);
  });

  it("falls back to a name match when the id changed upstream", () => {
    const renamed = { ...FRESH, id: "intercessors-v2" };
    const stored = { id: "intercessors", name: "Intercessor Squad", instId: "i", compositionIndex: 0 };
    const [out] = refreshUnits([stored], [renamed]);
    expect(out.id).toBe("intercessors-v2"); // id healed to the current one
    expect(out.instId).toBe("i");
  });

  it("leaves a genuinely-gone unit untouched rather than dropping it", () => {
    const stored = { id: "gone", name: "Deleted Upstream", instId: "i", compositionIndex: 0 };
    const [out] = refreshUnits([stored], [FRESH]);
    expect(out).toBe(stored);
  });
});

describe("attachment role (leader vs support)", () => {
  it("detects a Support unit by its [Core] Support ability", () => {
    const bladeguard = { abilities: [{ name: "Support", type: "Core" }, { name: "Raise the Banner", type: "Datasheet" }] };
    expect(isSupportUnit(bladeguard)).toBe(true);
    expect(attachmentRole(bladeguard)).toBe("support");
  });

  it("detects a Leader unit by its [Core] Leader ability", () => {
    const captain = { abilities: [{ name: "Leader", type: "Core" }] };
    expect(isSupportUnit(captain)).toBe(false);
    expect(attachmentRole(captain)).toBe("lead");
  });

  it("ignores non-Core abilities with the same name (e.g. a Support weapon keyword)", () => {
    const unit = { abilities: [{ name: "Support", type: "Datasheet" }] };
    expect(isSupportUnit(unit)).toBe(false);
  });

  it("defaults to lead when there is no Support ability", () => {
    expect(attachmentRole({ abilities: [] })).toBe("lead");
    expect(attachmentRole({})).toBe("lead");
  });
});

describe("applyAttach (leader + support on the same squad)", () => {
  const squad = { instId: "squad", id: "bladeguard-veteran-squad" };
  const leader = { instId: "adrax", id: "adrax-agatone", abilities: [{ name: "Leader", type: "Core" }] };
  const support = { instId: "bgancient", id: "bladeguard-ancient", abilities: [{ name: "Support", type: "Core" }] };

  it("routes a leader to the leader slot and a support to the support slot", () => {
    let units = [squad, leader, support];
    units = applyAttach(units, "squad", "adrax");
    expect(units.find((u) => u.instId === "squad").leaderInstId).toBe("adrax");
    units = applyAttach(units, "squad", "bgancient");
    const s = units.find((u) => u.instId === "squad");
    expect(s.leaderInstId).toBe("adrax"); // leader untouched
    expect(s.supportInstId).toBe("bgancient"); // support in its own slot
  });

  it("lets a squad carry BOTH a leader and a support at once", () => {
    let units = [squad, leader, support];
    units = applyAttach(units, "squad", "adrax");
    units = applyAttach(units, "squad", "bgancient");
    const s = units.find((u) => u.instId === "squad");
    expect(s.leaderInstId).toBe("adrax");
    expect(s.supportInstId).toBe("bgancient");
  });

  it("toggles off when the same unit is attached to the same squad again", () => {
    let units = [squad, leader];
    units = applyAttach(units, "squad", "adrax");
    expect(units.find((u) => u.instId === "squad").leaderInstId).toBe("adrax");
    units = applyAttach(units, "squad", "adrax"); // tap again -> detach
    expect(units.find((u) => u.instId === "squad").leaderInstId).toBeFalsy();
  });

  it("moves a character to only one squad per role (clears the other)", () => {
    const squadB = { instId: "squadB", id: "other-squad" };
    let units = [squad, squadB, leader];
    units = applyAttach(units, "squad", "adrax");
    expect(units.find((u) => u.instId === "squad").leaderInstId).toBe("adrax");
    units = applyAttach(units, "squadB", "adrax"); // now leads squadB instead
    expect(units.find((u) => u.instId === "squad").leaderInstId).toBeFalsy();
    expect(units.find((u) => u.instId === "squadB").leaderInstId).toBe("adrax");
  });

  it("does not mix roles: a support stays out of the leader slot and vice versa", () => {
    let units = [squad, leader, support];
    units = applyAttach(units, "squad", "bgancient"); // attach support first
    const s = units.find((u) => u.instId === "squad");
    expect(s.supportInstId).toBe("bgancient");
    expect(s.leaderInstId).toBeFalsy();
  });
});

describe("assignEnhancement (one leader carries an enhancement)", () => {
  const cap = { instId: "captain", id: "captain" };
  const other = { instId: "other", id: "other-char" };
  const squad = { instId: "squad", id: "squad" };

  it("assigns an enhancement to the chosen character", () => {
    const units = assignEnhancement([cap, other, squad], "enh-1", "captain");
    expect(units.find((u) => u.instId === "captain").enhancementId).toBe("enh-1");
  });

  it("moves an enhancement off any other unit that had it", () => {
    let units = [cap, other, squad].map((u) => ({ ...u, enhancementId: "enh-1" }));
    units = assignEnhancement(units, "enh-1", "captain"); // now only captain keeps it
    expect(units.find((u) => u.instId === "captain").enhancementId).toBe("enh-1");
    expect(units.find((u) => u.instId === "other").enhancementId).toBeFalsy();
  });

  it("is a no-op when clearing (null id)", () => {
    const units = [cap, other];
    expect(assignEnhancement(units, null, "captain")).toEqual(units);
  });
});

describe("army-level enhancement points (checkboxes in the detachment card)", () => {
  it("adds checked enhancements to the total", () => {
    const army = { units: [], selectedEnhancements: [{ id: "e1", points: 15 }, { id: "e2", points: 25 }] };
    expect(armyEnhancementPoints(army)).toBe(40);
  });

  it("does NOT double-count an enhancement also assigned to a unit", () => {
    const army = {
      units: [{ instId: "c", enhancementId: "e1", enhancementPoints: 15 }],
      selectedEnhancements: [{ id: "e1", points: 15 }, { id: "e2", points: 25 }],
    };
    // e1 is on a unit (already in armyPoints) -> only e2 counts here.
    expect(armyEnhancementPoints(army)).toBe(25);
  });

  it("is zero when nothing is checked", () => {
    expect(armyEnhancementPoints({ units: [], selectedEnhancements: [] })).toBe(0);
    expect(armyEnhancementPoints({ units: [] })).toBe(0);
  });

  it("isEnhancementSelected reflects either path", () => {
    const army = { units: [{ enhancementId: "u1" }], selectedEnhancements: [{ id: "a1", points: 5 }] };
    expect(isEnhancementSelected(army, "u1")).toBe(true); // assigned to a unit
    expect(isEnhancementSelected(army, "a1")).toBe(true); // checked army-level
    expect(isEnhancementSelected(army, "none")).toBe(false);
  });
});

describe("defaultWeaponSelection", () => {
  const w = (name) => ({ name });
  it("treats a weapon named only on a wargear-cost line as an option, not default kit", () => {
    const atv = {
      ranged: [w("Onslaught Gatling Cannon"), w("Multi-melta"), w("Bolt Pistol"), w("Twin Bolt Rifle")],
      melee: [w("Armoured Impact")],
      wargearOptions: [
        "All models in this unit can each have their Onslaught Gatling Cannon replaced with 1 Multi-melta.",
        "Wargear cost: +5 pts per Multi-melta",
      ],
    };
    expect(defaultWeaponSelection(atv)).toEqual({
      ranged: ["Onslaught Gatling Cannon", "Bolt Pistol", "Twin Bolt Rifle"],
      melee: ["Armoured Impact"],
    });
  });
  it("reads the active 'can replace X with Y' wording", () => {
    const unit = {
      ranged: [w("Lasgun"), w("Long-las"), w("Autostubber")],
      melee: [],
      wargearOptions: [
        "One Recon Trooper can replace their lasgun with 1 autostubber.",
        "Up to one Recon Trooper can replace their lasgun with 1 long-las.",
      ],
    };
    expect(defaultWeaponSelection(unit).ranged).toEqual(["Lasgun"]);
  });
});

describe("wargear costs", () => {
  const w = (name) => ({ name, range: "18\"", A: 1, skill: 3, S: 5, AP: 0, D: 1, kw: "" });
  const atv = {
    id: "atv", name: "ATVs", composition: [{ description: "1 model", points: 65 }, { description: "2 models", points: 130 }],
    compositionIndex: 1, compositionText: "1 model, 2 models", models: [{ name: "ATV", W: 8 }],
    ranged: [w("Onslaught Gatling Cannon"), w("Multi-melta")], melee: [w("Armoured Impact")],
    wargearOptions: [
      "All models in this unit can each have their Onslaught Gatling Cannon replaced with 1 Multi-melta.",
      "Wargear cost: +5 pts per Multi-melta",
    ],
  };
  const meltas = { ranged: ["Multi-melta"], melee: ["Armoured Impact"] };

  it("adds nothing for the default loadout", () => {
    expect(wargearPoints(atv)).toBe(0);
    expect(unitPoints(atv)).toBe(130);
  });

  it("charges per weapon once the costed weapon is in the loadout", () => {
    const u = { ...atv, weaponSelection: meltas };
    expect(unitWargearCosts(u)[0]).toMatchObject({ name: "Multi-melta", taken: true, count: 2, max: 2, total: 10 });
    expect(unitPoints(u)).toBe(140);
    expect(armyPoints({ units: [u, atv] })).toBe(270);
  });

  it("uses the chosen count, kept within what the unit can carry", () => {
    expect(unitPoints({ ...atv, weaponSelection: meltas, wargearCounts: { "multi melta": 1 } })).toBe(135);
    expect(unitPoints({ ...atv, weaponSelection: meltas, compositionIndex: 0, wargearCounts: { "multi melta": 2 } })).toBe(70);
  });

  it("switches non-weapon wargear on and off, defaulting to on when it's replaceable kit", () => {
    const captain = {
      id: "sc", name: "Shield Captain", composition: [{ description: "1 model", points: 180 }], compositionIndex: 0,
      compositionText: "1 model", models: [{ name: "Shield Captain", W: 6 }], ranged: [], melee: [w("Pyrithite Spear"), w("Castellan Axe")],
      wargearOptions: [
        "This model’s Pyrithite Spear and Praesidium Shield can be replaced with one of the following:\n• Castellan Axe",
        "Wargear cost: +35 pts per Praesidium Shield",
      ],
    };
    expect(unitPoints(captain)).toBe(215);
    expect(unitPoints({ ...captain, wargearCounts: { "praesidium shield": 0 } })).toBe(180);
  });

  it("limits 'for every 5 models' options by unit size", () => {
    const squad = {
      id: "t", name: "Terminators", composition: [{ description: "10 models", points: 340 }], compositionIndex: 0,
      compositionText: "10 Terminator models", models: [{ name: "Terminator", W: 3 }],
      ranged: [w("Storm Bolter"), w("Cyclone Missile Launcher - Krak")], melee: [w("Power Fist")],
      wargearOptions: [
        "For every 5 models in this unit, 1 Terminator model can have their Storm Bolter replaced with one of the following:\n• 1 Cyclone Missile Launcher and 1 Storm Bolter",
        "Wargear cost: +10 pts per Cyclone Missile Launcher",
      ],
    };
    const item = unitWargearCosts({ ...squad, weaponSelection: { ranged: ["Storm Bolter", "Cyclone Missile Launcher - Krak"], melee: ["Power Fist"] } })[0];
    expect(item).toMatchObject({ max: 2, count: 1, total: 10 });
  });

  it("reads 'up to N', 'cannot be equipped with more than N' and doesn't confuse longer names", () => {
    const base = { composition: [{ description: "10 models", points: 100 }], compositionIndex: 0, models: [{ name: "Model", W: 1 }], melee: [] };
    const pathfinders = { ...base, compositionText: "10 Pathfinder models", ranged: [w("Pulse carbine"), w("Ion rifle - Standard")],
      wargearOptions: ["Up to 3 Pathfinders can each have their pulse carbine replaced with one of the following:\n• 1 ion rifle", "Wargear cost: +5 pts per Ion rifle"] };
    expect(wargearCostItems(pathfinders)[0]).toMatchObject({ max: 3, defaultCount: 1 });
    const tyrant = { ...base, composition: [{ description: "1 model", points: 200 }], compositionText: "1 model", ranged: [w("Heavy venom cannon")],
      wargearOptions: [
        "This model’s talons can be replaced with one of the following:\n• 1 heavy venom cannon",
        "This model’s whip can be replaced with one of the following:\n• 1 heavy venom cannon*\n*This model cannot be equipped with more than 1 heavy venom cannon.",
        "Wargear cost: +10 pts per Heavy venom cannon",
      ] };
    expect(wargearCostItems(tyrant)[0]).toMatchObject({ max: 1 });
    const nobz = { ...base, compositionText: "10 Meganobz", ranged: [], melee: [w("Killsaw"), w("Twin Killsaws"), w("Power Klaw")],
      wargearOptions: ["Any number of models can each have their Power Klaw replaced with 1 Killsaw.", "Any number of models can each have their Power Klaw replaced with 1 Twin Killsaws.", "Wargear cost: +5 pts per Killsaw"] };
    expect(wargearCostItems(nobz)[0]).toMatchObject({ max: 10 });
  });

  it("takes starting counts from the loadout text", () => {
    const ravager = {
      composition: [{ description: "1 model", points: 110 }], compositionIndex: 0, compositionText: "1 model", models: [{ name: "Ravager", W: 11 }],
      ranged: [w("Dark lance"), w("Disintegrator cannon")], melee: [w("Bladevanes")],
      wargearOptions: ["Any number of this model’s dark lances can each be replaced with 1 disintegrator cannon.", "Wargear cost: +5 pts per Dark lance"],
      loadout: "This model is equipped with: 3 dark lances; bladevanes.",
    };
    expect(unitPoints(ravager)).toBe(125);
    const victrix = {
      composition: [{ description: "3 models", points: 120 }], compositionIndex: 0, compositionText: "3 models", models: [{ name: "Guard", W: 3 }],
      ranged: [], melee: [w("Master-crafted Power Weapon")],
      wargearOptions: ["Wargear cost: +15 pts per Banner of Macragge"],
      loadout: "The Chapter Ancient is equipped with: Banner of Macragge; 1 Master-crafted Power Weapon. Every Victrix Honour Guard is equipped with: 1 Master-crafted Power Weapon.",
    };
    expect(unitPoints(victrix)).toBe(135);
  });

  it("counts starting kit named only on a cost line as default kit", () => {
    const valiant = {
      composition: [{ description: "1 model", points: 165 }], compositionIndex: 0, compositionText: "1 model", models: [{ name: "Valiant", W: 12 }],
      ranged: [w("Twin Las-talon"), w("Multi-melta")], melee: [w("Armoured Hull")],
      wargearOptions: ["Wargear cost: +10 pts per Multi-melta"],
      loadout: "This model is equipped with: 1 Armoured Hull; 2 Multi-melta; 1 Twin Las-talon.",
    };
    expect(defaultWeaponSelection(valiant).ranged).toContain("Multi-melta");
    expect(unitPoints(valiant)).toBe(185);
  });
});

describe("player-set model mix", () => {
  const killTeam = {
    compositionIndex: 0,
    composition: [{ description: "5 models", points: 110 }, { description: "10 models", points: 210 }],
    compositionText: "1 Xenophase Veteran model, 1 Kill Team Sergeant model, 1-2 Veteran models, 1-2 Gravis Veteran models, 1-2 Other Veteran models, 1-2 More Veteran models",
    models: [{ name: "Deathwatch Veteran", W: 2 }, { name: "Gravis Veteran", W: 3 }],
  };

  it("is offered only when the text can't say the mix and the Wounds differ", () => {
    expect(modelMixEditable(killTeam)).toBe(true);
    expect(modelMixEditable(INTERCESSORS)).toBe(false);
    expect(modelMixEditable({ ...killTeam, models: [{ name: "A", W: 2 }, { name: "B", W: 2 }] })).toBe(false);
  });

  it("uses the player's counts when they add up to the unit size", () => {
    const u = { ...killTeam, modelCounts: { "Deathwatch Veteran": 3, "Gravis Veteran": 2 } };
    expect(unitModels(u).map((m) => m.W)).toEqual([2, 2, 2, 3, 3]);
    expect(maxWounds(u)).toBe(12);
    expect(modelMix(u)).toEqual([
      { name: "Deathwatch Veteran", W: 2, count: 3 },
      { name: "Gravis Veteran", W: 3, count: 2 },
    ]);
  });

  it("ignores counts that don't add up to the unit size", () => {
    const u = { ...killTeam, modelCounts: { "Deathwatch Veteran": 7, "Gravis Veteran": 3 } };
    expect(unitModels(u).map((m) => m.W)).toEqual([2, 2, 2, 2, 2]);
  });

  it("lets the text decide when it fully fixes the mix (10 models: 2 of every 1-2 line)", () => {
    const u = { ...killTeam, compositionIndex: 1, modelCounts: { "Deathwatch Veteran": 3, "Gravis Veteran": 2 } };
    expect(modelMixEditable(u)).toBe(false);
    expect(unitModels(u).filter((m) => m.W === 3)).toHaveLength(2);
  });
});
