// Turns the structured `awards` on a Chapter Approved 2026-2027 mission
// card (public/data/dispositions.json, see lib/dispositions.js) into short
// human-readable scoring lines for the Rules > Missions reference. The
// card's own `text` explains the mission in prose but often leaves the VP
// numbers out ("score the smaller payout..."), so these lines fill that in.
// Phrasing is deliberately compact; anything not specifically handled falls
// back to the data's own slug with dashes turned into spaces.

const words = (s) => String(s).replace(/-/g, " ").replace(/\bnon home\b/g, "non-home")
  .replace(/with wounds (\d+) or more/, "with $1+ Wounds").replace(/of (\d+) or more starting strength/, "with a starting strength of $1+")
  .replace(/opponent deployment zone/, "your opponent's deployment zone");
const title = (s) => words(s).replace(/\b\w/g, (c) => c.toUpperCase());
const article = (noun) => (/^[aeiou]/i.test(noun) ? "an" : "a");

// The award's `per` field is a slug naming what earns the VP ("controlled-
// non-home-objective"). Turn it into natural prose that reads correctly right
// after "…VP per …": drop the "controlled"/"completed" lead-ins, fix the
// hyphenated adjectives and wound/strength shorthand. Anything unrecognised
// falls back to the dash-to-space text.
const PER_PHRASES = {
  "controlled-non-home-objective": "non-home objective you control",
  "controlled-objective-in-enemy-territory": "objective in your opponent's territory that you control",
  "controlled-objective": "objective you control",
  "objective-newly-controlled-this-turn": "objective you newly controlled this turn",
  "terrain-area-trapped-this-turn-that-is-an-objective": "terrain area you trapped this turn that is an objective",
  "terrain-area-trapped-this-turn": "terrain area you trapped this turn",
  "enemy-unit-destroyed-this-turn": "enemy unit you destroyed this turn",
  "decoyed-objective-in-enemy-territory": "objective in your opponent's territory that you decoyed",
  "decoyed-objective": "objective you decoyed",
  "operation-marker-within-range-of-a-controlled-central-objective": "operation marker within range of a controlled central objective",
  "friendly-unit-that-committed-sabotage-this-turn": "friendly unit that committed sabotage this turn",
  "sabotaging-unit-within-range-of-an-objective-in-enemy-territory": "sabotaging unit within range of an objective in your opponent's territory",
  "objective-guarded-by-your-army": "objective guarded by your army",
  "enemy-character-model-destroyed-this-turn": "enemy character model you destroyed this turn",
  "enemy-character-model-with-wounds-4-or-more-destroyed-this-turn": "enemy character model with 4+ Wounds you destroyed this turn",
  "enemy-model-with-wounds-10-or-more-destroyed-this-turn": "enemy model with 10+ Wounds you destroyed this turn",
  "enemy-unit-destroyed-that-started-the-turn-within-range-of-an-objective": "enemy unit you destroyed that started the turn within range of an objective",
  "friendly-unit-wholly-within-opponent-deployment-zone": "friendly unit wholly within your opponent's deployment zone",
  "enemy-unit-of-13-or-more-starting-strength-destroyed-this-turn": "enemy unit with a starting strength of 13+ you destroyed this turn",
  "extract-intelligence-action-completed-this-turn": "Extract Intelligence action completed this turn",
  "beacon-unit-on-battlefield-not-in-own-deployment-zone": "beacon unit on the battlefield outside your deployment zone",
  "beacon-unit-on-battlefield-not-in-own-territory": "beacon unit on the battlefield outside your territory",
};
function perPhrase(per) {
  if (!per) return "";
  return PER_PHRASES[per] || PER_PHRASES[String(per).replace(/-/g, " ")] || words(per);
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function timing(trigger = {}) {
  const { timing: t, phase, player_turn: who } = trigger;
  if (t === "end-of-battle") return "End of battle";
  if (t === "end-of-phase") return `End of ${who === "opponent-turn" ? "opponent's" : "your"} ${cap(phase || "")} phase`;
  if (who === "opponent-turn") return "End of opponent's turn";
  if (who === "either") return "End of each turn";
  return "End of your turn";
}

function rounds(br) {
  if (!br) return null;
  const { min, max } = br;
  if (min != null && max != null) return min === max ? `round ${min}` : `rounds ${min}–${max}`;
  if (min != null) return `from round ${min}`;
  if (max != null) return max === 1 ? "round 1" : `rounds 1–${max}`;
  return null;
}

// The `when` parameter shapes the data actually uses (40kdc-data core
// files): objective references are `{objective: {role|home_of|name}}`,
// counts are `{count: {min, max}}`, comparisons are `{compare: {...}}`.
function objectiveName(p) {
  const o = p.objective || {};
  if (o.name === "tempting-target") return "the Tempting Target objective";
  if (o.home_of === "friendly") return "your home objective";
  if (o.home_of === "enemy") return "your opponent's home objective";
  return null;
}

function count(p, noun) {
  const { min, max } = p.count || {};
  const plural = (n) => (n === 1 ? noun : `${noun}s`);
  if (min != null && max != null) return min === max ? `exactly ${min} ${plural(min)}` : `${min}–${max} ${noun}s`;
  if (min != null) return min === 1 ? `${article(noun)} ${noun}` : `${min}+ ${noun}s`;
  if (max === 0) return `no ${noun}s`;
  return `${noun}s`;
}

function condition(when) {
  if (!when) return null;
  if (when.operands) {
    return when.operands.map(condition).join(when.operator === "or" ? " or " : " and ");
  }
  const p = when.parameters || {};
  switch (when.type) {
    case "controls": {
      if (p.compare) return "control more objectives than your opponent";
      const named = objectiveName(p);
      if (named) return `control ${named}`;
      let noun = "objective";
      if (p.objective?.role === "non-home") noun = "non-home objective";
      else if (p.objective?.role) noun = `${p.objective.role} objective`;
      const where = p.objective?.territory === "no-mans-land" ? " in No Man's Land" : "";
      return `control ${count(p, noun)}${where}`;
    }
    case "happened": {
      const f = p.filter;
      if (f?.kind === "action") return `completed the ${title(f.id)} action this turn`;
      if (p.event === "objective-gained") return "took control of a new objective";
      if (p.object?.designated) return `destroyed the designated enemy unit (${p.object.designated})`;
      return "destroyed an enemy unit";
    }
    case "happened-compare":
      return "destroyed more enemy units this turn than you lost last turn";
    case "designated": {
      const what = p.subject?.objective ? "objective" : "enemy unit";
      return `${count(p, what)} ${p.tag}`;
    }
    case "in-region": {
      const s = p.subject || {};
      const who = s.owner === "friendly" ? (s.designated ? "your beacon unit" : "a friendly unit") : "an enemy unit";
      const where = p.region?.territory === "your-deployment-zone" ? "your deployment zone" : "your territory";
      return `${who} ${s.wholly ? "is wholly outside" : "is not within"} ${where}`;
    }
    case "engagement-fronts":
      return `units in ${p.count?.min ?? 1}+ table quarters`;
    case "operation-markers": {
      const whose = p.side === "opponent" ? "the opponent's" : "your";
      if (p.count?.max === 0) return `${whose} side has no operation markers`.replace("your side has", "you have").replace("the opponent's side has", "your opponent has");
      const where = p.within?.of?.objective?.home_of === "enemy" ? " within range of your opponent's home objective" : "";
      const held = p.friendly_unit_in_same_terrain_area ? " held by your units with no enemy nearby" : "";
      const { min, max } = p.count || {};
      const n = min != null && min === max ? `exactly ${min}` : min > 1 ? `${min}+` : "one";
      return `${n} of ${whose} operation markers${where}${held}`;
    }
    case "destroyed-in-tagged-terrain":
      return `destroyed an enemy unit in ${p.tag ? `a ${p.tag}` : "a marked"} terrain area`;
    case "destroyed-while-on-objective": {
      const role = p.objective_role ? ` (${p.objective_role})` : "";
      return p.destroyer_on_objective
        ? `destroyed an enemy unit while on an objective${role}`
        : `destroyed an enemy unit that started the turn on an objective${role}`;
    }
    default:
      return words(when.type);
  }
}

// One award → { when, vp, condition, mode } for display. The three parts of a
// scoring line stay separate: `when` is the trigger (timing plus any
// battle-round limits), `vp` is the amount ("3 VP" or "+2 VP per non-home
// objective you control (max 5)"), and `condition` is what has to happen. The
// UI splits `vp` on " per " to show the amount on its own, so both halves must
// read naturally on their own.
export function describeAward(a) {
  const when = [timing(a.trigger), rounds(a.trigger?.battle_round)].filter(Boolean).join(", ");
  let vp;
  if (a.vp_per != null) vp = `${a.cumulative ? "+" : ""}${a.vp_per} VP per ${perPhrase(a.per)}`;
  else vp = `${a.cumulative ? "+" : ""}${a.vp ?? 0} VP`;
  if (a.vp_max != null) vp += ` (max ${a.vp_max})`;
  return { when, vp, condition: condition(a.when), mode: a.mode || null };
}

export function describeAwards(card) {
  return (Array.isArray(card?.awards) ? card.awards : []).map(describeAward);
}

// Header for an award block, styled after the official mission cards'
// round-condition bar ("ANY BATTLE ROUND", "SECOND BATTLE ROUND ONWARDS").
// Fixed/Tactical awards get their play mode as the header instead, since
// those payouts don't vary by round. Returns null when there's nothing to
// put in a bar (no battle-round limit and no play mode).
export function awardHeader(a) {
  if (a.mode === "fixed") return "Fixed";
  if (a.mode === "tactical") return "Tactical";
  const br = a.trigger?.battle_round;
  if (!br) return null;
  const { min, max } = br;
  if (min != null && max != null) {
    if (min === 1 && max === 1) return "First Battle Round Only";
    if (min === max) return `Battle Round ${min} Only`;
    return `Battle Rounds ${min}–${max}`;
  }
  if (min != null) return min <= 2 ? "Second Battle Round Onwards" : `Battle Round ${min} Onwards`;
  if (max != null) return max === 1 ? "First Battle Round Only" : `Battle Rounds 1–${max}`;
  return null;
}

// Splits a scoring line's text into segments, wrapping keywords (objectives,
// home objective, territory, deployment zone, No Man's Land) in `kw` so the
// UI can highlight them like the card's red keywords. The `vp` string is
// split on " per " first — the amount must stay readable on its own.
const KEYWORD_RE = /\b(objectives?|home objectives?|territory|deployment zones?|No Man's Land)\b/gi;

export function keywordSegments(text, kw = "kw") {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(KEYWORD_RE)) {
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    out.push({ t: kw, v: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
  return out;
}

export function vpSegments(vp, kw = "kw") {
  const [amount, per] = String(vp).split(" per ");
  return per ? [{ t: "text", v: amount }, { t: "text", v: " per " }, ...keywordSegments(per, kw)] : keywordSegments(amount, kw);
}
