// "Get the app" helpers for the web build: work out which device the page
// is open on, whether it's already installed (running from the home screen
// / as a desktop app), and catch Chrome/Edge's install prompt so Settings
// can offer a one-tap Install button instead of hiding it in a browser menu.
//
// Also asks the browser to keep this site's storage. Armies and photos live
// in localStorage, and Safari on iPhone wipes a site's storage after 7 days
// without a visit unless the site is added to the Home Screen — so iPhone
// players are told to install, and everyone else gets the persist() request.
import { Capacitor } from "@capacitor/core";

export const APK_URL = "https://github.com/wtanne20/WarhammerGameCompanion/releases/latest/download/app-release.apk";
export const WEB_URL = "https://wtanne20.github.io/WarhammerGameCompanion/";

// "native" (the Capacitor Android app) | "ios" | "android" | "desktop"
export function detectPlatform(nav = typeof navigator !== "undefined" ? navigator : {}, native = Capacitor.isNativePlatform()) {
  if (native) return "native";
  const ua = nav.userAgent || "";
  // iPadOS 13+ reports itself as a Mac; touch points give it away.
  const iPadAsMac = /Macintosh/.test(ua) && (nav.maxTouchPoints || 0) > 1;
  if (/iPhone|iPad|iPod/.test(ua) || iPadAsMac) return "ios";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

export function isStandalone(win = typeof window !== "undefined" ? window : undefined) {
  if (!win) return false;
  if (win.navigator?.standalone) return true; // iOS Safari home-screen app
  return !!win.matchMedia?.("(display-mode: standalone)").matches;
}

// Chrome/Edge fire this once, early — it has to be caught at load time,
// which is why it lives at module level here (Settings imports this file,
// and App imports Settings, so it's registered before first paint).
let deferredPrompt = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn(!!deferredPrompt));

if (typeof window !== "undefined" && !Capacitor.isNativePlatform()) {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notify();
  });
  // Best-effort: ask the browser not to clear this site's storage under
  // pressure. Silently ignored where unsupported.
  navigator.storage?.persist?.().catch(() => {});
}

export function canPromptInstall() {
  return !!deferredPrompt;
}

export function onInstallPromptChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Shows the browser's own install dialog. Resolves true if accepted.
export async function promptInstall() {
  if (!deferredPrompt) return false;
  const e = deferredPrompt;
  deferredPrompt = null;
  notify();
  await e.prompt();
  const choice = await e.userChoice.catch(() => null);
  return choice?.outcome === "accepted";
}
