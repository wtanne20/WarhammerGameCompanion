import { useState } from "react";
import { Link2, Unlink, X, Plus, AlertTriangle, HelpCircle } from "lucide-react";
import { unitMatchesAbility, isCharacterUnit, isEpicHero, isEnhancementEligible, enhancementIneligibleReason, enhancementCapStatus, isWarlordEligible, warlordIneligibleReason, WARLORD_RULE } from "../lib/detachments.js";
import { attachmentRole } from "../lib/catalog.js";
import { showRule } from "../lib/rules.js";
import { SectionLabel, AbilityText, SourceLink } from "./shared.jsx";
import { unitSourceUrl } from "../lib/sources.js";

function Chip({ active, accent, onClick, children }) {
  return (
    <button onClick={onClick} className="text-left px-3 py-2"
      style={{ background: active ? accent : "var(--wh-surface-alt)", color: active ? "var(--wh-text)" : "var(--wh-text-body)" }}>
      {children}
    </button>
  );
}

// Everything here is either exact (leader attachment is official structured
// data — see Datasheets_leader.csv via canLead/canBeLedBy) or explicitly
// labeled as a heuristic suggestion to verify (detachment-rule matching via
// unitMatchesAbility — the user opted into automatic matching knowing it can
// be wrong or incomplete, so it must never be presented as certain).
export default function EffectsPanel({
  unit, armyUnits, detachment, accent, editing = true, army,
  onSetLeader, onSetEnhancement, onAddCustomEffect, onRemoveCustomEffect, onSetWarlord,
}) {
  const [note, setNote] = useState("");

  const isCharacter = unit.role === "Characters";
  // A squad can carry BOTH a leader and a support (e.g. led by Adrax Agatone
  // AND supported by a Bladeguard Ancient) — two separate slots.
  const leader = unit.leaderInstId ? armyUnits.find((u) => u.instId === unit.leaderInstId) : null;
  const support = unit.supportInstId ? armyUnits.find((u) => u.instId === unit.supportInstId) : null;
  const attachedAbilities = (att) => (att ? (att.abilities || []).filter((a) => a.type === "Datasheet") : []);

  // For a character: the squads it's attached to, tagged with the role it
  // plays in each (it could lead one squad and support another).
  const attachedSquads = isCharacter
    ? armyUnits
        .filter((u) => u.instId !== unit.instId && (u.leaderInstId === unit.instId || u.supportInstId === unit.instId))
        .map((u) => ({ squad: u, role: u.supportInstId === unit.instId ? "support" : "lead" }))
    : [];
  // Squads this character can attach to (as leader or support).
  const eligibleSquads = isCharacter
    ? armyUnits.filter((u) => u.instId !== unit.instId && (unit.canLead || []).includes(u.id))
    : [];
  // For a squad: the leaders / supports it can attach, split by role.
  const eligibleLeaders = !leader
    ? armyUnits.filter((u) => u.instId !== unit.instId && (unit.canBeLedBy || []).includes(u.id) && attachmentRole(u) === "lead")
    : [];
  const eligibleSupports = !support
    ? armyUnits.filter((u) => u.instId !== unit.instId && (unit.canBeLedBy || []).includes(u.id) && attachmentRole(u) === "support")
    : [];

  const matchedAbilities = detachment ? detachment.abilities.filter((a) => unitMatchesAbility(unit, a)) : [];
  const enhancementUsedElsewhere = (id) => armyUnits.some((u) => u.instId !== unit.instId && u.enhancementId === id);
  const selectedEnhancement = detachment?.enhancements?.find((e) => e.id === unit.enhancementId);

  // Enhancement eligibility (lib/detachments.js): Characters take any
  // non-Upgrade enhancement, other units take only the Upgrade-tagged ones,
  // Epic Heroes take none. Ineligible options are shown disabled with a note
  // rather than hidden, so it's clear why they can't be picked here.
  const canPickEnhancements = isCharacterUnit(unit) || (!isEpicHero(unit) && !!detachment?.enhancements?.some((e) => e.upgrade));
  // Army-wide cap (lib/detachments.js): the army's configured points decide
  // how many enhancements it may carry — 2 at Incursion (1000 pts), 4 at
  // Strike Force (2000 pts). Upgrade extras beyond the first copy per host
  // don't count. When the cap is full and this unit holds none, new picks
  // are blocked (the counter shows how close the army is to the limit).
  const capStatus = enhancementCapStatus(army, detachment?.enhancements);
  const capFullHere = capStatus.full && !unit.enhancementId;
  const enhancementNote = isEpicHero(unit)
    ? "Epic Heroes take no enhancements of their own."
    : isCharacterUnit(unit)
      ? "Characters take any enhancement except Upgrade-tagged ones — one per character."
      : "Only Upgrade-tagged enhancements can be added to a non-Character unit — one per unit.";
  const customEffects = unit.customEffects || [];

  // Warlord (11e §25): an optional pick — any Characters-role unit, Epic
  // Heroes included (§25.04 only requires the CHARACTER role). Shown on the
  // character's own sheet; ineligible cases get a disabled button with the
  // reason, matching the enhancement picker.
  const isWarlord = !!army && army.warlordInstId === unit.instId;
  const warlordEligible = isWarlordEligible(unit);
  const warlordReason = warlordIneligibleReason(unit);

  const addNote = () => {
    if (!note.trim()) return;
    onAddCustomEffect(unit.instId, note.trim());
    setNote("");
  };

  return (
    <section className="px-3 pt-5">
      <SectionLabel accent={accent}>Active Effects</SectionLabel>
      <div className="mt-2 space-y-2 pl-2" style={{ borderLeft: `3px solid ${accent}` }}>
        {/* A squad's attachments — a leader and/or a support, each removable. */}
        {leader && (
          <div className="px-3 py-2" style={{ background: "var(--wh-surface)" }}>
            <div className="flex items-center justify-between gap-2">
              <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Led by {leader.name}</span>
              <button onClick={() => onSetLeader(unit.instId, leader.instId)} className="p-1 active:opacity-60 shrink-0" style={{ color: "var(--wh-muted)" }} title="Detach"><Unlink size={14} /></button>
            </div>
            {attachedAbilities(leader).length === 0 ? (
              <p className="fs11 mt-1" style={{ color: "var(--wh-dim)" }}>Check {leader.name}'s own sheet for anything that applies while attached.</p>
            ) : attachedAbilities(leader).map((ab, i) => (
              <div key={i} className="mt-2">
                <span className="font-semibold" style={{ color: "var(--wh-accent-gold)" }}>{ab.name}.</span>{" "}
                <AbilityText text={ab.text} accent={accent} />{" "}
                <SourceLink href={unitSourceUrl(leader)} />
              </div>
            ))}
          </div>
        )}

        {support && (
          <div className="px-3 py-2" style={{ background: "var(--wh-surface)" }}>
            <div className="flex items-center justify-between gap-2">
              <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Supported by {support.name}</span>
              <button onClick={() => onSetLeader(unit.instId, support.instId)} className="p-1 active:opacity-60 shrink-0" style={{ color: "var(--wh-muted)" }} title="Detach"><Unlink size={14} /></button>
            </div>
            {attachedAbilities(support).length === 0 ? (
              <p className="fs11 mt-1" style={{ color: "var(--wh-dim)" }}>Check {support.name}'s own sheet for anything that applies while attached.</p>
            ) : attachedAbilities(support).map((ab, i) => (
              <div key={i} className="mt-2">
                <span className="font-semibold" style={{ color: "var(--wh-accent-gold)" }}>{ab.name}.</span>{" "}
                <AbilityText text={ab.text} accent={accent} />{" "}
                <SourceLink href={unitSourceUrl(support)} />
              </div>
            ))}
          </div>
        )}

        {/* A character's attachments — the squad(s) it leads and/or supports. */}
        {!editing && attachedSquads.length > 0 && (
          <div className="px-3 py-2 space-y-1" style={{ background: "var(--wh-surface)" }}>
            {attachedSquads.map(({ squad, role }) => (
              <span key={squad.instId} className="fs11 uppercase tracking-widest block" style={{ color: "var(--wh-muted)" }}>
                {role === "support" ? "Supporting" : "Leading"} {squad.name}
              </span>
            ))}
          </div>
        )}

        {editing && isCharacter && eligibleSquads.length > 0 && (
          <div className="px-3 py-2" style={{ background: "var(--wh-surface)" }}>
            <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>{attachmentRole(unit) === "support" ? "Attach to a unit (support)" : "Attach to a unit (lead)"}</span>
            <div className="flex flex-wrap gap-2 mt-2">
              {eligibleSquads.map((f) => {
                const attached = attachedSquads.some((x) => x.squad.instId === f.instId);
                return (
                  <Chip key={f.instId} active={attached} accent={accent}
                    onClick={() => onSetLeader(f.instId, unit.instId)}>
                    <div className="flex items-center gap-1.5 font-display text-sm"><Link2 size={12} />{f.name}</div>
                  </Chip>
                );
              })}
            </div>
          </div>
        )}

        {editing && eligibleLeaders.length > 0 && (
          <div className="px-3 py-2" style={{ background: "var(--wh-surface)" }}>
            <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Attach a leader</span>
            <div className="flex flex-wrap gap-2 mt-2">
              {eligibleLeaders.map((l) => (
                <Chip key={l.instId} accent={accent} onClick={() => onSetLeader(unit.instId, l.instId)}>
                  <div className="flex items-center gap-1.5 font-display text-sm"><Link2 size={12} />{l.name}</div>
                </Chip>
              ))}
            </div>
          </div>
        )}

        {editing && eligibleSupports.length > 0 && (
          <div className="px-3 py-2" style={{ background: "var(--wh-surface)" }}>
            <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Attach a support</span>
            <div className="flex flex-wrap gap-2 mt-2">
              {eligibleSupports.map((l) => (
                <Chip key={l.instId} accent={accent} onClick={() => onSetLeader(unit.instId, l.instId)}>
                  <div className="flex items-center gap-1.5 font-display text-sm"><Link2 size={12} />{l.name}</div>
                </Chip>
              ))}
            </div>
          </div>
        )}

        {(canPickEnhancements || selectedEnhancement) && detachment && detachment.enhancements.length > 0 && (editing || selectedEnhancement) && (
          <div className="px-3 py-2" style={{ background: "var(--wh-surface)" }}>
            <div className="flex items-center justify-between gap-2">
              <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Enhancement</span>
              {army && (
                <span className="fs10 uppercase tracking-widest shrink-0" style={{ color: "var(--wh-muted)" }}>
                  Enhancements{" "}
                  <span className="tnum" style={{ color: capStatus.full ? "#D98C4A" : "var(--wh-accent-gold)" }}>
                    {capStatus.used}/{capStatus.cap}
                  </span>
                </span>
              )}
            </div>
            {editing && (
              <>
                <p className="fs10 mt-1.5" style={{ color: "var(--wh-dim)" }}>{enhancementNote}</p>
                {capFullHere && (
                  <p className="fs10 mt-1" style={{ color: "#D98C4A" }}>
                    All {capStatus.cap} enhancement{capStatus.cap === 1 ? "" : "s"} in use — remove one before adding another.
                  </p>
                )}
                <div className="flex flex-wrap gap-2 mt-2 items-center">
                  <Chip active={!unit.enhancementId} accent={accent} onClick={() => onSetEnhancement(unit.instId, null)}>
                    <span className="font-display text-sm">None</span>
                  </Chip>
                  {detachment.enhancements.map((e) => {
                    const eligible = isEnhancementEligible(unit, e) && !capFullHere;
                    const reason = eligible
                      ? null
                      : capFullHere && isEnhancementEligible(unit, e)
                        ? "Army at enhancement cap"
                        : enhancementIneligibleReason(unit, e);
                    return (
                      <div key={e.id} className="flex items-center gap-1">
                        <Chip active={unit.enhancementId === e.id} accent={accent} onClick={eligible ? () => onSetEnhancement(unit.instId, e.id) : undefined}>
                          <div className={`font-display text-sm${eligible ? "" : " opacity-45"}`}>{e.name}</div>
                          <div className="fs10 tnum mt-0.5" style={{ color: unit.enhancementId === e.id ? "rgba(232,226,212,0.8)" : "var(--wh-muted)" }}>
                            {e.points} pts{e.source ? ` · ${e.source}` : ""}{reason ? ` · ${reason}` : ""}
                          </div>
                        </Chip>
                        {(e.text || e.legend) && (
                          <button onClick={() => showRule({ title: e.name, text: e.text || e.legend, source: e.sourceUrl })} className="p-1 active:opacity-60" style={{ color: "var(--wh-muted)" }} aria-label={`What does ${e.name} do?`}>
                            <HelpCircle size={15} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            {selectedEnhancement && (
              <div className="mt-2">
                {enhancementUsedElsewhere(selectedEnhancement.id) && (
                  <div className="flex items-center gap-1.5 fs10 mb-1" style={{ color: "#D98C4A" }}>
                    <AlertTriangle size={11} /> Also assigned elsewhere — an army normally carries only one
                  </div>
                )}
                <AbilityText text={selectedEnhancement.text} accent={accent} />{" "}
                <SourceLink href={selectedEnhancement.sourceUrl} />
              </div>
            )}
          </div>
        )}

        {editing && onSetWarlord && unit.role === "Characters" && (
          <div className="px-3 py-2" style={{ background: "var(--wh-surface)" }}>
            <div className="flex items-center justify-between gap-2">
              <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-accent-gold)" }}>Warlord</span>
              <button onClick={() => showRule(WARLORD_RULE)} className="p-0.5 active:opacity-60 shrink-0" style={{ color: "var(--wh-muted)" }} aria-label="What is the Warlord rule?">
                <HelpCircle size={14} />
              </button>
            </div>
            <div className="flex flex-wrap gap-2 mt-2 items-center">
              {isWarlord ? (
                <span className="font-display uppercase tracking-wide text-sm px-3 py-2"
                  style={{ background: "var(--wh-accent-gold)", color: "var(--wh-bg)" }}>Warlord ✓</span>
              ) : (
                <button onClick={warlordEligible ? () => onSetWarlord(unit.instId) : undefined} disabled={!warlordEligible}
                  className={`font-display uppercase tracking-wide text-sm px-3 py-2 active:opacity-70${warlordEligible ? "" : " opacity-45"}`}
                  style={{ border: "1px solid var(--wh-accent-gold)", color: "var(--wh-accent-gold)" }}>
                  Set as Warlord
                </button>
              )}
              {isWarlord && (
                <button onClick={() => onSetWarlord(null)} className="fs10 uppercase tracking-widest px-1 py-2 active:opacity-60" style={{ color: "var(--wh-muted)" }}>
                  Clear warlord
                </button>
              )}
            </div>
            {!warlordEligible && !isWarlord && (
              <p className="fs10 mt-2" style={{ color: "var(--wh-dim)" }}>{warlordReason}</p>
            )}
          </div>
        )}

        {matchedAbilities.map((a, i) => (
          <div key={i} className="px-3 py-2" style={{ background: "var(--wh-surface)" }}>
            <div className="flex items-center justify-between gap-2">
              <span className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Possible {a.source || "detachment"} bonus — verify</span>
              <SourceLink href={a.sourceUrl} />
            </div>
            <span className="font-semibold" style={{ color: "var(--wh-accent-gold)" }}>{a.name}.</span>{" "}
            <AbilityText text={a.text} accent={accent} />
          </div>
        ))}

        {customEffects.map((ce) => (
          <div key={ce.id} className="px-3 py-2 flex items-center justify-between gap-2" style={{ background: "var(--wh-surface)" }}>
            <span style={{ color: "var(--wh-text-body)" }}>{ce.text}</span>
            <button onClick={() => onRemoveCustomEffect(unit.instId, ce.id)} className="p-1 active:opacity-60 shrink-0" style={{ color: "var(--wh-muted)" }}><X size={14} /></button>
          </div>
        ))}

        <div className="px-3 py-2 flex items-center gap-2" style={{ background: "var(--wh-surface)" }}>
          <input value={note} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addNote()}
            placeholder="Add a note (battle-shocked, stratagem, etc.)"
            className="flex-1 bg-transparent outline-none text-sm py-1" style={{ color: "var(--wh-text)" }} />
          <button onClick={addNote} className="p-1 active:opacity-60 shrink-0" style={{ color: accent }}><Plus size={16} /></button>
        </div>
      </div>
    </section>
  );
}
