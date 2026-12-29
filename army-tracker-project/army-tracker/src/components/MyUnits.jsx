import { useState, useMemo } from "react";
import { Search, X, Minus, Plus, Camera, ImageOff, Upload, Share2 } from "lucide-react";
import { factionAccent } from "../lib/catalog.js";
import PhotoFlow from "./PhotoFlow.jsx";
import ImportCollectionSheet from "./ImportCollectionSheet.jsx";
import { shareCollection } from "../lib/shareCollection.js";

const RESULT_CAP = 100;

// The 44px photo slot in a My Units row. hasPhoto drives the slot's look;
// photoFailed covers a stored data URL that no longer decodes, so the slot
// shows a neutral ImageOff icon instead of the browser's broken-image glyph.
function PhotoThumb({ unit, photo, photoFailed, onPick, onRemove, onError }) {
  const hasPhoto = !!photo;
  return (
    <>
      <button onClick={onPick} title={hasPhoto ? "Change photo" : "Add photo"}
        className="absolute inset-0 overflow-hidden active:opacity-80 flex items-center justify-center"
        style={{ background: hasPhoto && !photoFailed ? "var(--wh-surface-alt)" : factionAccent(unit.faction) }}>
        {hasPhoto && !photoFailed
          ? <img src={photo} alt="" className="absolute inset-0 w-full h-full object-cover" onError={onError} />
          : photoFailed
            ? <ImageOff size={18} style={{ color: "rgba(232,226,212,0.75)" }} />
            : <Camera size={18} style={{ color: "rgba(232,226,212,0.75)" }} />}
      </button>
      {hasPhoto && (
        <button onClick={onRemove} title="Remove photo"
          className="absolute -top-1 -right-1 flex items-center justify-center rounded-full active:opacity-60"
          style={{ width: 16, height: 16, background: "#3A1414", color: "#E8B4B4", border: "1px solid var(--wh-bg)" }}>
          <X size={10} />
        </button>
      )}
    </>
  );
}

function QtyStepper({ qty, accent, onChange }) {
  return (
    <div className="shrink-0 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {qty > 0 && (
        <>
          <button onClick={() => onChange(qty - 1)} className="flex items-center justify-center" style={{ width: 26, height: 26, background: "var(--wh-surface-alt)", color: "var(--wh-text)" }}>
            <Minus size={14} />
          </button>
          <span className="font-display text-sm tnum text-center" style={{ minWidth: 16 }}>{qty}</span>
        </>
      )}
      <button onClick={() => onChange(qty + 1)} className="flex items-center justify-center" style={{ width: 26, height: 26, background: qty > 0 ? "var(--wh-surface-alt)" : accent, color: "var(--wh-text)" }}>
        <Plus size={14} />
      </button>
    </div>
  );
}

