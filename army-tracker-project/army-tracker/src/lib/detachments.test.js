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
  isEpicHero,
  isCharacterUnit,
  isEnhancementEligible,
  enhancementIneligibleReason,
  enhancementCap,
  enhancementCapStatus,
  isWarlordEligible,
  warlordIneligibleReason,
  warlordUnit,
  warlordHintNeeded,
  warlordBenefits,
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
    const sourceUrl = "https://wahapedia.ru/wh40k11ed/factions/space-marines#Reverend";
    expect(combined.abilities).toEqual([{ ...REVEREND.abilities[0], source: "Reverend", sourceUrl }]);
    expect(combined.enhancements).toEqual([{ ...REVEREND.enhancements[0], source: "Reverend", sourceUrl }]);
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

// ---------------------------------------------------------------------------
// Enhancement eligibility: characters (non-Epic-Hero) take any enhancement
// except Upgrade-tagged ones; every other unit takes only Upgrade-tagged
// ones; Epic Heroes take none at all.
// ---------------------------------------------------------------------------

const CAPTAIN = { id: "captain", name: "Captain", role: "Characters", keywords: ["Character"] };
const EPIC_HERO = { id: "celestine", name: "Saint Celestine", role: "Characters", keywords: ["Character", "Epic Hero"] };
const ELDRAD = { id: "eldrad", name: "Eldrad", role: "Infantry Epic Hero", keywords: ["Epic Hero"] };
const INTERCESSORS = { id: "intercessors", name: "Intercessor Squad", role: "Battleline", keywords: ["Infantry"] };

const NORMAL_ENH = { id: "e1", name: "Warlord Trait", points: 20, upgrade: false };
const UPGRADE_ENH = { id: "e2", name: "Relic Blade", points: 15, upgrade: true };

describe("isEpicHero / isCharacterUnit", () => {
  it("flags units with the Epic Hero keyword, whatever their role", () => {
    expect(isEpicHero(EPIC_HERO)).toBe(true);
    expect(isEpicHero(ELDRAD)).toBe(true);
    expect(isEpicHero(CAPTAIN)).toBe(false);
    expect(isEpicHero(INTERCESSORS)).toBe(false);
  });

  it("treats a non-Epic-Hero Characters unit as the only character pick", () => {
    expect(isCharacterUnit(CAPTAIN)).toBe(true);
    expect(isCharacterUnit(EPIC_HERO)).toBe(false);
    expect(isCharacterUnit(ELDRAD)).toBe(false);
    expect(isCharacterUnit(INTERCESSORS)).toBe(false);
  });
});

describe("isEnhancementEligible", () => {
  it("lets a character take any non-Upgrade enhancement", () => {
    expect(isEnhancementEligible(CAPTAIN, NORMAL_ENH)).toBe(true);
  });

  it("blocks an Upgrade-tagged enhancement on a character", () => {
    expect(isEnhancementEligible(CAPTAIN, UPGRADE_ENH)).toBe(false);
  });

  it("lets a non-character unit take only Upgrade-tagged enhancements", () => {
    expect(isEnhancementEligible(INTERCESSORS, UPGRADE_ENH)).toBe(true);
    expect(isEnhancementEligible(INTERCESSORS, NORMAL_ENH)).toBe(false);
  });

  it("excludes Epic Heroes from everything, whatever their role", () => {
    expect(isEnhancementEligible(EPIC_HERO, NORMAL_ENH)).toBe(false);
    expect(isEnhancementEligible(EPIC_HERO, UPGRADE_ENH)).toBe(false);
    expect(isEnhancementEligible(ELDRAD, NORMAL_ENH)).toBe(false);
  });

  it("treats a missing upgrade flag as a normal (character) enhancement", () => {
    const legacy = { id: "e3", name: "Legacy Trait", points: 10 }; // no upgrade field
    expect(isEnhancementEligible(CAPTAIN, legacy)).toBe(true);
    expect(isEnhancementEligible(INTERCESSORS, legacy)).toBe(false);
  });

  it("returns false for missing inputs", () => {
    expect(isEnhancementEligible(null, NORMAL_ENH)).toBe(false);
    expect(isEnhancementEligible(CAPTAIN, null)).toBe(false);
  });
});

