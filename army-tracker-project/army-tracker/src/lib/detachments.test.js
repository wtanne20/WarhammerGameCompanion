import { describe, it, expect } from "vitest";
import {
  BATTLE_SIZES,
  DEFAULT_BATTLE_SIZE,
  battleSize,
  armyDetachmentIds,
  detachmentsForFaction,
  unitMatchesAbility,
  isMatchedPlay,
  dpUsed,
  detachmentAvailability,
  combineDetachments,
} from "./detachments.js";

// ---------------------------------------------------------------------------
// Fixtures
//
// Hand-written, synthetic detachments and units. They deliberately do NOT
// depend on the live data (public/data/detachments.json), which changes every
// time `npm run sync-data` runs. The point of this suite is to pin down the
// *algorithm* — faction matching, the DP budget, tag clashes and the
// "might apply to this unit" heuristic — so a change to the logic fails
// loudly, while a routine data refresh does not.
// ---------------------------------------------------------------------------

// Two Space Marines detachments that share the "reverend" tag: the rules say
// an army can only field one of them.
const REVEREND = {
  id: "reverend",
  name: "Reverend",
  faction: "Space Marines",
  dp: 2,
  tags: ["reverend"],
  abilities: [{ id: "rev-ability", name: "Words of Power", text: "Your Bolters score 1+ Critical Hits" }],
  enhancements: [{ id: "rev-enh", name: "Eminence", points: 25 }],
};

const REVEREND_ALT = {
  id: "reverend-alt",
  name: "Reverend (Second)",
  faction: "Space Marines",
  dp: 1,
  tags: ["reverend"],
  abilities: [],
  enhancements: [],
};

// A cheap, untagged Space Marines detachment.
const TACTICAL = {
  id: "tactical-supremacy",
  name: "Tactical Supremacy",
  faction: "Space Marines",
  dp: 1,
  tags: [],
  abilities: [{ id: "tac-ability", name: "Battle Rites", text: "Gain +1 to Advance" }],
  enhancements: [],
};

// Another cheap, untagged Space Marines detachment (no tag overlap with anything).
const SUPPORT = {
  id: "support",
  name: "Support",
  faction: "Space Marines",
  dp: 1,
  tags: [],
  abilities: [],
  enhancements: [],
};

// Another Space Marines detachment (different tag, so no clash).
const RAVENWING = {
  id: "ravenwing",
  name: "Ravenwing Strike Force",
  faction: "Space Marines",
  dp: 2,
  tags: ["ravenwing"],
  abilities: [],
  enhancements: [{ id: "rav-enh", name: "Shadowed Wings", points: 15 }],
};

// A chapter-specific detachment filed under its own faction name.
const BLOOD_ANGELS = {
  id: "blood-angels",
  name: "Blood Angels",
  faction: "Blood Angels",
  dp: 1,
  tags: [],
  abilities: [],
  enhancements: [],
};

// A detachment from another game mode (e.g. Boarding Actions).
const BOARDING = {
  id: "boarding-action",
  name: "Boarding Action",
  faction: "Space Marines",
  dp: 3,
  tags: [],
  type: "Boarding Actions",
  abilities: [],
  enhancements: [],
};

// A non-Space-Marines detachment, to prove the umbrella doesn't leak.
const IMPERIAL_GUARD = {
  id: "imperial-guard",
  name: "Imperial Guard",
  faction: "Imperial Guard",
  dp: 1,
  tags: [],
  abilities: [],
  enhancements: [],
};

const ALL_DETACHMENTS = [REVEREND, REVEREND_ALT, TACTICAL, SUPPORT, RAVENWING, BLOOD_ANGELS, BOARDING, IMPERIAL_GUARD];

// Synthetic units for the unitMatchesAbility heuristic.
const BOLTER_SQUAD = {
  id: "intercessor-squad",
  name: "Intercessor Squad",
  keywords: ["TACTICAL", "INFANTRY"],
  ranged: [{ name: "Boltgun" }],
  melee: [{ name: "Chainsword" }],
};

const LASGUN_SQUAD = {
  id: "lasgun-squad",
  name: "Lasgun Squad",
  keywords: [],
  ranged: [{ name: "Lasgun" }],
  melee: [],
};

describe("detachmentsForFaction (faction matching)", () => {
  it("treats every chapter and the umbrella names as one shared Space Marines pool", () => {
    for (const faction of ["Space Marines", "Adeptus Astartes", "Black Templars", "Blood Angels", "Ultramarines"]) {
      const ids = detachmentsForFaction(ALL_DETACHMENTS, faction).map((d) => d.id);
      // The whole Space Marines pool is shared across chapters:
      expect(ids).toContain("reverend");
      expect(ids).toContain("tactical-supremacy");
      expect(ids).toContain("ravenwing");
      expect(ids).toContain("blood-angels");
      // Other factions stay out.
      expect(ids).not.toContain("imperial-guard");
    }
  });

  it("returns the same pool for the umbrella name and any chapter", () => {
    expect(detachmentsForFaction(ALL_DETACHMENTS, "Black Templars").map((d) => d.id)).toEqual(
      detachmentsForFaction(ALL_DETACHMENTS, "Space Marines").map((d) => d.id),
    );
  });

  it("matches a non-Space-Marines faction exactly", () => {
    expect(detachmentsForFaction(ALL_DETACHMENTS, "Imperial Guard").map((d) => d.id)).toEqual(["imperial-guard"]);
  });

  it("returns nothing for an unknown faction", () => {
    expect(detachmentsForFaction(ALL_DETACHMENTS, "Orks")).toEqual([]);
  });
});