export default function MyUnits({ catalog, owned, onSetQty, photos = new Map(), onSetPhoto, onImported }) {
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState(null); // { tone, text } after an export/import
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    setNotice(null);
    try {
      await shareCollection(catalog);
    } catch (err) {
      // Closing the share sheet without picking a target isn't an error.
      if (!/cancel|abort/i.test(err?.message || err?.name || "")) {
        setNotice({ tone: "bad", text: err?.message || "Couldn't export. Try again." });
      }
    } finally {
      setExporting(false);
    }
  };

  const handleImported = (result) => {
    setImporting(false);
    onImported?.(result);
    const n = result.photos.size;
    setNotice({
      tone: result.failedPhotos ? "bad" : "good",
      text: `Imported. ${n} photo${n !== 1 ? "s" : ""} added.` + (result.failedPhotos ? ` ${result.failedPhotos} didn't fit in storage.` : ""),
    });
  };

  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const [photoUnit, setPhotoUnit] = useState(null); // catalogId whose photo flow is open
  const [failedPhotos, setFailedPhotos] = useState(() => new Set()); // owned-photo data URLs that failed to load

  const totalOwned = useMemo(() => [...owned.values()].reduce((s, n) => s + n, 0), [owned]);

  const ownedUnits = useMemo(
    () => catalog
      .filter((c) => owned.has(c.id))
      .sort((a, b) => a.faction.localeCompare(b.faction) || a.name.localeCompare(b.name)),
    [catalog, owned]
  );

  const matches = useMemo(() => {
    if (!query) return [];
    return catalog.filter((c) =>
      [c.name, c.role, c.faction, ...(c.keywords || [])].join(" ").toLowerCase().includes(query)
    );
  }, [catalog, query]);

  const results = matches.slice(0, RESULT_CAP);
  const list = query ? results : ownedUnits;
  const photoCatalog = photoUnit ? catalog.find((c) => c.id === photoUnit) : null;

  return (
    <div className="pb-24 max-w-xl mx-auto">
      <header className="sticky top-0 z-10 px-5 pt-6 pb-4 border-b" style={{ background: "var(--wh-bg)", borderColor: "var(--wh-border)" }}>
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display uppercase tracking-wide text-2xl leading-none">My Units</h1>
          <div className="flex items-center gap-1.5">
            <button onClick={() => { setNotice(null); setImporting(true); }} title="Import my units from another device"
              className="flex items-center gap-1.5 px-2.5 py-1.5 fs10 uppercase tracking-widest active:opacity-70"
              style={{ background: "var(--wh-surface)", color: "var(--wh-text)" }}>
              <Upload size={13} /> Import
            </button>
            <button onClick={handleExport} disabled={exporting || owned.size === 0} title="Export my units with photos"
              className="flex items-center gap-1.5 px-2.5 py-1.5 fs10 uppercase tracking-widest active:opacity-70 disabled:opacity-40"
              style={{ background: "var(--wh-surface)", color: "var(--wh-text)" }}>
              <Share2 size={13} /> {exporting ? "Exporting…" : "Export"}
            </button>
          </div>
        </div>
        <p className="fs11 uppercase tracking-widest mt-2" style={{ color: "var(--wh-muted)" }}>
          {owned.size} unit type{owned.size !== 1 ? "s" : ""}{totalOwned !== owned.size ? ` · ${totalOwned} owned` : ""}
        </p>
        <div className="flex items-center gap-2 px-3 mt-3" style={{ background: "var(--wh-surface)" }}>
          <Search size={16} style={{ color: "var(--wh-muted)" }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${catalog.length} units to mark as owned…`}
            className="flex-1 bg-transparent outline-none py-3 text-sm" style={{ color: "var(--wh-text)" }} />
          {q && <button onClick={() => setQ("")} style={{ color: "var(--wh-muted)" }}><X size={16} /></button>}
        </div>
      </header>

      <div className="px-4 pt-4 space-y-2">
        {notice && (
          <p className="fs11" style={{ color: notice.tone === "good" ? "#8AD9A8" : "#C97B7B" }}>{notice.text}</p>
        )}
        {!query && ownedUnits.length === 0 && (
          <div className="text-center py-16 px-6" style={{ color: "var(--wh-muted)" }}>
            <p className="font-display uppercase tracking-wide text-lg" style={{ color: "var(--wh-text)" }}>Nothing marked yet</p>
            <p className="text-sm mt-1">Search above and tap + to add units to your collection, or import them from another device.</p>
          </div>
        )}
        {query && results.length === 0 && (
          <div className="text-center py-10 fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>No units match "{q}"</div>
        )}
        {query && matches.length > RESULT_CAP && (
          <p className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>Showing first {RESULT_CAP} of {matches.length}</p>
        )}
        {list.map((c) => {
          const accent = factionAccent(c.faction);
          const qty = owned.get(c.id) || 0;
          const hasPhoto = !!photos.get(c.id);
          return (
            <div key={c.id} className="w-full flex items-stretch overflow-hidden" style={{ background: "var(--wh-surface)" }}>
              <div style={{ width: 4, background: accent }} />
              <div className="flex-1 px-3 py-2.5 flex items-center gap-3 min-w-0">
                {/* Photo only makes sense for units you actually own (the
                    "owned" list); search results show a plain thumbnail slot. */}
                {!query && (
                  <div className="relative shrink-0" style={{ width: 44, height: 44 }}>
                    <PhotoThumb unit={c} photo={photos.get(c.id)} photoFailed={failedPhotos.has(c.id)}
                      onPick={() => setPhotoUnit(c.id)} onRemove={() => onSetPhoto(c.id, null)}
                      onError={() => setFailedPhotos((prev) => new Set(prev).add(c.id))} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <span className="font-display uppercase tracking-wide text-base">{c.name}</span>
                  <div className="fs11 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>{c.faction} · {c.role}</div>
                </div>
                <QtyStepper qty={qty} accent={accent} onChange={(n) => onSetQty(c.id, n)} />
              </div>
            </div>
          );
        })}
      </div>

      {importing && (
        <ImportCollectionSheet catalog={catalog} onClose={() => setImporting(false)} onImported={handleImported} />
      )}

      {photoCatalog && (
        <PhotoFlow
          unitName={photoCatalog.name}
          onPick={(dataUrl) => onSetPhoto(photoCatalog.id, dataUrl)}
          onDone={() => setPhotoUnit(null)} />
      )}
    </div>
  );
}
