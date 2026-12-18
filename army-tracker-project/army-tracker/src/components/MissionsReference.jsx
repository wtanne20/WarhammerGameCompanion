import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { fetchDispositions, matchupFor, missionFor, primaryCardFor } from "../lib/dispositions.js";
import { describeAward, awardHeader, keywordSegments, vpSegments } from "../lib/missionText.js";

// Rules > Missions: a browsable reference for the Chapter Approved
// 2026-2027 mission deck (lib/dispositions.js). Each player picks one of
// five Force Dispositions (Take and Hold, Purge the Foe, Priority Assets...);
// the pairing of yours against your opponent's decides your primary
// mission. Shows a quick "you vs them" lookup, every disposition with its
// five resulting missions, and the 18-card secondary deck.

const MODE_LABEL = { fixed: "Fixed", tactical: "Tactical" };

function Seg({ seg }) {
  return seg.t === "kw"
    ? <span className="font-semibold" style={{ color: "#c0392b" }}>{seg.v}</span>
    : <span>{seg.v}</span>;
}

// One award as a block styled after the official mission cards: an uppercase
// round-condition header bar, a WHEN line, the description with keywords
// highlighted, and the VP amount on the right (with a CUMULATIVE tag where
// the payout stacks). Fixed/Tactical awards get their play mode in the bar.
function AwardBlock({ award }) {
  const l = describeAward(award);
  const header = awardHeader(award);
  const per = l.vp.includes(" per ");
  return (
    <div>
      {header && (
        <div className="fs10 uppercase tracking-widest px-2 py-1" style={{ background: "var(--wh-surface-alt)", color: "var(--wh-accent-gold)" }}>{header}</div>
      )}
      <div className="flex gap-3 items-start px-2 py-2" style={header ? { background: "var(--wh-bg)" } : null}>
        <div className="min-w-0 flex-1 space-y-0.5">
          {l.mode && (
            <span className="fs10 uppercase tracking-widest mr-1.5 inline-block" style={{ color: "var(--wh-muted)" }}>
              {MODE_LABEL[l.mode] || l.mode}
            </span>
          )}
          <div className="fs11" style={{ color: "var(--wh-dim)" }}>When: {l.when}</div>
          {per ? (
            <>
              <div className="text-sm leading-snug" style={{ color: "var(--wh-text-body)" }}>
                {l.condition ? `${cap(l.condition)} — ` : ""}VP per{" "}
                {keywordSegments(stripPer(l.vp)).map((seg, i) => <Seg key={i} seg={seg} />)}
              </div>
              <div className="fs11" style={{ color: "var(--wh-muted)" }}>Scored for each one you have.</div>
            </>
          ) : (
            <div className="text-sm leading-snug" style={{ color: "var(--wh-text-body)" }}>
              {l.condition ? cap(l.condition) : award.text || "Score this at the timing above."}
            </div>
          )}
        </div>
        <div className="shrink-0 text-right">
          <span className="font-display tnum text-base leading-none" style={{ color: "var(--wh-accent-gold)" }}>
            {vpSegments(l.vp).map((seg, i) => <Seg key={i} seg={seg} />)}
          </span>
          {award.cumulative && (
            <div className="fs9 uppercase tracking-widest mt-1" style={{ color: "var(--wh-muted)" }}>CUMULATIVE</div>
          )}
        </div>
      </div>
    </div>
  );
}

const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const stripPer = (vp) => vp.split(" per ")[1] || vp;

function ScoringLines({ card }) {
  const awards = Array.isArray(card?.awards) ? card.awards : [];
  if (!awards.length) return null;
  return (
    <div>
      <div className="fs10 uppercase tracking-widest mb-1" style={{ color: "var(--wh-dim)" }}>Scoring</div>
      <div className="space-y-1.5">
        {awards.map((a, i) => <AwardBlock key={i} award={a} />)}
      </div>
    </div>
  );
}

function CardBody({ card }) {
  return (
    <>
      <p className="text-sm leading-relaxed" style={{ color: "var(--wh-text)" }}>{card.text}</p>
      <ScoringLines card={card} />
    </>
  );
}

function Row({ title, subtitle, children, defaultOpen = false, level = 0 }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ background: level ? "var(--wh-bg)" : "var(--wh-surface)" }}>
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-3 px-4 py-3 text-left active:opacity-80">
        <div className="flex-1 min-w-0">
          <div className={`font-display uppercase tracking-wide leading-tight ${level ? "text-sm" : "text-base"}`} style={{ color: "var(--wh-text)" }}>{title}</div>
          {subtitle && <div className="fs11 mt-0.5" style={{ color: "var(--wh-muted)" }}>{subtitle}</div>}
        </div>
        <span style={{ color: "var(--wh-muted)" }}>{open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}</span>
      </button>
      {open && <div className="px-4 pb-4 space-y-3">{children}</div>}
    </div>
  );
}