describe("unitMatchesAbility (best-effort matching heuristic)", () => {
  it("matches when the ability's matchKeywords include a unit keyword", () => {
    const ability = { text: "whatever", matchKeywords: ["TACTICAL"] };
    expect(unitMatchesAbility(BOLTER_SQUAD, ability)).toBe(true);
    const ability2 = { text: "whatever", matchKeywords: ["INFANTRY"] };
    expect(unitMatchesAbility(BOLTER_SQUAD, ability2)).toBe(true);
  });

  it("does not match on keywords alone when none overlap", () => {
    const ability = { text: "no weapons mentioned here", matchKeywords: ["MONSTER"] };
    expect(unitMatchesAbility(BOLTER_SQUAD, ability)).toBe(false);
  });

  it("matches when the ability text contains a full weapon name (case-insensitive)", () => {
    const ability = { text: "Your BOLTGUNS score 1+ Critical Hits", matchKeywords: [] };
    expect(unitMatchesAbility(BOLTER_SQUAD, ability)).toBe(true);
  });

  it("matches when the text contains a distinctive word (longer than 4 chars) of a weapon name", () => {
    // "Chainsword" -> the word "chainsword" appears in the text.
    const ability = { text: "Re-roll hits made with Chainswords in melee", matchKeywords: [] };
    expect(unitMatchesAbility(BOLTER_SQUAD, ability)).toBe(true);
  });

  it("ignores short words of a weapon name (avoids matching on 'las' etc.)", () => {
    // "Lasgun" splits to ["lasgun"]; the text only contains the 3-letter word
    // "las", which is too short to count as a match.
    const ability = { text: "Re-roll hits made with las weapons", matchKeywords: [] };
    expect(unitMatchesAbility(LASGUN_SQUAD, ability)).toBe(false);
  });

  it("checks melee weapons too, not just ranged", () => {
    const ability = { text: "Your Chainsword can be used as a ranged weapon", matchKeywords: [] };
    expect(unitMatchesAbility(BOLTER_SQUAD, ability)).toBe(true);
  });

  it("returns false for a unit with no weapons and no keywords", () => {
    const ability = { text: "Boltguns are excellent", matchKeywords: ["TACTICAL"] };
    expect(unitMatchesAbility({ id: "x", name: "X" }, ability)).toBe(false);
  });
});

describe("battle sizes and the DP budget", () => {
  it("defines Incursion (1000 pts, 2 DP) and Strike Force (2000 pts, 3 DP)", () => {
    expect(BATTLE_SIZES).toEqual([
      { id: "incursion", label: "Incursion", points: 1000, dp: 2 },
      { id: "strike-force", label: "Strike Force", points: 2000, dp: 3 },
    ]);
    expect(DEFAULT_BATTLE_SIZE).toBe("strike-force");
  });

  it("resolves the army's battle size by id", () => {
    expect(battleSize({ battleSize: "incursion" })).toMatchObject({ id: "incursion", dp: 2, points: 1000 });
    expect(battleSize({ battleSize: "strike-force" })).toMatchObject({ id: "strike-force", dp: 3, points: 2000 });
  });

  it("defaults to Strike Force when the army has no (or an unknown) battle size", () => {
    expect(battleSize({})).toMatchObject({ id: "strike-force", dp: 3 });
    expect(battleSize(undefined)).toMatchObject({ id: "strike-force", dp: 3 });
    expect(battleSize({ battleSize: "no-such-size" })).toMatchObject({ id: "strike-force", dp: 3 });
  });
});

describe("armyDetachmentIds (old armies stored a single detachmentId)", () => {
  it("returns [] for no army or no detachments", () => {
    expect(armyDetachmentIds(undefined)).toEqual([]);
    expect(armyDetachmentIds({})).toEqual([]);
    expect(armyDetachmentIds({ detachmentId: null })).toEqual([]);
  });

  it("wraps the legacy single detachmentId in an array", () => {
    expect(armyDetachmentIds({ detachmentId: "reverend" })).toEqual(["reverend"]);
  });

  it("returns the modern detachmentIds array as-is", () => {
    expect(armyDetachmentIds({ detachmentIds: ["reverend", "tactical-supremacy"] })).toEqual([
      "reverend",
      "tactical-supremacy",
    ]);
  });

  it("prefers the modern array when both are present", () => {
    expect(armyDetachmentIds({ detachmentId: "old", detachmentIds: ["a", "b"] })).toEqual(["a", "b"]);
  });
});

