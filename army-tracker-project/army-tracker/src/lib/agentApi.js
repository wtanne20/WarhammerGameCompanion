// Tools that let an AI agent work in the app on the owner's behalf: read
// armies, owned units and the rules, and build or edit army lists. This is
// the one place the rules for agents are enforced, whichever way the agent
// reaches the app (WebMCP in the browser, or window.armyTracker.agent for
// agents that drive the page directly — see lib/agentBridge.js).
//
// Permissions (set by the owner in Settings → AI agents, lib/agentAccess.js):
//   • Nothing works until agent access is switched on.
//   • Any army can be READ. Only armies the owner ticked as editable (plus
//     armies the agent itself created, when creating is allowed) can be
//     CHANGED. Every write tool checks this before touching storage.
//   • Owned units (My Units) are read-only. No tool here writes them, and
//     adding a unit to an army never changes what the owner owns.
//   • Deleting an army is not offered at all: it can't be undone.
//
// Each tool is { name, title, description, inputSchema, effect, run }.
// `effect` is "none" (read-only) or "modifies". callAgentTool() is the only
// entry point: it checks the grant, runs the tool, and tells the app (via
// onAgentChange) when an army changed so the screen can reload it.

import { uid } from "./id.js";
import {
  loadArmyIndex, loadArmy, saveArmy, createArmy as storeCreateArmy, setUnitPhoto, deleteUnitPhoto,
} from "./armies.js";
import { loadOwned, getOwnedPhoto } from "./collection.js";
import { loadAgentAccess, saveAgentAccess, canAgentEditArmy } from "./agentAccess.js";
import {
  armyPoints, armyEnhancementPoints, unitPoints, compositionOption, cheapestPoints, refreshUnits,
  applyAttach, assignEnhancement, attachmentRole, selectedWeapons, unitWargearCosts, wargearCostItems,
} from "./catalog.js";
import {
  detachmentsForFaction, isMatchedPlay, armyDetachmentIds, combineDetachments, detachmentAvailability,
  battleSize, BATTLE_SIZES, isEnhancementEligible, enhancementIneligibleReason, enhancementCapStatus,
  isWarlordEligible, dpUsed,
} from "./detachments.js";
import { stratagemsForDetachment } from "./stratagems.js";
import { lookupRule } from "./rules.js";
import { RULE_SECTIONS } from "./coreRules.js";
import { buildKeywordDictionary } from "./keywordDictionary.js";

export class AgentToolError extends Error {
  constructor(message, code = "invalid_request") {
    super(message);
    this.name = "AgentToolError";
    this.code = code;
  }
}

const fail = (message, code) => { throw new AgentToolError(message, code); };

// ---- change notifications --------------------------------------------------
const listeners = new Set();
export function onAgentChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emitChange(change) {
  listeners.forEach((fn) => { try { fn(change); } catch { /* a listener's bug isn't the agent's */ } });
}

