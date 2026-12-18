import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import DispositionPicker from "./DispositionPicker.jsx";
import { fetchDispositions, matchupFor } from "../lib/dispositions.js";
import { withBase } from "../lib/paths.js";
import { getCachedRemote } from "../lib/remoteData.js";

// Rules > Maps: every battle layout from the mission pack (public/data/
// layouts.json — 3 variants per Force Disposition matchup, plus the KOTC
// Colosseum). With no dispositions picked, every map is listed grouped by
// its matchup; picking yours (and your opponent's) narrows it to that
// pairing. Each row shows the official Wahapedia terrain-layout PNG when
// the layout has one (layouts.json's `image`), falling back to a sizeable
// inline-SVG thumbnail otherwise, and tapping one opens a full-screen
// preview with the official-Event-Companion-style measurements (board
// dimensions plus inches from the board edges to each piece's anchor
// point). Nothing here is tied to the selected army.

async function fetchLayouts() {
  const cached = await getCachedRemote("layouts");
  if (cached) return cached;
  const res = await fetch(withBase("/data/layouts.json"));
  if (!res.ok) throw new Error("Failed to load battle layout data.");
  return res.json();
}

function pointsAttr(points) {
  return points.map((p) => `${p.x},${p.y}`).join(" ");
}

// Measurements rounded to at most one decimal, without a trailing ".0".
function fmt(v) {
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

// The representative anchor point for a piece: its objective marker if it
// has one, otherwise the centroid of its vertices — both straight from
// layouts.json's geometry, nothing hardcoded.
function anchorOf(p) {
  if (p.objective?.position) return p.objective.position;
  const vs = p.vertices;
  if (!vs?.length) return null;
  let x = 0, y = 0;
  for (const v of vs) { x += v.x; y += v.y; }
  return { x: x / vs.length, y: y / vs.length };
}

// One map as SVG. `measure`: "board" adds just the board dimension labels
// (thumbnails); "full" additionally draws each terrain area's placement
// measurements — dashed lines and inch labels from the left/top board edges
// to the piece's anchor, like the official GW images. Strokes use
// non-scaling-stroke so the same component reads well small and large.
function MapSvg({ layout, pattern, measure = "board" }) {
  const w = layout.board?.width || 60;
  const h = layout.board?.height || 44;
  const pieces = layout.pieces || [];
  const m = 4; // margin around the board for the dimension labels
  return (
    <svg viewBox={`${-m} ${-m} ${w + m * 2} ${h + m * 2}`} preserveAspectRatio="xMidYMid meet" className="block w-full h-auto">
      <rect x={0} y={0} width={w} height={h} fill="var(--wh-surface-alt)" stroke="var(--wh-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {(pattern?.zones || []).map((z, i) =>
        z.shape?.type === "polygon" && (
          <polygon key={`zone-${i}`} points={pointsAttr(z.shape.points)} fill={z.color} opacity={0.15}
            transform={`translate(${z.position?.x || 0} ${z.position?.y || 0})`} />
        )
      )}
      {pieces.filter((p) => p.piece_type === "area" && p.vertices?.length > 2).map((p) => (
        <polygon key={p.id} points={pointsAttr(p.vertices)} fill="var(--wh-muted)" opacity={0.5}
          stroke="var(--wh-dim)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      ))}
      {pieces.flatMap((p) => (p.walls || []).map((wall, i) => (
        <polyline key={`${p.id}-wall-${i}`} points={pointsAttr(wall.points)} fill="none"
          stroke="var(--wh-dim)" strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      )))}
      {pieces.filter((p) => p.is_objective && p.objective?.position).map((p) => (
        <circle key={`${p.id}-objective`} cx={p.objective.position.x} cy={p.objective.position.y} r={w * 0.02} fill="var(--wh-accent-gold)" />
      ))}

      {/* Board dimension labels along the top and left edges */}
      <text x={w / 2} y={-1.2} textAnchor="middle" fontSize={2} className="tnum" fill="var(--wh-muted)">{fmt(w)}"</text>
      <text x={-1.2} y={h / 2} textAnchor="middle" fontSize={2} className="tnum" fill="var(--wh-muted)"
        transform={`rotate(-90 ${-1.2} ${h / 2})`}>{fmt(h)}"</text>

      {/* Per-piece placement measurements: inches from the left/top board
          edges to each terrain area's anchor point */}
      {measure === "full" && pieces.filter((p) => p.piece_type === "area").map((p) => {
        const a = anchorOf(p);
        if (!a) return null;
        return (
          <g key={`${p.id}-measure`}>
            <line x1={0} y1={a.y} x2={a.x} y2={a.y} stroke="var(--wh-dim)" strokeWidth={1} strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
            <text x={a.x / 2} y={a.y - 0.7} textAnchor="middle" fontSize={1.6} className="tnum" fill="var(--wh-muted)">{fmt(a.x)}"</text>
            <line x1={a.x} y1={0} x2={a.x} y2={a.y} stroke="var(--wh-dim)" strokeWidth={1} strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
            <text x={a.x + 0.6} y={a.y / 2} textAnchor="start" fontSize={1.6} className="tnum" fill="var(--wh-muted)">{fmt(a.y)}"</text>
          </g>
        );
      })}
    </svg>
  );
}

// The layout's official Wahapedia PNG, if it has one — a root-relative path
// from layouts.json's `image`, so it goes through withBase() like every
// other asset under public/. Null on layouts without a PNG (the Colosseum),
// which fall back to MapSvg.
function layoutImageSrc(layout) {
  return layout.image ? withBase(`/${layout.image}`) : null;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;
// A pointer move shorter than this (between pointerdown and pointerup) is a
// tap, not a drag — lets tap-to-close and double-tap-to-zoom coexist with
// drag-to-pan.
const TAP_SLOP = 8;

// Full-screen map preview with pinch-to-zoom (1x–5x) and drag-to-pan, built
// on vanilla pointer events + a CSS transform (no dependencies). Transform
// state lives in a ref and is applied via requestAnimationFrame so drags
// stay smooth; `scale` is React state purely to show/hide the reset button.
// Double-tap toggles between 1x and 2.5x centered on the tap point. The
// translate is clamped so the image can't be dragged fully off-screen.
function MapPreview({ layout, pattern, onClose }) {
  const stageRef = useRef(null); // the flex-1 area — pointer events land here
  const imgRef = useRef(null);
  const view = useRef({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map()); // active pointerId -> {x, y}
  const gesture = useRef(null); // pinch/drag bookkeeping for the active gesture
  const raf = useRef(0);
  const lastTap = useRef(0);
  const [scale, setScale] = useState(1);

  const applyTransform = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      if (imgRef.current) {
        const { scale: s, x, y } = view.current;
        imgRef.current.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
      }
    });
  }, []);

  // Clamp so at least a strip of the image stays inside the stage in each
  // direction (the image is centered by the layout before this transform).
  const clamp = useCallback(() => {
    const el = imgRef.current, stage = stageRef.current;
    if (!el || !stage) return;
    const { scale: s } = view.current;
    const maxX = Math.max(0, (el.offsetWidth * s - stage.clientWidth) / 2 + 40);
    const maxY = Math.max(0, (el.offsetHeight * s - stage.clientHeight) / 2 + 40);
    view.current.x = Math.min(maxX, Math.max(-maxX, view.current.x));
    view.current.y = Math.min(maxY, Math.max(-maxY, view.current.y));
  }, []);

  const setZoom = useCallback((next, cx = 0, cy = 0) => {
    const el = imgRef.current, stage = stageRef.current;
    const s = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    if (el && stage) {
      // Keep the point under (cx, cy) — stage-relative — fixed while zooming.
      const rect = el.getBoundingClientRect();
      const ir = { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
      const sr = stage.getBoundingClientRect();
      const sc = { cx: sr.left + sr.width / 2, cy: sr.top + sr.height / 2 };
      const ratio = s / view.current.scale;
      view.current.x = cx + (view.current.x - cx) * ratio + (ir.cx - sc.cx) * (1 - ratio);
      view.current.y = cy + (view.current.y - cy) * ratio + (ir.cy - sc.cy) * (1 - ratio);
    }
    view.current.scale = s;
    if (s === MIN_ZOOM) { view.current.x = 0; view.current.y = 0; }
    clamp();
    setScale(s);
    applyTransform();
  }, [applyTransform, clamp]);

  // Stage-relative coordinates for a pointer event.
  const stagePoint = (e) => {
    const r = stageRef.current.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };

  const onPointerDown = (e) => {
    stageRef.current.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      gesture.current = { kind: "pan", start: { x: e.clientX, y: e.clientY }, origin: { ...view.current }, moved: false };
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        kind: "pinch",
        startDist: Math.hypot(a.x - b.x, a.y - b.y),
        startScale: view.current.scale,
        moved: true,
      };
    }
  };

  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pan" && pointers.current.size === 1) {
      const dx = e.clientX - g.start.x, dy = e.clientY - g.start.y;
      if (Math.hypot(dx, dy) > TAP_SLOP) g.moved = true;
      if (g.moved && view.current.scale > MIN_ZOOM) {
        view.current.x = g.origin.x + dx;
        view.current.y = g.origin.y + dy;
        clamp();
        applyTransform();
      } else if (g.moved && view.current.scale > MIN_ZOOM) {
        view.current.x = g.origin.x + dx;
        view.current.y = g.origin.y + dy;
        clamp();
        applyTransform();
      }
    } else if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (g.startDist > 0) {
        const mid = stagePointFromClients((a.x + b.x) / 2, (a.y + b.y) / 2);
        setZoom(g.startScale * (dist / g.startDist), mid.x, mid.y);
      }
    }
  };

  // Same as stagePoint but from client coordinates (pinch uses two pointers).
  const stagePointFromClients = (clientX, clientY) => {
    const r = stageRef.current.getBoundingClientRect();
    return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 };
  };

  const onPointerUp = (e) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size === 0 && g) {
      gesture.current = null;
      // A tap (no real movement): double-tap toggles zoom, single tap closes.
      if (!g.moved && g.kind === "pan") {
        const now = performance.now();
        if (now - lastTap.current < 300) {
          lastTap.current = 0;
          const p = stagePoint(e);
          setZoom(view.current.scale > MIN_ZOOM + 0.05 ? MIN_ZOOM : DOUBLE_TAP_ZOOM, p.x, p.y);
        } else {
          lastTap.current = now;
          window.setTimeout(() => {
            if (lastTap.current === now) onClose();
          }, 300);
        }
      }
    } else if (pointers.current.size === 1 && g?.kind === "pinch") {
      // Pinch ended with one finger still down: continue as a pan from here.
      const [p] = [...pointers.current.values()];
      gesture.current = { kind: "pan", start: { x: p.x, y: p.y }, origin: { ...view.current }, moved: true };
    }
  };

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return (
    <div className="fixed inset-0 z-30 flex flex-col" style={{ background: "var(--wh-bg)" }}>
      <div className="flex items-center justify-between px-5 py-4 shrink-0">
        <h2 className="font-display uppercase tracking-wide text-lg leading-tight">{layout.name}</h2>
        <button onClick={onClose} className="p-1" style={{ color: "var(--wh-muted)" }}><X size={20} /></button>
      </div>
      <div ref={stageRef} className="flex-1 min-h-0 flex items-center justify-center px-4 pb-6 overflow-hidden"
        style={{ touchAction: "none" }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <div className="w-full max-w-xl">
          {layoutImageSrc(layout) ? (
            <img ref={imgRef} src={layoutImageSrc(layout)} alt={layout.name} draggable={false}
              className="block w-full h-auto mx-auto select-none" style={{ objectFit: "contain", maxHeight: "75vh", willChange: "transform" }} />
          ) : (
            <MapSvg layout={layout} pattern={pattern} measure="full" />
          )}
          <p className="fs11 uppercase tracking-widest text-center mt-3" style={{ color: "var(--wh-muted)" }}>
            {[pattern?.name, layout.variant && `Variant ${layout.variant}`].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
      {scale > 1.05 && (
        <button onClick={() => setZoom(MIN_ZOOM)} className="mx-auto mb-2 px-4 py-2 fs10 uppercase tracking-widest active:opacity-70 shrink-0"
          style={{ background: "var(--wh-surface)", color: "var(--wh-accent-gold)" }}>
          Reset zoom · {Math.round(scale * 100)}%
        </button>
      )}
      <p className="fs10 uppercase tracking-widest text-center pb-4 shrink-0" style={{ color: "var(--wh-dim)" }}>Tap anywhere to close</p>
    </div>
  );
}

function DispositionSelect({ label, name, onOpen }) {
  return (
    <button onClick={onOpen} className="flex-1 min-w-0 text-left px-3 py-2.5 active:opacity-80" style={{ background: "var(--wh-bg)" }}>
      <span className="fs10 uppercase tracking-widest block" style={{ color: "var(--wh-dim)" }}>{label}</span>
      <span className="text-sm block truncate mt-0.5" style={{ color: name ? "var(--wh-text)" : "var(--wh-dim)" }}>{name || "All"}</span>
    </button>
  );
}

export default function MapsReference() {
  const [dispoData, setDispoData] = useState(null);
  const [layoutsData, setLayoutsData] = useState(null);
  const [error, setError] = useState(null);
  const [mine, setMine] = useState(null);
  const [theirs, setTheirs] = useState(null);
  const [picking, setPicking] = useState(null); // "you" | "opponent" | null
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    let live = true;
    Promise.all([fetchDispositions(), fetchLayouts()])
      .then(([d, l]) => { if (live) { setDispoData(d); setLayoutsData(l); } })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, []);

  const patternById = useMemo(
    () => Object.fromEntries((layoutsData?.patterns || []).map((p) => [p.id, p])),
    [layoutsData]
  );
  const matchupById = useMemo(
    () => Object.fromEntries((dispoData?.matchups || []).map((m) => [m.id, m])),
    [dispoData]
  );

  // Grouped rows to render. With both dispositions picked: that exact
  // matchup's maps (plus the matchup-less KOTC Colosseum). With one or
  // none picked: every layout, grouped by its matchup — filtered to the
  // matchups involving the picked disposition when only one is set.
  const groups = useMemo(() => {
    if (!dispoData || !layoutsData) return [];
    const dispoById = Object.fromEntries(dispoData.dispositions.map((d) => [d.id, d]));
    const labelFor = (m) => `${dispoById[m.disposition]?.name || m.disposition} vs ${dispoById[m.opponent_disposition]?.name || m.opponent_disposition}`;
    const layouts = layoutsData.layouts;

    if (mine && theirs) {
      const m = matchupFor(dispoData, mine, theirs);
      // Maps with no matchup (the KOTC Colosseum) aren't tied to any
      // disposition pair, so they stay listed under every pairing rather
      // than becoming unreachable.
      const list = layouts.filter((l) => !l.mission_matchup_id || (m && l.mission_matchup_id === m.id));
      return [{ key: "matchup", label: m ? labelFor(m) : "Matchup", layouts: list }];
    }

    const relevant = layouts.filter((l) => {
      if (!l.mission_matchup_id) return true;
      const m = matchupById[l.mission_matchup_id];
      if (!m) return true;
      if (mine && m.disposition !== mine) return false;
      if (theirs && m.opponent_disposition !== theirs) return false;
      return true;
    });
    // Group in the deck's matchup order, then a trailing "Other" group for
    // layouts whose matchup isn't in the deck (and the Colosseum).
    const out = [];
    for (const m of dispoData.matchups) {
      const list = relevant.filter((l) => l.mission_matchup_id === m.id);
      if (list.length) out.push({ key: m.id, label: labelFor(m), layouts: list });
    }
    const other = relevant.filter((l) => !matchupById[l.mission_matchup_id]);
    if (other.length) out.push({ key: "other", label: "Other layouts", layouts: other });
    return out;
  }, [dispoData, layoutsData, mine, theirs, matchupById]);

  if (error) return <p className="fs12" style={{ color: "var(--wh-dim)" }}>{error}</p>;
  if (!dispoData || !layoutsData) return <p className="fs12" style={{ color: "var(--wh-muted)" }}>Loading maps…</p>;

  const byId = Object.fromEntries(dispoData.dispositions.map((d) => [d.id, d]));
  const empty = groups.every((g) => !g.layouts.length);

  return (
    <div className="space-y-3">
      <p className="fs12" style={{ color: "var(--wh-muted)" }}>
        Every battle layout in the mission deck. Pick your Force Disposition and your opponent's to see that matchup's maps — tap a map for a full-screen view with measurements.
      </p>

      <div className="px-4 py-3 space-y-2" style={{ background: "var(--wh-surface)", borderLeft: "3px solid var(--wh-accent)" }}>
        <div className="flex items-center justify-between gap-2">
          <span className="fs10 uppercase tracking-widest" style={{ color: "var(--wh-dim)" }}>Filter by matchup</span>
          {(mine || theirs) && (
            <button onClick={() => { setMine(null); setTheirs(null); }} className="fs10 uppercase tracking-widest active:opacity-70" style={{ color: "var(--wh-accent-gold)" }}>
              Show all
            </button>
          )}
        </div>
        <div className="flex gap-1">
          <DispositionSelect label="You" name={byId[mine]?.name} onOpen={() => setPicking("you")} />
          <DispositionSelect label="Opponent" name={byId[theirs]?.name} onOpen={() => setPicking("opponent")} />
        </div>
      </div>

      {empty ? (
        <p className="fs12" style={{ color: "var(--wh-dim)" }}>No layouts for this matchup.</p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => g.layouts.length > 0 && (
            <div key={g.key} className="space-y-1">
              <div className="fs10 uppercase tracking-widest pt-1" style={{ color: "var(--wh-dim)" }}>{g.label}</div>
              {g.layouts.map((layout) => {
                const pattern = patternById[layout.deployment_pattern_id];
                return (
                  <button key={layout.id} onClick={() => setPreview(layout)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left active:opacity-80" style={{ background: "var(--wh-surface)" }}>
                    <span className="shrink-0" style={{ width: 128 }}>
                      {layoutImageSrc(layout) ? (
                        <img src={layoutImageSrc(layout)} alt="" loading="lazy" className="block w-full h-auto" style={{ objectFit: "contain" }} />
                      ) : (
                        <MapSvg layout={layout} pattern={pattern} />
                      )}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="font-display uppercase tracking-wide text-base leading-tight block" style={{ color: "var(--wh-text)" }}>{layout.name}</span>
                      <span className="fs11 mt-0.5 block" style={{ color: "var(--wh-muted)" }}>
                        {[pattern?.name, layout.variant && `Variant ${layout.variant}`].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {picking && (
        <DispositionPicker
          dispositions={dispoData.dispositions}
          title={picking === "you" ? "Your Force Disposition" : "Opponent's Force Disposition"}
          onClose={() => setPicking(null)}
          onPick={(id) => { (picking === "you" ? setMine : setTheirs)(id); setPicking(null); }}
        />
      )}

      {preview && (
        <MapPreview layout={preview} pattern={patternById[preview.deployment_pattern_id]} onClose={() => setPreview(null)} />
      )}
    </div>
  );
}