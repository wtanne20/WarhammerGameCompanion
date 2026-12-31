// Web (GitHub Pages) version updates, via the service worker.
//
// The service worker precaches the app shell, so a plain refresh is served
// from that cache. When a new build is deployed, the new worker installs,
// takes over right away (skipWaiting + clientsClaim in vite.config.js) and
// this module is told about it. We then swap the page over to the new
// version at a moment that can't interrupt anything:
//   - straight away if the page has only just loaded (nothing typed yet),
//   - as soon as the tab is hidden (switched away / minimised / app closed),
//   - or when the user taps "Reload" on the banner App.jsx shows.
// Everything the app saves lives in window.storage (localStorage), which a
// service worker update never touches, so a reload loses nothing.
//
// A long-open tab also re-checks for a new version every hour and whenever
// it comes back into view, rather than only on a fresh page load.

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
// A new version found this soon after page load is applied without asking:
// the user hasn't had time to start editing anything.
const BOOT_GRACE_MS = 4000;

let updateReady = false;
const listeners = new Set();

/** Subscribe to "a new version is ready" (fires at most once). Returns an unsubscribe. */
export function onUpdateReady(cb) {
  if (updateReady) cb();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function isUpdateReady() {
  return updateReady;
}

/**
 * Wire up the update flow. `registerSW` is vite-plugin-pwa's register function
 * (passed in so this stays testable without the virtual module); `env` lets
 * tests stand in for window/document/navigator.
 */
export function setupSwUpdates(registerSW, env = {}) {
  const win = env.window ?? globalThis.window;
  const doc = env.document ?? globalThis.document;
  const nav = env.navigator ?? globalThis.navigator;
  const now = env.now ?? (() => Date.now());
  const reload = env.reload ?? (() => win.location.reload());
  const startedAt = now();
  let reloading = false;

  const doReload = () => {
    if (reloading) return;
    reloading = true;
    reload();
  };

  const onHidden = () => {
    if (doc.visibilityState === "hidden") doReload();
  };

  const handleNewVersion = () => {
    if (updateReady) return;
    updateReady = true;
    if (now() - startedAt < BOOT_GRACE_MS || doc.visibilityState === "hidden") {
      doReload();
      return;
    }
    doc.addEventListener("visibilitychange", onHidden);
    for (const cb of listeners) cb();
  };

  registerSW({
    immediate: true,
    // Called once the new service worker has taken control of this page.
    onNeedReload: handleNewVersion,
    onRegisteredSW(swUrl, registration) {
      if (!registration) return;
      const check = () => {
        if (updateReady || nav.onLine === false) return;
        registration.update().catch(() => {});
      };
      win.setInterval(check, CHECK_INTERVAL_MS);
      doc.addEventListener("visibilitychange", () => {
        if (doc.visibilityState === "visible") check();
      });
    },
  });

  return { reloadNow: doReload };
}

let api = null;

/** Called from main.jsx. */
export function initSwUpdates(registerSW) {
  api = setupSwUpdates(registerSW);
}

/** The banner's "Reload" button. */
export function applyUpdateNow() {
  if (api) api.reloadNow();
  else globalThis.window?.location.reload();
}

// Tests only.
export function __resetForTests() {
  updateReady = false;
  listeners.clear();
  api = null;
}
