// Builds public/data/catalog.json (and friends) from two sources:
//
//   - @alpaca-software/40kdc-data ("40kdc") — an actively-maintained,
//     properly-licensed (CC BY 4.0) community dataset. Used for every
//     NUMERIC/structural fact: stats, points, weapon numbers, keywords,
//     composition options, leader-attachment eligibility, and the
//     Chapter Approved 2026-2027 Force Disposition mission data. 40kdc
//     deliberately does NOT store rules prose (see its README's "IP
//     Stance" table) — ability text is a structured DSL only.
//   - Wahapedia (wahapedia.ru/wh40k11ed) — still the source for every
//     piece of actual PROSE TEXT: unit ability text, wargear-option rule
//     text, detachment rules, enhancements, and stratagems. Verified
//     against this source earlier in the project; no reason to risk that
//     on unproven DSL-generated text.
//
// 40kdc's dataset is smaller (~1100 units) than Wahapedia's full export
// (~1700), so any unit 40kdc doesn't have yet falls back to the old
// all-Wahapedia record instead of just disappearing from the catalog.
//
// Re-run whenever you want fresher data: npm run sync-data
//
// Per 40kdc-data's LICENSE-TOOLS, any public deployment shipping this
// package must credit "Powered by 40kdc-data" + link to
// https://40kdc.alpacasoft.dev in a user-accessible location — see the
// footer credit in src/components/ArmyList.jsx.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { Dataset } from "@alpaca-software/40kdc-data";

const BASE = "https://wahapedia.ru/wh40k11ed";
const OUT_DIR = new URL("../public/data/", import.meta.url);
const IMAGES_OUT_DIR = new URL("../public/images/layouts/", import.meta.url);

const FILES = [
  "Datasheets",
  "Datasheets_models",
  "Datasheets_models_cost",
  "Datasheets_wargear",
  "Datasheets_abilities",
  "Datasheets_keywords",
  "Datasheets_unit_composition",
  "Datasheets_options",
  "Datasheets_leader",
  "Factions",
  "Abilities",
  "Detachment_abilities",
  "Detachments",
  "Enhancements",
  "Stratagems",
  "Last_update",
];

function parseCsv(text) {
  const lines = text.replace(/^﻿/, "").split("\n").filter((l) => l.trim().length > 0);
  const header = lines[0].split("|").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split("|");
    const row = {};
    header.forEach((key, i) => { row[key] = (cells[i] ?? "").trim(); });
    return row;
  });
}

async function fetchCsv(name) {
  const res = await fetch(`${BASE}/${name}.csv`);
  if (!res.ok) throw new Error(`Failed to fetch ${name}.csv: HTTP ${res.status}`);
  return parseCsv(await res.text());
}

function stripHtml(input) {
  if (!input) return "";
  return input
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li>/gi, "\n• ")
    .replace(/<\/li>/gi, "")
    .replace(/<\/?(ul|ol)>/gi, "")
    .replace(/<(p|tr|div)[ >]/gi, "\n$&")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    // Sub-headings inside rule text (e.g. the Space Marines Combat
    // Doctrines' "ASSAULT DOCTRINE" / "DEVASTATOR DOCTRINE") are inline
    // markup with no separator, so they'd land glued to the next sentence
    // ("ASSAULT DOCTRINEWhen…"). Two or more all-caps words fused onto a
    // capitalized word get a line break instead.
    .replace(/\b([A-Z][A-Z’']+(?: [A-Z][A-Z’']+)+)(?=[A-Z][a-z])/g, "$1\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// A handful of core-rules library abilities (Scouts, Feel No Pain, Deadly
// Demise, Firing Deck) are written as a generic template with a literal "X"
// placeholder ("This ability always takes the form Scouts X\""), and each
// datasheet's own row in Datasheets_abilities.csv carries the real value in
// its `parameter` column (e.g. "6\"") — Wahapedia's own datasheet pages
// splice these together (shown as "SCOUTS 6\""), but this CSV export keeps
// them separate, so it's redone here. Only touches text that actually
// contains the placeholder, so an unrelated non-empty `parameter` on some
// other ability (seen once, on a Faction ability that doesn't use this
// template) is safely ignored rather than mangling its name.
const ABILITY_PARAMETER_PLACEHOLDER = /\bX["+]?/g;
function fillAbilityParameter(name, text, parameter) {
  if (!parameter || !text.match(ABILITY_PARAMETER_PLACEHOLDER)) return { name, text };
  return { name: `${name} ${parameter}`, text: text.replace(ABILITY_PARAMETER_PLACEHOLDER, parameter) };
}

// Those same library abilities' raw description HTML opens with Wahapedia's
// own page-header markup: the ability name repeated in a <div class="abName">,
// immediately followed by a rulebook section-reference number with no
// separating space (e.g. `SCOUTS<span class="h_number">24.31</span>`) —
// stripHtml only strips tags, not their text content, so that number would
// otherwise land glued onto the name as junk like "SCOUTS24.31" in the
// rendered ability text. Both the repeated name and the section number are
// redundant here (the name is already shown separately via ab.name, and the
// number means nothing outside the physical rulebook), so the whole header
// div is dropped before the rest of the markup is stripped.
const ABILITY_NAME_HEADER = /<div class="abName">[\s\S]*?<\/div>/g;
function stripAbilityNameHeader(html) {
  return (html || "").replace(ABILITY_NAME_HEADER, "");
}

// Detachment/enhancement rule text wraps real game keywords like
// <span class="kwb">ADEPTUS</span> — a much stronger signal for matching a
// rule against a unit's own keywords than scanning arbitrary English. Must
// run on the raw HTML before stripHtml removes the tags. Multi-word
// keywords (e.g. "Adeptus Astartes") are marked up as consecutive
// same-class spans, one word each — merge adjacent runs back into a single
// phrase so this lines up with how catalog.json stores unit keywords.
function extractKeywords(input) {
  if (!input) return [];
  const found = new Set();
  const runRegex = /(?:<span class="kwb">[^<]+<\/span>\s*)+/g;
  const wordRegex = /<span class="kwb">([^<]+)<\/span>/g;
  for (const run of input.matchAll(runRegex)) {
    const words = [...run[0].matchAll(wordRegex)].map((m) => m[1].trim());
    found.add(words.join(" ").toUpperCase());
  }
  return [...found];
}

// Known transcription typos in the upstream data vs. the official rulebook spelling.
const NAME_FIXES = {
  "Abaddon The Despoiler": "Abaddon the Despoiler",
};

// Wahapedia files every Space Marines unit/detachment under the single
// faction name "Space Marines"; 40kdc-data files the shared (non-chapter-
// specific) datasheet roster under "Adeptus Astartes" instead — same army,
// different label. Left unreconciled, a Wahapedia-fallback unit (a Legend
// or named character 40kdc hasn't authored yet, e.g. Logan Grimnar) would
// show up as a second, non-overlapping "Space Marines" faction next to the
// real "Adeptus Astartes" one in the faction picker. Normalize fallback
// units to 40kdc's naming so they merge into the one army.
const FACTION_FIXES = {
  "Space Marines": "Adeptus Astartes",
  "Imperial Agents": "Agents of the Imperium",
};

// Stratagems.csv's `type` column is "<Detachment name> – <category>
// Stratagem" (e.g. "Shield Host – Wargear Stratagem") for detachment
// stratagems, or "Core – <category> Stratagem" for the universal ones. The
// detachment name itself is redundant with the row's own detachment/
// detachment_id columns, so only the trailing category is worth keeping.
function stratagemCategory(type) {
  if (!type) return "Stratagem";
  const last = type.split(/[–—]/).pop().trim();
  return last.replace(/\s*Stratagem$/i, "").trim() || "Stratagem";
}

// The leading portion of `type` before the dash is the detachment name for
// detachment stratagems, or literally "Core" for the ~11 universal ones
// every army gets regardless of detachment. ("Boarding Actions" rows are a
// separate, unrelated game mode's stratagem pool — not the core rules — and
// are naturally excluded since they're grouped under neither "Core" nor a
// real detachment_id.)
function stratagemGroupName(type) {
  return (type || "").split(/[–—]/)[0].trim();
}

function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row[key])) map.set(row[key], []);
    map.get(row[key]).push(row);
  }
  return map;
}

