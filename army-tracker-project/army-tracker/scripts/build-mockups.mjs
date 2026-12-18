// Builds static mockup pages of the Rules > Maps tab with the REAL layout
// PNGs embedded as base64 data URIs — pixel-faithful previews of what the
// app renders, with zero external files. Each page is a 390px-wide phone
// frame (like the Relay mockup format) replicating MapsReference.jsx's
// exact markup/classes/inline styles plus the app chrome around it
// (RulesPage tab bar, BottomNav, codex theme colors from lib/theme.js).
//
// Run: node scripts/build-mockups.mjs [--compact]
// Writes: mockups/maps-tab.html          (no dispositions, all maps grouped)
//         mockups/maps-tab-filtered.html (Take and Hold vs Purge the Foe)
//         mockups/map-preview.html       (full-screen preview of Assets vs Assets 01)
// With --compact, writes the same pages to mockups/compact/ with the PNGs
// downscaled and JPEG-encoded (thumbnails <=256px @ q65, preview <=900px
// @ q80) so each file stays under ~400KB for pasting inline in chat.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import sharp from "sharp";

const COMPACT = process.argv.includes("--compact");
const ROOT = new URL("../", import.meta.url);
const OUT_DIR = COMPACT ? new URL("../mockups/compact/", import.meta.url) : new URL("../mockups/", import.meta.url);

const layoutsData = JSON.parse(readFileSync(new URL("public/data/layouts.json", ROOT), "utf8"));
const dispoData = JSON.parse(readFileSync(new URL("public/data/dispositions.json", ROOT), "utf8"));

// layout id -> data URI (PNGs embedded; null-image layouts get a placeholder
// marker the MapSvg fallback stand-in is drawn for). `variant` picks the
// compact encoding: "thumb" (list rows) or "full" (the preview page).
const imageCache = new Map();
async function dataUriFor(layout, variant = "full") {
  if (!layout.image) return null;
  const key = `${layout.image}:${variant}`;
  if (!imageCache.has(key)) {
    const png = readFileSync(new URL(`public/${layout.image}`, ROOT));
    if (COMPACT) {
      const [width, quality] = variant === "thumb" ? [160, 62] : [900, 80];
      const jpeg = await sharp(png).resize({ width }).jpeg({ quality, mozjpeg: true }).toBuffer();
      imageCache.set(key, `data:image/jpeg;base64,${jpeg.toString("base64")}`);
    } else {
      imageCache.set(key, `data:image/png;base64,${png.toString("base64")}`);
    }
  }
  return imageCache.get(key);
}

const patternById = Object.fromEntries(layoutsData.patterns.map((p) => [p.id, p]));
const dispoById = Object.fromEntries(dispoData.dispositions.map((d) => [d.id, d]));
const matchupById = Object.fromEntries(dispoData.matchups.map((m) => [m.id, m]));

