// Where each piece of rules text in the app came from, so it can carry a
// small "source" link (see SourceLink in components/shared.jsx). All prose
// rules text is pulled from Wahapedia by scripts/sync-data.mjs, and the
// condensed glossaries (weapon abilities, keywords, How to play) were
// written from Wahapedia's core-rules page — so every link points there.
//
// The sync stores Wahapedia's own datasheet link on each unit (`sourceUrl`)
// and a faction-page anchor on each detachment and stratagem. Data synced
// before that field existed gets the same URL rebuilt here, the way
// Wahapedia builds it, so links work without waiting for a data refresh.

export const WAHAPEDIA_BASE = "https://wahapedia.ru/wh40k11ed";
export const CORE_RULES_URL = `${WAHAPEDIA_BASE}/the-rules/core-rules/`;

// Wahapedia's slugs and anchors: every run of non-alphanumeric characters
// becomes one hyphen ("Emperor's Wrath" → "Emperor-s-Wrath"), accented
// letters included ("Kâhl" → "K-hl"). Case is kept.
export function wahapediaSlug(name) {
  return String(name || "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// catalog.json renames two factions (see FACTION_FIXES in sync-data.mjs) and
// files Space Marines chapters under their own names; Wahapedia keeps them
// all on one page each. Factions Wahapedia doesn't carry map to null.
const FACTION_PAGE = {
  "Adeptus Astartes": "space-marines",
  "Agents of the Imperium": "imperial-agents",
  "Titanicus Traitoris": null,
};
const SPACE_MARINE_CHAPTERS = new Set([
  "Ultramarines", "Black Templars", "Blood Angels", "Crimson Fists", "Dark Angels", "Deathwatch",
  "Imperial Fists", "Iron Hands", "Raven Guard", "Salamanders", "Space Wolves", "White Scars",
]);

export function factionUrl(faction) {
  if (!faction) return null;
  const page = faction in FACTION_PAGE
    ? FACTION_PAGE[faction]
    : SPACE_MARINE_CHAPTERS.has(faction) ? "space-marines" : wahapediaSlug(faction).toLowerCase();
  return page ? `${WAHAPEDIA_BASE}/factions/${page}` : null;
}

// A unit's datasheet page — the source of its abilities text.
export function unitSourceUrl(unit) {
  if (!unit) return null;
  if (unit.sourceUrl) return unit.sourceUrl;
  const base = factionUrl(unit.faction);
  return base && unit.name ? `${base}/${wahapediaSlug(unit.name)}` : null;
}

// A detachment's section on its faction page (rule, enhancements and
// stratagems all live there).
export function detachmentSourceUrl(detachment) {
  if (!detachment) return null;
  if (detachment.sourceUrl) return detachment.sourceUrl;
  const base = factionUrl(detachment.faction);
  return base && detachment.name ? `${base}#${wahapediaSlug(detachment.name)}` : null;
}

// Core stratagems each have an anchor on the core-rules page.
export function coreStratagemSourceUrl(stratagem) {
  if (stratagem?.sourceUrl) return stratagem.sourceUrl;
  return stratagem?.name ? `${CORE_RULES_URL}#${wahapediaSlug(stratagem.name.toUpperCase())}` : CORE_RULES_URL;
}

export const coreRulesUrl = (anchor) => (anchor ? `${CORE_RULES_URL}#${anchor}` : CORE_RULES_URL);
