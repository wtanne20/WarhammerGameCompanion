import { useState } from "react";
import { ChevronLeft, Trash2, Shield, Swords, Camera, Check, SlidersHorizontal, Minus, Plus, Coins } from "lucide-react";
import { factionAccent, unitPoints, compositionOption, selectedWeapons, unitWargearCosts, weaponCostKey } from "../lib/catalog.js";
import { showRule, coreAbilityRule, lookupRule } from "../lib/rules.js";
import { Placeholder, UnitPhoto, SectionLabel, WeaponTable, ProfileStats, WoundTracker, AbilityText, RuleTerm } from "./shared.jsx";
import EffectsPanel from "./EffectsPanel.jsx";
import PhotoFlow from "./PhotoFlow.jsx";

// Core rules (Deep Strike, Leader…) and army rules (Oath of Moment, Combat
// Doctrines…) repeat on every datasheet of an army and are long, so they're
// collapsed to tap-to-read chips; the unit's own abilities stay in full.
const SHARED_ABILITY_TYPES = { Core: "Core", Faction: "Army rules" };

function SharedAbilityChips({ label, abilities }) {
  if (abilities.length === 0) return null;
  return (
    <div className="px-4 py-3" style={{ background: "var(--wh-surface)" }}>
      <div className="fs11 uppercase tracking-widest mb-2" style={{ color: "var(--wh-muted)" }}>{label} · tap to read</div>
      <div className="flex flex-wrap gap-1.5">
        {abilities.map((a) => (
          <button key={a.name} onClick={() => showRule({ title: a.name, text: (a.type === "Core" && coreAbilityRule(a.name)?.text) || a.text })}
            className="fs12 uppercase tracking-wider px-2.5 py-1.5 active:opacity-70"
            style={{ background: "var(--wh-surface-alt)", color: "var(--wh-text)", borderBottom: "1px dotted var(--wh-accent-gold)" }}>
            {a.name}
          </button>
        ))}
      </div>
    </div>
  );
}

