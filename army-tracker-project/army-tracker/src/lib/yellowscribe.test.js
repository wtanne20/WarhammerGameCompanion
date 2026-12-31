import { describe, it, expect } from "vitest";
import { armyToRos, unitSelectionXml, weaponKeywords, rosFileName, BS_11E_SYSTEM_ID } from "./yellowscribe.js";

const gun = (name, kw = "") => ({ name, range: '24"', A: 2, skill: 3, S: 5, AP: -1, D: 1, kw });
const fist = { name: "Close combat weapon", range: "Melee", A: 3, skill: 3, S: 4, AP: 0, D: 1, kw: "" };

const atvs = {
  id: "atv", instId: "u1", name: "Invader ATVs", faction: "Adeptus Astartes", compositionIndex: 1,
  models: [{ name: "Invader ATV", M: 10, T: 6, Sv: 3, invSv: null, W: 8, Ld: 6, OC: 2 }],
  compositionText: "1 model, 2 models",
  composition: [{ description: "1 model", points: 65 }, { description: "2 models", points: 130 }],
  ranged: [gun("Onslaught Gatling Cannon"), gun("Multi-melta", "melta 3")], melee: [fist],
  abilities: [{ name: "Deep Strike", text: "Arrives from reserves.", type: "Core" }, { name: "Recon", text: "+1 to wound.", type: "Datasheet" }],
  keywords: ["Vehicle", "Imperium", "Adeptus Astartes"],
  wargearOptions: ["All models in this unit can each have their Onslaught Gatling Cannon replaced with 1 Multi-melta.", "Wargear cost: +5 pts per Multi-melta"],
  loadout: "Every model is equipped with: 1 Onslaught Gatling Cannon; 1 Close combat weapon.",
  weaponSelection: { ranged: ["Onslaught Gatling Cannon", "Multi-melta"], melee: ["Close combat weapon"] },
  wargearCounts: { "multi melta": 1 },
};

const tank = {
  id: "tank", instId: "u2", name: "Raider <Tank> & Co", faction: "Drukhari", compositionIndex: 0,
  models: [{ name: "Raider", M: 14, T: 9, Sv: 4, invSv: 6, W: 11, Ld: 7, OC: 3 }],
  compositionText: "1 model", composition: [{ description: "1 model", points: 110 }],
  ranged: [gun("Dark lance", "lance")], melee: [fist], abilities: [{ name: "Relic Shield", text: "4+ invuln.", type: "Wargear" }],
  keywords: ["Vehicle", "Drukhari"], wargearOptions: ["Wargear cost: +5 pts per Dark lance"],
  loadout: "This model is equipped with: 3 dark lances; close combat weapon.",
  enhancementId: "e1", enhancementPoints: 15,
};

describe("weaponKeywords", () => {
  it("title-cases each keyword and uses - for none", () => {
    expect(weaponKeywords("rapid fire 2, devastating wounds")).toBe("Rapid Fire 2, Devastating Wounds");
    expect(weaponKeywords("anti-infantry 4+")).toBe("Anti-Infantry 4+");
    expect(weaponKeywords("")).toBe("-");
  });
});

describe("armyToRos", () => {
  const detachments = [{ id: "d1", name: "Test Detachment", enhancements: [{ id: "e1", name: "Shiny Thing", text: "Does a thing." }] }];
  const xml = armyToRos({ name: "My & Army", faction: "Adeptus Astartes", detachmentIds: ["d1"], warlordInstId: "u2", units: [atvs, tank] }, { detachments });

  it("is an 11th edition BattleScribe roster", () => {
    expect(xml.startsWith("<?xml")).toBe(true);
    expect(xml).toContain(`gameSystemId="${BS_11E_SYSTEM_ID}"`);
    expect(xml).toContain('name="My &amp; Army"');
    expect(xml).toContain('name="Test Detachment"');
    // 135 (2 ATVs + 1 multi-melta) + 140 (110 + 3 lances + enhancement)
    expect(xml).toContain('<cost name="pts" typeId="51b2-306e-1021-d207" value="275"/>');
  });

  it("escapes names", () => {
    expect(xml).toContain('name="Raider &lt;Tank&gt; &amp; Co"');
    expect(xml).not.toContain("<Tank>");
  });

  it("writes stats with + and inch marks", () => {
    expect(xml).toContain('<characteristic name="M" typeId="m">10&quot;</characteristic>');
    expect(xml).toContain('<characteristic name="SV" typeId="sv">3+</characteristic>');
    expect(xml).toContain('<characteristic name="InSv" typeId="insv">6+</characteristic>');
  });
});

describe("unitSelectionXml", () => {
  it("puts every-model weapons on the models and partial extras on the unit", () => {
    const xml = unitSelectionXml(atvs);
    expect(xml).toMatch(/^<selection [^>]*type="unit"/);
    const model = /<selection [^>]*name="Invader ATV"[^>]*number="2" type="model">(.*?)<costs>/.exec(xml)[1];
    expect(model).toContain('name="Onslaught Gatling Cannon" entryId="');
    expect(model).not.toContain("Multi-melta");
    // the one multi-melta is a single unassigned copy on the unit
    expect(xml.match(/<selection [^>]*name="Multi-melta"[^>]*number="1" type="upgrade">/g)).toHaveLength(1);
    expect(xml).toContain('<rule id="');
    expect(xml).toContain('name="Faction: Adeptus Astartes"');
  });

  it("keeps a single model's weapon count, warlord and enhancement", () => {
    const xml = unitSelectionXml(tank, { warlord: true, detachments: [{ id: "d", enhancements: [{ id: "e1", name: "Shiny Thing", text: "Does a thing." }] }] });
    expect(xml).toMatch(/^<selection [^>]*type="model"/);
    expect(xml).toMatch(/name="Dark lance"[^>]*number="3" type="upgrade"/);
    expect(xml).toContain('name="Warlord"');
    expect(xml).toContain('name="Enhancement: Shiny Thing"');
    // Relic Shield isn't in the starting kit, so its ability is left out
    expect(xml).not.toContain("Relic Shield");
  });
});

describe("rosFileName", () => {
  it("slugs the army name", () => {
    expect(rosFileName({ name: "Ultra Marines #1" })).toBe("ultra-marines-1.ros");
  });
});
