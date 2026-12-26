import { useRef, useState } from "react";
import { Upload, X, ArrowLeft, Camera } from "lucide-react";
import { parseCollectionImport, matchCollectionImport, importCollection } from "../lib/shareCollection.js";

// Preview + commit for a My Units file exported from another device (see
// lib/shareCollection.js). Shows what matched this device's catalog, how many
// photos come with it, and anything that couldn't be found.
export default function ImportCollectionSheet({ catalog, onClose, onImported }) {
  const [preview, setPreview] = useState(null); // { matched, unmatched }
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef(null);

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const units = parseCollectionImport(await file.text());
      const result = matchCollectionImport(units, catalog);
      if (result.matched.length === 0) throw new Error("None of the units in that file are in this app's data.");
      setPreview(result);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleImport = async () => {
    setBusy(true);
    try {
      const result = await importCollection(preview.matched);
      onImported(result);
    } catch (err) {
      setError(err.message || "Import failed. Try again.");
      setBusy(false);
    }
  };

  const matched = preview?.matched || [];
  const unmatched = preview?.unmatched || [];
  const photoCount = matched.filter((u) => u.photo).length;

  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-end" style={{ background: "rgba(0,0,0,0.6)" }} onClick={onClose}>
      <div className="max-w-xl w-full mx-auto overflow-y-auto" style={{ background: "var(--wh-bg)", borderTop: "2px solid var(--wh-accent)", maxHeight: "85vh" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4">
          <h2 className="font-display uppercase tracking-wide text-lg">Import my units</h2>
          <button onClick={onClose} className="p-1" style={{ color: "var(--wh-muted)" }}><X size={20} /></button>
        </div>

        {preview ? (
          <div className="px-4 pb-6">
            <p className="fs11 uppercase tracking-widest mb-2" style={{ color: "var(--wh-muted)" }}>
              {matched.length} unit type{matched.length !== 1 ? "s" : ""} · {photoCount} photo{photoCount !== 1 ? "s" : ""}
            </p>
            <div className="space-y-1.5 mb-3">
              {matched.map((u) => (
                <div key={u.id} className="flex items-center gap-3 px-3 py-2" style={{ background: "var(--wh-surface)" }}>
                  <div className="relative shrink-0 overflow-hidden flex items-center justify-center" style={{ width: 36, height: 36, background: "var(--wh-surface-alt)" }}>
                    {u.photo
                      ? <img src={u.photo} alt="" className="absolute inset-0 w-full h-full object-cover" />
                      : <Camera size={14} style={{ color: "var(--wh-dim)" }} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-display uppercase tracking-wide text-sm truncate">{u.name}</div>
                    <div className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-muted)" }}>{u.faction}</div>
                  </div>
                  <span className="font-display text-sm tnum">×{u.qty}</span>
                </div>
              ))}
            </div>
            {unmatched.length > 0 && (
              <p className="fs11 mb-3" style={{ color: "#C97B7B" }}>
                Not found in this app's data, so skipped: {unmatched.map((u) => u.name || u.id).join(", ")}
              </p>
            )}
            <p className="fs11 mb-3" style={{ color: "var(--wh-dim)" }}>
              Adds to the units already on this device. Where both have a count, the higher one is kept. Photos in the file replace this device's.
            </p>
            {error && <p className="fs11 mb-3" style={{ color: "#C97B7B" }}>{error}</p>}
            <div className="flex gap-2">
              <button onClick={() => setPreview(null)} disabled={busy} className="flex-1 flex items-center justify-center gap-2 py-3.5 fs11 uppercase tracking-widest active:opacity-70" style={{ background: "var(--wh-surface)", color: "var(--wh-muted)" }}>
                <ArrowLeft size={16} /> Back
              </button>
              <button onClick={handleImport} disabled={busy} className="flex-1 py-3.5 font-display uppercase tracking-widest text-sm active:opacity-70 disabled:opacity-50" style={{ background: "var(--wh-accent)", color: "var(--wh-text)" }}>
                {busy ? "Importing…" : `Import ${matched.length}`}
              </button>
            </div>
          </div>
        ) : (
          <div className="px-4 pb-6 space-y-2">
            <p className="fs11 mb-1" style={{ color: "var(--wh-dim)" }}>
              Pick a My Units file exported from another device. Counts and photos come with it.
            </p>
            {error && <p className="fs11 mb-1" style={{ color: "#C97B7B" }}>{error}</p>}
            <input ref={fileInputRef} type="file" accept="application/json,.json" onChange={handleFile} className="hidden" />
            <button onClick={() => fileInputRef.current?.click()} className="w-full flex items-center gap-3 px-4 py-3.5 text-left active:opacity-80" style={{ background: "var(--wh-surface)" }}>
              <span style={{ color: "var(--wh-accent-gold)" }}><Upload size={18} /></span>
              <span className="font-display uppercase tracking-wide text-sm">Choose a file</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
