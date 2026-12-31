import { describe, it, expect } from "vitest";
import { weaponRowsFor, withKdcWargearCosts } from "./sync-data.mjs";

const weapon = (name, profiles) => ({ name, raw: { profiles }, keywordsAt: () => [] });
const unit = (...weapons) => ({ weapons });

describe("weaponRowsFor", () => {
  it("keeps Torrent weapons, whose profiles have no BS", () => {
    const rows = weaponRowsFor(unit(weapon("Hand Flamer", [
      { name: "Hand Flamer", range: 9, stats: { A: 3, S: 4, AP: 0, D: 1 } },
    ])));
    expect(rows).toEqual([expect.objectContaining({ name: "Hand Flamer", range: '9"', skill: "-", ranged: true })]);
  });

  it("prefixes the weapon name onto mode-only profile names", () => {
    const rows = weaponRowsFor(unit(
      weapon("Plasma pistol", [
        { name: "Standard", range: 12, stats: { A: 1, BS: 3, S: 7, AP: -2, D: 1 } },
        { name: "Supercharge", range: 12, stats: { A: 1, BS: 3, S: 8, AP: -3, D: 2 } },
      ]),
      weapon("Flamestorm Gauntlets", [
        { name: "Flamestorm Gauntlets - Ranged", range: 12, stats: { A: 3, S: 4, AP: -1, D: 1 } },
      ]),
      weapon("Guardian spear", [
        { name: "Ranged", range: 24, stats: { A: 2, BS: 2, S: 4, AP: -1, D: 2 } },
        { name: "Melee", range: "Melee", stats: { A: 5, WS: 2, S: 7, AP: -2, D: 2 } },
      ]),
    ));
    expect(rows.map((r) => [r.name, r.ranged])).toEqual([
      ["Plasma pistol - Standard", true],
      ["Plasma pistol - Supercharge", true],
      ["Flamestorm Gauntlets - Ranged", true],
      ["Guardian spear", true],
      ["Guardian spear", false],
    ]);
  });
});

describe("withKdcWargearCosts", () => {
  const view = { id: "gladiator-valiant", weapons: [{ id: "multi-melta-gladiator-valiant", name: "Multi-melta" }],
    raw: { wargear_costs: [{ item_id: "multi-melta-gladiator-valiant", cost: 10 }, { item_id: "storm-shield-gladiator-valiant", cost: 5 }] } };
  it("adds 40kdc prices the Wahapedia lines don't name, by weapon name or from the id", () => {
    expect(withKdcWargearCosts([], view)).toEqual(["Wargear cost: +10 pts per Multi-melta", "Wargear cost: +5 pts per Storm shield"]);
  });
  it("keeps Wahapedia's own line when it already names the item", () => {
    const own = ["Wargear cost: +10 pts per Multi-meltas", "Wargear cost: +5 pts per Storm Shield"];
    expect(withKdcWargearCosts(own, view)).toBe(own);
  });
});
