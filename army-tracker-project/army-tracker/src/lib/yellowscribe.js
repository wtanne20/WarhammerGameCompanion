// Export an army as a BattleScribe roster (.ros), the file Yellowscribe
// (https://yellowscribe.link) turns into a Tabletop Simulator army.
//
// Yellowscribe only reads BattleScribe/New Recruit rosters (.ros/.rosz) and
// Rosterizer registries, so this writes the small slice of BattleScribe's
// roster XML its parser actually reads (bin/roszParser.js in
// ThePants999/Yellowscribe): one force, one "unit"/"model" selection per
// unit, "Unit" profiles for stats, "Abilities" profiles, "Ranged Weapons" /
// "Melee Weapons" profiles, rules, and keyword categories. The 11th edition
// game system id is what makes it use its 10e/11e parser.
//
// The app picks loadouts per unit, not per model, so weapons every model
// carries are put on every model, and ones only some carry (1 multi-melta
// on 2 ATVs, a sergeant's power fist) are left unassigned on the unit, so
// Yellowscribe's "wargear allocation" setting decides which models get them.

import { unitModels, unitPoints, selectedWeapons, unitWargearCosts, weaponCostKey, startingKit, armyPoints, armyEnhancementPoints } from "./catalog.js";

// Same as shared.jsx's formatMovement: a bare 6 is 6".
const formatMovement = (v) => {
  const s = String(v ?? "").trim();
  return /^\d+$/.test(s) ? `${s}"` : s || "-";
};

export const BS_11E_SYSTEM_ID = "sys-352e-adc2-7639-d610";
const ROSTER_NS = "http://www.battlescribe.net/schema/rosterSchema";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // XML 1.0 can't carry most control characters at all.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