const byLine = (a, b) => Number(a.line) - Number(b.line);

// Matching key between the two sources — diacritic/punctuation-insensitive,
// same spirit as 40kdc's own Collection.find().
function normalizeName(s) {
  return (s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’`´]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Wahapedia's Datasheets_models_cost rows aren't just unit sizes: the 11e
// export interleaves header rows ("YOUR UNIT COSTS", "YOUR 1ST TO 2ND UNITS
// COST", "YOUR 3RD+ UNIT COSTS", "WARGEAR OPTIONS", all at cost 0), the
// multi-buy tiers under them, per-weapon wargear costs ("per Lascannon"), and
// sometimes the same rows twice. Left as-is these all showed up as pickable
// unit sizes (several at 0pts). Keep only the first-copy sizes (same rule as
// compositionFor() on the 40kdc side) and return wargear costs separately so
// they can still be shown as text.
function parseWahapediaCosts(rows) {
  const composition = [];
  const wargearCosts = [];
  const seen = new Set();
  let section = "first";
  for (const c of [...rows].sort(byLine)) {
    const description = c.description;
    const points = Number(c.cost) || 0;
    if (/^YOUR\b/i.test(description)) { section = /^YOUR (UNIT COSTS?|1ST\b)/i.test(description) ? "first" : "skip"; continue; }
    if (/^WARGEAR OPTIONS/i.test(description)) { section = "wargear"; continue; }
    const key = `${section}|${description}|${points}`;
    if (section === "skip" || seen.has(key)) continue;
    seen.add(key);
    if (section === "wargear") wargearCosts.push(`Wargear cost: +${points} pts ${description}`);
    else composition.push({ description, points });
  }
  return { composition, wargearCosts };
}

function buildWahapediaCatalog({
  factionKeywords, abilityOwnerFaction, datasheets, modelsByDs, costByDs, wargearByDs, abilitiesByDs, keywordsByDs,
  compositionByDs, optionsByDs, factionNames, abilityLib, canLeadByDs, canBeLedByDs,
}) {
  return datasheets
    .filter((d) => d.virtual !== "true")
    .map((d) => {
      const dsModels = (modelsByDs.get(d.id) || []).sort(byLine).map((m) => ({
        name: m.name,
        M: m.M, T: m.T, Sv: m.Sv, invSv: m.inv_sv || null,
        W: m.W, Ld: m.Ld, OC: m.OC,
        baseSize: m.base_size || null,
      }));

      const { composition, wargearCosts } = parseWahapediaCosts(costByDs.get(d.id) || []);

      const weapons = (wargearByDs.get(d.id) || [])
        .filter((w) => w.type === "Ranged" || w.type === "Melee")
        .map((w) => ({
          name: w.name,
          range: w.range === "Melee" ? "Melee" : `${w.range}"`,
          A: w.A, skill: w.BS_WS, S: w.S, AP: w.AP, D: w.D,
          kw: stripHtml(w.description),
          ranged: w.type === "Ranged",
        }));

      const dsKeywordSet = new Set((keywordsByDs.get(d.id) || []).map((k) => (k.keyword || "").toUpperCase()));
      const dsAbilities = (abilitiesByDs.get(d.id) || [])
        // Wahapedia links some shared Forge World datasheets (Cerberus,
        // Typhon, Falchion…) to another army's faction rule, e.g. the Space
        // Marines' Combat Doctrines on the Chaos copies. A faction rule that
        // names faction keywords (Combat Doctrines: ADEPTUS ASTARTES) none of
        // which the unit has, and that's mostly carried by another faction's
        // datasheets, doesn't belong to it. Only faction keywords count —
        // rules also name things like WARLORD that no unit carries — and the
        // ownership check keeps rules Wahapedia under-keywords on their own
        // army (e.g. Death Guard characters missing DEATH GUARD).
        .filter((a) => {
          if (a.type !== "Faction" || !a.ability_id) return true;
          if (abilityOwnerFaction.get(a.ability_id) === d.faction_id) return true;
          const lib = a.ability_id ? abilityLib.get(a.ability_id) : null;
          const named = extractKeywords(lib ? lib.description : a.description).filter((k) => factionKeywords.has(k));
          return named.length === 0 || named.some((k) => dsKeywordSet.has(k));
        })
        .map((a) => {
          const lib = a.ability_id ? abilityLib.get(a.ability_id) : null;
          const { name, text } = fillAbilityParameter(
            lib ? lib.name : a.name,
            stripHtml(stripAbilityNameHeader(lib ? lib.description : a.description)),
            a.parameter
          );
          return { name, text, type: a.type };
        })
        .filter((a) => a.name);

      const dsKeywords = [...new Set((keywordsByDs.get(d.id) || []).map((k) => k.keyword).filter(Boolean))];

      const compositionText = (compositionByDs.get(d.id) || [])
        .sort(byLine)
        .map((c) => c.description)
        .join(", ");

      const wargearOptions = (optionsByDs.get(d.id) || [])
        .sort(byLine)
        .map((o) => stripHtml(o.description))
        .filter(Boolean)
        .concat(wargearCosts);

      return {
        id: d.id,
        name: NAME_FIXES[d.name] || d.name,
        faction: FACTION_FIXES[factionNames.get(d.faction_id)] || factionNames.get(d.faction_id) || d.faction_id,
        role: d.role,
        legend: stripHtml(d.legend),
        models: dsModels,
        compositionText,
        composition,
        ranged: weapons.filter((w) => w.ranged).map(({ ranged, ...w }) => w),
        melee: weapons.filter((w) => !w.ranged).map(({ ranged, ...w }) => w),
        abilities: dsAbilities,
        keywords: dsKeywords,
        wargearOptions,
        // "This model is equipped with: 3 dark lances; bladevanes." — the
        // starting kit, which says how many of a costed weapon a unit
        // starts with (see wargearCostItems in src/lib/catalog.js).
        loadout: stripHtml(d.loadout).replace(/\s+/g, " ").trim(),
        canLead: canLeadByDs.get(d.id) || [],
        canBeLedBy: canBeLedByDs.get(d.id) || [],
        // Wahapedia's own datasheet page, linked from the app as the source
        // of this unit's abilities text (see src/lib/sources.js).
        ...(d.link ? { sourceUrl: d.link } : {}),
      };
    })
    .filter((u) => u.composition.length > 0);
}

// --- 40kdc-data side ---------------------------------------------------

const ROLE_MAP = {
  character: "Characters",
  "epic-hero": "Characters",
  "dedicated-transport": "Dedicated Transports",
  battleline: "Battleline",
};

function formatBaseSize(b) {
  if (!b) return null;
  if (b.shape === "round") return `${b.diameter}mm`;
  if (b.shape === "oval") return `${b.width}x${b.length}mm`;
  return null;
}

