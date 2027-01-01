# RELAY.md

This file provides guidance for Relay (and any other agent working on this repo) when working with code in this repository. It replaces the older CLAUDE.md, which is partly stale — treat this as the source of truth.

## Project overview

**Army Tracker** is a mobile-first Warhammer 40k army builder and game tracker for 11th edition. React + Vite + Tailwind v4, wrapped for Android with Capacitor. Dual target: GitHub Pages web app + signed APK releases. The owner wants to maintain and improve it; the stable baseline is always what's on GitHub `main`.

## Project layout

This repo contains a single app, nested at `army-tracker-project/army-tracker/`. All commands below must be run from that directory:

```
cd army-tracker-project/army-tracker
```

The Android app is built with Capacitor, which wraps this same web app in a native shell. Its generated native project lives at `army-tracker-project/army-tracker/android/` (Capacitor's standard convention — inside the web project, not a sibling of it). `android-twa/` at the repo root is the **previous** Android packaging (a Bubblewrap TWA that just pointed Chrome at the GitHub Pages deploy) — it's left in place but no longer the active path, since it holds the release signing keystore (`android-twa/android.keystore`); don't touch or delete it without being asked.

## Commands

- `npm install` — install dependencies
- `npm run dev` — start the Vite dev server
- `npm run build` — production build for GitHub Pages (outputs to `dist/`; the deploy workflow passes `--base=/WarhammerGameCompanion/` on top of this)
- `npm run cap:build` — production build for the Android app: builds with `base=/` (Capacitor serves from a fixed local origin, no GH Pages subpath) and runs `npx cap sync android` to copy the bundle into the native project. Finish the native build/install from there via Android Studio (`npx cap open android`) or `cd android && ./gradlew assembleDebug` — both require a local JDK + Android SDK.
- `npm run preview` — preview the production build locally
- `npm test` — run the vitest suite (60 tests, all passing as of 2026-11-30). Synthetic fixtures, not live data, so routine data syncs don't break tests but logic changes do.
- `npm run sync-data` — re-pull unit data from upstream sources and regenerate `public/data/*.json`. Run this whenever you want fresher data (a weekly workflow also does this automatically).

### Android release pipeline

`.github/workflows/release-android.yml` builds, signs, and publishes a new Android release automatically whenever relevant app source lands on `main` (path-filtered — data-only syncs don't trigger it) or on manual `workflow_dispatch`. Each release is tagged `android-build-<n>`, where `n` is `github.run_number` used directly as the Android `versionCode` (passed via `-PVERSION_CODE`/`-PVERSION_NAME` Gradle properties — see `android/app/build.gradle`'s `defaultConfig`/`signingConfigs.release`).

Signing uses a dedicated persistent keystore (`army-tracker-project/army-tracker/android/release.keystore`, **gitignored, never committed** — same handling as `android-twa/android.keystore`). Its passwords live in `android/release-signing.env.local` (also gitignored) for local release builds, and as encrypted repo secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) for CI. Losing this keystore means future releases can no longer update apps built from earlier ones — back it up.

To build a signed release locally: `cd android && source release-signing.env.local && ./gradlew assembleRelease -PRELEASE_STORE_FILE="$(pwd)/release.keystore" -PRELEASE_STORE_PASSWORD="$ANDROID_KEYSTORE_PASSWORD" -PRELEASE_KEY_ALIAS="$ANDROID_KEY_ALIAS" -PRELEASE_KEY_PASSWORD="$ANDROID_KEY_PASSWORD" -PVERSION_CODE=<n> -PVERSION_NAME="<x.y>"`.

## Data pipeline (important)

Unit data is **not hardcoded** in the app. `scripts/sync-data.mjs` pulls from two upstream sources and merges them into local JSON files under `public/data/`:

- **Wahapedia** (`wahapedia.ru/wh40k11ed`) — the source for all prose text: unit ability text, wargear-option rule text, detachment rules, enhancements, and stratagems.
- **`@alpaca-software/40kdc-data`** (npm) — the source for all numeric/structural facts: stats, points, weapon numbers, keywords, composition options, leader-attachment eligibility, and Force Disposition mission data. 40kdc deliberately does not store rules prose.

The sync script prefers 40kdc's numbers when it's the newer source, but falls back to Wahapedia's numbers when Wahapedia is newer (e.g. after a dataslate that 40kdc hasn't ingested yet). Any unit 40kdc doesn't have yet falls back to the all-Wahapedia record instead of disappearing.