// ---- shaping data for agents ---------------------------------------------
const str = (v) => (v == null ? "" : String(v));
const norm = (s) => str(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const clampLimit = (n, def, max) => Math.max(1, Math.min(max, Number.isFinite(Number(n)) ? Math.floor(Number(n)) : def));

function unitSummary(c, owned) {
  return {
    unitId: c.id,
    name: c.name,
    faction: c.faction,
    role: c.role,
    fromPoints: Number.isFinite(cheapestPoints(c)) ? cheapestPoints(c) : null,
    sizes: (c.composition || []).map((o) => `${o.description} (${o.points} pts)`),
    owned: owned ? owned.get(c.id) || 0 : undefined,
  };
}

function datasheet(c) {
  return {
    unitId: c.id,
    name: c.name,
    faction: c.faction,
    role: c.role,
    keywords: c.keywords || [],
    models: c.models || [],
    composition: c.compositionText || "",
    sizes: (c.composition || []).map((o, i) => ({ option: i, description: o.description, points: o.points })),
    loadout: c.loadout || "",
    wargearOptions: c.wargearOptions || [],
    costedWargear: wargearCostItems({ ...c, compositionIndex: 0 }).map((w) => ({ key: w.key, name: w.name, pointsEach: w.points, max: w.max, isWeapon: w.weapon })),
    ranged: c.ranged || [],
    melee: c.melee || [],
    abilities: (c.abilities || []).map((a) => ({ name: a.name, type: a.type, text: a.text })),
    canLead: c.canLead || [],
    canBeLedBy: c.canBeLedBy || [],
    attachmentRole: (c.canLead || []).length ? attachmentRole(c) : null,
    source: c.sourceUrl || null,
  };
}

function armyView(army, { editable, detachments }) {
  const byInst = new Map(army.units.map((u) => [u.instId, u]));
  const nameOf = (instId) => (instId && byInst.get(instId) ? byInst.get(instId).name : null);
  const selected = armyDetachmentIds(army).map((id) => detachments.find((d) => d.id === id)).filter(Boolean);
  const combined = combineDetachments(selected);
  const enhName = (id) => combined?.enhancements?.find((e) => e.id === id)?.name || id;
  const size = battleSize(army);
  const cap = enhancementCapStatus(army, combined?.enhancements);
  return {
    armyId: army.id,
    name: army.name,
    faction: army.faction,
    editableByAgent: editable,
    battleSize: { id: size.id, label: size.label, pointsLimit: size.points, detachmentPoints: size.dp },
    points: armyPoints(army) + armyEnhancementPoints(army),
    detachments: selected.map((d) => ({ detachmentId: d.id, name: d.name, dp: d.dp || 0 })),
    detachmentPointsUsed: dpUsed(selected),
    enhancements: { used: cap.used, cap: cap.cap },
    warlord: army.warlordInstId ? { instId: army.warlordInstId, name: nameOf(army.warlordInstId) } : null,
    units: army.units.map((u) => {
      const w = selectedWeapons(u);
      return {
        instId: u.instId,
        unitId: u.id,
        name: u.name,
        role: u.role,
        size: { option: u.compositionIndex ?? 0, description: compositionOption(u)?.description || null },
        sizeOptions: (u.composition || []).map((o, i) => ({ option: i, description: o.description, points: o.points })),
        points: unitPoints(u),
        weapons: { ranged: w.ranged.map((x) => x.name), melee: w.melee.map((x) => x.name) },
        costedWargear: unitWargearCosts(u).map((i) => ({ key: i.key, name: i.name, count: i.count, max: i.max, points: i.total })),
        enhancement: u.enhancementId ? { enhancementId: u.enhancementId, name: enhName(u.enhancementId), points: u.enhancementPoints ?? 0 } : null,
        ledBy: u.leaderInstId ? { instId: u.leaderInstId, name: nameOf(u.leaderInstId) } : null,
        supportedBy: u.supportInstId ? { instId: u.supportInstId, name: nameOf(u.supportInstId) } : null,
        isWarlord: army.warlordInstId === u.instId,
      };
    }),
  };
}

function stratagemView(s) {
  return { stratagemId: s.id, name: s.name, cpCost: s.cpCost, category: s.category, phase: s.phase, turn: s.turn, text: s.text };
}

// ---- guards --------------------------------------------------------------
async function requireArmy(armyId) {
  if (!armyId || typeof armyId !== "string") fail("armyId is required. Call list_armies to find it.");
  const army = await loadArmy(armyId);
  if (!army) fail(`No army with id "${armyId}". Call list_armies to see the armies.`, "not_found");
  return army;
}

async function requireEditableArmy(armyId, ctx) {
  const army = await requireArmy(armyId);
  if (!canAgentEditArmy(ctx.access, army.id)) {
    fail(
      `You don't have permission to edit "${army.name}". Only armies the owner has marked as editable for agents can be changed. ` +
      `Ask the owner to allow it in Settings → AI agents, or create a new army instead.`,
      "permission_denied",
    );
  }
  return army;
}

function requireUnit(army, instId) {
  const u = army.units.find((x) => x.instId === instId);
  if (!u) fail(`No unit with instId "${instId}" in "${army.name}". Call get_army to see its units.`, "not_found");
  return u;
}

function catalogUnit(ctx, unitId) {
  const c = ctx.catalog.find((x) => x.id === unitId);
  if (!c) fail(`No datasheet with unitId "${unitId}". Use search_units to find one.`, "not_found");
  return c;
}

// Same rule as the Add sheet: an army only takes its own faction's units.
function sameFaction(armyFaction, unitFaction) {
  return !armyFaction || armyFaction === unitFaction;
}

async function save(army, ctx, summary) {
  await saveArmy(army);
  ctx.changes.push({ armyId: army.id, armyName: army.name, summary });
  return armyView(army, { editable: true, detachments: ctx.detachments });
}

// ---- tools ---------------------------------------------------------------
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const S = (description, extra = {}) => ({ type: "string", description, ...extra });
const I = (description, extra = {}) => ({ type: "integer", description, ...extra });

const ARMY_ID = S("The army's id, from list_armies.");
const INST_ID = S("The unit's instId inside the army, from get_army.");

export const AGENT_TOOLS = [
  // ---- read: access, armies, owned units ----
  {
    name: "get_agent_permissions",
    title: "What can I change?",
    description: "Start here. Says which armies you may edit, whether you may create armies, and the rules you must follow. You can read every army, owned unit and rule, but only edit the armies listed here. You can never add or remove owned units.",
    inputSchema: obj({}),
    effect: "none",
    async run(_, ctx) {
      const index = await loadArmyIndex();
      return {
        canCreateArmies: ctx.access.allowCreate,
        editableArmies: index.filter((a) => ctx.access.editableArmyIds.includes(a.id)).map((a) => ({ armyId: a.id, name: a.name })),
        rules: [
          "Only edit the armies listed in editableArmies. Other armies are read-only.",
          "Owned units (My Units) are read-only: never try to change what the owner owns.",
          "Armies can't be deleted by agents.",
          "If you need to edit another army, ask the owner to allow it in Settings → AI agents.",
        ],
      };
    },
  },
  {
    name: "list_armies",
    title: "List armies",
    description: "Lists every army list with its id, faction, points, unit count and whether you may edit it.",
    inputSchema: obj({}),
    effect: "none",
    async run(_, ctx) {
      const index = await loadArmyIndex();
      return index.map((a) => ({
        armyId: a.id, name: a.name, faction: a.faction, points: a.points ?? 0, unitCount: a.unitCount ?? 0,
        editableByAgent: canAgentEditArmy(ctx.access, a.id),
      }));
    },
  },
  {
    name: "get_army",
    title: "Read an army",
    description: "Reads one army in full: battle size, detachments, points, warlord, and every unit with its instId, size, weapons, costed wargear, enhancement and leader/support attachments.",
    inputSchema: obj({ armyId: ARMY_ID }, ["armyId"]),
    effect: "none",
    async run({ armyId }, ctx) {
      const army = await requireArmy(armyId);
      army.units = refreshUnits(army.units, ctx.catalog);
      return armyView(army, { editable: canAgentEditArmy(ctx.access, army.id), detachments: ctx.detachments });
    },
  },
  {
    name: "list_owned_units",
    title: "List owned units",
    description: "Lists the units the owner physically owns (My Units), with how many of each. Read-only: you can't change this list.",
    inputSchema: obj({ faction: S("Only this faction, e.g. \"Adeptus Astartes\".") }),
    effect: "none",
    async run({ faction } = {}, ctx) {
      const owned = await loadOwned();
      const byId = new Map(ctx.catalog.map((c) => [c.id, c]));
      return [...owned.entries()]
        .map(([id, qty]) => ({ c: byId.get(id), id, qty }))
        .filter(({ c }) => !faction || c?.faction === faction)
        .map(({ c, id, qty }) => (c ? { ...unitSummary(c), owned: qty } : { unitId: id, name: null, owned: qty }));
    },
  },

  // ---- read: datasheets and rules ----
  {
    name: "list_factions",
    title: "List factions",
    description: "Lists every faction in the unit catalog.",
    inputSchema: obj({}),
    effect: "none",
    async run(_, ctx) {
      return [...new Set(ctx.catalog.map((c) => c.faction))].sort();
    },
  },
  {
    name: "search_units",
    title: "Search datasheets",
    description: "Searches the unit catalog by name, role or keyword. Returns unitIds to use with get_unit and add_unit, with each unit's sizes, points and how many the owner owns.",
    inputSchema: obj({
      query: S("Words to match against name, role and keywords. Leave empty to list a faction."),
      faction: S("Only this faction."),
      ownedOnly: { type: "boolean", description: "Only units the owner owns." },
      limit: I("Most results to return (default 25, max 100)."),
    }),
    effect: "none",
    async run({ query = "", faction, ownedOnly = false, limit } = {}, ctx) {
      const owned = await loadOwned();
      const words = norm(query).split(" ").filter(Boolean);
      const hits = ctx.catalog.filter((c) => {
        if (faction && c.faction !== faction) return false;
        if (ownedOnly && !owned.has(c.id)) return false;
        const hay = norm([c.name, c.role, c.faction, ...(c.keywords || [])].join(" "));
        return words.every((w) => hay.includes(w));
      });
      const n = clampLimit(limit, 25, 100);
      return { total: hits.length, units: hits.slice(0, n).map((c) => unitSummary(c, owned)) };
    },
  },
  {
    name: "get_unit",
    title: "Read a datasheet",
    description: "Reads a unit's full datasheet: stats, sizes and points, weapons, abilities, keywords, wargear options and which units it can lead or be led by.",
    inputSchema: obj({ unitId: S("The unit's unitId, from search_units or get_army.") }, ["unitId"]),
    effect: "none",
    async run({ unitId }, ctx) {
      return datasheet(catalogUnit(ctx, unitId));
    },
  },
  {
    name: "list_detachments",
    title: "List detachments",
    description: "Lists the matched-play detachments a faction can take, with their detachment point cost, rules and enhancements.",
    inputSchema: obj({ faction: S("The faction, e.g. the army's faction.") }, ["faction"]),
    effect: "none",
    async run({ faction }, ctx) {
      return detachmentsForFaction(ctx.detachments, faction).filter(isMatchedPlay).map((d) => ({
        detachmentId: d.id,
        name: d.name,
        dp: d.dp || 0,
        cantCombineWithTag: d.tags || [],
        rules: (d.abilities || []).map((a) => ({ name: a.name, text: a.text })),
        enhancements: (d.enhancements || []).map((e) => ({ enhancementId: e.id, name: e.name, points: e.points, upgrade: !!e.upgrade, text: e.text })),
      }));
    },
  },
  {
    name: "list_stratagems",
    title: "List stratagems",
    description: "Lists stratagems: the core ones every army has, plus a detachment's own when detachmentId is given. Can filter by phase.",
    inputSchema: obj({
      detachmentId: S("Include this detachment's stratagems."),
      phase: S("Only stratagems usable in this phase, e.g. \"Shooting\"."),
    }),
    effect: "none",
    async run({ detachmentId, phase } = {}, ctx) {
      const core = (ctx.stratagems?.core || []).map((s) => ({ ...stratagemView(s), source: "Core" }));
      const own = stratagemsForDetachment(ctx.stratagems, detachmentId).map((s) => ({ ...stratagemView(s), source: "Detachment" }));
      const p = norm(phase);
      return [...core, ...own].filter((s) => !p || norm(s.phase).includes(p) || norm(s.phase).includes("any phase"));
    },
  },
  {
    name: "lookup_rule",
    title: "Look up a rule",
    description: "Explains one rules term: a weapon ability ([LETHAL HITS]), a core ability (Deep Strike, Feel No Pain 5+), a unit keyword (FLY) or a game term (Battle-shock).",
    inputSchema: obj({ term: S("The term to explain.") }, ["term"]),
    effect: "none",
    async run({ term }) {
      const rule = lookupRule(str(term));
      if (!rule) return { found: false, term, hint: "Try search_rules for a partial match." };
      return { found: true, ...rule };
    },
  },
  {
    name: "search_rules",
    title: "Search rules",
    description: "Searches the rules the app knows: the turn-by-turn core rules summary and the keyword dictionary (unit keywords, core abilities, weapon abilities, game terms). Leave query empty to get the core rules summary.",
    inputSchema: obj({ query: S("Words to search for."), limit: I("Most dictionary entries to return (default 20, max 100).") }),
    effect: "none",
    async run({ query = "", limit } = {}, ctx) {
      const words = norm(query).split(" ").filter(Boolean);
      const matches = (text) => words.every((w) => norm(text).includes(w));
      const sections = RULE_SECTIONS
        .filter((s) => matches([s.title, s.summary, ...(s.points || [])].join(" ")))
        .map((s) => ({ section: s.title, summary: s.summary, points: s.points }));
      const dictionary = words.length
        ? buildKeywordDictionary(ctx.catalog).filter((e) => matches(`${e.name} ${e.text}`)).slice(0, clampLimit(limit, 20, 100))
          .map((e) => ({ name: e.name, category: e.category, text: e.text }))
        : [];
      return { coreRules: sections, dictionary };
    },
  },

  // ---- write: armies ----
  {
    name: "create_army",
    title: "Create an army",
    description: "Creates a new, empty army list for a faction. You may then edit it. Only works if the owner allows agents to create armies.",
    inputSchema: obj({
      name: S("The army's name."),
      faction: S("The faction, exactly as list_factions gives it."),
      battleSize: S("incursion (1000 pts) or strike-force (2000 pts, the default).", { enum: BATTLE_SIZES.map((b) => b.id) }),
    }, ["faction"]),
    effect: "modifies",
    async run({ name, faction, battleSize: size }, ctx) {
      if (!ctx.access.allowCreate) fail("The owner hasn't allowed agents to create armies. Ask them to turn it on in Settings → AI agents.", "permission_denied");
      if (!ctx.catalog.some((c) => c.faction === faction)) fail(`Unknown faction "${faction}". Call list_factions.`);
      if (size && !BATTLE_SIZES.some((b) => b.id === size)) fail(`battleSize must be one of: ${BATTLE_SIZES.map((b) => b.id).join(", ")}.`);
      const cleanName = str(name).trim().slice(0, 80) || faction;
      const created = await storeCreateArmy(cleanName, faction);
      // The agent made it, so it may keep building it.
      ctx.access = await saveAgentAccess({ ...ctx.access, editableArmyIds: [...ctx.access.editableArmyIds, created.id] });
      const army = { ...created, battleSize: size || undefined };
      return save(army, ctx, `created "${cleanName}"`);
    },
  },
  {
    name: "rename_army",
    title: "Rename an army",
    description: "Renames an army you may edit.",
    inputSchema: obj({ armyId: ARMY_ID, name: S("The new name.") }, ["armyId", "name"]),
    effect: "modifies",
    async run({ armyId, name }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const clean = str(name).trim().slice(0, 80);
      if (!clean) fail("name can't be empty.");
      return save({ ...army, name: clean }, ctx, `renamed to "${clean}"`);
    },
  },
  {
    name: "set_battle_size",
    title: "Set battle size",
    description: "Sets an army's battle size, which decides its points limit, detachment points and enhancement cap.",
    inputSchema: obj({ armyId: ARMY_ID, battleSize: S("incursion or strike-force.", { enum: BATTLE_SIZES.map((b) => b.id) }) }, ["armyId", "battleSize"]),
    effect: "modifies",
    async run({ armyId, battleSize: size }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      if (!BATTLE_SIZES.some((b) => b.id === size)) fail(`battleSize must be one of: ${BATTLE_SIZES.map((b) => b.id).join(", ")}.`);
      return save({ ...army, battleSize: size }, ctx, `battle size set to ${size}`);
    },
  },
  {
    name: "set_detachments",
    title: "Set detachments",
    description: "Replaces an army's detachments. Detachments must belong to the army's faction, fit the battle size's detachment points (the first one always fits), and not share a restriction tag. Enhancements from a detachment you remove are taken off their units.",
    inputSchema: obj({ armyId: ARMY_ID, detachmentIds: { type: "array", items: { type: "string" }, description: "Detachment ids from list_detachments. An empty list removes them all." } }, ["armyId", "detachmentIds"]),
    effect: "modifies",
    async run({ armyId, detachmentIds }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      if (!Array.isArray(detachmentIds)) fail("detachmentIds must be a list.");
      const allowed = detachmentsForFaction(ctx.detachments, army.faction).filter(isMatchedPlay);
      const budget = battleSize(army).dp;
      const chosen = [];
      for (const id of [...new Set(detachmentIds)]) {
        const d = allowed.find((x) => x.id === id);
        if (!d) fail(`"${id}" isn't a ${army.faction} detachment. Call list_detachments.`);
        const ok = detachmentAvailability(d, chosen, budget);
        if (!ok.ok) fail(`Can't add ${d.name}: ${ok.reason}.`);
        chosen.push(d);
      }
      const keep = new Set(combineDetachments(chosen)?.enhancements?.map((e) => e.id) || []);
      const { detachmentId, ...rest } = army;
      const units = army.units.map((u) => (u.enhancementId && !keep.has(u.enhancementId) ? { ...u, enhancementId: null, enhancementPoints: 0 } : u));
      const selectedEnhancements = (army.selectedEnhancements || []).filter((s) => keep.has(s.id));
      return save({ ...rest, detachmentIds: chosen.map((d) => d.id), units, selectedEnhancements }, ctx,
        chosen.length ? `detachments set to ${chosen.map((d) => d.name).join(" + ")}` : "detachments cleared");
    },
  },

  // ---- write: units in an army ----
  {
    name: "add_unit",
    title: "Add a unit",
    description: "Adds a datasheet to an army you may edit, as a new unit with its default size and loadout. The unit must be from the army's faction. This doesn't change the owner's owned units.",
    inputSchema: obj({
      armyId: ARMY_ID,
      unitId: S("The datasheet's unitId, from search_units."),
      sizeOption: I("Which size to take (index into the datasheet's sizes). Default 0, the smallest."),
    }, ["armyId", "unitId"]),
    effect: "modifies",
    async run({ armyId, unitId, sizeOption = 0 }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const c = catalogUnit(ctx, unitId);
      if (!sameFaction(army.faction, c.faction)) fail(`${c.name} is ${c.faction}, not ${army.faction}.`);
      const sizes = c.composition || [];
      if (!Number.isInteger(sizeOption) || sizeOption < 0 || sizeOption >= Math.max(1, sizes.length)) fail(`sizeOption must be 0 to ${Math.max(0, sizes.length - 1)}.`);
      const instId = uid();
      // Like adding from the Add sheet: an owned unit's My Units photo
      // comes along. Reading it doesn't change the owned unit.
      const photo = await getOwnedPhoto(c.id);
      if (photo) await setUnitPhoto(instId, photo);
      const unit = { ...c, instId, compositionIndex: sizeOption };
      const view = await save({ ...army, units: [...army.units, unit] }, ctx, `added ${c.name}`);
      return { addedInstId: instId, army: view };
    },
  },
  {
    name: "remove_unit",
    title: "Remove a unit",
    description: "Removes one unit from an army you may edit. Its attachments and warlord pick are cleared. This doesn't change the owner's owned units.",
    inputSchema: obj({ armyId: ARMY_ID, instId: INST_ID }, ["armyId", "instId"]),
    effect: "modifies",
    async run({ armyId, instId }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const u = requireUnit(army, instId);
      const units = army.units.filter((x) => x.instId !== instId).map((x) => ({
        ...x,
        leaderInstId: x.leaderInstId === instId ? null : x.leaderInstId,
        supportInstId: x.supportInstId === instId ? null : x.supportInstId,
      }));
      const next = { ...army, units, warlordInstId: army.warlordInstId === instId ? undefined : army.warlordInstId };
      const view = await save(next, ctx, `removed ${u.name}`);
      await deleteUnitPhoto(instId);
      return view;
    },
  },
  {
    name: "set_unit_size",
    title: "Set unit size",
    description: "Changes how many models a unit has, by picking one of its size options (from get_army's sizeOptions).",
    inputSchema: obj({ armyId: ARMY_ID, instId: INST_ID, sizeOption: I("Index into the unit's sizeOptions.") }, ["armyId", "instId", "sizeOption"]),
    effect: "modifies",
    async run({ armyId, instId, sizeOption }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const u = requireUnit(army, instId);
      const n = (u.composition || []).length;
      if (!Number.isInteger(sizeOption) || sizeOption < 0 || sizeOption >= n) fail(`sizeOption must be 0 to ${n - 1}.`);
      const units = army.units.map((x) => (x.instId === instId ? { ...x, compositionIndex: sizeOption } : x));
      return save({ ...army, units }, ctx, `${u.name} set to ${u.composition[sizeOption].description}`);
    },
  },
  {
    name: "set_unit_weapons",
    title: "Set unit weapons",
    description: "Sets which of the datasheet's weapon profiles a unit carries. Names must match the datasheet's ranged and melee profiles exactly (see get_unit). Check the datasheet's wargearOptions for what's legal.",
    inputSchema: obj({
      armyId: ARMY_ID, instId: INST_ID,
      ranged: { type: "array", items: { type: "string" }, description: "Ranged weapon profile names." },
      melee: { type: "array", items: { type: "string" }, description: "Melee weapon profile names." },
    }, ["armyId", "instId", "ranged", "melee"]),
    effect: "modifies",
    async run({ armyId, instId, ranged, melee }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const u = requireUnit(army, instId);
      const check = (list, profiles, kind) => {
        if (!Array.isArray(list)) fail(`${kind} must be a list.`);
        const names = new Set((profiles || []).map((w) => w.name));
        const bad = list.filter((n) => !names.has(n));
        if (bad.length) fail(`${u.name} has no ${kind} profile named ${bad.map((b) => `"${b}"`).join(", ")}. It has: ${[...names].join(", ") || "none"}.`);
        return [...new Set(list)];
      };
      const sel = { ranged: check(ranged, u.ranged, "ranged"), melee: check(melee, u.melee, "melee") };
      if (sel.ranged.length + sel.melee.length === 0) fail("A unit needs at least one weapon.");
      const units = army.units.map((x) => (x.instId === instId ? { ...x, weaponSelection: sel } : x));
      return save({ ...army, units }, ctx, `changed ${u.name}'s weapons`);
    },
  },
  {
    name: "set_wargear_count",
    title: "Set costed wargear",
    description: "Sets how many of a costed wargear item (one that adds points) a unit takes. Keys come from get_army's costedWargear. For a weapon, it must also be carried (set_unit_weapons).",
    inputSchema: obj({ armyId: ARMY_ID, instId: INST_ID, key: S("The costedWargear key."), count: I("How many, from 0 to the item's max.") }, ["armyId", "instId", "key", "count"]),
    effect: "modifies",
    async run({ armyId, instId, key, count }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const u = requireUnit(army, instId);
      const item = wargearCostItems(u).find((i) => i.key === key);
      if (!item) fail(`${u.name} has no costed wargear "${key}".`);
      if (!Number.isInteger(count) || count < 0 || count > item.max) fail(`count must be 0 to ${item.max}.`);
      const units = army.units.map((x) => (x.instId === instId ? { ...x, wargearCounts: { ...(x.wargearCounts || {}), [key]: count } } : x));
      return save({ ...army, units }, ctx, `${u.name}: ${count} × ${item.name}`);
    },
  },
  {
    name: "attach_character",
    title: "Attach a leader or support",
    description: "Attaches a character (leader or support) to a squad in the same army, if the datasheets allow it. The character is moved off any other squad it led. Use detach_character to undo.",
    inputSchema: obj({ armyId: ARMY_ID, characterInstId: S("The leader or support unit's instId."), squadInstId: S("The squad's instId.") }, ["armyId", "characterInstId", "squadInstId"]),
    effect: "modifies",
    async run({ armyId, characterInstId, squadInstId }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const ch = requireUnit(army, characterInstId);
      const sq = requireUnit(army, squadInstId);
      if (ch.instId === sq.instId) fail("A unit can't attach to itself.");
      if (!(ch.canLead || []).includes(sq.id) && !(sq.canBeLedBy || []).includes(ch.id)) fail(`${ch.name} can't be attached to ${sq.name}.`);
      const slot = attachmentRole(ch) === "support" ? "supportInstId" : "leaderInstId";
      if (sq[slot] === ch.instId) return armyView(army, { editable: true, detachments: ctx.detachments });
      return save({ ...army, units: applyAttach(army.units, sq.instId, ch.instId) }, ctx, `attached ${ch.name} to ${sq.name}`);
    },
  },
  {
    name: "detach_character",
    title: "Detach a leader or support",
    description: "Takes a character off whatever squad it's attached to.",
    inputSchema: obj({ armyId: ARMY_ID, characterInstId: S("The leader or support unit's instId.") }, ["armyId", "characterInstId"]),
    effect: "modifies",
    async run({ armyId, characterInstId }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const ch = requireUnit(army, characterInstId);
      const units = army.units.map((x) => ({
        ...x,
        leaderInstId: x.leaderInstId === characterInstId ? null : x.leaderInstId,
        supportInstId: x.supportInstId === characterInstId ? null : x.supportInstId,
      }));
      return save({ ...army, units }, ctx, `detached ${ch.name}`);
    },
  },
  {
    name: "set_enhancement",
    title: "Set an enhancement",
    description: "Gives a unit an enhancement from the army's detachments (taking it off any other unit), or clears the unit's enhancement when enhancementId is empty. Characters take normal enhancements; non-Characters take Upgrade ones; Epic Heroes take none.",
    inputSchema: obj({ armyId: ARMY_ID, instId: INST_ID, enhancementId: S("From list_detachments. Empty to clear.") }, ["armyId", "instId"]),
    effect: "modifies",
    async run({ armyId, instId, enhancementId }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      const u = requireUnit(army, instId);
      if (!enhancementId) {
        const units = army.units.map((x) => (x.instId === instId ? { ...x, enhancementId: null, enhancementPoints: 0 } : x));
        return save({ ...army, units }, ctx, `cleared ${u.name}'s enhancement`);
      }
      const combined = combineDetachments(armyDetachmentIds(army).map((id) => ctx.detachments.find((d) => d.id === id)).filter(Boolean));
      const e = combined?.enhancements?.find((x) => x.id === enhancementId);
      if (!e) fail(`"${enhancementId}" isn't an enhancement of this army's detachments. Call get_army and list_detachments.`);
      if (!isEnhancementEligible(u, e)) fail(`${u.name} can't take ${e.name}: ${enhancementIneligibleReason(u, e)}.`);
      const units = assignEnhancement(army.units, e.id, instId).map((x) => (x.instId === instId ? { ...x, enhancementId: e.id, enhancementPoints: e.points ?? 0 } : x));
      const next = { ...army, units };
      const before = enhancementCapStatus(army, combined.enhancements);
      const after = enhancementCapStatus(next, combined.enhancements);
      if (after.used > after.cap && after.used > before.used) fail(`This army already has ${before.used} of ${after.cap} enhancements.`);
      return save(next, ctx, `gave ${u.name} ${e.name}`);
    },
  },
  {
    name: "set_warlord",
    title: "Set the warlord",
    description: "Makes a Character unit the army's Warlord, or clears the Warlord when instId is empty.",
    inputSchema: obj({ armyId: ARMY_ID, instId: S("A Character unit's instId. Empty to clear.") }, ["armyId"]),
    effect: "modifies",
    async run({ armyId, instId }, ctx) {
      const army = await requireEditableArmy(armyId, ctx);
      if (!instId) return save({ ...army, warlordInstId: undefined }, ctx, "cleared the warlord");
      const u = requireUnit(army, instId);
      if (!isWarlordEligible(u)) fail(`${u.name} isn't a Character, so it can't be the Warlord.`);
      return save({ ...army, warlordInstId: instId }, ctx, `made ${u.name} the warlord`);
    },
  },
];

const TOOL_BY_NAME = new Map(AGENT_TOOLS.map((t) => [t.name, t]));

// Minimal check of an input against a tool's schema: required fields,
// no unknown fields, and basic types. Tools validate meaning themselves.
function checkInput(tool, input) {
  if (input == null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) fail("Input must be an object.");
  const { properties = {}, required = [] } = tool.inputSchema;
  for (const k of Object.keys(input)) if (!(k in properties)) fail(`Unknown field "${k}" for ${tool.name}.`);
  for (const k of required) if (input[k] === undefined || input[k] === null) fail(`${tool.name} needs "${k}".`);
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === null) continue;
    const t = properties[k].type;
    const ok = t === "integer" ? Number.isInteger(v) : t === "array" ? Array.isArray(v) : typeof v === t;
    if (!ok) fail(`"${k}" must be ${t === "integer" ? "a whole number" : `a ${t}`}.`);
    if (properties[k].enum && !properties[k].enum.includes(v)) fail(`"${k}" must be one of: ${properties[k].enum.join(", ")}.`);
  }
  return input;
}

// Runs one tool. `getData` returns the app's loaded { catalog, detachments,
// stratagems }. Returns the tool's JSON-safe result or throws
// AgentToolError with a message written for the agent.
export async function callAgentTool(name, input, getData) {
  const tool = TOOL_BY_NAME.get(name);
  if (!tool) fail(`Unknown tool "${name}".`, "not_found");
  const access = await loadAgentAccess();
  if (!access.enabled) fail("AI agent access is turned off in this app. The owner can turn it on in Settings → AI agents.", "permission_denied");
  const data = (getData && getData()) || {};
  const ctx = {
    access,
    catalog: data.catalog || [],
    detachments: data.detachments || [],
    stratagems: data.stratagems || null,
    changes: [],
  };
  const result = await tool.run(checkInput(tool, input), ctx);
  for (const c of ctx.changes) emitChange(c);
  return JSON.parse(JSON.stringify(result ?? null));
}