let idCounter = 0;
function bsId() {
  idCounter = (idCounter + 1) % 0x10000;
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${hex()}-${hex()}-${hex()}-${idCounter.toString(16).padStart(4, "0")}`;
}

const plus = (v) => {
  if (v == null || v === "" || v === "-" || v === "—") return "-";
  const s = String(v).trim();
  return /^\d+$/.test(s) ? `${s}+` : s;
};
const plain = (v) => (v == null || v === "" ? "-" : String(v));

// "rapid fire 2, devastating wounds" → "Rapid Fire 2, Devastating Wounds".
// Yellowscribe splits on ", " and only formats names it recognises (case
// insensitive), so the rest just needs to read well in TTS.
export function weaponKeywords(kw) {
  if (!kw || kw === "—" || kw === "-") return "-";
  const parts = String(kw).split(",").map((p) => p.trim()).filter(Boolean)
    .map((p) => p.replace(/(^|[\s\-:/(])([a-z])/g, (_, pre, c) => pre + c.toUpperCase()));
  return parts.length ? parts.join(", ") : "-";
}

function characteristic(name, value) {
  return `<characteristic name="${esc(name)}" typeId="${esc(name.toLowerCase())}">${esc(value)}</characteristic>`;
}

function profile(name, typeName, chars) {
  return `<profile id="${bsId()}" name="${esc(name)}" hidden="false" typeId="${esc(typeName.toLowerCase().replace(/\s+/g, "-"))}" typeName="${esc(typeName)}"><characteristics>${chars.join("")}</characteristics></profile>`;
}

function statsProfile(m) {
  const chars = [
    characteristic("M", formatMovement(m.M)),
    characteristic("T", plain(m.T)),
    characteristic("SV", plus(m.Sv)),
    characteristic("W", plain(m.W)),
    characteristic("LD", plus(m.Ld)),
    characteristic("OC", plain(m.OC)),
  ];
  if (m.invSv != null && m.invSv !== "" && m.invSv !== "-") chars.push(characteristic("InSv", plus(m.invSv)));
  return profile(m.name, "Unit", chars);
}

function weaponProfile(w, melee) {
  return profile(w.name, melee ? "Melee Weapons" : "Ranged Weapons", [
    characteristic("Range", melee ? "Melee" : plain(w.range)),
    characteristic("A", plain(w.A)),
    characteristic(melee ? "WS" : "BS", w.skill == null || w.skill === "-" || w.skill === "—" ? "N/A" : plus(w.skill)),
    characteristic("S", plain(w.S)),
    characteristic("AP", plain(w.AP)),
    characteristic("D", plain(w.D)),
    characteristic("Keywords", weaponKeywords(w.kw)),
  ]);
}

function abilityProfile(name, text) {
  return profile(name, "Abilities", [characteristic("Description", text || name)]);
}

function upgrade(name, number, inner, group) {
  return `<selection id="${bsId()}" name="${esc(name)}" entryId="${bsId()}" number="${number}" type="upgrade"${group ? ' from="group"' : ""}>${inner}</selection>`;
}

function costs(points) {
  return `<costs><cost name="pts" typeId="51b2-306e-1021-d207" value="${points}"/></costs>`;
}

// The unit's keywords as BattleScribe categories. The army's faction (and
// the unit's own) get the "Faction: " prefix Yellowscribe looks for.
function categories(unit, extra = []) {
  const factions = new Set([unit.faction].filter(Boolean).map((f) => f.toLowerCase()));
  const seen = new Set();
  const out = [];
  const add = (name) => {
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return;
    seen.add(key);
    out.push(`<category id="${bsId()}" name="${esc(name)}" entryId="${bsId()}" primary="${out.length === 0}"/>`);
  };
  for (const k of unit.keywords || []) add(factions.has(k.toLowerCase()) ? `Faction: ${k}` : k);
  if (unit.faction) add(`Faction: ${unit.faction}`);
  for (const k of extra) add(k);
  if (out.length === 0) add(unit.name || "Unit");
  return `<categories>${out.join("")}</categories>`;
}

function enhancementFor(unit, detachments) {
  if (!unit.enhancementId) return null;
  for (const d of detachments || []) {
    const e = (d.enhancements || []).find((x) => x.id === unit.enhancementId);
    if (e) return e;
  }
  return null;
}

// Model stacks for the unit's current size: [{ name, count, profile }].
function modelStacks(unit) {
  const profiles = unit.models || [];
  const stacks = [];
  for (const m of unitModels(unit)) {
    const last = stacks.find((s) => s.name === m.name);
    if (last) last.count++;
    else stacks.push({ name: m.name, count: 1, profile: profiles.find((p) => p.name === m.name) || profiles[0] });
  }
  return stacks.length ? stacks : [{ name: unit.name, count: 1, profile: profiles[0] }];
}

// How many of each selected weapon the unit carries, and whether every
// model has the same share of them. Counts come from the extra-cost wargear
// count when the weapon has one (2 multi-meltas), else the datasheet's
// starting kit ("3 dark lances", "Every model is equipped with: 1 Bolt
// Rifle"). A weapon the kit doesn't list was swapped in, so with several
// models it's one model's.
export function weaponPlan(unit, totalModels) {
  const sel = selectedWeapons(unit);
  const costed = new Map(unitWargearCosts(unit).map((c) => [c.key, c]));
  const kit = startingKit(unit, totalModels);
  const out = [];
  for (const [list, melee] of [[sel.ranged, false], [sel.melee, true]]) {
    for (const w of list) {
      const key = weaponCostKey(w.name);
      const cost = costed.get(key);
      let count;
      if (cost && cost.count > 0) count = cost.count;
      else if (kit?.get(key)) count = kit.get(key);
      else if (!kit || totalModels === 1) count = totalModels;
      else count = 1;
      const perModel = count >= totalModels && count % totalModels === 0 ? count / totalModels : 0;
      out.push({ weapon: w, melee, count, perModel });
    }
  }
  return out;
}

export function unitSelectionXml(unit, { detachments = [], warlord = false } = {}) {
  const stacks = modelStacks(unit);
  const totalModels = stacks.reduce((s, x) => s + x.count, 0);
  const costed = new Map(unitWargearCosts(unit).map((c) => [c.key, c]));
  const plan = weaponPlan(unit, totalModels);
  const kit = startingKit(unit, totalModels);

  // Weapons every model carries the same number of go inside each model
  // selection (Yellowscribe divides a selection's number by the model
  // count, so 3 dark lances on one Ravager stay 3). The rest are left on the
  // unit unassigned, one per copy, for Yellowscribe's wargear allocation
  // setting to hand out. Multi-profile weapons ("Bolt Rifle - Focused
  // Fire") are one profile each, as Yellowscribe treats BattleScribe's.
  const perModelXml = (stackCount) => plan.filter((p) => p.perModel > 0)
    .map((p) => upgrade(p.weapon.name, p.perModel * stackCount, `<profiles>${weaponProfile(p.weapon, p.melee)}</profiles>`, false));
  const unitLevel = [];
  for (const p of plan) {
    if (p.perModel > 0) continue;
    for (let i = 0; i < p.count; i++) unitLevel.push(upgrade(p.weapon.name, 1, `<profiles>${weaponProfile(p.weapon, p.melee)}</profiles>`, false));
  }

  // Non-weapon wargear that's been taken (a Storm Shield), with its rules
  // text when the datasheet has a matching wargear ability.
  const abilities = unit.abilities || [];
  const takenGear = new Set();
  for (const c of costed.values()) {
    if (c.weapon || !c.taken) continue;
    takenGear.add(c.key);
    const rule = abilities.find((a) => weaponCostKey(a.name) === c.key);
    const inner = `<profiles>${abilityProfile(c.name, rule?.text || `Wargear (${c.count})`)}</profiles>`;
    unitLevel.push(upgrade(c.name, c.count, inner, c.count >= totalModels));
  }

  // Abilities: Core ones as rules (BattleScribe's convention), the rest as
  // ability profiles. A wargear ability only counts when the unit has that
  // gear (a Captain's Relic Shield is an option, not starting kit).
  const carried = new Set(plan.map((p) => weaponCostKey(p.weapon.name)));
  const rules = [];
  const abilityProfiles = [];
  for (const a of abilities) {
    const key = weaponCostKey(a.name);
    if (costed.has(key) && !costed.get(key).weapon) continue; // with the wargear above
    if (/^wargear$/i.test(a.type || "") && !(kit?.has(key) || carried.has(key) || takenGear.has(key))) continue;
    if (a.type === "Core") rules.push(`<rule id="${bsId()}" name="${esc(a.name)}" hidden="false"><description>${esc(a.text || a.name)}</description></rule>`);
    else abilityProfiles.push(abilityProfile(a.name, a.text));
  }
  const enh = enhancementFor(unit, detachments);
  if (enh) abilityProfiles.push(abilityProfile(`Enhancement: ${enh.name}`, enh.text || enh.legend || enh.name));

  const pts = unitPoints(unit);
  const cats = categories(unit, warlord ? ["Warlord"] : []);
  const rulesXml = rules.length ? `<rules>${rules.join("")}</rules>` : "";

  if (totalModels === 1) {
    // Single-model unit: BattleScribe's "model" selection type.
    const st = stacks[0];
    const profiles = [st.profile ? statsProfile({ ...st.profile, name: st.profile.name || unit.name }) : "", ...abilityProfiles].join("");
    return `<selection id="${bsId()}" name="${esc(unit.name)}" entryId="${bsId()}" number="1" type="model">${rulesXml}<profiles>${profiles}</profiles><selections>${[...perModelXml(1), ...unitLevel].join("")}</selections>${costs(pts)}${cats}</selection>`;
  }

  const statProfiles = [];
  const seenProfiles = new Set();
  for (const st of stacks) {
    if (st.profile && !seenProfiles.has(st.profile.name)) {
      seenProfiles.add(st.profile.name);
      statProfiles.push(statsProfile(st.profile));
    }
  }
  const models = stacks.map((st) => `<selection id="${bsId()}" name="${esc(st.name)}" entryId="${bsId()}" number="${st.count}" type="model"><selections>${perModelXml(st.count).join("")}</selections>${costs(0)}</selection>`);
  return `<selection id="${bsId()}" name="${esc(unit.name)}" entryId="${bsId()}" number="1" type="unit">${rulesXml}<profiles>${[...statProfiles, ...abilityProfiles].join("")}</profiles><selections>${models.join("")}${unitLevel.join("")}</selections>${costs(pts)}${cats}</selection>`;
}

// The whole army as a .ros document (BattleScribe roster XML).
export function armyToRos(army, { detachments = [] } = {}) {
  const units = army.units || [];
  const total = armyPoints(army) + armyEnhancementPoints(army);
  const ids = new Set(army.detachmentIds || (army.detachmentId ? [army.detachmentId] : []));
  const chosen = detachments.filter((d) => ids.has(d.id));
  const forceName = chosen.length ? chosen.map((d) => d.name).join(" + ") : "Army Roster";
  const selections = units.map((u) => unitSelectionXml(u, { detachments, warlord: army.warlordInstId === u.instId }));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<roster id="${bsId()}" name="${esc(army.name || "Army")}" battleScribeVersion="2.03" generatedBy="Army Tracker" gameSystemId="${BS_11E_SYSTEM_ID}" gameSystemName="Warhammer 40,000 11th Edition" gameSystemRevision="1" xmlns="${ROSTER_NS}">
${costs(total)}
<forces><force id="${bsId()}" name="${esc(forceName)}" entryId="${bsId()}" catalogueId="${bsId()}" catalogueRevision="1" catalogueName="${esc(army.faction || "Unknown")}">
<selections>
${selections.join("\n")}
</selections>
</force></forces>
</roster>
`;
}

export function rosFileName(army) {
  const slug = (army?.name || "army").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-+|-+$)/g, "") || "army";
  return `${slug}.ros`;
}