// "Anti-Vehicle 4+", "Sustained Hits 1", "Twin-linked" — reconstructed as
// plain comma-list labels (lowercased; parseWeaponAbilities upper-cases on
// display) from 40kdc's structured per-profile keyword+parameters, since
// that's the format src/lib/weaponAbilities.js already parses.
//
// 11th-edition codexes (Space Marines first) add target restrictions to
// otherwise-standard abilities — e.g. a Lethal Hits that only works against
// Monsters/Vehicles, or one that works against everything *except* them.
// Those ride along as a ": <keywords>" / ": not <keywords>" suffix (mirroring
// the printed "[LETHAL HITS: VEHICLE]" style) so the chip doesn't show an
// unrestricted, stronger version of the ability. An Anti-X restricted to X
// itself (seen on a few Ork weapons) is redundant and left off.
function formatWeaponKeywordLabel(keywordView, parameters) {
  const p = parameters || {};
  const kwList = (list) => list.map((k) => k.toLowerCase()).join("/");
  let label;
  if (keywordView.id === "anti") label = `anti-${(p.target_keyword || "").toLowerCase()} ${p.threshold}+`;
  else if (keywordView.id === "hunter") label = `hunter ${(p.target_keyword || "").toLowerCase()}`.trim();
  else if (p.value != null) label = `${keywordView.name.toLowerCase()} ${p.value}`;
  else label = keywordView.name.toLowerCase();

  const required = (p.required_target_keywords_any || []).filter(
    (k) => !(keywordView.id === "anti" && k.toLowerCase() === (p.target_keyword || "").toLowerCase())
  );
  if (required.length) label += `: ${kwList(required)}`;
  if (p.excluded_target_keywords?.length) label += `: not ${kwList(p.excluded_target_keywords)}`;
  return label;
}

// 40kdc models a weapon like "Guardian spear" as ONE record with multiple
// profiles (a "Ranged" profile and a "Melee" profile) rather than Wahapedia's
// two separate rows — so this walks profiles, not weapon records, splitting
// each into our flat ranged/melee row shape by which stat (BS vs WS) the
// profile carries.
// 40kdc-data carries per-item wargear prices (`wargear_costs`, sourced from
// the Munitorum Field Manual and charged for every copy in the unit's final
// loadout, starting kit included). Wahapedia's cost rows sometimes miss one
// (several Black Templars vehicles' multi-meltas, the Tidewall Shieldline),
// so add a "Wargear cost: +N pts per X" line for any 40kdc price the
// Wahapedia lines don't already name.
export function withKdcWargearCosts(wargearOptions, unitView) {
  const costs = unitView.raw?.wargear_costs || [];
  if (costs.length === 0) return wargearOptions;
  const named = new Set(wargearOptions
    .map((l) => /^wargear cost:.*\bper\s+(.+)$/i.exec(l))
    .filter(Boolean)
    .map((m) => normalizeName(m[1]).replace(/s\b/g, "")));
  const extra = [];
  for (const { item_id: itemId, cost } of costs) {
    const weapon = (unitView.weapons || []).find((w) => (w.id || w.raw?.id) === itemId);
    const fromId = itemId.replace(new RegExp(`-${unitView.id}$`), "").replace(/-/g, " ");
    const name = weapon ? weapon.name : fromId.charAt(0).toUpperCase() + fromId.slice(1);
    const key = normalizeName(name).replace(/s\b/g, "");
    if (named.has(key)) continue;
    named.add(key);
    extra.push(`Wargear cost: +${cost} pts per ${name}`);
  }
  return extra.length ? [...wargearOptions, ...extra] : wargearOptions;
}

export function weaponRowsFor(unitView) {
  const rows = [];
  for (const weapon of unitView.weapons) {
    weapon.raw.profiles.forEach((profile, i) => {
      // Torrent weapons (flamers, flamestorm gauntlets...) auto-hit, so their
      // profiles carry no BS at all: a profile with a range is still ranged.
      const isMelee = profile.stats.WS !== undefined || profile.range === "Melee";
      const isRanged = !isMelee && (profile.stats.BS !== undefined || profile.range != null);
      if (!isRanged && !isMelee) return;
      const genericProfileName = profile.name === "Ranged" || profile.name === "Melee";
      // A multi-profile weapon's profiles are often named only for the mode
      // ("Standard"/"Supercharge", "Frag"/"Krak"), so prefix the weapon's own
      // name to keep it ("Plasma pistol - Standard"), matching Wahapedia's
      // "<weapon> - <profile>" rows and the names saved loadouts use.
      const startsWithWeapon = profile.name.toLowerCase().startsWith(weapon.name.toLowerCase());
      const name = genericProfileName ? weapon.name
        : weapon.raw.profiles.length > 1 && !startsWithWeapon ? `${weapon.name} - ${profile.name}`
        : profile.name;
      const kw = weapon.keywordsAt(i)
        .map(({ keyword, parameters }) => formatWeaponKeywordLabel(keyword, parameters))
        .join(", ");
      rows.push({
        name,
        range: profile.range === "Melee" ? "Melee" : `${profile.range}"`,
        A: profile.stats.A, skill: profile.stats.BS ?? profile.stats.WS ?? "-",
        S: profile.stats.S, AP: profile.stats.AP, D: profile.stats.D,
        kw,
        ranged: isRanged,
      });
    });
  }
  return rows;
}

// Composition options (e.g. "4 models" @170pts vs "5 models" @215pts) come
// from the first-copy pricing tier of 40kdc's `points` array — a tier with
// no unit_count_min applies to every copy (the common case); tiers that do
// set it are multi-buy discounts for fielding several copies of the same
// unit, not a block-size choice within one instance, so only tiers covering
// army-copy #1 count here. `models_max` (present for GW block-priced tiers,
// e.g. Venatari Custodians at 4-6 models for one flat cost) becomes a
// range in the description; maxWounds() only reads the leading number, so
// it lands on the cheapest/smallest size in the range — the same kind of
// approximation already accepted for mixed-profile squads.
function compositionFor(unitView) {
  const tiers = (unitView.raw.points || []).filter((p) => (p.unit_count_min ?? 1) <= 1);
  const byModelCount = new Map();
  for (const t of tiers) if (!byModelCount.has(t.models)) byModelCount.set(t.models, t);
  return [...byModelCount.values()]
    .sort((a, b) => a.models - b.models)
    .map((t) => ({
      description: t.models_max && t.models_max !== t.models
        ? `${t.models}-${t.models_max} models`
        : `${t.models} model${t.models === 1 ? "" : "s"}`,
      points: t.cost,
    }));
}

// When Wahapedia's export is newer than the installed 40kdc-data release,
// Wahapedia may already carry a points update / balance dataslate that 40kdc
// hasn't ingested yet (e.g. the 2026-09-30 Munitorum Field Manual v1.5 and
// dataslate, live on Wahapedia by 2026-10-11 while 40kdc's last release was
// 2026-09-17). In that case the matching Wahapedia record's numbers win for
// that unit; ids, role and leader links stay 40kdc's so attachments keep
// resolving. Matched on name + faction, falling back to name alone only when
// Wahapedia has a single unit by that name (several factions share names like
// "Land Raider" at different costs).
const WAHAPEDIA_NUMERIC_FIELDS = ["models", "compositionText", "composition", "ranged", "melee", "keywords"];

