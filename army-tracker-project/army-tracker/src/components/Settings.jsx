import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { Check } from "lucide-react";
import { SectionLabel, formatSyncDate } from "./shared.jsx";
import { THEMES } from "../lib/theme.js";
import { exportUnitImagesZip } from "../lib/unitImages.js";
import { APK_URL, WEB_URL, detectPlatform, isStandalone, canPromptInstall, onInstallPromptChange, promptInstall } from "../lib/install.js";

function Row({ label, description, right }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3.5" style={{ background: "var(--wh-surface)" }}>
      <div className="min-w-0">
        <div className="font-display uppercase tracking-wide text-sm">{label}</div>
        {description && <div className="fs11 mt-0.5" style={{ color: "var(--wh-muted)" }}>{description}</div>}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}

const actionClass = "shrink-0 inline-block px-3 py-1.5 fs10 uppercase tracking-widest active:opacity-70 disabled:opacity-50";
const actionStyle = { background: "var(--wh-border)", color: "var(--wh-text)" };

function ActionButton({ children, style, ...props }) {
  return (
    <button {...props} className={actionClass} style={{ ...actionStyle, ...style }}>
      {children}
    </button>
  );
}

function StatusLine({ children, tone = "neutral" }) {
  return (
    <p className="fs11 px-1 -mt-1" style={{ color: tone === "good" ? "#8AD9A8" : tone === "bad" ? "#C97B7B" : "var(--wh-dim)" }}>
      {children}
    </p>
  );
}