// Loadouts that cost extra points ("Wargear cost: +5 pts per Multi-melta"):
// each costed item with what this unit takes and the points it adds. Weapons
// are taken by ticking them in the loadout; other wargear (shields, banners,
// comms arrays) is ticked here. The count steps up to what the unit can
// carry, since the loadout is chosen per unit rather than per model.
function WargearCosts({ items, accent, editing, onSetCount }) {
  if (items.length === 0) return null;
  const total = items.reduce((s, i) => s + i.total, 0);
  const btn = { width: 26, height: 26, background: "var(--wh-surface-alt)", color: "var(--wh-text)" };
  return (
    <div className="px-3 pt-5">
      <div className="px-4 py-3" style={{ background: "var(--wh-surface)" }}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>
            <Coins size={13} /> Wargear points
          </span>
          <span className="font-display text-lg tnum" style={{ color: total ? "var(--wh-accent-gold)" : "var(--wh-dim)" }}>+{total} pts</span>
        </div>
        <div className="mt-2 space-y-2">
          {items.map((item) => (
            <div key={item.key} className="flex items-center gap-2" style={{ opacity: item.taken ? 1 : 0.55 }}>
              {editing && !item.weapon ? (
                <input type="checkbox" checked={item.taken} className="w-4 h-4 shrink-0"
                  onChange={() => onSetCount(item.key, item.taken ? 0 : item.defaultCount)} />
              ) : null}
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold" style={{ color: "var(--wh-text)" }}>{item.name}</div>
                <div className="fs11" style={{ color: "var(--wh-muted)" }}>
                  +{item.points} pts each
                  {item.weapon && !item.taken ? " · not in loadout" : ""}
                  {item.taken && item.max > 1 ? ` · ${item.count} of ${item.max}` : ""}
                </div>
              </div>
              {editing && item.taken && item.max > 1 && (
                <div className="shrink-0 flex items-center gap-1.5">
                  <button aria-label={`Fewer ${item.name}`} onClick={() => onSetCount(item.key, item.count - 1)}
                    disabled={item.weapon && item.count <= 1} className="flex items-center justify-center disabled:opacity-40" style={btn}>
                    <Minus size={14} />
                  </button>
                  <span className="font-display text-sm tnum text-center" style={{ minWidth: 16 }}>{item.count}</span>
                  <button aria-label={`More ${item.name}`} onClick={() => onSetCount(item.key, item.count + 1)}
                    disabled={item.count >= item.max} className="flex items-center justify-center disabled:opacity-40" style={btn}>
                    <Plus size={14} />
                  </button>
                </div>
              )}
              <span className="font-display text-base tnum shrink-0 text-right" style={{ minWidth: 44, color: item.total ? "var(--wh-accent-gold)" : "var(--wh-dim)" }}>
                {item.total ? `+${item.total}` : "—"}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Datasheet({
  unit, armyUnits, detachment, editing = true, army, onBack, onRemove, onComposition, onPhoto, onWounds,
  onSetLeader, onSetEnhancement, onAddCustomEffect, onRemoveCustomEffect, onToggleWeapon, onSetWarlord, onSetWargearCount,
}) {
  const accent = factionAccent(unit.faction);
  // The "add/change photo" flow is the shared PhotoFlow component; mounting
  // it opens the source chooser. onPhoto(dataUrl) saves to this instance
  // (App already binds the instId, so only the image is passed), then
  // onDone unmounts the flow (and the photo is already persisted by App).
  const [photoOpen, setPhotoOpen] = useState(false);
  const abilities = unit.abilities || [];
  const ownAbilities = abilities.filter((a) => !SHARED_ABILITY_TYPES[a.type]);
  const selectedComposition = compositionOption(unit);
  const weapons = selectedWeapons(unit);
  const [editingLoadout, setEditingLoadout] = useState(false);
  const hiddenCount = unit.ranged.length + unit.melee.length - weapons.ranged.length - weapons.melee.length;
  const carried = (list) => (name) => list.some((w) => w.name === name);
  const wargearCosts = unitWargearCosts(unit);
  const wargearTotal = wargearCosts.reduce((s, i) => s + i.total, 0);
  const costByKey = new Map(wargearCosts.filter((i) => i.weapon).map((i) => [i.key, i]));
  const weaponCost = (name) => costByKey.get(weaponCostKey(name)) || null;

  const composition = unit.composition && unit.composition.length > 0 && (
    <div className="px-3 pt-4">
      <div className="px-4 py-3" style={{ background: "var(--wh-surface)" }}>
        <div className="flex items-center justify-between gap-2">
          <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Composition</span>
          {unit.compositionText && <span className="fs10 text-right" style={{ color: "var(--wh-dim)" }}>{unit.compositionText}</span>}
        </div>
        {editing && unit.composition.length > 1 ? (
          <div className="flex flex-wrap gap-2 mt-3">
            {unit.composition.map((opt, i) => {
              const active = i === unit.compositionIndex;
              return (
                <button key={i} onClick={() => onComposition(i)} className="text-left px-3 py-2"
                  style={{ background: active ? accent : "var(--wh-surface-alt)", color: active ? "var(--wh-text)" : "var(--wh-text-body)" }}>
                  <div className="font-display text-sm leading-none">{opt.description}</div>
                  <div className="fs10 tnum mt-1" style={{ color: active ? "rgba(232,226,212,0.8)" : "var(--wh-muted)" }}>{opt.points} pts</div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center justify-between mt-2">
            <span className="font-display text-lg">{selectedComposition.description}</span>
            <span className="font-display text-lg tnum" style={{ color: "var(--wh-accent-gold)" }}>{selectedComposition.points} pts</span>
          </div>
        )}
        {wargearTotal > 0 && (
          <div className="fs11 mt-2" style={{ color: "var(--wh-muted)" }}>
            +{wargearTotal} pts of wargear · {unitPoints(unit) - (unit.enhancementPoints ?? 0)} pts with this loadout
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="pb-10 max-w-xl mx-auto">
      <header className="sticky top-0 z-10 flex items-center gap-2 px-3 py-3 border-b" style={{ background: "var(--wh-bg)", borderColor: "var(--wh-border)" }}>
        <button onClick={onBack} className="p-2 active:opacity-60" style={{ color: "var(--wh-muted)" }}><ChevronLeft size={22} /></button>
        <div className="flex-1 min-w-0">
          <div className="font-display uppercase tracking-wide text-lg leading-none truncate">{unit.name}</div>
          <div className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>{unit.faction} · {unit.role}</div>
        </div>
        <div className="font-display text-xl tnum px-1" style={{ color: "var(--wh-accent-gold)" }}>{unitPoints(unit)}</div>
        {editing && <button onClick={onRemove} className="p-2 active:opacity-60" style={{ color: "var(--wh-muted)" }}><Trash2 size={18} /></button>}
      </header>

      <div className="relative w-full overflow-hidden" style={{ background: "var(--wh-surface)", aspectRatio: "16 / 7" }}>
        <UnitPhoto unit={unit} big />
        <button onClick={() => setPhotoOpen(true)}
          className="absolute flex items-center gap-1.5 font-display uppercase tracking-widest fs11 active:opacity-80"
          style={{ bottom: 12, right: 12, padding: "8px 12px", background: "rgba(15,17,21,0.85)", color: "var(--wh-text)" }}>
          <Camera size={14} />
          {unit.photo ? "Change photo" : "Add photo"}
        </button>
      </div>

      {photoOpen && (
        <PhotoFlow unitName={unit.name} onPick={(dataUrl) => onPhoto(dataUrl)} onDone={() => setPhotoOpen(false)} />
      )}

      <div className="px-3 pt-4">
        <ProfileStats models={unit.models} accent={accent} />
      </div>

      <div className="px-3 pt-4">
        <WoundTracker unit={unit} onChange={(n) => onWounds(unit.instId, n)} />
      </div>

      <EffectsPanel unit={unit} armyUnits={armyUnits} detachment={detachment} accent={accent} editing={editing} army={army}
        onSetLeader={onSetLeader} onSetEnhancement={onSetEnhancement}
        onAddCustomEffect={onAddCustomEffect} onRemoveCustomEffect={onRemoveCustomEffect}
        onSetWarlord={onSetWarlord} />

      {editing && composition}

      {editingLoadout && unit.wargearOptions && unit.wargearOptions.length > 0 && (
        <div className="px-3 pt-5">
          <div className="px-4 py-3" style={{ background: "var(--wh-surface)" }}>
            <div className="fs11 uppercase tracking-widest mb-1" style={{ color: "var(--wh-muted)" }}>Wargear options</div>
            {unit.wargearOptions.map((opt, i) => (
              <p key={i} className="text-sm mt-1" style={{ color: "var(--wh-text-body)", whiteSpace: "pre-line" }}>{opt}</p>
            ))}
          </div>
        </div>
      )}
      <WeaponTable title="Ranged weapons" icon={<Swords size={13} />} ranged accent={accent}
        weapons={editingLoadout ? unit.ranged : weapons.ranged}
        isCarried={carried(weapons.ranged)} weaponCost={weaponCost} onToggle={editingLoadout ? (name) => onToggleWeapon(unit.instId, "ranged", name) : null} />
      <WeaponTable title="Melee weapons" icon={<Swords size={13} />} accent={accent}
        weapons={editingLoadout ? unit.melee : weapons.melee}
        isCarried={carried(weapons.melee)} weaponCost={weaponCost} onToggle={editingLoadout ? (name) => onToggleWeapon(unit.instId, "melee", name) : null} />
      {(hiddenCount > 0 || editingLoadout) && (
        <div className="px-3 pt-1">
          <button onClick={() => setEditingLoadout((v) => !v)}
            className="w-full flex items-center justify-between px-4 py-3 active:opacity-80"
            style={{ background: editingLoadout ? accent : "var(--wh-surface)", color: "var(--wh-text)" }}>
            <span className="fs12 uppercase tracking-widest" style={{ color: editingLoadout ? "var(--wh-text)" : "var(--wh-muted)" }}>
              {editingLoadout ? "Done choosing weapons" : `${hiddenCount} option${hiddenCount === 1 ? "" : "s"} hidden`}
            </span>
            <span className="flex items-center gap-1.5 fs12 uppercase tracking-widest whitespace-nowrap">
              {editingLoadout ? <Check size={15} /> : <><SlidersHorizontal size={14} /> Change loadout</>}
            </span>
          </button>
        </div>
      )}

      <WargearCosts items={wargearCosts} accent={accent} editing={editing}
        onSetCount={(key, n) => onSetWargearCount?.(unit.instId, key, n)} />

      {abilities.length > 0 && (
        <section className="px-3 pt-5">
          <SectionLabel icon={<Shield size={13} />} accent={accent}>Abilities</SectionLabel>
          <div className="mt-2 space-y-px">
            {ownAbilities.map((ab, i) => (
              <div key={i} className="px-4 py-3" style={{ background: "var(--wh-surface)" }}>
                <div className="font-semibold" style={{ color: "var(--wh-accent-gold)" }}>{ab.name}</div>
                <div className="text-sm mt-1 leading-relaxed"><AbilityText text={ab.text} /></div>
              </div>
            ))}
            {Object.entries(SHARED_ABILITY_TYPES).map(([type, label]) => (
              <SharedAbilityChips key={type} label={label} abilities={abilities.filter((a) => a.type === type)} />
            ))}
          </div>
        </section>
      )}


      {!editing && composition}

      <section className="px-3 pt-5">
        <SectionLabel accent={accent}>Keywords</SectionLabel>
        <div className="flex flex-wrap gap-1.5 mt-2">
          {unit.keywords.map((k) => (
            <RuleTerm key={k} term={k} className="fs11 uppercase tracking-widest px-2 py-1"
              style={{ background: "var(--wh-surface)", color: lookupRule(k) ? "var(--wh-text)" : "var(--wh-muted)" }} />
          ))}
        </div>
      </section>

      {unit.legend && (
        <div className="px-3 pt-5">
          <p className="fs11 italic" style={{ color: "var(--wh-muted)" }}>{unit.legend}</p>
        </div>
      )}
    </div>
  );
}