function build40kdcCatalog(ds, wahapediaCatalog, preferWahapediaNumbers) {
  const byName = groupBy(wahapediaCatalog.map((u) => ({ ...u, key: normalizeName(u.name) })), "key");
  const findWahapedia = (name, faction) => {
    const candidates = byName.get(normalizeName(name)) || [];
    const exact = candidates.find((c) => c.faction === faction) || (candidates.length === 1 ? candidates[0] : null);
    // Rules text has always matched on name alone (last one wins); keep that
    // looser match for text so no unit loses its abilities over a faction label.
    return { exact, loose: exact || candidates[candidates.length - 1] || null };
  };
  const catalog = [];
  let numbersFromWahapedia = 0;
  for (const u of ds.units.all) {
    const composition = compositionFor(u);
    if (composition.length === 0) continue; // the couple of units 40kdc hasn't priced yet
    const weapons = weaponRowsFor(u);
    const faction = (u.faction && u.faction.name) || u.raw.faction_id;
    const { exact: wahapedia, loose } = findWahapedia(u.name, faction);
    const enrichment = loose || {};
    const unit = {
      id: u.id,
      name: u.name,
      faction,
      role: ROLE_MAP[u.raw.role] || "Other",
      legend: enrichment.legend || "",
      models: (u.raw.profiles || []).map((p) => ({
        name: p.name, M: p.M, T: p.T, Sv: p.Sv, invSv: p.invuln_sv ?? null,
        W: p.W, Ld: p.Ld, OC: p.OC, baseSize: formatBaseSize(u.raw.base_size_mm),
      })),
      // Wahapedia lists the unit's models line by line ("1 Dark Reaper
      // Exarch, 4-9 Dark Reapers"), which is what unitModels() in
      // src/lib/catalog.js reads to give each model its own Wounds. 40kdc
      // only has the points brackets ("5 models, 6-10 models"), so a unit
      // with a 2-wound Exarch and 1-wound Aspect Warriors would otherwise be
      // tracked as ten 2-wound models.
      compositionText: enrichment.compositionText || composition.map((c) => c.description).join(", "),
      composition,
      ranged: weapons.filter((w) => w.ranged).map(({ ranged, ...w }) => w),
      melee: weapons.filter((w) => !w.ranged).map(({ ranged, ...w }) => w),
      abilities: enrichment.abilities || [],
      keywords: [...(u.raw.keywords || []), ...(u.raw.faction_keywords || [])],
      wargearOptions: withKdcWargearCosts(enrichment.wargearOptions || [], u),
      loadout: enrichment.loadout || "",
      canLead: ds.bodyguardsAttachableFrom(u.id).map((x) => x.id),
      canBeLedBy: ds.leadersAttachableTo(u.id).map((x) => x.id),
      // The abilities text comes from this Wahapedia datasheet, so it's the
      // page the app cites for them.
      ...(enrichment.sourceUrl ? { sourceUrl: enrichment.sourceUrl } : {}),
    };
    if (preferWahapediaNumbers && wahapedia && wahapedia.models.length && wahapedia.composition.length) {
      for (const field of WAHAPEDIA_NUMERIC_FIELDS) unit[field] = wahapedia[field];
      numbersFromWahapedia++;
    }
    catalog.push(unit);
  }
  return { catalog, numbersFromWahapedia };
}

// --- mission-deck-2026-27 primary card text side ------------------------

// Wahapedia's "Mission Deck 2026-27" page embeds all 25 primary mission
// cards as HTML strings in a `var ContentPM = [...]` array on the page —
// each with its flavour text and one or more scoring blocks (header bar,
// WHEN line, condition prose with bold keywords, VP value, optional
// CUMULATIVE marker). Fetched here so dispositions.json's primary cards
// carry the exact printed wording alongside 40kdc-data's structured
// `awards` (which stay untouched).
const MISSION_DECK_URL = `${BASE}/the-rules/mission-deck-2026-27/`;

// Strips the card-level markup, leaving each scoring block's raw inner HTML.
// Primary cards close with a `ca7Fd` footer; secondary cards have none, so a
// missing marker just means "take the rest of the card".
function cardBodyHtml(cardHtml) {
  const start = cardHtml.indexOf('<div class="ca7Body">');
  if (start === -1) return "";
  const end = cardHtml.indexOf('<div class="ca7Fd">');
  return end === -1
    ? cardHtml.slice(start + '<div class="ca7Body">'.length)
    : cardHtml.slice(start + '<div class="ca7Body">'.length, end);
}

// Converts one scoring block's inner HTML into a plain-text fragment with
// **bold** markers: <b>…</b> → **…**, links/tooltips collapsed to their text,
// OR / + alternatives joined onto their own lines.
function pmScoreText(html) {
  return html
    .replace(/<b><b>/g, "<b>")
    .replace(/<\/b><\/b>/g, "</b>")
    // Whitespace can sit inside a bold marker in the card HTML
    // ("<b> home objective</b>"); keep the markers tight.
    .replace(/<b>\s+/g, "<b>")
    .replace(/\s+<\/b>/g, "</b>")
    .replace(/<b>/g, "**")
    .replace(/<\/b>/g, "**")
    .replace(/<span class="caPmPlus">\+<\/span>/g, "\n+")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n+/g, "\n")
    .trim();
}

// A missing space before an opening bold marker ("excluding your** home
// objective**") comes from the card HTML's own whitespace; restore it. Markers
// are scanned with open/close parity so closing markers ("destroyed** this")
// and already-spaced text are left untouched.
function fixBoldSpacing(text) {
  let out = "";
  let open = false;
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("**", i)) {
      if (!open && out && !/\s$/.test(out)) out += " ";
      open = !open;
      // The card HTML's own whitespace can also sit inside a closing marker
      // ("objective **"); pull it back so the marker reads "objective**".
      if (open) out = out.replace(/\s+\*\*$/, "**");
      out += "**";
      i++;
    } else {
      out += text[i];
    }
  }
  return out;
}

// The condition prose of one score div: the first <span> that isn't a
// marker/VP span. Its end is found by matching </span> tags rather than
// taking the first one, because the prose nests spans (tooltips) whose own
// closers would otherwise cut the sentence short ("…terrain area were "…).
function pmConditionText(scoreHtml) {
  const start = scoreHtml.match(/<span(?![^>]*class="caPm(?:Or|Plus|VP|VPCol|Cumul)")/);
  if (!start) return null;
  let pos = start.index + start[0].length - 1; // at the opening '>'
  let depth = 1;
  while (depth > 0) {
    const nextOpen = scoreHtml.indexOf("<span", pos + 1);
    const nextClose = scoreHtml.indexOf("</span>", pos + 1);
    if (nextClose === -1) return null;
    if (nextOpen !== -1 && nextOpen < nextClose) { depth++; pos = nextOpen + 5; }
    else { depth--; pos = nextClose; }
  }
  const end = scoreHtml.indexOf("</span>", pos);
  let text = pmScoreText(scoreHtml.slice(start.index, end + 7));
  if (/class="caPmOr"/.test(scoreHtml)) text = `OR ${text}`;
  return text;
}

// Merges adjacent **…** runs (e.g. "**destroyed** this turn by a friendly
// unit that was within range of one or more **objectives**." — each bold
// keyword on its own) into single runs separated by ", " where they read as
// a list ("**terrain area** and **trapped**" joins with " and ").
function mergeBoldRuns(text) {
  let merged = text;
  for (let i = 0; i < 5; i++) {
    // The separator is anchored *before* the closing marker (the space that
    // follows it is the printed one and must survive the join).
    const next = merged.replace(
      /(\*\*[^*]+\*\*)(\s+)(and |or )?(?=\*\*)/g,
      (_, b1, sep, conj) => (conj ? `${b1} ${sep}${conj}` : `${b1}, `)
    );
    if (next === merged) break;
    merged = next;
  }
  return merged;
}