// --- grouping logic, mirroring MapsReference.jsx's `groups` memo ---------
function groupsFor(mine, theirs) {
  const labelFor = (m) => `${dispoById[m.disposition]?.name || m.disposition} vs ${dispoById[m.opponent_disposition]?.name || m.opponent_disposition}`;
  const layouts = layoutsData.layouts;

  if (mine && theirs) {
    const m = dispoData.matchups.find((x) => x.disposition === mine && x.opponent_disposition === theirs);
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
  const out = [];
  for (const m of dispoData.matchups) {
    const list = relevant.filter((l) => l.mission_matchup_id === m.id);
    if (list.length) out.push({ key: m.id, label: labelFor(m), layouts: list });
  }
  const other = relevant.filter((l) => !matchupById[l.mission_matchup_id]);
  if (other.length) out.push({ key: "other", label: "Other layouts", layouts: other });
  return out;
}

// --- shared CSS -----------------------------------------------------------
const CAPTIONS = ["My Units", "Armies", "Roster", "Rules", "Settings"];
const RULE_TABS = ["How to play", "Detachments", "Doctrines", "Stratagems", "Missions", "Maps", "Keywords"];

// Lucide SVG paths for the bottom-nav icons (boxes, shield, swords,
// book-open, settings) — same 20px size and stroke weights as BottomNav.jsx.
const LUCIDE = {
  boxes: `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="SW" stroke-linecap="round" stroke-linejoin="round"><path d="M2.97 12.92A2 2 0 0 0 2 14.63v3.5a2 2 0 0 0 .46 1.27l3 3.5a2 2 0 0 0 1.52.7h14.04a2 2 0 0 0 1.52-.7l3-3.5A2 2 0 0 0 22 18.13v-3.5a2 2 0 0 0-.97-1.71l-8-5.14a2 2 0 0 0-2.14 0z"/><path d="M7 16.5h10"/><path d="M12.1 2.1a2 2 0 0 0-2.2 0L2 7.24V11a2 2 0 0 0 1 .92l8 4.76"/><path d="m22 7.24-7.9-5.14a2 2 0 0 0-2 0L4 7.38"/><path d="m8 14.5 4-2.5 4 2.5"/></svg>`,
  shield: `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="SW" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>`,
  swords: `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="SW" stroke-linecap="round" stroke-linejoin="round"><polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" x2="19" y1="19" y2="13"/><line x1="16" x2="20" y1="16" y2="20"/><line x1="19" x2="21" y1="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" x2="9" y1="14" y2="18"/><line x1="7" x2="4" y1="17" y2="20"/><line x1="3" x2="5" y1="19" y2="21"/></svg>`,
  bookOpen: `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="SW" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></svg>`,
  settings: `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="SW" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>`,
};
function icon(name, active) {
  return LUCIDE[name].replace("SW", active ? "2.25" : "1.75");
}

// A stand-in for the MapSvg fallback (only used by the Colosseum row): the
// same rect + dimension-label look, drawn in miniature.
function mapSvgThumb(layout) {
  const w = layout.board?.width || 60;
  const h = layout.board?.height || 44;
  return `<svg viewBox="-4 -4 ${w + 8} ${h + 8}" preserveAspectRatio="xMidYMid meet" style="display:block;width:100%;height:auto">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#0F1115" stroke="#2A2E36" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <text x="${w / 2}" y="-1.2" text-anchor="middle" font-size="2" fill="#8B929E">${w}"</text>
    <text x="-1.2" y="${h / 2}" text-anchor="middle" font-size="2" fill="#8B929E" transform="rotate(-90 -1.2 ${h / 2})">${h}"</text>
  </svg>`;
}

async function mapThumbHtml(layout) {
  const uri = await dataUriFor(layout, "thumb");
  return uri
    ? `<img src="${uri}" alt="" loading="lazy" style="display:block;width:100%;height:auto;object-fit:contain">`
    : mapSvgThumb(layout);
}

// --- MapsReference.jsx markup (same classes/inline styles as the app) ----
async function mapsContent(groups, { mine, theirs, showAll }) {
  const byIdName = (id) => dispoById[id]?.name;
  const intro = `<p style="font-size:12px;color:#8B929E;margin:0">Every battle layout in the mission deck. Pick your Force Disposition and your opponent's to see that matchup's maps — tap a map for a full-screen view with measurements.</p>`;

  const dispoSelect = (label, name) => `
    <button style="flex:1;min-width:0;text-align:left;padding:10px 12px;background:#14161A;border:none;font-family:inherit">
      <span class="fs10 uppercase tracking-widest" style="color:#6B7280;display:block">${label}</span>
      <span class="text-sm truncate mt-0.5" style="color:${name ? "#E8E2D4" : "#6B7280"};display:block;margin-top:2px">${name || "All"}</span>
    </button>`;

  const filterPanel = `
    <div class="px-4 py-3" style="background:#1E2228;border-left:3px solid #8E1D22">
      <div class="flex items-center justify-between gap-2">
        <span class="fs10 uppercase tracking-widest" style="color:#6B7280">Filter by matchup</span>
        ${showAll ? `<button class="fs10 uppercase tracking-widest" style="color:#B8925A;background:none;border:none;font-family:inherit;padding:0">Show all</button>` : ""}
      </div>
      <div class="flex gap-1" style="margin-top:8px">
        ${dispoSelect("You", byIdName(mine))}
        ${dispoSelect("Opponent", byIdName(theirs))}
      </div>
    </div>`;

  const groupHtml = (await Promise.all(groups
    .filter((g) => g.layouts.length > 0)
    .map(async (g) => {
      const rows = await Promise.all(g.layouts.map(async (layout) => {
        const pattern = patternById[layout.deployment_pattern_id];
        const caption = [pattern?.name, layout.variant && `Variant ${layout.variant}`].filter(Boolean).join(" · ");
        return `
          <button class="w-full flex items-center gap-3 px-4 py-3 text-left" style="background:#1E2228;border:none;font-family:inherit;width:100%">
            <span class="shrink-0" style="width:128px">${await mapThumbHtml(layout)}</span>
            <span class="flex-1 min-w-0">
              <span class="font-display uppercase tracking-wide block" style="color:#E8E2D4;font-size:16px;line-height:1.25">${layout.name}</span>
              <span class="block" style="font-size:11px;color:#8B929E;margin-top:2px">${caption}</span>
            </span>
          </button>`;
      }));
      return `
      <div style="display:flex;flex-direction:column;gap:4px">
        <div class="fs10 uppercase tracking-widest pt-1" style="color:#6B7280">${g.label}</div>
        ${rows.join("")}
      </div>`;
    }))).join("");

  return `
    <div class="space-y-3">
      ${intro}
      ${filterPanel}
      <div style="display:flex;flex-direction:column;gap:12px">${groupHtml}</div>
    </div>`;
}

// --- app chrome -----------------------------------------------------------
function rulesTabBar(activeLabel) {
  return `<div class="mt-3 mb-4 flex gap-1 overflow-x-auto noscroll" style="margin-top:12px;margin-bottom:16px">
    ${RULE_TABS.map((label) => {
      const active = label === activeLabel;
      return `<button class="fs10 uppercase tracking-wider leading-tight px-3 py-2 whitespace-nowrap shrink-0" style="background:${active ? "#8E1D22" : "#1E2228"};color:${active ? "#E8E2D4" : "#C5C9D0"};border:none;font-family:inherit">${label}</button>`;
    }).join("")}
  </div>`;
}

function bottomNav(activeId) {
  const items = [
    ["my-units", "My Units", "boxes"],
    ["armies", "Armies", "shield"],
    ["units", "Roster", "swords"],
    ["rules", "Rules", "bookOpen"],
    ["settings", "Settings", "settings"],
  ];
  return `<nav class="fixed bottom-0 left-0 right-0 z-10 flex border-t" style="background:#14161A;border-top:1px solid #2A2E36">
    <div class="mx-auto flex" style="flex:1;max-width:576px;height:64px">
      ${items.map(([id, label, ic]) => {
        const active = id === activeId;
        return `<button class="flex-1 flex flex-col items-center justify-center gap-1" style="color:${active ? "#E8E2D4" : "#6B7280"};background:none;border:none;font-family:inherit">
          <span style="color:${active ? "#B8925A" : "#6B7280"};display:flex">${icon(ic, active)}</span>
          <span class="fs9 uppercase tracking-widest">${label}</span>
        </button>`;
      }).join("")}
    </div>
  </nav>`;
}

function page(title, bodyHtml, { fixed = false } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="relay-size" content="390x844">
<title>${title}</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Oswald:wght@400;500;600;700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap');
* { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
html, body { width: 390px; height: 844px; overflow: hidden; }
body { font-family: 'IBM Plex Sans', sans-serif; background: #14161A; color: #E8E2D4; position: relative; }
.font-display { font-family: 'Oswald', sans-serif; }
.fs9 { font-size: 9px; } .fs10 { font-size: 10px; } .fs11 { font-size: 11px; } .fs12 { font-size: 12px; }
.uppercase { text-transform: uppercase; }
.tracking-widest { letter-spacing: 0.1em; }
.tracking-wider { letter-spacing: 0.05em; }
.tracking-wide { letter-spacing: 0.025em; }
.leading-tight { line-height: 1.25; }
.flex { display: flex; } .flex-1 { flex: 1 1 0%; } .shrink-0 { flex-shrink: 0; }
.flex-col { flex-direction: column; } .items-center { align-items: center; }
.items-start { align-items: flex-start; } .justify-between { justify-content: space-between; }
.justify-center { justify-content: center; }
.gap-1 { gap: 4px; } .gap-2 { gap: 8px; } .gap-3 { gap: 12px; }
.space-y-3 > * + * { margin-top: 12px; }
.space-y-1 > * + * { margin-top: 4px; }
.px-3 { padding-left: 12px; padding-right: 12px; } .px-4 { padding-left: 16px; padding-right: 16px; }
.py-2 { padding-top: 8px; padding-bottom: 8px; } .py-3 { padding-top: 12px; padding-bottom: 12px; }
.pt-1 { padding-top: 4px; }
.text-left { text-align: left; } .text-center { text-align: center; }
.truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.block { display: block; }
.whitespace-nowrap { white-space: nowrap; }
.overflow-x-auto { overflow-x: auto; }
.noscroll { scrollbar-width: none; } .noscroll::-webkit-scrollbar { display: none; }
.fixed { position: fixed; } .bottom-0 { bottom: 0; } .left-0 { left: 0; } .right-0 { right: 0; }
.mx-auto { margin-left: auto; margin-right: auto; }
.border-t { border-top-width: 1px; border-top-style: solid; }
.z-10 { z-index: 10; } .z-30 { z-index: 30; }
.scroll-area { position: absolute; inset: 0; overflow-y: auto; padding-bottom: 96px; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

// --- page 1: Maps tab, no dispositions, all maps grouped ------------------
async function mapsTabPage() {
  const groups = groupsFor(null, null);
  const body = `
    <div class="scroll-area">
      <div class="pb-24 px-4 pt-6 mx-auto" style="max-width:576px;margin-left:auto;margin-right:auto">
        <h1 class="font-display uppercase tracking-wide" style="font-size:24px;line-height:1">Rules</h1>
        ${rulesTabBar("Maps")}
        ${await mapsContent(groups, { mine: null, theirs: null, showAll: false })}
      </div>
    </div>
    ${bottomNav("rules")}`;
  return page("Army Tracker — Maps", body);
}

// --- page 2: filtered to Take and Hold vs Purge the Foe -------------------
async function mapsTabFilteredPage() {
  const groups = groupsFor("take-and-hold", "purge-the-foe");
  const body = `
    <div class="scroll-area">
      <div class="pb-24 px-4 pt-6 mx-auto" style="max-width:576px;margin-left:auto;margin-right:auto">
        <h1 class="font-display uppercase tracking-wide" style="font-size:24px;line-height:1">Rules</h1>
        ${rulesTabBar("Maps")}
        ${await mapsContent(groups, { mine: "take-and-hold", theirs: "purge-the-foe", showAll: true })}
      </div>
    </div>
    ${bottomNav("rules")}`;
  return page("Army Tracker — Maps (filtered)", body);
}

// --- page 3: full-screen preview of Assets vs Assets 01 -------------------
async function mapPreviewPage() {
  const preview = layoutsData.layouts.find((l) => l.id === "bm-assets-vs-assets-01");
  const pattern = patternById[preview.deployment_pattern_id];
  const uri = await dataUriFor(preview, "full");
  const caption = [pattern?.name, preview.variant && `Variant ${preview.variant}`].filter(Boolean).join(" · ");
  // fixed inset-0 overlay; the image scales to fit (w-full h-auto, max-height
  // 75vh of the 844px viewport = 633px), centered in the flex-1 area.
  const body = `
    <div class="fixed inset-0 z-30 flex flex-col" style="background:#14161A">
      <div class="flex items-center justify-between px-5 py-4 shrink-0">
        <h2 class="font-display uppercase tracking-wide leading-tight" style="font-size:18px">${preview.name}</h2>
        <button class="p-1" style="color:#8B929E;background:none;border:none;display:flex">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>
      <div class="flex-1 flex items-center justify-center px-4" style="padding-bottom:24px;min-height:0">
        <div style="width:100%;max-width:576px">
          <img src="${uri}" alt="${preview.name}" style="display:block;width:100%;height:auto;margin-left:auto;margin-right:auto;object-fit:contain;max-height:633px">
          <p class="fs11 uppercase tracking-widest text-center" style="color:#8B929E;margin-top:12px">${caption}</p>
        </div>
      </div>
      <p class="fs10 uppercase tracking-widest text-center shrink-0" style="color:#6B7280;padding-bottom:16px">Tap anywhere to close</p>
    </div>`;
  return page("Army Tracker — Map preview", body, { fixed: true });
}

// --- write ----------------------------------------------------------------
mkdirSync(OUT_DIR, { recursive: true });
const pages = [["maps-tab.html", mapsTabPage], ["maps-tab-filtered.html", mapsTabFilteredPage], ["map-preview.html", mapPreviewPage]];
for (const [name, build] of pages) {
  const html = await build();
  writeFileSync(new URL(name, OUT_DIR), html);
  console.log(`Wrote ${OUT_DIR.href.endsWith("compact/") ? "mockups/compact/" : "mockups/"}${name} (${(Buffer.byteLength(html) / 1024).toFixed(0)}KB)`);
}