Outputs:
- `public/data/catalog.json` — the merged unit catalog
- `public/data/detachments.json` — detachments, enhancements, detachment abilities
- `public/data/stratagems.json` — core + per-detachment stratagems
- `public/data/dispositions.json` — Force Disposition mission data (Chapter Approved 2026-2027)
- `public/data/meta.json` — sync metadata (`syncedAt`, `unitCount`, `statsSource`, etc.)

The web app loads these from the live GitHub Pages deploy. The native Android app bundles them at build time, but on each open it compares the live deploy's `meta.json` `syncedAt` against what's cached; if newer, it pulls the rest down and caches via `window.storage` (so it survives to the next launch even offline). See `src/lib/remoteData.js`.

**Preference: fix display issues at render time, not in data files**, so fixes survive future data syncs. Example: the Movement inch-mark bug was fixed via a `formatMovement()` helper in `src/components/shared.jsx`, not by patching `catalog.json`.

## Architecture

The UI is split across `src/App.jsx` and the components in `src/components/`. There is no router — the top-level `App` component switches views based on state.

### Key components (`src/components/`)

| File | Purpose |
|---|---|
| `ArmyList.jsx` | Home screen: army list with multi-select (long-press → Duplicate/Delete/Share), create, import |
| `Roster.jsx` | Grid of unit tiles for the current army, points total, army rename |
| `Datasheet.jsx` | Full-screen detail view for a single unit instance (stats, weapons, abilities, keywords, model count stepper, photo) |
| `AddSheet.jsx` | Bottom-sheet modal for searching the catalog and adding a unit instance to the roster |
| `EffectsPanel.jsx` | Leader/support attachment UI, enhancement chips |
| `RulesPage.jsx` | Rules tab with sub-tabs: Detachments, Doctrines, Stratagems, Keywords, Missions |
| `DoctrineReference.jsx` | Faction doctrine quick reference (11th edition) |
| `KeywordDictionary.jsx` | Searchable dictionary of keywords and game terms (59 entries, 4 categories) |
| `MissionsReference.jsx` | Force Disposition mission data |
| `StratagemsPanel.jsx` | Stratagem list with CP costs |
| `MyUnits.jsx` | Owned units with photos |
| `PhotoFlow.jsx` | Shared photo capture/pick flow |
| `ImportArmySheet.jsx` | Preview and import one or more armies from a JSON file |
| `shared.jsx` | Shared UI primitives (unit tiles, stat display, `formatMovement`, etc.) |

### Key libraries (`src/lib/`)

| File | Purpose |
|---|---|
| `armies.js` | Multi-army persistence on top of `window.storage`. Includes `duplicateArmy`/`duplicateArmies` (remaps leader/support attachments onto new instIds), `refreshAllArmies` (re-syncs stored armies against the current catalog on boot) |
| `catalog.js` | Points math, composition options, unit model counts, leader/support helpers (`isSupportUnit`, `attachmentRole`), enhancement selection helpers |
| `shareArmy.js` | Export/import armies as standalone JSON files. Supports single and multi-army exports. `parseArmyImport` normalizes both formats to an array. `importArmy` accepts one or many and returns the created armies. Also `shareArmiesYellowscribe` (one `.ros` per army) |
| `yellowscribe.js` | `armyToRos`: writes an army as a BattleScribe 11e roster (`.ros` XML) for Yellowscribe (yellowscribe.link → Tabletop Simulator). Only emits what Yellowscribe's `bin/roszParser.js` reads; checked against that parser for every catalog unit |
| `remoteData.js` | On-open check for newer rules data (native app only) |
| `appUpdate.js` | On-open check for a newer Android build via GitHub Releases API (native app only) |
| `collection.js` | Collection tracking (owned units) |
| `agentApi.js` | Tools for AI agents (read armies/owned units/rules, build armies). The only place agent permissions are enforced — see "AI agent API" below |
| `agentAccess.js` | The owner's agent grant (`agent-access` key): on/off, may-create, which armies are editable |
| `agentBridge.js` | Offers the agent tools via WebMCP (`window.toolManager` / older `navigator.modelContext`) and `window.armyTracker.agent`, only while access is on |
| `coreRules.js`, `rules.js`, `detachments.js`, `stratagems.js`, `dispositions.js`, `primary.js`, `secondaries.js`, `missionText.js` | Rules data accessors |
| `keywordDictionary.js` | Keyword dictionary data + helpers |
| `weaponAbilities.js` | Weapon ability parsing and display |
| `image.js`, `imageSearch.js` | Image handling and search |
| `theme.js` | Theme/color definitions |
| `tracker.js` | Game tracker state (wounds, effects) |
| `id.js` | `uid()` generator |