describe("isMatchedPlay (detached game-mode detachments)", () => {
  it("is true for normal (matched play) detachments", () => {
    expect(isMatchedPlay(REVEREND)).toBe(true);
    expect(isMatchedPlay({ id: "x", name: "X" })).toBe(true);
  });

  it("is false for detachments tagged with a game-mode type", () => {
    expect(isMatchedPlay(BOARDING)).toBe(false);
  });
});

describe("dpUsed", () => {
  it("sums the dp of the selected detachments", () => {
    expect(dpUsed([])).toBe(0);
    expect(dpUsed([REVEREND])).toBe(2);
    expect(dpUsed([REVEREND, TACTICAL])).toBe(3);
  });

  it("treats a missing dp as 0", () => {
    expect(dpUsed([{ id: "no-dp", name: "No DP" }])).toBe(0);
  });
});

describe("detachmentAvailability (can this detachment be added?)", () => {
  const INCURSION_DP = BATTLE_SIZES.find((b) => b.id === "incursion").dp; // 2
  const STRIKE_FORCE_DP = BATTLE_SIZES.find((b) => b.id === "strike-force").dp; // 3

  it("always allows the first detachment, whatever its cost", () => {
    expect(detachmentAvailability(REVEREND, [], INCURSION_DP)).toEqual({ ok: true });
    // Even a 3-DP detachment fits into a 2-DP budget as a lone pick.
    expect(detachmentAvailability(BOARDING, [], INCURSION_DP)).toEqual({ ok: true });
  });

  it("marks an already-selected detachment as selected", () => {
    expect(detachmentAvailability(REVEREND, [REVEREND], STRIKE_FORCE_DP)).toEqual({ ok: true, selected: true });
  });

  it("allows a second detachment when the tag and budget both permit it", () => {
    expect(detachmentAvailability(TACTICAL, [REVEREND], STRIKE_FORCE_DP)).toEqual({ ok: true });
    // Exactly filling the budget is fine (2 + 1 = 3 DP at Strike Force).
    expect(detachmentAvailability(SUPPORT, [REVEREND], STRIKE_FORCE_DP)).toEqual({ ok: true });
  });

  it("blocks two detachments that share a tag, naming the clash", () => {
    const result = detachmentAvailability(REVEREND_ALT, [REVEREND], STRIKE_FORCE_DP);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Reverend");
    // The clash is reported even when the budget would have allowed it.
    expect(detachmentAvailability(REVEREND_ALT, [REVEREND], 10)).toMatchObject({ ok: false });
  });

  it("blocks a detachment that exceeds the remaining budget, with the shortfall", () => {
    // Incursion (2 DP) with Reverend (2 DP) already selected: nothing left.
    const result = detachmentAvailability(TACTICAL, [REVEREND], INCURSION_DP);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Needs 1 DP");
    expect(result.reason).toContain("0 left");
    // Strike Force (3 DP) leaves 1 DP after Reverend: a 2-DP pick doesn't fit.
    const result2 = detachmentAvailability(RAVENWING, [REVEREND], STRIKE_FORCE_DP);
    expect(result2.ok).toBe(false);
    expect(result2.reason).toContain("Needs 2 DP");
    expect(result2.reason).toContain("1 left");
  });

  it("allows a zero-DP detachment even when the budget is exhausted", () => {
    const free = { id: "free", name: "Freebie", faction: "Space Marines", dp: 0, tags: [] };
    expect(detachmentAvailability(free, [REVEREND], INCURSION_DP)).toEqual({ ok: true });
  });

  it("does not clash on unrelated tags", () => {
    expect(detachmentAvailability(RAVENWING, [TACTICAL], STRIKE_FORCE_DP)).toEqual({ ok: true });
  });
});

describe("combineDetachments (merge the army's picks into one detachment)", () => {
  it("returns null when nothing is selected", () => {
    expect(combineDetachments([])).toBeNull();
  });

  it("passes a single detachment through with its abilities and enhancements", () => {
    const combined = combineDetachments([REVEREND]);
    expect(combined.id).toBe("reverend");
    expect(combined.name).toBe("Reverend");
    expect(combined.abilities).toEqual([{ ...REVEREND.abilities[0], source: "Reverend" }]);
    expect(combined.enhancements).toEqual([{ ...REVEREND.enhancements[0], source: "Reverend" }]);
  });

  it("merges multiple detachments, tagging each rule with its source", () => {
    const combined = combineDetachments([REVEREND, TACTICAL]);
    expect(combined.id).toBe("reverend+tactical-supremacy");
    expect(combined.name).toBe("Reverend + Tactical Supremacy");
    // Both abilities (1 from each) in selection order, each named after its detachment.
    expect(combined.abilities.map((a) => a.source)).toEqual(["Reverend", "Tactical Supremacy"]);
    // Enhancements: only Reverend has one.
    expect(combined.enhancements).toHaveLength(1);
    expect(combined.enhancements[0].source).toBe("Reverend");
  });

  it("does not mutate the source detachments", () => {
    combineDetachments([REVEREND, TACTICAL]);
    expect(REVEREND.abilities[0]).not.toHaveProperty("source");
    expect(TACTICAL.abilities[0]).not.toHaveProperty("source");
  });
});
