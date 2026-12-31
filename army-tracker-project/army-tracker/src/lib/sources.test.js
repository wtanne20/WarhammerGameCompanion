import { describe, it, expect } from "vitest";
import { wahapediaSlug, factionUrl, unitSourceUrl, detachmentSourceUrl, coreStratagemSourceUrl, CORE_RULES_URL } from "./sources.js";

// Expected URLs are copied from Wahapedia's own `link` column
// (Datasheets.csv / Factions.csv, wh40k11ed export).
describe("wahapediaSlug", () => {
  it("turns each run of non-alphanumerics into one hyphen and keeps case", () => {
    expect(wahapediaSlug("Shield-Captain in Allarus Terminator Armour")).toBe("Shield-Captain-in-Allarus-Terminator-Armour");
    expect(wahapediaSlug("‘Iron Hand’ Straken")).toBe("Iron-Hand-Straken");
    expect(wahapediaSlug("Regimental Attachés")).toBe("Regimental-Attach-s");
    expect(wahapediaSlug("Instruments of the Emperor's Wrath")).toBe("Instruments-of-the-Emperor-s-Wrath");
  });
});

describe("factionUrl", () => {
  it("maps the app's faction names onto Wahapedia's pages", () => {
    expect(factionUrl("T’au Empire")).toBe("https://wahapedia.ru/wh40k11ed/factions/t-au-empire");
    expect(factionUrl("Adeptus Astartes")).toBe("https://wahapedia.ru/wh40k11ed/factions/space-marines");
    expect(factionUrl("Blood Angels")).toBe("https://wahapedia.ru/wh40k11ed/factions/space-marines");
    expect(factionUrl("Agents of the Imperium")).toBe("https://wahapedia.ru/wh40k11ed/factions/imperial-agents");
    expect(factionUrl("Titanicus Traitoris")).toBeNull();
  });
});

describe("unitSourceUrl", () => {
  it("prefers the synced link, else rebuilds Wahapedia's datasheet URL", () => {
    expect(unitSourceUrl({ name: "Impulsor", faction: "Adeptus Astartes", sourceUrl: "https://wahapedia.ru/wh40k11ed/factions/space-marines/Impulsor-1" }))
      .toBe("https://wahapedia.ru/wh40k11ed/factions/space-marines/Impulsor-1");
    expect(unitSourceUrl({ name: "Shield-Captain", faction: "Adeptus Custodes" }))
      .toBe("https://wahapedia.ru/wh40k11ed/factions/adeptus-custodes/Shield-Captain");
    expect(unitSourceUrl({ name: "Chaos Warhound Titan", faction: "Titanicus Traitoris" })).toBeNull();
  });
});

describe("detachment and stratagem sources", () => {
  it("anchors a detachment on its faction page", () => {
    expect(detachmentSourceUrl({ name: "Auric Champions", faction: "Adeptus Custodes" }))
      .toBe("https://wahapedia.ru/wh40k11ed/factions/adeptus-custodes#Auric-Champions");
  });
  it("anchors a core stratagem on the core rules page", () => {
    expect(coreStratagemSourceUrl({ name: "Command Re-roll" })).toBe(`${CORE_RULES_URL}#COMMAND-RE-ROLL`);
  });
});