### Persistence (`src/storage.js`)

The app is designed to run inside a host environment where a `window.storage` key-value API (`get`/`set`/`delete`/`list`, async, string values only) is injected. `src/storage.js` is a **dev-only shim**: if `window.storage` isn't already present (i.e. running via `npm run dev` outside that host), it installs a localStorage-backed polyfill under this file, namespaced with a `wh:` prefix. `main.jsx` imports this shim before mounting `App`, so app code can always call `window.storage.*` unconditionally.

Persistence keys used by the app:
- `armies:index` — `[{ id, name, faction, icon, points, unitCount }, ...]` (cheap to load for a list screen)
- `army:<id>` — `{ id, name, faction, units: [...] }` (units never carry `photo` on disk; see `saveArmy`)
- `photo:<instId>` — per-unit photo, stored as a base64 data URL. Photos are downscaled/compressed client-side (`compressImage`, canvas-based, max 500px / JPEG quality 0.75) before being saved, since localStorage has a ~5MB total quota. IndexedDB is the eventual fix for larger collections.
- `active-army` — the id of the army the Units/Game Tracker tabs currently show

### Army sharing (`src/lib/shareArmy.js`)

Exports/imports one or more armies as a standalone JSON file — a one-shot "send this list to someone else," not live sync (there's no backend). `shareArmies(armyIds)` strips per-unit fields that are local session state (`woundsRemaining`, `customEffects`); leader/support attachments (`leaderInstId`, `supportInstId`) and the warlord pick are kept and hands the rest to the native Share sheet (`@capacitor/share` + `@capacitor/filesystem`, writing to the cache dir) when running as the Capacitor app, falling back to the Web Share API or a plain file download when running in a browser. Unit photos travel with the export as inline base64 (already downscaled/compressed by `compressImage`). `parseArmyImport`/`importArmy` do the reverse, regenerating `instId`s via `uid()` on import to avoid colliding with the receiving device's own data (remapping attachment and warlord links onto the new ids), and separately re-persisting each unit's photo under its new `instId` via `setUnitPhoto`. UI: the Share action lives in `ArmyList.jsx`'s multi-select action bar; the import entry point lives in `ImportArmySheet.jsx`.

### Keeping the native app current (`src/lib/remoteData.js`, `src/lib/appUpdate.js`)

Two separate on-open checks, both gated on `Capacitor.isNativePlatform()` (no-ops on the web/PWA build, which is already served fresh):

- **Rules data** (`remoteData.js`) — the catalog/detachments/stratagems/dispositions JSON bundled into the APK is frozen at build time, but `scripts/sync-data.mjs` keeps the GitHub Pages deploy current independently (weekly, `.github/workflows/sync-data.yml`). On each native app open, `App.jsx`'s boot effect compares the live deploy's `meta.json` `syncedAt` against what's loaded; if newer, it pulls the rest down, caches it via `window.storage` (so it survives to the next launch even offline), and feeds it through the existing `checkForDataUpdate`/`updateNotice` banner. The cache is read transparently by `fetchCatalog()`/`fetchDetachments()`/`fetchStratagems()`/`fetchDispositions()` themselves (via `getCachedRemote()`), so components that fetch independently of `App.jsx`'s boot sequence — e.g. `GameTracker.jsx` calling `fetchDispositions()` — pick up cached fresher data too, no wiring needed on their end.
- **App binary** (`appUpdate.js`) — checks the GitHub Releases API for a newer `android-build-*` tag than the installed `versionCode` (see the release pipeline above), and if found, shows a banner to download and install it. This can only ever prompt the system installer, never silently self-update — Android requires a user tap for any app outside the Play Store.

### AI agent API (`src/lib/agentApi.js`, `agentAccess.js`, `agentBridge.js`)

Lets AI agents in the browser work in the app. There's no backend, so the tools run in the page against `window.storage`, exposed two ways by `agentBridge.js`: WebMCP (browsers with a built-in agent discover them) and `window.armyTracker.agent` (`tools` list + `await call(name, input)` → `{ ok, result | error, code }`) for agents that run script in the tab.

Rules, all enforced in `callAgentTool`, which re-reads the grant on every call:
- Off by default. The owner turns it on in Settings → AI agents; nothing is registered until then, and turning it off unregisters everything.
- Every army, owned unit and rule is readable. Only armies the owner ticks (plus armies an agent created, if "Create new armies" is on) are editable; every write tool checks `canAgentEditArmy` first.
- Owned units (`owned-units`) are read-only: no tool writes them (a test asserts no `owned*` key is written). No tool deletes armies.
- Tools reuse the app's own rules (faction match, detachment DP budget and tag clashes, leader eligibility via `canLead`/`canBeLedBy`, enhancement eligibility and cap, warlord = Characters).
- After a write, `onAgentChange` fires; `App.jsx` reloads the army list and open army from storage and shows a banner saying what the agent did.

### Styling

Tailwind v4 utility classes are combined with inline `style` props for the dark, poster-like "Codex" aesthetic (near-black background, faction accent colors via `FACTION_ACCENT`, condensed display font for headers). Fonts (`Oswald`, `IBM Plex Sans`) are loaded via a Google Fonts `@import` injected in a `<style>` tag inside `App`, not in `index.css`.

## Current feature state (as of 2026-11-30)

All of the following are implemented and shipped:
- Multi-army persistence with per-army points/unitCount snapshots
- Per-unit photos (owned units keep photos when added to lists; cloned units keep photos)
- Leader **and** support attachment on the same squad (`leaderInstId` + `supportInstId`)
- Detachment enhancement chips with points counted exactly once regardless of where selected
- Keyword dictionary (59 entries, 4 categories, searchable, filterable)
- Doctrine reference (11th edition faction doctrines)
- **Multi-select army list** (long-press → Duplicate/Delete/Share) — newest feature
- Android status bar hidden while app is open
- AI agent API (Settings → AI agents): agents can read everything and edit only the armies the owner picks; owned units read-only
- Tests: vitest, 186 passing (`npm test`). Synthetic fixtures, not live data.

## Conventions & preferences

- **Rollback safety**: GitHub `main` is the stable baseline. Keep changes commit-by-commit so they can be reverted.
- **Display fixes at render time**, not in data files, so they survive data syncs.
- **UI theme**: exploring redesign options. Mockups already shown for Material 3, Imperial/Parchment, Cyber/Neon, Minimal/Monochrome, Blueprint/Technical. No theme chosen yet.
- **Rejected approaches**: QR-code and WebRTC sharing ("too many caveats") — file-based share is the way.

## Open / pending items

1. **UI theme decision** — user hasn't picked a style from the mockups
2. **CLAUDE.md cleanup** — this file (RELAY.md) replaces it; consider deleting CLAUDE.md or updating it to point here
3. Possible test-suite expansion (detachment DP budget, loadout matcher) if asked

## Quick commands

```
cd army-tracker-project/army-tracker
npm test          # vitest, 60 tests
npm run build     # production build (verifies compile)
npm run sync-data # refresh data from upstream sources
git push origin main   # triggers both CI workflows; new android-build-N follows
```

CI status/releases checkable via public GitHub API (`/actions/runs`, `/releases`) — `gh` CLI is not authenticated in this environment.

## Key files map

| File | Purpose |
|---|---|
| `src/App.jsx` | Top-level component, view switching, boot sequence |
| `src/storage.js` | Dev shim for `window.storage` |
| `src/lib/armies.js` | Multi-army persistence, duplicate/delete |
| `src/lib/catalog.js` | Points math, composition, leader/support helpers |
| `src/lib/shareArmy.js` | Export/import armies as JSON |
| `src/lib/remoteData.js` | On-open data freshness check (native) |
| `src/lib/appUpdate.js` | On-open app update check (native) |
| `src/components/ArmyList.jsx` | Home screen, multi-select |
| `src/components/Roster.jsx` | Army roster grid |
| `src/components/Datasheet.jsx` | Unit detail view |
| `src/components/EffectsPanel.jsx` | Leader/support/enhancement UI |
| `src/components/RulesPage.jsx` | Rules tab (detachments, doctrines, stratagems, keywords, missions) |
| `src/components/KeywordDictionary.jsx` | Keyword dictionary |
| `src/components/DoctrineReference.jsx` | Doctrine quick reference |
| `src/components/ImportArmySheet.jsx` | Import preview + commit |
| `src/components/shared.jsx` | Shared UI primitives |
| `scripts/sync-data.mjs` | Data pipeline (Wahapedia + 40kdc → JSON) |
| `.github/workflows/deploy.yml` | Web deploy to GitHub Pages |
| `.github/workflows/release-android.yml` | Android APK release |
| `.github/workflows/sync-data.yml` | Weekly data sync |
