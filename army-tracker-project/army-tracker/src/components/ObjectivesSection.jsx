import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { fetchDispositions, matchupFor, missionFor, primaryCardFor } from "../lib/dispositions.js";
import { ScoringLines, Select } from "./MissionsReference.jsx";

// The collapsable "Objectives" panel at the bottom of every army roster.
// Top half: You and your opponent each pick a Force Disposition; the pairing
// resolves (lib/dispositions.js's matchupFor) to exactly one primary
// mission, shown in the same Wahapedia-card style as Rules > Missions —
// just that one mission, not the whole deck. Bottom half: Secondary
// Missions — an Attacker/Defender role toggle plus a "Draw card" button
// that pulls a random card from the Chapter Approved 2026-27 secondary
// pool (data.cards filtered to card_type 'secondary'). Each drawn card
// renders as a collapsable card in the same style as the primary mission
// block: gold display name, a FIXED tag where the card has fixed-mode
// scoring awards, its flavor text and scoring blocks. A Fixed/Tactical
// filter beside the role select narrows the draw pool; already-drawn cards
// and removed cards stay out of the pool until the game reset runs (which
// clears both lists).
// Everything persists on the army object through onUpdate (mine_disposition
// / opponent_disposition / secondary_role / secondary_type / secondary_draws
// / secondary_excluded), like other army fields, so it survives reloads.

const ROLE_OPTIONS = [
  { id: "attacker", name: "Attacker" },
  { id: "defender", name: "Defender" },
];

const TYPE_OPTIONS = [
  { id: "fixed", name: "Fixed" },
  { id: "tactical", name: "Tactical" },
];

// The secondary pool: dispositions.json stores them in data.cards with
// card_type 'secondary' (there is no separate secondaries array). Computed
// from the component's `data` state, not at module scope.
function secondaryPoolFor(data) {
  return (data?.cards || []).filter((c) => c.card_type === "secondary");
}

// A card counts as fixed when it carries an explicit fixed flag or any
// fixed-mode scoring award; everything else is treated as tactical.
function isFixedCard(card) {
  return !!(card.fixed || (Array.isArray(card.awards) && card.awards.some((a) => a.mode === "fixed")));
}

// One drawn secondary card: collapsable header (gold name + FIXED tag) with
// the flavor text and scoring blocks in the body, plus a small X to remove
// it from the army's draw list.
function SecondaryCard({ entry, card, onRemove }) {
  const [open, setOpen] = useState(false);
  const isFixed = isFixedCard(card);
  return (
    <div style={{ background: "var(--wh-bg)", border: "1px solid var(--wh-border)" }}>
      <div className="flex items-center">
        <button onClick={() => setOpen((v) => !v)} className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2.5 text-left active:opacity-80">
          <span className="font-display uppercase tracking-wide text-base leading-tight" style={{ color: "var(--wh-accent-gold)" }}>{card.name}</span>
          {isFixed && (
            <span className="fs9 uppercase tracking-widest px-1.5 py-0.5 shrink-0" style={{ background: "var(--wh-surface-alt)", color: "var(--wh-muted)" }}>Fixed</span>
          )}
        </button>
        <button onClick={() => onRemove(entry.id)} aria-label={`Remove ${card.name}`} className="px-3 py-2.5 shrink-0 active:opacity-70">
          <X size={16} style={{ color: "var(--wh-muted)" }} />
        </button>
      </div>
      {open && (
        <div className="px-3 pb-3 space-y-3">
          {card.flavor && (
            <p className="text-sm italic leading-relaxed" style={{ color: "var(--wh-muted)" }}>{card.flavor}</p>
          )}
          <ScoringLines card={card} />
        </div>
      )}
    </div>
  );
}