// The caPmCumul span's text decides whether a score line is cumulative.
// Primary cards only ever carry "CUMULATIVE"; the secondary deck's spans also
// hold "FIXED"/"TACTICAL" markers and caps like "(UP TO 5VP)", which are not
// the cumulative marker.
function pmCumulativeText(vpColHtml) {
  return /caPmCumul[^"]*">CUMULATIVE</.test(vpColHtml);
}

// Parses one scoring block: header bar, WHEN line(s) and its score lines.
function parsePmBlock(blockHtml) {
  const header = blockHtml.match(/<div class="caPmHdr">([^<]+)<\/div>/)?.[1] || null;
  // A block can hold several WHEN + score pairs (e.g. "SECOND BATTLE ROUND
  // ONWARDS" with an end-of-Command-phase line followed by an end-of-turn
  // line); each pair is one scoring entry, so the block splits into sections.
  const whenParts = blockHtml.split('<div class="caPmWhen">').slice(1);
  const sections = [];
  for (const part of whenParts) {
    const whenHtml = part.slice(0, part.indexOf("</div>"));
    // The printed "WHEN:" label is dropped: `when` stays plain timing text
    // ("End of your turn."). The marker sits flush against the colon, so the
    // optional-space form covers both "**WHEN:**" and "**WHEN: **".
    const when = pmScoreText(whenHtml).replace(/^\s*\*{2}WHEN:\s*\*{2}\s*/, "") || null;
    const scoreParts = part.split('<div class="caPmScore">').slice(1);
    const lines = [];
    for (const sp of scoreParts) {
      const vpCol = sp.match(/<span class="caPmVPCol">([\s\S]*?)<\/span><\/span>/)?.[1];
      const plain = sp.includes('class="caPmVPCol"') ? sp.slice(0, sp.indexOf('<span class="caPmVPCol">')) : sp;
      // The VP value sits in the condition part ("3VP") or, for cumulative
      // bonus lines, inside the caPmVPCol wrapper ("+2VP").
            const vpMatch = (plain + (vpCol || "")).match(/<span class="caPmVP">([^<]+)<\/span>/);
      if (!vpMatch) continue;
      let vp = vpMatch[1].trim();
      // The printed "+" lives in a caPmPlus span before the condition; keep
      // it attached to the VP value ("+2VP") so the cumulative bonus reads
      // as printed on the card.
      if (/class="caPmPlus"/.test(plain) && !vp.startsWith("+")) vp = `+${vp}`;
      const cumulative = Boolean(vpCol && pmCumulativeText(vpCol));
      let text = pmConditionText(plain);
      if (text == null) continue;
      lines.push({ when, text: mergeBoldRuns(fixBoldSpacing(text)), vp, cumulative });
    }
    if (lines.length) sections.push({ when, lines });
  }
  // Score lines with no preceding WHEN line (every "END OF THE BATTLE" block)
  // inherit the header's own timing.
  const leftoverScores = sectionlessScoreLines(blockHtml);
  for (const sp of leftoverScores) {
    const vpMatch = sp.match(/<span class="caPmVP">([^<]+)<\/span>/);
    if (!vpMatch) continue;
    const text = pmConditionText(sp);
    if (text == null) continue;
    sections.push({
      when: null,
      lines: [{
        when: null,
        text: mergeBoldRuns(fixBoldSpacing(text)),
        vp: vpMatch[1].trim(),
        cumulative: pmCumulativeText(sp),
      }],
    });
  }
  return { header, sections };
}

// Score divs that come before any WHEN div in a block (the common case is a
// block whose only content is one score line — handled above; this catches
// the rest so nothing is dropped).
function sectionlessScoreLines(blockHtml) {
  const firstWhen = blockHtml.indexOf('<div class="caPmWhen">');
  const head = firstWhen === -1 ? blockHtml : blockHtml.slice(0, firstWhen);
  return head.split('<div class="caPmScore">').slice(1);
}

// Turns one card's HTML into the structured scoring blocks stored on its
// mission card: [{ header, when, text, vp, cumulative }, …] following the
// printed order.
function parsePrimaryCard(cardHtml) {
  const body = cardBodyHtml(cardHtml);
  const blocks = body.split('<div class="caPmBlock">').slice(1);
  const scoring = [];
  for (const block of blocks) {
    const { header, sections } = parsePmBlock(block);
    for (const section of sections) {
      for (const line of section.lines) {
        scoring.push({ header, when: line.when, text: line.text, vp: line.vp, cumulative: line.cumulative });
      }
    }
  }
  return scoring;
}

// Fetches the mission-deck page and parses every primary card, keyed by
// Wahapedia's own card name. Unmatched names are logged (not fatal) by the
// caller; a failed fetch leaves every card without `scoring`.
async function fetchPrimaryCardScoring() {
  const res = await fetch(MISSION_DECK_URL);
  if (!res.ok) throw new Error(`Failed to fetch mission-deck-2026-27 page: HTTP ${res.status}`);
  const page = await res.text();
  const arrayMatch = page.match(/var ContentPM = \[([\s\S]*?)\];/);
  if (!arrayMatch) throw new Error("No ContentPM array found on the mission-deck-2026-27 page");
  // The strings are single-quoted JS with \' escapes and no other backslash
  // sequences, so eval'ing the literal list is exact.
  const cards = eval(`[${arrayMatch[1]}]`);
  const byName = new Map();
  for (const cardHtml of cards) {
    const name = cardHtml.match(/<div class="ca7Name">([^<]+)<\/div>/)?.[1];
    if (!name) continue;
    byName.set(name, parsePrimaryCard(cardHtml));
  }
  return byName;
}

// Attaches each primary card's Wahapedia scoring blocks as a new `scoring`
// field, matched on the card name (case- and apostrophe-insensitive). Every
// existing field stays untouched; a Wahapedia card with no matching card id
// (or vice versa) is only logged.
function attachCardScoring(cards, wahapediaByName) {
  const normalize = (s) => s.toLowerCase().replace(/[’'`]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const used = new Set();
  for (const card of cards) {
    if (card.card_type !== "primary") continue;
    const key = normalize(card.name);
    for (const [wName, scoring] of wahapediaByName) {
      if (used.has(wName)) continue;
      if (normalize(wName) === key) {
        card.scoring = scoring;
        used.add(wName);
        break;
      }
    }
    if (!card.scoring) console.warn(`No Wahapedia mission-deck card matched "${card.name}" (${card.id}).`);
  }
  for (const wName of wahapediaByName.keys()) {
    if (!used.has(wName)) console.warn(`Wahapedia mission-deck card "${wName}" has no matching card id in dispositions.json.`);
  }
}

// --- mission-deck-2026-27 secondary mission deck side -------------------

// The same page's `var ContentSM = [...]` array holds the 18 secondary
// mission cards in the exact same caPm* markup as the primaries, so their
// scoring blocks parse with the very same code. Secondary cards additionally
// carry a flavour line (`ca7Legend`) and are either Fixed (the wrapper gets a
// `showFix` class plus a `ca7Fixed` marker div) or tactical (`showTac`).

// Kebab-case id from a card name, matching how 40kdc-data ids the cards
// ("A Grievous Blow" -> "a-grievous-blow", "No Man's Land" -> "no-mans-land").
function slugifyCardName(name) {
  return name
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Title-cases a Wahapedia ALL-CAPS card name with small words kept lowercase
// ("A Grievous Blow", "No Man's Land", "Engage on All Fronts", "Bring It
// Down"). A leading word is always capitalised, so "A …" and "No …" read as
// printed.
function titleCaseCardName(upper) {
  const LOWER_WORDS = new Set(["a", "an", "the", "and", "or", "of", "on", "in", "to", "at", "it"]);
  return upper
    .trim()
    .split(/\s+/)
    .map((word, i) => {
      const lower = word.toLowerCase();
      if (i > 0 && LOWER_WORDS.has(lower)) return lower;
      // Apostrophes inside a word belong to the following letters ("MAN'S"
      // -> "Man's"), so only a leading letter is upper-cased.
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

// Turns one secondary card's HTML into { id, name, fixed, flavor, scoring }.
// Returns null when the card carries no name at all (caller logs a warning).
function parseSecondaryCard(cardHtml) {
  const upper = cardHtml.match(/<div class="ca7Name">([^<]+)<\/div>/)?.[1]?.trim();
  if (!upper) return null;
  const flavor = cardHtml.match(/<p class="ShowFluff ca7Legend">([\s\S]*?)<\/p>/)?.[1];
  const fixed = /class="ca7Fixed/.test(cardHtml);
  return {
    id: slugifyCardName(upper),
    name: titleCaseCardName(upper),
    fixed,
    flavor: flavor ? pmScoreText(flavor) : "",
    scoring: parsePrimaryCard(cardHtml),
  };
}

// Fetches the mission-deck page's ContentSM array and parses all 18 secondary
// cards in printed order. A card that fails to parse is logged (not fatal).
async function fetchSecondaryCards() {
  const res = await fetch(MISSION_DECK_URL);
  if (!res.ok) throw new Error(`Failed to fetch mission-deck-2026-27 page: HTTP ${res.status}`);
  const page = await res.text();
  const arrayMatch = page.match(/var ContentSM = \[([\s\S]*?)\];/);
  if (!arrayMatch) throw new Error("No ContentSM array found on the mission-deck-2026-27 page");
  const cards = eval(`[${arrayMatch[1]}]`);
  const secondaries = [];
  for (const cardHtml of cards) {
    const parsed = parseSecondaryCard(cardHtml);
    if (!parsed) console.warn("A Wahapedia secondary mission card has no name and was skipped.");
    else secondaries.push(parsed);
  }
  return secondaries;
}

// --- layouts.json side -------------------------------------------------

// Coordinates are board inches; rounding to 2 decimals keeps the emitted
// file small without visibly moving any vertex.
const round2 = (n) => Math.round(n * 100) / 100;
const roundPoint = ({ x, y }) => ({ x: round2(x), y: round2(y) });

// The 40kdc standard board extents — TerrainLayout.board is absent for every
// normal layout and only set for one-off boards (e.g. the KOTC colosseum).
const DEFAULT_BOARD = { width: 60, height: 44 };

// Wahapedia terrain-layout PNGs from jorgenbraseth/40k-game-tracker's
// public/images/layouts/. Filename mapping: the matchup id's disposition
// slugs with hyphens stripped ("priority-assets" -> "priorityassets"),
// joined by "-vs-", plus the variant letter (1/2/3 -> a/b/c) — e.g.
// take-and-hold-vs-take-and-hold + variant 1 ->
// takeandhold-vs-takeandhold-a.png. Layouts with no matchup or variant
// (the KOTC colosseum) have no PNG and fall back to the SVG rendering.
const LAYOUT_IMAGE_BASE = "https://raw.githubusercontent.com/jorgenbraseth/40k-game-tracker/main/public/images/layouts";

async function listLayoutImageFiles() {
  const res = await fetch("https://api.github.com/repos/jorgenbraseth/40k-game-tracker/contents/public/images/layouts");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).filter((f) => f.name.endsWith(".png")).map((f) => f.name);
}

// The upstream repo's slug convention changed at some point (e.g.
// "disruption-vs-takeandhold-a.png" where layouts.json still says
// "takeandhold-vs-disruption-a.png"), so a layout's path is resolved by
// checking the upstream file list both ways: exact name first, then the
// same two hyphen-free slugs in reverse order.
function resolveImageFile(layout, available) {
  if (!layout.mission_matchup_id || !layout.variant) return null;
  const slug = (id) => id.replace(/-/g, "");
  const [d, o] = layout.mission_matchup_id.split("-vs-");
  const letter = ["a", "b", "c"][layout.variant - 1];
  if (!d || !o || !letter) return null;
  const exact = `${slug(d)}-vs-${slug(o)}-${letter}.png`;
  if (available.includes(exact)) return exact;
  const flipped = `${slug(o)}-vs-${slug(d)}-${letter}.png`;
  return available.includes(flipped) ? flipped : null;
}

// Carries the PNGs into public/images/layouts/ so the GitHub Pages deploy
// serves them next to layouts.json (withBase('images/layouts/...')). The
// app's own offline cache (src/lib/remoteData.js) pulls from the same raw
// URLs. Best-effort: a failed download just leaves that layout on its SVG
// fallback rather than breaking the whole sync.
async function fetchLayoutImages(layouts) {
  await mkdir(IMAGES_OUT_DIR, { recursive: true });
  const available = await listLayoutImageFiles();
  const files = {}; // layout id -> PNG filename (only ones that downloaded)
  for (const layout of layouts) {
    const file = resolveImageFile(layout, available);
    if (!file || files[layout.id]) continue;
    try {
      const res = await fetch(`${LAYOUT_IMAGE_BASE}/${file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await writeFile(new URL(file, IMAGES_OUT_DIR), Buffer.from(await res.arrayBuffer()));
      files[layout.id] = file;
    } catch (err) {
      console.warn(`Layout image ${file} not fetched (${err.message}); ${layout.name} keeps its SVG fallback.`);
    }
  }
  return files;
}

// "Assets vs Assets 01" -> "Priority Assets vs Priority Assets Layout A":
// rebuild each matchup layout's display name from the official Force
// Disposition names (ds.forceDispositions) plus "Layout A/B/C" for variants
// 1/2/3. Layouts with no matchup or variant (the KOTC colosseum) keep their
// existing name. Only the name changes — the id stays as-is.
const VARIANT_LETTERS = ["A", "B", "C"];
function layoutDisplayName(ds, layout) {
  if (!layout.mission_matchup_id || !layout.variant) return layout.name;
  const dispositionNames = new Map(
    ds.forceDispositions.all.map((d) => [d.id, d.name])
  );
  const [d, o] = layout.mission_matchup_id.split("-vs-");
  const letter = VARIANT_LETTERS[layout.variant - 1];
  if (!d || !o || !letter) return layout.name;
  const left = dispositionNames.get(d);
  const right = dispositionNames.get(o);
  if (!left || !right) return layout.name;
  return `${left} vs ${right} Layout ${letter}`;
}

function buildLayoutsData(ds, layoutImages) {
  const layouts = ds.terrainLayouts.all.map((layout) => {
    // The geometry resolver drops the gameplay metadata (objective info,
    // terrain flag); pair resolved pieces back to their raw layout pieces by
    // id first, then name, so each emitted piece carries both. Composed
    // features (emitted from area templates) have no raw counterpart and
    // simply get no metadata merge.
    const rawById = new Map();
    const rawByName = new Map();
    for (const p of layout.pieces || []) {
      if (p.id) rawById.set(p.id, p);
      if (p.name && !rawByName.has(p.name)) rawByName.set(p.name, p);
    }
    const pieces = ds.resolveTerrain(layout).map((piece) => {
      const raw = (piece.id && rawById.get(piece.id)) || (piece.name && rawByName.get(piece.name)) || null;
      const out = {
        id: piece.id ?? null,
        name: piece.name ?? null,
        piece_type: piece.piece_type,
        floor: piece.floor,
        vertices: piece.vertices.map(roundPoint),
      };
      if (piece.walls?.length) {
        out.walls = piece.walls.map((w) => ({
          points: w.points.map(roundPoint),
          thickness: w.thickness ?? null,
        }));
      }
      if (piece.has_roof != null) out.has_roof = piece.has_roof;
      if (piece.terrain_category) out.terrain_category = piece.terrain_category;
      if (raw) {
        // `terrain` absent means true on the data side; only meaningful for
        // areas, but harmless to carry for features too.
        out.terrain = raw.terrain !== false;
        if (raw.is_objective || raw.objective_role) {
          out.is_objective = true;
          out.objective_role = raw.objective_role ?? null;
          const obj = raw.objective || {};
          out.objective = {
            position: obj.position ? roundPoint(obj.position) : null,
            control_range_inches: obj.control_range_inches ?? null,
          };
        }
        if (raw.link_group) out.link_group = raw.link_group;
      }
      return out;
    });
    return {
      id: layout.id,
      name: layoutDisplayName(ds, layout),
      mission_matchup_id: layout.mission_matchup_id ?? null,
      variant: layout.variant ?? null,
      deployment_pattern_id: layout.deployment_pattern_id ?? null,
      image: layoutImages[layout.id] ? `images/layouts/${layoutImages[layout.id]}` : null,
      board: layout.board
        ? { width: layout.board.width, height: layout.board.height }
        : DEFAULT_BOARD,
      pieces,
    };
  });

  const patterns = ds.deploymentPatterns.all.map((p) => ({
    id: p.id,
    name: p.name,
    zones: (p.zones || []).map((z) => ({
      player: z.player,
      name: z.name ?? null,
      shape: z.shape,
      position: roundPoint(z.position),
      color: z.color ?? null,
    })),
  }));

  return { layouts, patterns };
}

// Publish time of the installed 40kdc-data release, from the npm registry
// (the dataset itself carries no date). Null if the lookup fails, in which
// case 40kdc's numbers keep winning as before.
async function installed40kdcReleaseDate() {
  try {
    const pkg = JSON.parse(await readFile(new URL("../node_modules/@alpaca-software/40kdc-data/package.json", import.meta.url), "utf8"));
    const res = await fetch("https://registry.npmjs.org/@alpaca-software/40kdc-data");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const published = (await res.json()).time?.[pkg.version];
    return published ? { version: pkg.version, date: new Date(published) } : null;
  } catch (err) {
    console.warn(`Couldn't look up the 40kdc-data release date (${err.message}); keeping 40kdc's numbers.`);
    return null;
  }
}

async function main() {
  console.log("Fetching Wahapedia data (rules/ability/stratagem text)...");
  const [
    datasheets, models, modelsCost, wargear, abilityLinks,
    keywords, unitComposition, options, leaderPairs, factions, abilities,
    detachmentAbilities, detachmentInfo, enhancements, stratagems, lastUpdate,
  ] = await Promise.all(FILES.map(fetchCsv));

  const factionNames = new Map(factions.map((f) => [f.id, f.name]));
  const factionLinks = new Map(factions.map((f) => [f.id, f.link]));
  // Wahapedia anchors each detachment and stratagem on its faction page by
  // name, every run of non-alphanumerics turned into one hyphen.
  const anchor = (name) => String(name || "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const CORE_RULES_URL = `${BASE}/the-rules/core-rules/`;
  const abilityLib = new Map(abilities.map((a) => [a.id, a]));

  const modelsByDs = groupBy(models, "datasheet_id");
  const costByDs = groupBy(modelsCost, "datasheet_id");
  const wargearByDs = groupBy(wargear, "datasheet_id");
  const abilitiesByDs = groupBy(abilityLinks, "datasheet_id");
  const keywordsByDs = groupBy(keywords, "datasheet_id");
  const compositionByDs = groupBy(unitComposition, "datasheet_id");
  const optionsByDs = groupBy(options, "datasheet_id");

  const canLeadByDs = new Map(); // leader_id -> [attached_id...]
  const canBeLedByDs = new Map(); // attached_id -> [leader_id...]
  for (const { leader_id, attached_id } of leaderPairs) {
    if (!canLeadByDs.has(leader_id)) canLeadByDs.set(leader_id, []);
    canLeadByDs.get(leader_id).push(attached_id);
    if (!canBeLedByDs.has(attached_id)) canBeLedByDs.set(attached_id, []);
    canBeLedByDs.get(attached_id).push(leader_id);
  }

  const factionKeywords = new Set(
    keywords.filter((k) => k.is_faction_keyword === "true").map((k) => (k.keyword || "").toUpperCase())
  );
  // Which faction's datasheets carry each faction rule most often.
  const factionByDs = new Map(datasheets.map((d) => [d.id, d.faction_id]));
  const ownerCounts = new Map();
  for (const a of abilityLinks) {
    if (a.type !== "Faction" || !a.ability_id) continue;
    const counts = ownerCounts.get(a.ability_id) || new Map();
    const f = factionByDs.get(a.datasheet_id);
    counts.set(f, (counts.get(f) || 0) + 1);
    ownerCounts.set(a.ability_id, counts);
  }
  const abilityOwnerFaction = new Map(
    [...ownerCounts].map(([id, counts]) => [id, [...counts].sort((x, y) => y[1] - x[1])[0][0]])
  );
  const wahapediaCatalog = buildWahapediaCatalog({
    factionKeywords, abilityOwnerFaction, datasheets, modelsByDs, costByDs, wargearByDs, abilitiesByDs, keywordsByDs,
    compositionByDs, optionsByDs, factionNames, abilityLib, canLeadByDs, canBeLedByDs,
  });

  console.log("Loading 40kdc-data (stats/points/weapons/keywords/missions)...");
  const ds = Dataset.embedded();

  const kdcRelease = await installed40kdcReleaseDate();
  const wahapediaUpdated = lastUpdate[0]?.last_update ? new Date(`${lastUpdate[0].last_update.replace(" ", "T")}Z`) : null;
  const preferWahapediaNumbers = Boolean(kdcRelease && wahapediaUpdated && wahapediaUpdated > kdcRelease.date);
  console.log(preferWahapediaNumbers
    ? `Wahapedia (${lastUpdate[0].last_update}) is newer than 40kdc-data ${kdcRelease.version} (${kdcRelease.date.toISOString()}) — using Wahapedia's stats/points/weapons where both have a unit.`
    : "40kdc-data is current — using its stats/points/weapons.");
  const { catalog: catalog40kdc, numbersFromWahapedia } = build40kdcCatalog(ds, wahapediaCatalog, preferWahapediaNumbers);

  const covered = new Set(catalog40kdc.map((u) => normalizeName(u.name)));
  const fallback = wahapediaCatalog.filter((u) => !covered.has(normalizeName(u.name)));
  const catalog = [...catalog40kdc, ...fallback];

  const enhancementsByDetachment = groupBy(enhancements, "detachment_id");
  const detachmentRows = groupBy(detachmentAbilities, "detachment_id");
  // Rows with no detachment_id are orphans (seen after the 11e Space Marines
  // Codex rework left leftover rows from removed detachments) — grouping them
  // would surface a nameless, empty detachment in the picker.
  detachmentRows.delete("");
  // Detachments.csv carries each detachment's 11e detachment-point cost
  // (`dp`, 1-3, spent from the army's budget: 2 at Incursion, 3 at Strike
  // Force), its Force Disposition, and a `type` that is blank for
  // matched-play detachments and set for other game modes ("Boarding
  // Actions") the app shouldn't offer in a normal game. Tags (the "only one
  // detachment of this kind" rule) aren't in Wahapedia's export, so they
  // come from 40kdc-data by name where it has them.
  const detachmentInfoById = new Map(detachmentInfo.map((d) => [d.id, d]));
  const kdcTagsByName = new Map(ds.detachments.all.filter((d) => d.tags?.length).map((d) => [normalizeName(d.name), d.tags]));
  const detachments = [...detachmentRows.entries()].map(([detachmentId, rows]) => ({
    id: detachmentId,
    faction: FACTION_FIXES[factionNames.get(rows[0].faction_id)] || factionNames.get(rows[0].faction_id) || rows[0].faction_id,
    name: rows[0].detachment,
    dp: Number(detachmentInfoById.get(detachmentId)?.dp) || null,
    type: detachmentInfoById.get(detachmentId)?.type || "",
    forceDisposition: detachmentInfoById.get(detachmentId)?.force_disposition || "",
    tags: kdcTagsByName.get(normalizeName(rows[0].detachment)) || [],
    ...(factionLinks.get(rows[0].faction_id) ? { sourceUrl: `${factionLinks.get(rows[0].faction_id)}#${anchor(rows[0].detachment)}` } : {}),
    abilities: rows.map((r) => ({
      name: r.name,
      legend: stripHtml(r.legend),
      text: stripHtml(r.description),
      matchKeywords: extractKeywords(r.description),
    })),
    enhancements: (enhancementsByDetachment.get(detachmentId) || []).map((e) => ({
      id: e.id,
      name: e.name,
      points: Number(e.cost) || 0,
      legend: stripHtml(e.legend),
      text: stripHtml(e.description),
      matchKeywords: extractKeywords(e.description),
      // Wahapedia's Enhancements.csv `upgrade` column: true for the "Upgrade"
      // enhancements that attach to a non-CHARACTER unit instead of a
      // Character (see isEnhancementEligible in lib/detachments.js). Stored
      // as a boolean so it survives JSON round-trips cleanly.
      upgrade: e.upgrade === "true",
    })),
  }));

  const stratagemSource = (r) => {
    if (stratagemGroupName(r.type) === "Core") return `${CORE_RULES_URL}#${anchor(r.name.toUpperCase())}`;
    const link = factionLinks.get(r.faction_id);
    return link && r.detachment ? `${link}#${anchor(r.detachment)}` : null;
  };
  const toStratagem = (r) => ({
    id: r.id,
    name: r.name,
    category: stratagemCategory(r.type),
    cpCost: Number(r.cp_cost) || 0,
    phase: r.phase,
    turn: r.turn,
    legend: stripHtml(r.legend),
    text: stripHtml(r.description),
    ...(stratagemSource(r) ? { sourceUrl: stratagemSource(r) } : {}),
  });
  const coreStratagems = stratagems.filter((r) => stratagemGroupName(r.type) === "Core").map(toStratagem);
  const stratagemsByDetachment = {};
  for (const r of stratagems) {
    if (!r.detachment_id) continue;
    (stratagemsByDetachment[r.detachment_id] ||= []).push(toStratagem(r));
  }

  // Enhancement points and stratagem CP costs are numeric facts (same class
  // as unit points, unlike ability/rule prose), so freshen them from 40kdc
  // where a name match exists within the same detachment — matched against
  // wahapedia's own numbers on 2026-08-05, this found 67 enhancements
  // (~9%) and 3 stratagems whose costs had genuinely drifted (wahapedia's
  // export not yet reflecting an errata/dataslate 40kdc already has). Text
  // (name/legend/description) always stays wahapedia's; only the number
  // changes, and only when a match is found — no match means no change.
  const kdcDetachmentByName = new Map(ds.detachments.all.map((d) => [normalizeName(d.name), d]));
  let freshenedEnhancements = 0;
  let freshenedStratagems = 0;

  // Same staleness rule as units: skip this when Wahapedia is the newer source.
  for (const detachment of preferWahapediaNumbers ? [] : detachments) {
    const kdcDet = kdcDetachmentByName.get(normalizeName(detachment.name));
    if (!kdcDet) continue;

    const kdcEnhByName = new Map(
      (kdcDet.enhancement_ids || []).map((id) => ds.enhancements.get(id)).filter(Boolean).map((e) => [normalizeName(e.name), e])
    );
    for (const e of detachment.enhancements) {
      const match = kdcEnhByName.get(normalizeName(e.name));
      if (match && match.cost !== e.points) { e.points = match.cost; freshenedEnhancements++; }
    }

    const kdcStratByName = new Map(
      (kdcDet.stratagem_ids || []).map((id) => ds.stratagems.get(id)).filter(Boolean).map((s) => [normalizeName(s.name), s])
    );
    for (const s of stratagemsByDetachment[detachment.id] || []) {
      const match = kdcStratByName.get(normalizeName(s.name));
      if (match && match.cp_cost !== s.cpCost) { s.cpCost = match.cp_cost; freshenedStratagems++; }
    }
  }
  const kdcCoreStratByName = new Map(
    ds.stratagems.all.filter((s) => !s.detachment_id).map((s) => [normalizeName(s.name), s])
  );
  for (const s of preferWahapediaNumbers ? [] : coreStratagems) {
    const match = kdcCoreStratByName.get(normalizeName(s.name));
    if (match && match.cp_cost !== s.cpCost) { s.cpCost = match.cp_cost; freshenedStratagems++; }
  }

  // Chapter Approved 2026-2027 / Force Disposition mission data — real
  // prose text included (unlike per-unit abilities), sourced entirely from
  // 40kdc-data's core (non-enrichment) files. The primary cards additionally
  // get Wahapedia's exact printed scoring blocks attached as `scoring`
  // (best-effort: a failed fetch just leaves the cards without it).
  const dispositionData = {
    dispositions: ds.forceDispositions.all,
    missions: ds.missions.all,
    matchups: ds.missionMatchups.all,
    cards: ds.missionCards.all,
    secondaries: [],
  };
  try {
    attachCardScoring(dispositionData.cards, await fetchPrimaryCardScoring());
  } catch (err) {
    console.warn(`Mission-deck card text not attached (${err.message}); primary cards keep their structured awards only.`);
  }
  // The 18 secondary mission cards (names, Fixed flag, flavour text and
  // printed scoring blocks) come from the same Wahapedia page; a failed fetch
  // just leaves the array empty.
  try {
    dispositionData.secondaries = await fetchSecondaryCards();
  } catch (err) {
    console.warn(`Secondary mission cards not parsed (${err.message}); dispositions.json keeps an empty secondaries array.`);
  }

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(new URL("catalog.json", OUT_DIR), JSON.stringify(catalog));
  await writeFile(new URL("detachments.json", OUT_DIR), JSON.stringify(detachments));
  await writeFile(
    new URL("stratagems.json", OUT_DIR),
    JSON.stringify({ core: coreStratagems, byDetachment: stratagemsByDetachment })
  );
  // Indented (one level) so the file stays greppable line-by-line; same data.
  await writeFile(new URL("dispositions.json", OUT_DIR), JSON.stringify(dispositionData, null, 1));

  const layoutsData = buildLayoutsData(ds, await fetchLayoutImages(ds.terrainLayouts.all));
  await writeFile(new URL("layouts.json", OUT_DIR), JSON.stringify(layoutsData));
  await writeFile(
    new URL("meta.json", OUT_DIR),
    JSON.stringify(
      {
        source: "40kdc-data (stats/points/weapons) + wahapedia.ru/wh40k11ed (rules text)",
        lastUpdate: lastUpdate[0]?.last_update || null,
        syncedAt: new Date().toISOString(),
        unitCount: catalog.length,
        unitCount40kdc: catalog40kdc.length,
        unitCountWahapediaFallback: fallback.length,
        statsSource: preferWahapediaNumbers ? "wahapedia" : "40kdc-data",
        unitsWithWahapediaNumbers: numbersFromWahapedia,
      },
      null,
      2
    )
  );

  console.log(`Wrote ${catalog.length} units to public/data/catalog.json (${catalog40kdc.length} from 40kdc-data, ${numbersFromWahapedia} of those with Wahapedia's newer numbers, ${fallback.length} Wahapedia-only fallback)`);
  console.log(`Wrote ${detachments.length} detachments to public/data/detachments.json (${freshenedEnhancements} enhancement costs freshened from 40kdc-data)`);
  console.log(`Wrote ${coreStratagems.length} core + ${Object.keys(stratagemsByDetachment).length} detachments' stratagems to public/data/stratagems.json (${freshenedStratagems} CP costs freshened from 40kdc-data)`);
  console.log(`Wrote ${dispositionData.dispositions.length} dispositions, ${dispositionData.missions.length} missions, ${dispositionData.cards.length} mission cards and ${dispositionData.secondaries.length} secondary missions to public/data/dispositions.json`);
  console.log(`Wrote ${layoutsData.layouts.length} terrain layouts + ${layoutsData.patterns.length} deployment patterns to public/data/layouts.json`);
  const withImages = layoutsData.layouts.filter((l) => l.image).length;
  console.log(`Carried ${withImages} layout PNGs into public/images/layouts/ (${layoutsData.layouts.length - withImages} layouts keep their SVG fallback)`);
}

// Run only when invoked directly (`npm run sync-data`), so tests can import
// helpers like weaponRowsFor without kicking off a full sync.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