// The app-version row's own action swaps to "Install update" (green,
// reusing App.jsx's already-in-flight download/install flow) the moment an
// update is found, instead of staying on "Check now" — so this screen and
// the top banner (App.jsx) always agree on what to do next.
function AppUpdateRow({ appUpdate, installingUpdate, onCheckAppUpdate, onInstallUpdate }) {
  const native = Capacitor.isNativePlatform();
  const [appInfo, setAppInfo] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checkedUpToDate, setCheckedUpToDate] = useState(false);

  useEffect(() => {
    if (!native) return;
    CapacitorApp.getInfo().then(setAppInfo).catch(() => {});
  }, [native]);

  const handleCheck = async () => {
    setChecking(true);
    setCheckedUpToDate(false);
    try {
      const result = await onCheckAppUpdate();
      if (!result) setCheckedUpToDate(true);
    } catch {
      /* onCheckAppUpdate already swallows its own errors; nothing to show */
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      <Row label="App version"
        description={
          !native ? "Web version — always up to date"
            : appInfo ? `v${appInfo.version} (build ${appInfo.build})`
              : "…"
        }
        right={
          !native ? null : appUpdate ? (
            <ActionButton onClick={onInstallUpdate} disabled={installingUpdate}
              style={{ background: "#1F5C3A" }}>
              {installingUpdate ? "Downloading…" : "Install update"}
            </ActionButton>
          ) : (
            <ActionButton onClick={handleCheck} disabled={checking}>
              {checking ? "Checking…" : "Check now"}
            </ActionButton>
          )
        } />
      {!native && <StatusLine>Only the installed Android app can check for its own updates.</StatusLine>}
      {native && !appUpdate && checkedUpToDate && <StatusLine>You're on the latest version.</StatusLine>}
    </>
  );
}

// Catalog stats/points and rules prose actually come from two different
// upstream sources (see the "About" section below, and CLAUDE.md) even
// though sync-data.mjs fetches both together in one run — so both freshness
// date and "Check now" trigger are always identical between the two
// instances of this below. Shown as two separate rows anyway, each with its
// own source credit, so it's obvious both are covered rather than one lumped
// "rules data" line that doesn't say what it actually includes.
function RulesUpdateRow({ label, credit, meta, onCheckRulesUpdate }) {
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState(null); // "updated" | "current" | "error" | null
  const synced = formatSyncDate(meta);

  const handleCheck = async () => {
    setChecking(true);
    setStatus(null);
    try {
      const result = await onCheckRulesUpdate();
      setStatus(result?.updated ? "updated" : result?.error ? "error" : "current");
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      <Row label={label} description={synced ? `${credit} · as of ${synced}` : `${credit} · not yet synced`}
        right={
          <ActionButton onClick={handleCheck} disabled={checking}>
            {checking ? "Checking…" : "Check now"}
          </ActionButton>
        } />
      {status === "updated" && <StatusLine tone="good">Updated.</StatusLine>}
      {status === "current" && <StatusLine>Already up to date.</StatusLine>}
      {status === "error" && <StatusLine tone="bad">Couldn't check for updates — try again later.</StatusLine>}
    </>
  );
}

// Each swatch previews its OWN theme's colors, not the currently-active
// one — so this reads raw hex straight from THEMES rather than the
// var(--wh-*) chrome variables (which only ever reflect whichever theme is
// applied right now).
function ThemePicker({ theme, onSetTheme }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {Object.entries(THEMES).map(([id, palette]) => {
        const selected = id === theme;
        return (
          <button key={id} onClick={() => onSetTheme(id)}
            className="flex flex-col items-center gap-1.5 py-3 active:opacity-80"
            style={{ background: "var(--wh-surface)", border: `2px solid ${selected ? "var(--wh-accent-gold)" : "transparent"}` }}>
            <div className="relative rounded-full overflow-hidden" style={{ width: 32, height: 32, background: `linear-gradient(135deg, ${palette.accent} 50%, ${palette.accentGold} 50%)` }}>
              {selected && (
                <div className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.35)" }}>
                  <Check size={16} color="#fff" />
                </div>
              )}
            </div>
            <span className="fs9 uppercase tracking-widest text-center leading-tight" style={{ color: "var(--wh-text)" }}>{palette.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// "Export unit images": zips every photo used by an owned unit (each entry
// "<unit name>_preview.<ext>", see lib/unitImages.js) and hands it over the
// same way shareArmy does — native Share sheet on Android, a plain browser
// download everywhere else.
function ExportImagesRow({ catalog }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null); // "done" | "empty" | "error" | null

  const handleExport = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const blob = await exportUnitImagesZip(catalog);
      const fileName = "unit-images.zip";
      if (Capacitor.isNativePlatform()) {
        // Share.writeFile wants base64 text, not a Blob — read the zip back.
        const b64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        const { Filesystem, Directory } = await import("@capacitor/filesystem");
        const { Share } = await import("@capacitor/share");
        const written = await Filesystem.writeFile({ path: fileName, data: b64, directory: Directory.Cache });
        await Share.share({ title: "Unit images", dialogTitle: "Export unit images", url: written.uri });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
      setStatus("done");
    } catch (err) {
      setStatus(err?.message === "No unit images to export yet." ? "empty" : "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Row label="Export unit images"
        description="Zip every photo used by an owned unit, one file per unit"
        right={
          <ActionButton onClick={handleExport} disabled={busy}>
            {busy ? "Zipping…" : "Export zip"}
          </ActionButton>
        } />
      {status === "done" && <StatusLine tone="good">Zip downloaded.</StatusLine>}
      {status === "empty" && <StatusLine>Add photos to your owned units first (My Units tab).</StatusLine>}
      {status === "error" && <StatusLine tone="bad">Couldn't build the zip — try again.</StatusLine>}
    </>
  );
}

function Steps({ children }) {
  return (
    <ol className="px-4 py-3 fs11 space-y-1 list-decimal list-inside" style={{ background: "var(--wh-surface)", color: "var(--wh-muted)" }}>
      {children}
    </ol>
  );
}

const linkStyle = { color: "var(--wh-accent-gold)", textDecoration: "underline" };

// "Get the app": how to install on whatever device this is open on, plus a
// link to hand to friends. The web build works on any device; this just
// makes it a home-screen / desktop app and (on iPhone) keeps Safari from
// clearing saved armies after a week away.
function GetTheAppSection() {
  const platform = detectPlatform();
  const installed = isStandalone();
  const [canInstall, setCanInstall] = useState(canPromptInstall());
  const [copied, setCopied] = useState(false);
  useEffect(() => onInstallPromptChange(setCanInstall), []);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(WEB_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked; the link is visible to copy by hand */ }
  };

  const installButton = canInstall && (
    <ActionButton onClick={() => promptInstall()} style={{ background: "#1F5C3A" }}>Install</ActionButton>
  );

  return (
    <SettingsSection title="Get the app">
      {platform !== "native" && installed && (
        <Row label="Installed" description="You're using the installed app. Your armies stay on this device." right={<Check size={18} color="#8AD9A8" />} />
      )}

      {platform === "ios" && !installed && (
        <>
          <Row label="Add to Home Screen" description="Opens full screen like a normal app, and works offline." />
          <Steps>
            <li>Open this page in Safari.</li>
            <li>Tap the Share button (square with an arrow).</li>
            <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          </Steps>
          <StatusLine tone="bad">Until you do, Safari may clear your saved armies if you don't open the site for a week.</StatusLine>
        </>
      )}

      {platform === "android" && !installed && (
        <>
          <Row label="Android app" description="Download and open the APK. Android will ask you to allow installs from your browser the first time."
            right={<a href={APK_URL} className={actionClass} style={actionStyle}>Download</a>} />
          <Row label="Or use it from Chrome" description={canInstall ? "Add it to your home screen without the APK." : "Chrome menu (⋮) → Add to Home screen."}
            right={installButton} />
        </>
      )}

      {platform === "desktop" && !installed && (
        <Row label="Install on this computer"
          description={canInstall
            ? "Adds Army Tracker to your Start menu / Dock in its own window. Works offline."
            : "In Chrome or Edge, click the install icon at the right of the address bar. In Safari on a Mac: File → Add to Dock."}
          right={installButton} />
      )}

      <Row label="Share with friends"
        description={<>Works on PC, iPhone and Android: <a href={WEB_URL} target="_blank" rel="noreferrer" style={linkStyle}>{WEB_URL.replace("https://", "")}</a></>}
        right={<ActionButton onClick={copyLink}>{copied ? "Copied" : "Copy link"}</ActionButton>} />
      <StatusLine>Armies are saved on each device, not online. To move them, select your armies, tap Share, and import the file on the other device.</StatusLine>
    </SettingsSection>
  );
}

function SettingsSection({ title, children }) {
  return (
    <section className="px-4 pt-6">
      <SectionLabel>{title}</SectionLabel>
      <div className="mt-2 space-y-2">{children}</div>
    </section>
  );
}

export default function Settings({ meta, onCheckRulesUpdate, appUpdate, installingUpdate, onCheckAppUpdate, onInstallUpdate, theme, onSetTheme, catalog = [] }) {
  return (
    <div className="pb-24 max-w-xl mx-auto">
      <header className="sticky top-0 z-10 px-5 pt-6 pb-4 border-b" style={{ background: "var(--wh-bg)", borderColor: "var(--wh-border)" }}>
        <h1 className="font-display uppercase tracking-wide text-2xl leading-none">Settings</h1>
      </header>

      <GetTheAppSection />

      <SettingsSection title="Updates">
        <RulesUpdateRow label="Game stats & points" credit="40kdc-data" meta={meta} onCheckRulesUpdate={onCheckRulesUpdate} />
        <RulesUpdateRow label="Rules text" credit="Wahapedia" meta={meta} onCheckRulesUpdate={onCheckRulesUpdate} />
        <AppUpdateRow appUpdate={appUpdate} installingUpdate={installingUpdate}
          onCheckAppUpdate={onCheckAppUpdate} onInstallUpdate={onInstallUpdate} />
      </SettingsSection>

      <SettingsSection title="Appearance">
        <ThemePicker theme={theme} onSetTheme={onSetTheme} />
      </SettingsSection>

      <SettingsSection title="Export">
        <ExportImagesRow catalog={catalog} />
      </SettingsSection>

      <SettingsSection title="About">
        <div className="px-4 py-3 fs11" style={{ background: "var(--wh-surface)", color: "var(--wh-muted)" }}>
          Unit stats &amp; points from{" "}
          <a href="https://40kdc.alpacasoft.dev" target="_blank" rel="noreferrer" style={{ color: "var(--wh-accent-gold)", textDecoration: "underline" }}>
            40kdc-data
          </a>
          . Rules text from Wahapedia.
        </div>
      </SettingsSection>
    </div>
  );
}