describe("enhancementIneligibleReason", () => {
  it("explains each kind of mismatch", () => {
    expect(enhancementIneligibleReason(CAPTAIN, UPGRADE_ENH)).toContain("Upgrade");
    expect(enhancementIneligibleReason(INTERCESSORS, NORMAL_ENH)).toBe("Character-only");
    expect(enhancementIneligibleReason(EPIC_HERO, NORMAL_ENH)).toContain("Epic Hero");
  });

  it("returns null for an eligible pairing", () => {
    const reason = (unit, enh) => (isEnhancementEligible(unit, enh) ? null : enhancementIneligibleReason(unit, enh));
    expect(reason(CAPTAIN, NORMAL_ENH)).toBeNull();
    expect(reason(INTERCESSORS, UPGRADE_ENH)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Army-wide enhancement cap: the army's configured points decide how many
// enhancements it may carry (2 at Incursion/1000 pts, 4 at Strike
// Force/2000 pts). Upgrade-tagged extras beyond the first copy per host
// don't count toward the cap.
// ---------------------------------------------------------------------------

describe("enhancementCap", () => {
  it("allows 2 enhancements for a 1000-point (Incursion) army", () => {
    expect(enhancementCap({ battleSize: "incursion" })).toBe(2);
  });

  it("allows 4 enhancements for a 2000-point (Strike Force) army", () => {
    expect(enhancementCap({ battleSize: "strike-force" })).toBe(4);
  });

  it("falls back to the battle size's default (Strike Force → 4)", () => {
    expect(enhancementCap({})).toBe(4);
    expect(enhancementCap(undefined)).toBe(4);
  });
});

describe("enhancementCapStatus", () => {
  const ENHS = [NORMAL_ENH, UPGRADE_ENH];
  const unit = (instId, enhancementId) => ({ instId, enhancementId });

  it("counts each assigned enhancement once and reports the cap", () => {
    const army = { units: [unit("a", "e1"), unit("b", "e2")] };
    expect(enhancementCapStatus(army, ENHS)).toEqual({ cap: 4, used: 2, full: false });
  });

  it("reports full at the cap and blocks further picks", () => {
    const army = { units: ["a", "b", "c", "d"].map((id, i) => unit(id, `e${i}`)) };
    expect(enhancementCapStatus(army, ENHS)).toEqual({ cap: 4, used: 4, full: true });
    // Incursion armies hit the limit after two.
    const incursion = { battleSize: "incursion", units: [unit("a", "e1"), unit("b", "e2")] };
    expect(enhancementCapStatus(incursion, ENHS)).toEqual({ cap: 2, used: 2, full: true });
  });

  it("counts an Upgrade-tagged extra beyond the first copy per host as free", () => {
    // Two units both carry the same Upgrade enhancement: only the first counts.
    const army = { units: [unit("a", "e1"), unit("b", "e1")] };
    expect(enhancementCapStatus(army, ENHS)).toEqual({ cap: 4, used: 1, full: false });
  });

  it("lets Upgrade extras fill an already-full army without exceeding the cap", () => {
    // Four normal enhancements (cap reached) plus a second copy of the
    // Upgrade one: still full at 4/4, the extra doesn't push it over.
    const army = {
      units: [unit("a", "e1"), unit("b", "e2"), unit("c", "e3"), unit("d", "e4"), unit("e", "e2")],
    };
    expect(enhancementCapStatus(army, ENHS)).toEqual({ cap: 4, used: 4, full: true });
  });

  it("is zero for an army with no enhancements", () => {
    expect(enhancementCapStatus({ units: [] }, ENHS)).toEqual({ cap: 4, used: 0, full: false });
    expect(enhancementCapStatus(undefined, ENHS)).toEqual({ cap: 4, used: 0, full: false });
  });
});

// ---------------------------------------------------------------------------
// Warlord (11e §25): an optional pick — any Characters-role unit, Epic Heroes
// included (§25.04 only requires the CHARACTER role). Stored as
// army.warlordInstId; the hint only fires when the army has eligible
// characters but no warlord set.
// ---------------------------------------------------------------------------

describe("isWarlordEligible / warlordIneligibleReason", () => {
  it("allows a non-Epic-Hero Characters unit", () => {
    expect(isWarlordEligible(CAPTAIN)).toBe(true);
    expect(warlordIneligibleReason(CAPTAIN)).toBeNull();
  });

  it("allows Epic Heroes, whatever their role", () => {
    // §25.04: only the CHARACTER role is required — Epic Heroes like Adrax
    // Agatone can be the Warlord (unlike enhancements, which they can't take).
    expect(isWarlordEligible(EPIC_HERO)).toBe(true);
    expect(warlordIneligibleReason(EPIC_HERO)).toBeNull();
    expect(isWarlordEligible(ELDRAD)).toBe(false); // role isn't "Characters"
    expect(warlordIneligibleReason(ELDRAD)).toBe("Characters only");
  });

  it("excludes every other role", () => {
    expect(isWarlordEligible(INTERCESSORS)).toBe(false);
    expect(warlordIneligibleReason(INTERCESSORS)).toBe("Characters only");
  });
});

describe("warlordUnit", () => {
  const units = [{ instId: "a", ...CAPTAIN }, { instId: "b", ...INTERCESSORS }];

  it("resolves the army's warlordInstId to a unit", () => {
    expect(warlordUnit({ warlordInstId: "a", units }).name).toBe(CAPTAIN.name);
  });

  it("returns null when no warlord is set or the unit is gone", () => {
    expect(warlordUnit({ units })).toBeNull();
    expect(warlordUnit({ warlordInstId: "zzz", units })).toBeNull();
    expect(warlordUnit(undefined)).toBeNull();
  });
});

describe("warlordHintNeeded", () => {
  it("is true when the army has an eligible character but no warlord", () => {
    expect(warlordHintNeeded({ units: [{ ...CAPTAIN, instId: "a" }] })).toBe(true);
  });

  it("is false once a valid warlord is set", () => {
    expect(warlordHintNeeded({ warlordInstId: "a", units: [{ ...CAPTAIN, instId: "a" }] })).toBe(false);
  });

  it("hints again when the stored warlord id no longer resolves to a unit", () => {
    // Stale id (unit removed): the badge is gone, so the hint returns.
    expect(warlordHintNeeded({ warlordInstId: "gone", units: [{ ...CAPTAIN, instId: "a" }] })).toBe(true);
  });

  it("is false with no Characters-role units at all", () => {
    expect(warlordHintNeeded({ units: [{ ...INTERCESSORS, instId: "b" }] })).toBe(false);
    // ELDRAD alone has role "Infantry Epic Hero" — not Characters.
    expect(warlordHintNeeded({ units: [{ ...ELDRAD, instId: "d" }] })).toBe(false);
    expect(warlordHintNeeded({ units: [] })).toBe(false);
    expect(warlordHintNeeded(undefined)).toBe(false);
  });

  it("is true when an Epic Hero with the Characters role is the only candidate", () => {
    // e.g. Adrax Agatone: Epic Heroes can be Warlord, so the hint fires.
    expect(warlordHintNeeded({ units: [{ ...EPIC_HERO, instId: "c" }] })).toBe(true);
  });
});

describe("warlordBenefits", () => {
  it("lists abilities that work while the unit is the Warlord, flagging CP gain", () => {
    const u = { abilities: [
      { name: "Strategic Commander", text: "At the start of the battle round, if a model with this ability is your WARLORD, gain 1CP." },
      { name: "Malign Presence (Aura)", text: "If this model is your WARLORD, each time your opponent targets a unit from their army with a Stratagem, if that unit is within 12\" of this model, increase the cost of that use of that Stratagem by 1CP." },
      { name: "Deep Strike", text: "This unit can be set up in Reserves." },
    ] };
    expect(warlordBenefits(u)).toEqual([
      { name: "Strategic Commander", text: u.abilities[0].text, cp: true },
      { name: "Malign Presence (Aura)", text: u.abilities[1].text, cp: false },
    ]);
  });
  it("leaves out Warlord restrictions and handles units with no abilities", () => {
    const u = { abilities: [
      { name: "LONER", text: "This model cannot be selected as your WARLORD." },
      { name: "SUPREME COMMANDER", text: "If this model is in your army, it must be your Warlord." },
    ] };
    expect(warlordBenefits(u)).toEqual([]);
    expect(warlordBenefits({})).toEqual([]);
    expect(warlordBenefits(null)).toEqual([]);
  });
});
