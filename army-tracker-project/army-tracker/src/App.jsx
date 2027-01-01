import { useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Loader2, Shield, X } from "lucide-react";
import { uid } from "./lib/id.js";
import { fetchCatalog, armyPoints, refreshUnits, selectedWeapons, applyAttach, assignEnhancement, isEnhancementSelected, armyEnhancementPoints } from "./lib/catalog.js";
import {
  loadArmyIndex, createArmy, deleteArmy, duplicateArmies, loadArmy, saveArmy,
  setUnitPhoto, deleteUnitPhoto, getActiveArmyId, setActiveArmyId, refreshAllArmies,
} from "./lib/armies.js";
import { checkForDataUpdate } from "./lib/updateNotice.js";
import { refreshDataFromRemote } from "./lib/remoteData.js";
import { checkForAppUpdate, downloadAndInstallUpdate } from "./lib/appUpdate.js";
import { THEME_CSS, loadTheme, saveTheme } from "./lib/theme.js";
import { shareArmies, shareArmiesYellowscribe, importArmy } from "./lib/shareArmy.js";
import { loadOwned, saveOwned, loadOwnedPhotos, setOwnedPhoto, deleteOwnedPhoto } from "./lib/collection.js";
import { fetchDetachments, detachmentsForFaction, armyDetachmentIds, combineDetachments, isMatchedPlay } from "./lib/detachments.js";
import { fetchStratagems } from "./lib/stratagems.js";
import { fetchIconManifest } from "./lib/icons.js";
import { useCloseOnBack } from "./lib/useCloseOnBack.js";
import { useMediaQuery } from "./lib/useMediaQuery.js";
import ConfirmDialog from "./components/ConfirmDialog.jsx";
import BottomNav from "./components/BottomNav.jsx";
import ArmyList from "./components/ArmyList.jsx";
import Roster from "./components/Roster.jsx";
import Datasheet from "./components/Datasheet.jsx";
import AddSheet from "./components/AddSheet.jsx";
import ImportArmySheet from "./components/ImportArmySheet.jsx";
import FactionPicker from "./components/FactionPicker.jsx";
import DetachmentPicker from "./components/DetachmentPicker.jsx";
import IconPicker from "./components/IconPicker.jsx";
import RulesPage from "./components/RulesPage.jsx";
import { RuleSheet } from "./components/shared.jsx";
import { indexCatalogRules } from "./lib/rules.js";
import MyUnits from "./components/MyUnits.jsx";
import Settings from "./components/Settings.jsx";
import { loadAgentAccess, saveAgentAccess } from "./lib/agentAccess.js";
import { onAgentChange } from "./lib/agentApi.js";
import { startAgentBridge } from "./lib/agentBridge.js";

const fontCss = `
  @import url('https://fonts.googleapis.com/css2?family=Oswald:wght@400;500;600;700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap');
  .font-display { font-family: 'Oswald', sans-serif; }
  .font-body { font-family: 'IBM Plex Sans', sans-serif; }
  .tnum { font-variant-numeric: tabular-nums; }
  .fs9 { font-size: 9px; } .fs10 { font-size: 10px; } .fs11 { font-size: 11px; } .fs12 { font-size: 12px; } .fs15 { font-size: 15px; }
  * { -webkit-tap-highlight-color: transparent; }
  input, textarea { font-family: inherit; }
`;

const dataUpdatedMessage = (refreshedArmyCount) =>
  refreshedArmyCount > 0
    ? `Rules data updated — ${refreshedArmyCount} arm${refreshedArmyCount === 1 ? "y" : "ies"} refreshed automatically.`
    : "Rules data updated.";