export default function ObjectivesSection({ army, onUpdate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let live = true;
    fetchDispositions().then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, []);

  // Fall back to the first disposition when nothing is chosen yet.
  const mine = army.mine_disposition || data?.dispositions[0]?.id || null;
  const theirs = army.opponent_disposition || data?.dispositions[0]?.id || null;
  const role = army.secondary_role || "attacker";
  const secondaryType = army.secondary_type || "fixed";
  const draws = Array.isArray(army.secondary_draws) ? army.secondary_draws : [];
  const excluded = Array.isArray(army.secondary_excluded) ? army.secondary_excluded : [];

  if (error) return null;

  const setMine = (id) => onUpdate({ mine_disposition: id });
  const setTheirs = (id) => onUpdate({ opponent_disposition: id });
  const setRole = (id) => onUpdate({ secondary_role: id });
  const setType = (id) => onUpdate({ secondary_type: id });

  const secondaryPool = secondaryPoolFor(data);

  // Cards eligible to be drawn: matching the chosen Fixed/Tactical filter,
  // not already drawn and not removed earlier this game (removed cards stay
  // excluded until a game reset clears secondary_excluded).
  const drawablePool = secondaryPool.filter(
    (c) => !draws.some((d) => d.id === c.id) && !excluded.includes(c.id) && isFixedCard(c) === (secondaryType === "fixed")
  );

  const drawCard = () => {
    if (!drawablePool.length) return;
    const card = drawablePool[Math.floor(Math.random() * drawablePool.length)];
    onUpdate({ secondary_draws: [...draws, { id: card.id, role }] });
  };

  // Removing a card excludes it from future draws until the game resets.
  const removeDraw = (id) => onUpdate({
    secondary_draws: draws.filter((d) => d.id !== id),
    secondary_excluded: excluded.includes(id) ? excluded : [...excluded, id],
  });

  let missionBlock = null;
  if (data) {
    const m = matchupFor(data, mine, theirs);
    const mission = m && missionFor(data, m.mission_id);
    const card = m && primaryCardFor(data, m.mission_id);
    if (card) {
      missionBlock = (
        <div className="space-y-3 pt-1">
          <div>
            <div className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-dim)" }}>Your primary mission</div>
            <div className="font-display uppercase tracking-wide text-xl leading-tight" style={{ color: "var(--wh-accent-gold)" }}>{card.name}</div>
            {mission?.vp_per_game_cap && (
              <div className="fs11" style={{ color: "var(--wh-muted)" }}>Up to {mission.vp_per_round_cap} VP per round, {mission.vp_per_game_cap} VP per game</div>
            )}
          </div>
          <ScoringLines card={card} />
        </div>
      );
    } else {
      missionBlock = <p className="fs12 pt-1" style={{ color: "var(--wh-dim)" }}>No mission listed for this pairing.</p>;
    }
  }

  const byId = Object.fromEntries(secondaryPool.map((c) => [c.id, c]));
  const drawnCards = draws.map((d) => ({ entry: d, card: byId[d.id] })).filter((x) => x.card);

  return (
    <div style={{ background: "var(--wh-surface)" }}>
      <button onClick={() => setExpanded((v) => !v)} className="w-full flex items-center justify-between px-4 py-3 active:opacity-80">
        <span className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Objectives</span>
        {expanded ? <ChevronDown size={18} style={{ color: "var(--wh-muted)" }} /> : <ChevronRight size={18} style={{ color: "var(--wh-muted)" }} />}
      </button>

      {expanded && (
        <div className="px-4 pb-4 space-y-3">
          {!data ? (
            <p className="fs12" style={{ color: "var(--wh-dim)" }}>Loading missions…</p>
          ) : (
            <>
              <div className="flex gap-2">
                <Select label="You" value={mine} onChange={setMine} options={data.dispositions} />
                <Select label="Opponent" value={theirs} onChange={setTheirs} options={data.dispositions} />
              </div>
              {missionBlock}

              <div className="space-y-3 pt-2" style={{ borderTop: "1px solid var(--wh-border)" }}>
                <div className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-dim)" }}>Secondary Missions</div>
                <div className="flex gap-2">
                  <Select label="Role" value={role} onChange={setRole} options={ROLE_OPTIONS} />
                  <Select label="Type" value={secondaryType} onChange={setType} options={TYPE_OPTIONS} />
                </div>
                <button onClick={drawCard} disabled={drawablePool.length === 0} className="w-full fs11 uppercase tracking-widest py-2.5 active:opacity-70 disabled:opacity-40" style={{ background: "var(--wh-bg)", color: "var(--wh-accent-gold)", border: "1px solid var(--wh-border)" }}>
                  Draw card
                </button>
                {drawablePool.length === 0 && (
                  <p className="fs11" style={{ color: "var(--wh-muted)" }}>All cards drawn — reset the game to draw again.</p>
                )}
                {drawnCards.length > 0 && (
                  <div className="space-y-1.5">
                    {drawnCards.map(({ entry, card }) => (
                      <SecondaryCard key={entry.id} entry={entry} card={card} onRemove={removeDraw} />
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}