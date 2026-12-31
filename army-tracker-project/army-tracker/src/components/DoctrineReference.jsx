import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { AbilityText, SourceLink } from "./shared.jsx";
import { WAHAPEDIA_BASE } from "../lib/sources.js";

// Rules > Doctrines: a quick reference for the faction doctrine abilities in
// 11th edition. The big one is the Adeptus Astartes Combat Doctrines (three
// options chosen each Command phase) shared by 180+ Space Marines units;
// below it are the single-doctrine kill-team abilities from the same source
// data (verified identical text across every unit that carries them).

function Row({ title, subtitle, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ background: "var(--wh-surface)" }}>
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-3 px-4 py-3 text-left active:opacity-80">
        <div className="flex-1 min-w-0">
          <div className="font-display uppercase tracking-wide text-base leading-tight" style={{ color: "var(--wh-text)" }}>{title}</div>
          {subtitle && <div className="fs11 mt-0.5" style={{ color: "var(--wh-muted)" }}>{subtitle}</div>}
        </div>
        <span style={{ color: "var(--wh-muted)" }}>{open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}</span>
      </button>
      {open && <div className="px-4 pb-4 space-y-3">{children}</div>}
    </div>
  );
}

function DoctrineBody({ text, source }) {
  return (
    <div className="text-sm leading-relaxed">
      <AbilityText text={text} />
      <div className="mt-2 flex justify-end"><SourceLink href={source} label="Wahapedia" /></div>
    </div>
  );
}

const COMBAT_DOCTRINES = `At the start of your Command phase, you can select one combat doctrine listed below. If you do, that combat doctrine is active for friendly ADEPTUS ASTARTES units with this ability until the start of your next Command phase.

ASSAULT DOCTRINE
When this unit is selected to make an advance move, that advance move does not prevent this unit from being eligible to declare a charge.

DEVASTATOR DOCTRINE
This unit’s ranged attacks have [ASSAULT].

TACTICAL DOCTRINE
When this unit is selected to make a fall-back move, that fall-back move does not prevent this unit from being eligible to shoot and eligible to declare a charge.
Unless otherwise stated:

• You can only select each combat doctrine once per battle.
• Only one combat doctrine can be active for each unit. If a rule makes a combat doctrine active for a unit, any combat doctrine previously active for that unit is no longer active for that unit.`;

const KILL_TEAM_DOCTRINES = [
  {
    title: "Fortis Doctrines",
    source: `${WAHAPEDIA_BASE}/factions/space-marines/Fortis-Kill-Team`,
    subtitle: "Fortis Kill Team",
    text: `This unit’s attacks that target a unit:
• Below starting strength, have +1 to hit rolls.
• Or: at or below half-strength have +1 to hit rolls and wound rolls.`,
  },
  {
    title: "Indomitor Doctrines",
    source: `${WAHAPEDIA_BASE}/factions/space-marines/Indomitor-Kill-Team`,
    subtitle: "Indomitor Kill Team",
    text: `• This unit’s ranged attacks that target the closest eligible enemy unit, have +1 S.
• If this unit made a charge move this turn, this unit’s melee attacks have +1 S.`,
  },
  {
    title: "Spectrus Doctrines",
    source: `${WAHAPEDIA_BASE}/factions/space-marines/Spectrus-Kill-Team`,
    subtitle: "Spectrus Kill Team",
    text: `At the end of your opponent’s Fight phase, if this unit is unengaged, you can place this unit in strategic reserves.`,
  },
  {
    title: "Talonstrike Doctrines",
    source: `${WAHAPEDIA_BASE}/factions/space-marines/Talonstrike-Kill-Team`,
    subtitle: "Talonstrike Kill Team",
    text: `In a turn this unit was set up on the battlefield:
• This unit’s attacks have +1 AP.
• This unit’s melee attacks have [LANCE].`,
  },
  {
    title: "Proteus Doctrines",
    source: `${WAHAPEDIA_BASE}/factions/imperial-agents/Proteus-Kill-Team`,
    subtitle: "Proteus Kill Team (Agents of the Imperium)",
    text: `Each time a model in this unit makes an attack that targets a unit that is not Below Half-strength, add 1 to the Hit roll.`,
  },
];

export default function DoctrineReference() {
  return (
    <div className="space-y-1">
      <p className="fs12" style={{ color: "var(--wh-muted)" }}>
        Faction doctrine abilities, condensed. Gold words can be tapped for details.
      </p>

      <Row title="Combat Doctrines" subtitle="Adeptus Astartes — pick one each Command phase" defaultOpen>
        <DoctrineBody text={COMBAT_DOCTRINES} source={`${WAHAPEDIA_BASE}/factions/space-marines#Combat-Doctrines`} />
      </Row>

      {KILL_TEAM_DOCTRINES.map((d) => (
        <Row key={d.title} title={d.title} subtitle={d.subtitle}>
          <DoctrineBody text={d.text} source={d.source} />
        </Row>
      ))}
    </div>
  );
}