function Select({ label, value, onChange, options }) {
  return (
    <label className="block flex-1 min-w-0">
      <span className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-dim)" }}>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full outline-none py-2.5 px-3 text-sm" style={{ background: "var(--wh-bg)", color: "var(--wh-text)" }}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  );
}

function MatchupFinder({ data }) {
  const ds = data.dispositions;
  const [mine, setMine] = useState(ds[0]?.id);
  const [theirs, setTheirs] = useState(ds[0]?.id);
  const m = matchupFor(data, mine, theirs);
  const mission = m && missionFor(data, m.mission_id);
  const card = m && primaryCardFor(data, m.mission_id);
  return (
    <div className="px-4 py-4 space-y-3" style={{ background: "var(--wh-surface)", borderLeft: "3px solid var(--wh-accent)" }}>
      <div className="font-display uppercase tracking-wide text-base">Find your mission</div>
      <div className="flex gap-2">
        <Select label="You" value={mine} onChange={setMine} options={ds} />
        <Select label="Opponent" value={theirs} onChange={setTheirs} options={ds} />
      </div>
      {card ? (
        <div className="space-y-3 pt-1">
          <div>
            <div className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-dim)" }}>Your primary mission</div>
            <div className="font-display uppercase tracking-wide text-xl leading-tight" style={{ color: "var(--wh-accent-gold)" }}>{card.name}</div>
            {mission?.vp_per_game_cap && (
              <div className="fs11" style={{ color: "var(--wh-muted)" }}>Up to {mission.vp_per_round_cap} VP per round, {mission.vp_per_game_cap} VP per game</div>
            )}
          </div>
          <CardBody card={card} />
        </div>
      ) : (
        <p className="fs12" style={{ color: "var(--wh-dim)" }}>No mission listed for this pairing.</p>
      )}
    </div>
  );
}

function DispositionList({ data }) {
  const byId = Object.fromEntries(data.dispositions.map((d) => [d.id, d]));
  return (
    <div className="space-y-1">
      {data.dispositions.map((d) => {
        const matchups = data.matchups.filter((m) => m.disposition === d.id);
        return (
          <Row key={d.id} title={d.name} subtitle={d.text}>
            <div className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-dim)" }}>Your mission against each opponent</div>
            <div className="space-y-px">
              {matchups.map((m) => {
                const card = primaryCardFor(data, m.mission_id);
                if (!card) return null;
                return (
                  <Row key={m.id} level={1} title={card.name} subtitle={`vs ${byId[m.opponent_disposition]?.name || m.opponent_disposition}`}>
                    <CardBody card={card} />
                  </Row>
                );
              })}
            </div>
          </Row>
        );
      })}
    </div>
  );
}

function SecondaryList({ data }) {
  const cards = data.cards.filter((c) => c.card_type === "secondary").sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="space-y-1">
      {cards.map((c) => (
        <Row key={c.id} title={c.name}>
          <CardBody card={c} />
        </Row>
      ))}
    </div>
  );
}

const SUBTABS = [
  { id: "primary", label: "Dispositions" },
  { id: "secondary", label: "Secondaries" },
];

export default function MissionsReference() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [sub, setSub] = useState("primary");

  useEffect(() => {
    let live = true;
    fetchDispositions().then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, []);

  if (error) return <p className="fs12" style={{ color: "var(--wh-dim)" }}>{error}</p>;
  if (!data) return <p className="fs12" style={{ color: "var(--wh-dim)" }}>Loading missions…</p>;

  return (
    <div className="space-y-3">
      <p className="fs12" style={{ color: "var(--wh-muted)" }}>
        Chapter Approved 2026-27. Each player picks one of five Force Dispositions, and your pick against your opponent's decides your primary mission. Secondary cards are drawn from a shared deck.
      </p>
      <div className="grid grid-cols-2 gap-1">
        {SUBTABS.map((t) => (
          <button key={t.id} onClick={() => setSub(t.id)} className="fs11 uppercase tracking-widest py-2 active:opacity-70"
            style={{ background: "transparent", color: sub === t.id ? "var(--wh-accent-gold)" : "var(--wh-muted)", borderBottom: `2px solid ${sub === t.id ? "var(--wh-accent-gold)" : "var(--wh-border)"}` }}>
            {t.label}
          </button>
        ))}
      </div>
      {sub === "primary" && (
        <>
          <MatchupFinder data={data} />
          <DispositionList data={data} />
        </>
      )}
      {sub === "secondary" && <SecondaryList data={data} />}
    </div>
  );
}
