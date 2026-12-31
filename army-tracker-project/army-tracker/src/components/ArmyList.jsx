import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Shield, Share2, Upload, Copy, X, Check, Dices } from "lucide-react";
import { factionAccent } from "../lib/catalog.js";
import { isLibraryIcon } from "../lib/icons.js";
import { withBase } from "../lib/paths.js";
import { formatSyncDate } from "./shared.jsx";

function FactionBadge({ faction, icon }) {
  if (icon) {
    const library = isLibraryIcon(icon);
    return (
      <div className="shrink-0 overflow-hidden" style={{ width: 40, height: 40, background: library ? "#C9CDD3" : "var(--wh-surface-alt)" }}>
        <img src={library ? encodeURI(withBase(icon)) : icon} alt="" className={library ? "w-full h-full object-contain p-1" : "w-full h-full object-cover"} />
      </div>
    );
  }
  return (
    <div className="shrink-0 flex items-center justify-center font-display uppercase text-sm"
      style={{ width: 40, height: 40, background: faction ? factionAccent(faction) : "var(--wh-border)", color: "var(--wh-text)" }}>
      {faction ? faction.charAt(0) : "?"}
    </div>
  );
}

const LONG_PRESS_MS = 500;

export default function ArmyList({ armies, meta, activeArmyId, onSelect, onCreate, onDelete, onDuplicate, onShare, onExportYellowscribe, onImport }) {
  const synced = formatSyncDate(meta);
  const [selected, setSelected] = useState(() => new Set());
  // Long-press bookkeeping (one gesture at a time).
  const pressTimer = useRef(null);
  const longPressed = useRef(false);
  const touchStart = useRef(null);

  // Select mode can also be entered with nothing picked yet (the header's
  // Select button, for mouse users who won't think to long-press).
  const [selectMode, setSelectMode] = useState(false);
  const inSelection = selectMode || selected.size > 0;
  const none = selected.size === 0;
  const clearSelection = () => { setSelected(new Set()); setSelectMode(false); };

  useEffect(() => {
    if (!inSelection) return;
    const onKey = (e) => { if (e.key === "Escape") clearSelection(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inSelection]);

  // If a selected army disappears (e.g. the user confirms a delete), drop it
  // from the selection so the action bar reverts automatically.
  useEffect(() => {
    const existing = new Set(armies.map((a) => a.id));
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => existing.has(id)));
      if (next.size === prev.size) return prev;
      if (next.size === 0) setSelectMode(false);
      return next;
    });
  }, [armies]);

  const enterSelection = (id) => setSelected((prev) => new Set(prev).add(id));
  const toggleSelection = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const selectedIds = () => armies.map((a) => a.id).filter((id) => selected.has(id));

  const startPress = (e, id) => {
    longPressed.current = false;
    touchStart.current = { x: e.clientX, y: e.clientY };
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      if (navigator.vibrate) navigator.vibrate(15);
      enterSelection(id);
    }, LONG_PRESS_MS);
  };
  const cancelPress = () => {
    if (pressTimer.current) { clearTimeout(pressTimer.current); pressTimer.current = null; }
  };
  const onPointerUp = (id) => {
    cancelPress();
    if (!longPressed.current) {
      if (inSelection) toggleSelection(id);
      else onSelect(id);
    }
  };
  const onPointerMove = (e) => {
    const s = touchStart.current;
    if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 12) cancelPress(); // scrolling, not a press
  };
  const onContextMenu = (e, id) => {
    e.preventDefault();
    if (!inSelection) enterSelection(id); // desktop right-click ≈ long-press
  };

  const doShare = async () => {
    try { await onShare(selectedIds()); } catch (err) { console.error("Failed to share armies", err); }
    clearSelection();
  };
  const doYellowscribe = async () => {
    try { await onExportYellowscribe(selectedIds()); } catch (err) { console.error("Failed to export for Yellowscribe", err); }
    clearSelection();
  };
  const doDuplicate = async () => {
    try { await onDuplicate(selectedIds()); } catch (err) { console.error("Failed to duplicate armies", err); }
    clearSelection();
  };

  return (
    <div className="pb-44 max-w-xl mx-auto">
      <header className="sticky top-0 z-10 flex items-start justify-between gap-2 px-5 pt-6 pb-4 border-b" style={{ background: "var(--wh-bg)", borderColor: "var(--wh-border)" }}>
        <div className="min-w-0">
          <h1 className="font-display uppercase tracking-wide text-2xl leading-none">Armies</h1>
          <p className="fs11 uppercase tracking-widest mt-2" style={{ color: "var(--wh-muted)" }}>
            {armies.length} arm{armies.length !== 1 ? "ies" : "y"}
            {meta ? ` · ${meta.unitCount} units` : ""}
            {synced ? ` · data as of ${synced}` : ""}
          </p>
        </div>
        <div className="shrink-0 flex items-center gap-1">
          {armies.length > 0 && !inSelection && (
            <button onClick={() => setSelectMode(true)}
              className="flex items-center gap-1 px-2 py-2 fs10 uppercase tracking-widest active:opacity-70 hover:opacity-80"
              title="Select armies to share, export, duplicate or delete" style={{ color: "var(--wh-muted)" }}>
              <Check size={16} /> Select
            </button>
          )}
          <button onClick={onImport} className="p-2 active:opacity-70 hover:opacity-80" title="Import army" style={{ color: "var(--wh-muted)" }}>
            <Upload size={20} />
          </button>
        </div>
      </header>

      <div className="px-4 pt-4">
        {armies.length === 0 ? (
          <div className="text-center py-16 px-6" style={{ color: "var(--wh-muted)" }}>
            <Shield size={28} className="mx-auto mb-3" style={{ color: "var(--wh-border)" }} />
            <p className="font-display uppercase tracking-wide text-lg" style={{ color: "var(--wh-text)" }}>No armies yet</p>
            <p className="text-sm mt-1">Start one to begin building a roster.</p>
          </div>
        ) : (
          <>
            {inSelection && (
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-accent-gold)" }}>{none ? "Tap armies to select" : `${selected.size} selected`}</span>
                <div className="flex items-center gap-4">
                  {selected.size < armies.length && (
                    <button onClick={() => setSelected(new Set(armies.map((a) => a.id)))} className="flex items-center gap-1 fs11 uppercase tracking-widest active:opacity-60 hover:opacity-80" style={{ color: "var(--wh-muted)" }}>
                      <Check size={13} /> All
                    </button>
                  )}
                  <button onClick={clearSelection} className="flex items-center gap-1 fs11 uppercase tracking-widest active:opacity-60 hover:opacity-80" style={{ color: "var(--wh-muted)" }}>
                    <X size={13} /> Done
                  </button>
                </div>
              </div>
            )}
            <div className="space-y-2">
              {armies.map((a) => {
                const active = a.id === activeArmyId;
                const isSel = selected.has(a.id);
                return (
                  <div key={a.id} className="flex items-stretch overflow-hidden select-none" style={{ background: "var(--wh-surface)", borderLeft: isSel || active ? "3px solid var(--wh-accent-gold)" : "3px solid transparent" }}>
                    <button
                      onPointerDown={(e) => startPress(e, a.id)}
                      onPointerUp={() => onPointerUp(a.id)}
                      onPointerLeave={cancelPress}
                      onPointerMove={onPointerMove}
                      onContextMenu={(e) => onContextMenu(e, a.id)}
                      className="flex-1 flex items-center gap-3 text-left px-4 py-3 active:opacity-80"
                    >
                      <FactionBadge faction={a.faction} icon={a.icon} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-display uppercase tracking-wide text-base truncate">{a.name}</span>
                          {active && !isSel && <span className="fs9 uppercase tracking-widest shrink-0" style={{ color: "var(--wh-accent-gold)" }}>Active</span>}
                        </div>
                        <div className="fs11 uppercase tracking-widest mt-1" style={{ color: "var(--wh-muted)" }}>
                          {a.faction || "Unknown faction"} · {a.unitCount} unit{a.unitCount !== 1 ? "s" : ""} · {a.points} pts
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center px-2 shrink-0">
                      {isSel && (
                        <span style={{ width: 22, height: 22, borderRadius: "50%", background: "var(--wh-accent)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <Check size={14} color="var(--wh-text)" />
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <p className="fs9 uppercase tracking-widest text-center mt-6" style={{ color: "#4A505A" }}>
          Long-press, right-click or tap Select · then share, duplicate or delete
        </p>
        <p className="fs9 uppercase tracking-widest text-center mt-2" style={{ color: "#4A505A" }}>
          TTS saves a .ros roster for{" "}
          <a href="https://yellowscribe.link" target="_blank" rel="noreferrer" style={{ color: "var(--wh-dim)", textDecoration: "underline" }}>
            Yellowscribe
          </a>
        </p>
        <p className="fs9 uppercase tracking-widest text-center mt-2" style={{ color: "#4A505A" }}>
          Unit stats &amp; points powered by{" "}
          <a href="https://40kdc.alpacasoft.dev" target="_blank" rel="noreferrer" style={{ color: "var(--wh-dim)", textDecoration: "underline" }}>
            40kdc-data
          </a>
        </p>
      </div>

      <div className="fixed left-0 right-0 p-4" style={{ bottom: "calc(64px + env(safe-area-inset-bottom))", background: "linear-gradient(to top, var(--wh-bg) 60%, transparent)" }}>
        {inSelection ? (
          <div className="w-full max-w-xl mx-auto flex items-center gap-2 p-2" style={{ background: "var(--wh-surface)", border: "1px solid var(--wh-border)" }}>
            <span className="fs11 uppercase tracking-widest shrink-0 pl-2" style={{ color: "var(--wh-accent-gold)" }}>{selected.size}</span>
            <button onClick={() => onDelete(selectedIds())} disabled={none} className="flex-1 flex flex-col items-center gap-1 py-2 active:opacity-60 hover:opacity-80 disabled:opacity-30" style={{ color: "var(--wh-text)" }} title="Delete selected">
              <Trash2 size={18} />
              <span className="fs9 uppercase tracking-widest">Delete</span>
            </button>
            <button onClick={doDuplicate} disabled={none} className="flex-1 flex flex-col items-center gap-1 py-2 active:opacity-60 hover:opacity-80 disabled:opacity-30" style={{ color: "var(--wh-text)" }} title="Duplicate selected">
              <Copy size={18} />
              <span className="fs9 uppercase tracking-widest">Duplicate</span>
            </button>
            <button onClick={doShare} disabled={none} className="flex-1 flex flex-col items-center gap-1 py-2 active:opacity-60 hover:opacity-80 disabled:opacity-30" style={{ color: "var(--wh-text)" }} title="Share selected">
              <Share2 size={18} />
              <span className="fs9 uppercase tracking-widest">Share</span>
            </button>
            {onExportYellowscribe && (
              <button onClick={doYellowscribe} disabled={none} className="flex-1 flex flex-col items-center gap-1 py-2 active:opacity-60 hover:opacity-80 disabled:opacity-30" style={{ color: "var(--wh-text)" }} title="Export for Yellowscribe (Tabletop Simulator)">
                <Dices size={18} />
                <span className="fs9 uppercase tracking-widest">TTS</span>
              </button>
            )}
          </div>
        ) : (
          <button onClick={onCreate} className="w-full max-w-xl mx-auto flex items-center justify-center gap-2 py-4 font-display uppercase tracking-widest text-sm"
            style={{ background: "var(--wh-accent)", color: "var(--wh-text)" }}>
            <Plus size={18} /> New army
          </button>
        )}
      </div>
    </div>
  );
}