export default function App() {
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(null);
  const [catalog, setCatalog] = useState([]);
  // Core-ability rules text comes from the catalog itself (see lib/rules.js);
  // re-indexed synchronously so the render that follows can already link it.
  useMemo(() => indexCatalogRules(catalog), [catalog]);
  const [meta, setMeta] = useState(null);
  const [armies, setArmies] = useState([]);
  const [tab, setTab] = useState("armies");
  const [activeArmyId, setActiveArmyIdState] = useState(null);
  const [army, setArmy] = useState(null);
  const [selectedUnitId, setSelectedUnitId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [creatingArmy, setCreatingArmy] = useState(false);
  const [importingArmy, setImportingArmy] = useState(false);
  const [owned, setOwned] = useState(new Map());
  // Per-owned-unit photos (the "library" image for a unit you own). Applied
  // to a new list instance when the unit is added; carried forward on clone.
  const [ownedPhotos, setOwnedPhotos] = useState(new Map());
  const [detachments, setDetachments] = useState([]);
  const [pickingDetachment, setPickingDetachment] = useState(false);
  const [stratagems, setStratagems] = useState(null);
  const [icons, setIcons] = useState([]);
  const [pickingIcon, setPickingIcon] = useState(false);
  const [updateNotice, setUpdateNotice] = useState(null);
  const [appUpdate, setAppUpdate] = useState(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [theme, setThemeState] = useState("codex");
  // AI agent access (Settings → AI agents): off until the owner turns it on.
  const [agentAccess, setAgentAccess] = useState(null);
  const [agentNotice, setAgentNotice] = useState(null);
  // Landscape tablets (and wide-enough rotated phones) get a two-pane
  // roster + datasheet split view instead of the datasheet taking over the
  // whole screen. Portrait/narrow layout below this breakpoint is untouched.
  const isWide = useMediaQuery("(min-width: 768px)");

  // Its own small, independent effect (not nested inside the big boot
  // effect below) so the persisted theme choice — a single fast
  // window.storage.get — is applied as early as possible, ideally before
  // the loading spinner even shows, rather than waiting behind catalog/army
  // loading.
  useEffect(() => {
    loadTheme().then(setThemeState);
  }, []);
  // ---- AI agents (lib/agentApi.js) ----
  // The tools read the app's loaded data through this ref, so they always
  // see the latest catalog without re-registering on every change.
  const agentDataRef = useRef({ catalog: [], detachments: [], stratagems: null });
  agentDataRef.current = { catalog, detachments, stratagems };
  const activeArmyIdRef = useRef(activeArmyId);
  activeArmyIdRef.current = activeArmyId;
  useEffect(() => { loadAgentAccess().then(setAgentAccess); }, []);
  // Offer the tools only while access is on; turning it off unregisters them.
  useEffect(() => {
    if (!agentAccess?.enabled) return undefined;
    return startAgentBridge(() => agentDataRef.current);
  }, [agentAccess?.enabled]);
  // An agent wrote straight to storage: pull the change onto the screen and
  // say what it did, so nothing changes behind the owner's back.
  useEffect(() => onAgentChange(async (change) => {
    setArmies(await loadArmyIndex());
    setAgentAccess(await loadAgentAccess());
    if (change.armyId && change.armyId === activeArmyIdRef.current) {
      const loaded = await loadArmy(change.armyId);
      if (loaded) setArmy({ ...loaded, units: refreshUnits(loaded.units, agentDataRef.current.catalog) });
    }
    setAgentNotice(`AI agent ${change.summary}${change.armyName && !change.summary.includes(change.armyName) ? ` in "${change.armyName}"` : ""}.`);
  }), []);
  const handleSetAgentAccess = async (next) => {
    setAgentAccess(await saveAgentAccess(next));
  };

  const handleSetTheme = (id) => {
    setThemeState(id);
    saveTheme(id);
  };

  // Each full-screen/overlay view closes on the device back gesture instead
  // of exiting the app.
  useCloseOnBack(!!selectedUnitId, () => setSelectedUnitId(null));
  useCloseOnBack(adding, () => setAdding(false));
  useCloseOnBack(creatingArmy, () => setCreatingArmy(false));
  useCloseOnBack(importingArmy, () => setImportingArmy(false));
  useCloseOnBack(pickingDetachment, () => setPickingDetachment(false));
  useCloseOnBack(pickingIcon, () => setPickingIcon(false));

  const factions = useMemo(() => [...new Set(catalog.map((c) => c.faction))].sort(), [catalog]);
  // The army's detachments (11e armies can take several — see
  // lib/detachments.js), and the same merged into one detachment-shaped
  // object for everything that just needs "the army's rules/enhancements".
  const selectedDetachments = useMemo(
    () => armyDetachmentIds(army).map((id) => detachments.find((d) => d.id === id)).filter(Boolean),
    [army, detachments]
  );
  const detachment = useMemo(() => combineDetachments(selectedDetachments), [selectedDetachments]);
  // What the roster and datasheets show: a unit with no photo of its own
  // falls back to its My Units photo, so a photo set there shows on every
  // list that has that unit (older lists, copies and imports included), not
  // only on units added after it was set. Display only: `army` itself, and
  // so what's saved, is unchanged.
  const viewArmy = useMemo(() => {
    if (!army || ownedPhotos.size === 0) return army;
    return { ...army, units: army.units.map((u) => (u.photo || !ownedPhotos.has(u.id) ? u : { ...u, photo: ownedPhotos.get(u.id) })) };
  }, [army, ownedPhotos]);

  // Swaps freshly-fetched catalog/detachment/stratagem data into state and
  // re-runs every stored army against it — shared by the native boot-time
  // refresh below and the manual "Check now" trigger in Settings.jsx, so
  // both paths apply a fresh pull the same way. Returns how many armies
  // actually changed, for the "data updated" notice.
  const applyFreshCatalog = async (freshCatalog, freshDetachments, freshStratagems) => {
    setCatalog(freshCatalog.units);
    setMeta(freshCatalog.meta);
    if (freshDetachments) setDetachments(freshDetachments);
    if (freshStratagems) setStratagems(freshStratagems);
    const refreshedCount = await refreshAllArmies(freshCatalog.units);
    setArmy((a) => (a ? { ...a, units: refreshUnits(a.units, freshCatalog.units) } : a));
    return refreshedCount;
  };

  useEffect(() => {
    (async () => {
      let units = [];
      let metaData = null;
      try {
        const res = await fetchCatalog();
        units = res.units;
        metaData = res.meta;
        setCatalog(units);
        setMeta(res.meta);
      } catch (err) {
        setCatalogError(err.message);
      }
      try {
        setDetachments(await fetchDetachments());
      } catch { /* detachment features degrade gracefully without this */ }
      try {
        setStratagems(await fetchStratagems());
      } catch { /* stratagems section just won't render without this */ }
      try {
        setIcons(await fetchIconManifest());
      } catch { /* icon library just won't have results; upload still works */ }

      // Refresh every stored army against the fresh catalog — not just
      // whichever one ends up active below — so a data sync (updated
      // stats, points, or rules) reaches all of them without the user
      // having to open each one manually.
      const refreshedArmyCount = units.length ? await refreshAllArmies(units) : 0;

      const index = await loadArmyIndex();
      setArmies(index);
      const activeId = await getActiveArmyId();
      if (activeId && index.some((a) => a.id === activeId)) {
        setActiveArmyIdState(activeId);
        const loaded = await loadArmy(activeId);
        setArmy({ ...loaded, units: refreshUnits(loaded.units, units) });
      }
      const ownedMap = await loadOwned();
      setOwned(ownedMap);
      // Load each owned unit's library photo (cheap: only the ones owned).
      if (ownedMap.size) setOwnedPhotos(await loadOwnedPhotos([...ownedMap.keys()]));

      if (metaData && (await checkForDataUpdate(metaData))) {
        setUpdateNotice(dataUpdatedMessage(refreshedArmyCount));
      }

      setLoading(false);
      checkForAppUpdate().then(setAppUpdate).catch(() => {});

      // Native only, and only after first paint: the bundled/cached data
      // above might already be behind whatever scripts/sync-data.mjs has
      // since published to GitHub Pages (this APK's copy is frozen at build
      // time). Check that live source and, if it's newer, swap it in for
      // this session too — not blocking startup on a network round trip.
      if (Capacitor.isNativePlatform()) {
        const remoteMeta = await refreshDataFromRemote(metaData).catch((err) => {
          console.error("Rules data refresh failed", err);
          return null;
        });
        if (remoteMeta) {
          const [freshCatalog, freshDetachments, freshStratagems] = await Promise.all([
            fetchCatalog(),
            fetchDetachments().catch(() => null),
            fetchStratagems().catch(() => null),
          ]);
          const refreshedCount = await applyFreshCatalog(freshCatalog, freshDetachments, freshStratagems);
          if (await checkForDataUpdate(freshCatalog.meta)) {
            setUpdateNotice(dataUpdatedMessage(refreshedCount));
          }
        }
      }
    })();
  }, []);

  const setOwnedQty = (catalogId, qty) => {
    setOwned((prev) => {
      const next = new Map(prev);
      if (qty > 0) next.set(catalogId, qty);
      else next.delete(catalogId);
      saveOwned(next);
      return next;
    });
  };

  // Set (or clear, when dataUrl is null) the "library" photo for an owned
  // unit. Units already in a list show it too, unless they have a photo of
  // their own (see viewArmy). Returns false if the photo couldn't be stored.
  const setOwnedUnitPhoto = async (catalogId, dataUrl) => {
    if (dataUrl) {
      if (!(await setOwnedPhoto(catalogId, dataUrl))) return false;
    } else await deleteOwnedPhoto(catalogId);
    setOwnedPhotos((prev) => {
      const next = new Map(prev);
      if (dataUrl) next.set(catalogId, dataUrl);
      else next.delete(catalogId);
      return next;
    });
    return true;
  };

  // After a My Units import (see ImportCollectionSheet): storage is already
  // written, so just pull the merged counts and new photos into state.
  const handleCollectionImported = ({ owned: nextOwned, photos }) => {
    setOwned(new Map(nextOwned));
    setOwnedPhotos((prev) => new Map([...prev, ...photos]));
  };

  useEffect(() => {
    if (!army) return;
    (async () => {
      await saveArmy(army);
      const points = armyPoints(army);
      setArmies((prev) => prev.map((a) => (a.id === army.id ? { ...a, name: army.name, icon: army.icon, points, unitCount: army.units.length } : a)));
    })();
  }, [army]);

  // A unit picked on one visit to the army page must not carry over to the
  // next: on wide screens the bottom nav stays visible while a datasheet is
  // open, so without this, leaving and reopening an army (or shrinking the
  // window) lands on that old datasheet instead of the army overview.
  const changeTab = (next) => {
    setSelectedUnitId(null);
    setTab(next);
  };

  const openArmy = async (id) => {
    const loaded = await loadArmy(id);
    setArmy({ ...loaded, units: refreshUnits(loaded.units, catalog) });
    setActiveArmyIdState(id);
    await setActiveArmyId(id);
    setSelectedUnitId(null);
    setTab("units");
  };
  const pickFaction = async (faction) => {
    const created = await createArmy(faction, faction);
    setArmies((prev) => [...prev, { id: created.id, name: created.name, faction, points: 0, unitCount: 0 }]);
    setArmy(created);
    setActiveArmyIdState(created.id);
    await setActiveArmyId(created.id);
    setCreatingArmy(false);
    setSelectedUnitId(null);
    setTab("units");
  };
  const handleDeleteArmies = (ids) => {
    const n = ids.length;
    setConfirmDialog({
      message: n === 1 ? "Delete this army? This can't be undone." : `Delete ${n} armies? This can't be undone.`,
      confirmLabel: "Delete",
      danger: true,
      onConfirm: async () => {
        setConfirmDialog(null);
        for (const id of ids) await deleteArmy(id);
        const removed = new Set(ids);
        setArmies((prev) => prev.filter((a) => !removed.has(a.id)));
        if (ids.includes(activeArmyId)) {
          setArmy(null);
          setActiveArmyIdState(null);
        }
      },
    });
  };

  const handleShareArmies = async (ids) => {
    try {
      await shareArmies(ids);
    } catch (err) {
      console.error("Failed to share armies", err);
    }
  };
  const handleExportYellowscribe = async (ids) => {
    try {
      await shareArmiesYellowscribe(ids, { catalog, detachments });
    } catch (err) {
      console.error("Failed to export armies for Yellowscribe", err);
    }
  };
  const handleDuplicateArmies = async (ids) => {
    const created = await duplicateArmies(ids);
    setArmies((prev) => [
      ...prev,
      ...created.map((a) => ({ id: a.id, name: a.name, faction: a.faction, icon: a.icon, points: armyPoints(a), unitCount: a.units.length })),
    ]);
  };
  const handleImportArmy = async (armyData) => {
    const created = await importArmy(armyData);
    setArmies((prev) => [
      ...prev,
      ...created.map((a) => ({ id: a.id, name: a.name, faction: a.faction, icon: a.icon, points: armyPoints(a), unitCount: a.units.length })),
    ]);
    setImportingArmy(false);
  };

  const handleInstallUpdate = async () => {
    if (!appUpdate) return;
    setInstallingUpdate(true);
    try {
      await downloadAndInstallUpdate(appUpdate.downloadUrl);
    } catch (err) {
      console.error("Failed to download/install update", err);
    } finally {
      setInstallingUpdate(false);
    }
  };

  // Manual "Check now" trigger from Settings.jsx — re-runs the same checks
  // the boot effect does on native, but also works on web (which is already
  // served fresh on every load, so this mostly catches a sync that landed
  // in the last few minutes) rather than being a no-op there.
  const handleCheckRulesUpdate = async () => {
    try {
      if (Capacitor.isNativePlatform()) {
        const remoteMeta = await refreshDataFromRemote(meta);
        if (!remoteMeta) return { updated: false };
        const [freshCatalog, freshDetachments, freshStratagems] = await Promise.all([
          fetchCatalog(),
          fetchDetachments().catch(() => null),
          fetchStratagems().catch(() => null),
        ]);
        const refreshedCount = await applyFreshCatalog(freshCatalog, freshDetachments, freshStratagems);
        if (await checkForDataUpdate(freshCatalog.meta)) setUpdateNotice(dataUpdatedMessage(refreshedCount));
        return { updated: true };
      }

      const freshCatalog = await fetchCatalog();
      if (!freshCatalog.meta?.syncedAt || freshCatalog.meta.syncedAt === meta?.syncedAt) return { updated: false };
      const [freshDetachments, freshStratagems] = await Promise.all([
        fetchDetachments().catch(() => null),
        fetchStratagems().catch(() => null),
      ]);
      const refreshedCount = await applyFreshCatalog(freshCatalog, freshDetachments, freshStratagems);
      if (await checkForDataUpdate(freshCatalog.meta)) setUpdateNotice(dataUpdatedMessage(refreshedCount));
      return { updated: true };
    } catch (err) {
      console.error("Failed to check for rules data update", err);
      return { updated: false, error: true };
    }
  };

  const handleCheckAppUpdate = async () => {
    try {
      const result = await checkForAppUpdate();
      setAppUpdate(result);
      return result;
    } catch (err) {
      console.error("Failed to check for app update", err);
      return null;
    }
  };

  const addUnit = (cat) => {
    const instId = uid();
    // A unit you own can carry a "library" photo (set in My Units); the new
    // instance starts with it. Persisted under this instId so it survives a
    // reload even if the owned-photo is later changed/removed.
    const photo = ownedPhotos.get(cat.id) || undefined;
    setArmy((a) => ({ ...a, units: [...a.units, { ...cat, instId, compositionIndex: 0, photo }] }));
    if (photo) setUnitPhoto(instId, photo);
  };
  const removeUnit = (instId) => {
    setArmy((a) => ({
      ...a,
      units: a.units.filter((u) => u.instId !== instId),
      warlordInstId: a.warlordInstId === instId ? undefined : a.warlordInstId,
    }));
    deleteUnitPhoto(instId);
    setSelectedUnitId((cur) => (cur === instId ? null : cur));
  };
  const duplicateUnit = (instId) => {
    setArmy((a) => {
      const index = a.units.findIndex((u) => u.instId === instId);
      if (index === -1) return a;
      const src = a.units[index];
      // Clones keep the photo (unlike wounds/effects, which are per-instance
      // state). Persist it under the new instId so it survives a reload.
      const copy = { ...src, instId: uid(), leaderInstId: undefined, supportInstId: undefined, woundsRemaining: undefined, customEffects: [] };
      if (src.photo) setUnitPhoto(copy.instId, src.photo);
      const units = [...a.units];
      units.splice(index + 1, 0, copy);
      return { ...a, units };
    });
  };
  const setComposition = (instId, index) => {
    setArmy((a) => ({ ...a, units: a.units.map((u) => (u.instId === instId ? { ...u, compositionIndex: index } : u)) }));
  };
  const setPhoto = async (instId, dataUrl) => {
    // Save first and only show the photo once it's stored, so a failed save
    // (localStorage full) is reported by PhotoFlow instead of the photo
    // showing until the next restart and then vanishing.
    const ok = await setUnitPhoto(instId, dataUrl);
    if (ok) setArmy((a) => ({ ...a, units: a.units.map((u) => (u.instId === instId ? { ...u, photo: dataUrl } : u)) }));
    return ok;
  };

  const setMode = (mode) => {
    setArmy((a) => ({ ...a, mode }));
  };
  const pickIcon = (icon) => {
    setArmy((a) => ({ ...a, icon }));
    setPickingIcon(false);
  };
  // Tapping a detachment in the picker adds it, or removes it if it's
  // already in the army.
  const toggleDetachment = (id) => {
    setArmy((a) => {
      const ids = armyDetachmentIds(a);
      const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
      const { detachmentId, ...rest } = a;
      return { ...rest, detachmentIds: next };
    });
  };
  const setBattleSize = (size) => setArmy((a) => ({ ...a, battleSize: size }));
  // Warlord pick (11e §25, optional): stored on the army as warlordInstId.
  // Passing null clears it.
  const setWarlord = (instId) => {
    setArmy((a) => ({ ...a, warlordInstId: instId || undefined }));
  };
  const resetGame = () => {
    setConfirmDialog({
      message: "Reset wounds, effects and objective cards for this army?",
      confirmLabel: "Reset",
      onConfirm: () => {
        setArmy((a) => ({ ...a, units: a.units.map((u) => ({ ...u, woundsRemaining: undefined, customEffects: [] })), secondary_draws: [], secondary_excluded: [] }));
        setConfirmDialog(null);
      },
    });
  };
  const setWounds = (instId, n) => {
    setArmy((a) => ({ ...a, units: a.units.map((u) => (u.instId === instId ? { ...u, woundsRemaining: n } : u)) }));
  };
  // Attach/detach a leader OR support to a squad. The slot is chosen by the
  // attached unit's role (see applyAttach), so a squad can carry BOTH a leader
  // and a support at once; a character still attaches to only one squad per
  // role. Named setLeader for back-compat with the onSetLeader prop.
  const setLeader = (followerInstId, attacherInstId) => {
    setArmy((a) => ({ ...a, units: applyAttach(a.units, followerInstId, attacherInstId) }));
  };
  const setEnhancement = (instId, enhancementId) => {
    // Points are frozen onto the unit at selection time (rather than looked
    // up fresh from `detachment` every time points are totaled) so army
    // totals stay correct wherever they're computed — including armies.js's
    // saveArmy(), which persists a points snapshot without any detachment
    // data in scope. An enhancement is carried by one leader, so it's routed
    // off any other unit (assignEnhancement); clearing sets both id and pts.
    const enhancementPoints = enhancementId ? detachment?.enhancements?.find((e) => e.id === enhancementId)?.points ?? 0 : 0;
    setArmy((a) => ({
      ...a,
      units: assignEnhancement(a.units, enhancementId, instId).map((u) => (u.instId === instId ? { ...u, enhancementId, enhancementPoints } : u)),
    }));
  };
  // Army-level enhancement selection (currently only set programmatically;
  // the detachment section lists enhancements as info-only).
  // Toggles an {id, points} entry on army.selectedEnhancements. Points are
  // frozen at selection time so the total is self-contained (see
  // armyEnhancementPoints); it's never double-counted with a unit assignment.
  const toggleEnhancement = (enhancementId) => {
    setArmy((a) => {
      const cur = a.selectedEnhancements || [];
      if (cur.some((s) => s.id === enhancementId)) {
        return { ...a, selectedEnhancements: cur.filter((s) => s.id !== enhancementId) };
      }
      const points = detachment?.enhancements?.find((e) => e.id === enhancementId)?.points ?? 0;
      return { ...a, selectedEnhancements: [...cur, { id: enhancementId, points }] };
    });
  };
  const addCustomEffect = (instId, text) => {
    setArmy((a) => ({
      ...a,
      units: a.units.map((u) => (u.instId === instId ? { ...u, customEffects: [...(u.customEffects || []), { id: uid(), text }] } : u)),
    }));
  };
  const removeCustomEffect = (instId, effectId) => {
    setArmy((a) => ({
      ...a,
      units: a.units.map((u) => (u.instId === instId ? { ...u, customEffects: (u.customEffects || []).filter((e) => e.id !== effectId) } : u)),
    }));
  };
  const toggleWeapon = (instId, category, name) => {
    setArmy((a) => ({
      ...a,
      units: a.units.map((u) => {
        if (u.instId !== instId) return u;
        const shown = selectedWeapons(u);
        const current = { ranged: shown.ranged.map((w) => w.name), melee: shown.melee.map((w) => w.name) };
        const list = current[category];
        const nextList = list.includes(name) ? list.filter((n) => n !== name) : [...list, name];
        return { ...u, weaponSelection: { ...current, [category]: nextList } };
      }),
    }));
  };

  const setWargearCount = (instId, key, count) => {
    setArmy((a) => ({
      ...a,
      units: a.units.map((u) => (u.instId === instId ? { ...u, wargearCounts: { ...(u.wargearCounts || {}), [key]: count } } : u)),
    }));
  };

  if (loading) {
    return (
      <div data-theme={theme} className="font-body min-h-screen flex items-center justify-center" style={{ background: "var(--wh-bg)", color: "var(--wh-muted)" }}>
        <style>{fontCss}</style>
        <style>{THEME_CSS}</style>
        <Loader2 className="animate-spin" size={28} />
      </div>
    );
  }

  const selectedUnit = viewArmy && viewArmy.units.find((u) => u.instId === selectedUnitId);

  return (
    <div data-theme={theme} className="font-body min-h-screen" style={{ background: "var(--wh-bg)", color: "var(--wh-text)" }}>
      <style>{fontCss}</style>
      <style>{THEME_CSS}</style>
      {catalogError && (
        <div className="px-4 py-2 fs11 text-center" style={{ background: "#3A1414", color: "#E8B4B4" }}>
          Couldn't load the unit catalog ({catalogError}). Run <code>npm run sync-data</code> and reload.
        </div>
      )}
      {updateNotice && (
        <div className="flex items-center justify-center gap-2 px-4 py-2 fs11 text-center" style={{ background: "#2A2413", color: "#D9C48A" }}>
          <span>{updateNotice}</span>
          <button onClick={() => setUpdateNotice(null)} className="shrink-0 active:opacity-70" style={{ color: "#D9C48A" }}><X size={14} /></button>
        </div>
      )}
      {agentNotice && (
        <div className="flex items-center justify-center gap-2 px-4 py-2 fs11 text-center" style={{ background: "#1B2233", color: "#A9BCE0" }}>
          <span>{agentNotice}</span>
          <button onClick={() => setAgentNotice(null)} className="shrink-0 active:opacity-70" style={{ color: "#A9BCE0" }}><X size={14} /></button>
        </div>
      )}
      {appUpdate && (
        <div className="flex items-center justify-center gap-3 px-4 py-2 fs11 text-center" style={{ background: "#132A1F", color: "#8AD9A8" }}>
          <span>App update available.</span>
          <button onClick={handleInstallUpdate} disabled={installingUpdate}
            className="shrink-0 px-3 py-1 uppercase tracking-widest active:opacity-70 disabled:opacity-50"
            style={{ background: "#1F5C3A", color: "#E8E2D4" }}>
            {installingUpdate ? "Downloading…" : "Update"}
          </button>
          <button onClick={() => setAppUpdate(null)} className="shrink-0 active:opacity-70" style={{ color: "#8AD9A8" }}><X size={14} /></button>
        </div>
      )}

      {selectedUnit && !isWide ? (
        <Datasheet unit={selectedUnit} armyUnits={viewArmy.units} detachment={detachment} editing={(army.mode || "edit") === "edit"}
          army={viewArmy}
          onBack={() => setSelectedUnitId(null)}
          onRemove={() => removeUnit(selectedUnit.instId)}
          onComposition={(index) => setComposition(selectedUnit.instId, index)}
          onPhoto={(url) => setPhoto(selectedUnit.instId, url)}
          onWounds={setWounds}
          onSetLeader={setLeader}
          onSetEnhancement={setEnhancement}
          onAddCustomEffect={addCustomEffect}
          onRemoveCustomEffect={removeCustomEffect}
          onToggleWeapon={toggleWeapon}
          onSetWargearCount={setWargearCount}
          onSetWarlord={setWarlord} />
      ) : (
        <>
          {tab === "my-units" && (
            <MyUnits catalog={catalog} owned={owned} onSetQty={setOwnedQty} photos={ownedPhotos} onSetPhoto={setOwnedUnitPhoto} onImported={handleCollectionImported} />
          )}

          {tab === "armies" && (
            <ArmyList armies={armies} meta={meta} activeArmyId={activeArmyId}
              onSelect={openArmy} onCreate={() => setCreatingArmy(true)}
              onDelete={(ids) => handleDeleteArmies(ids)}
              onDuplicate={(ids) => handleDuplicateArmies(ids)}
              onShare={(ids) => handleShareArmies(ids)}
              onExportYellowscribe={(ids) => handleExportYellowscribe(ids)} onImport={() => setImportingArmy(true)} />
          )}

          {tab === "units" && (
            army ? (
              isWide ? (
                <div className="flex" style={{ height: "calc(100vh - 64px)" }}>
                  <div className="overflow-y-auto shrink-0" style={{ width: 400, borderRight: "1px solid var(--wh-border)" }}>
                    <Roster army={viewArmy} detachments={selectedDetachments} stratagems={stratagems}
                      onRemoveDetachment={toggleDetachment} onSetBattleSize={setBattleSize}
                      onRename={(name) => setArmy((a) => ({ ...a, name }))}
                      onSelect={setSelectedUnitId}
                      onAdd={() => setAdding(true)}
                      onOpenDetachmentPicker={() => setPickingDetachment(true)}
                      onResetGame={resetGame}
                      onSetMode={setMode}
                      onOpenIconPicker={() => setPickingIcon(true)}
                      selectedUnitId={selectedUnitId}
                      fixedAddButton={false}
                      onUpdate={(patch) => setArmy((a) => ({ ...a, ...patch }))}
                      onDuplicateUnit={duplicateUnit}
                      onDeleteUnit={removeUnit}
                      onSetWarlord={setWarlord} />
                  </div>
                  <div className="flex-1 overflow-y-auto">
                    {selectedUnit ? (
                      <Datasheet unit={selectedUnit} armyUnits={viewArmy.units} detachment={detachment} editing={(army.mode || "edit") === "edit"}
                        army={viewArmy}
                        onBack={() => setSelectedUnitId(null)}
                        onRemove={() => removeUnit(selectedUnit.instId)}
                        onComposition={(index) => setComposition(selectedUnit.instId, index)}
                        onPhoto={(url) => setPhoto(selectedUnit.instId, url)}
                        onWounds={setWounds}
                        onSetLeader={setLeader}
                        onSetEnhancement={setEnhancement}
                        onAddCustomEffect={addCustomEffect}
                        onRemoveCustomEffect={removeCustomEffect}
                        onToggleWeapon={toggleWeapon}
          onSetWargearCount={setWargearCount}
                        onSetWarlord={setWarlord} />
                    ) : (
                      <div className="h-full flex flex-col items-center justify-center text-center px-6" style={{ color: "var(--wh-dim)" }}>
                        <Shield size={28} className="mb-3" style={{ color: "var(--wh-border)" }} />
                        <p className="font-display uppercase tracking-wide text-base" style={{ color: "var(--wh-muted)" }}>Select a unit</p>
                        <p className="text-sm mt-1">Its datasheet will open here.</p>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <Roster army={viewArmy} detachments={selectedDetachments} stratagems={stratagems}
                      onRemoveDetachment={toggleDetachment} onSetBattleSize={setBattleSize}
                  onRename={(name) => setArmy((a) => ({ ...a, name }))}
                  onSelect={setSelectedUnitId}
                  onAdd={() => setAdding(true)}
                  onOpenDetachmentPicker={() => setPickingDetachment(true)}
                  onResetGame={resetGame}
                  onSetMode={setMode}
                  onOpenIconPicker={() => setPickingIcon(true)}
                  onUpdate={(patch) => setArmy((a) => ({ ...a, ...patch }))}
                  onDuplicateUnit={duplicateUnit}
                  onDeleteUnit={removeUnit}
                  onSetWarlord={setWarlord} />
              )
            ) : (
              <div className="pb-24 px-6 pt-24 text-center max-w-xl mx-auto" style={{ color: "var(--wh-muted)" }}>
                <Shield size={28} className="mx-auto mb-3" style={{ color: "var(--wh-border)" }} />
                <p className="font-display uppercase tracking-wide text-lg" style={{ color: "var(--wh-text)" }}>No army selected</p>
                <p className="text-sm mt-1 mb-5">Pick or start an army to see its units here.</p>
                <button onClick={() => setTab("armies")} className="px-5 py-3 font-display uppercase tracking-widest text-sm"
                  style={{ background: "var(--wh-accent)", color: "var(--wh-text)" }}>Go to Armies</button>
              </div>
            )
          )}

          {tab === "rules" && <RulesPage detachments={detachments} stratagems={stratagems} armyFaction={army?.faction} catalog={catalog} />}

          {tab === "settings" && (
            <Settings meta={meta} onCheckRulesUpdate={handleCheckRulesUpdate}
              appUpdate={appUpdate} installingUpdate={installingUpdate}
              onCheckAppUpdate={handleCheckAppUpdate} onInstallUpdate={handleInstallUpdate}
              theme={theme} onSetTheme={handleSetTheme} catalog={catalog}
              armies={armies} agentAccess={agentAccess} onSetAgentAccess={handleSetAgentAccess} />
          )}

          <BottomNav tab={tab} onChange={changeTab} />
        </>
      )}

      {adding && army && <AddSheet catalog={catalog} faction={army.faction} owned={owned} onClose={() => setAdding(false)} onPick={addUnit} />}
      {creatingArmy && <FactionPicker factions={factions} onClose={() => setCreatingArmy(false)} onPick={pickFaction} />}
      {importingArmy && <ImportArmySheet onClose={() => setImportingArmy(false)} onImport={handleImportArmy} />}
      {pickingDetachment && army && (
        <DetachmentPicker detachments={detachmentsForFaction(detachments, army.faction).filter(isMatchedPlay)}
          army={army} selected={selectedDetachments}
          onClose={() => setPickingDetachment(false)} onToggle={toggleDetachment} />
      )}
      {pickingIcon && army && (
        <IconPicker icons={icons} onClose={() => setPickingIcon(false)} onPick={pickIcon} />
      )}
      <ConfirmDialog open={!!confirmDialog} message={confirmDialog?.message} confirmLabel={confirmDialog?.confirmLabel}
        danger={confirmDialog?.danger} onConfirm={() => confirmDialog?.onConfirm()} onCancel={() => setConfirmDialog(null)} />
      <RuleSheet />
    </div>
  );
}
