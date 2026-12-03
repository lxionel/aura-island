import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  screen,
  shell,
  Tray,
} from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NotchShareService } from './services/notchShare';
import { SystemBridge } from './services/systemBridge';
import { AppUpdater } from './services/updater';
import { fetchLyrics, initLyricsCache, prefetchLyrics } from './services/webServices';
import {
  ALL_NOTCH_PAGES,
  migrateEnabledPages,
  sanitizeEnabledPages,
  type AuraSettings,
  type DesktopNotification,
  type NotchPage,
  type ShelfFile,
} from '../src/shared/types';

// Electron 38+ defaults to native Wayland when WAYLAND_DISPLAY is present BEFORE JS
// appendSwitch('ozone-platform', 'x11') is read, which ignores (x, y) top-bezel placement
// and breaks X11 ShapeInput click-through. Relaunch transparently with --ozone-platform=x11.
if (
  process.platform === 'linux' &&
  process.env.WAYLAND_DISPLAY &&
  !process.argv.some((a) => a.startsWith('--ozone-platform')) &&
  process.env.AURA_X11_RELAUNCH !== '1'
) {
  const relaunchBin = process.env.APPIMAGE || process.execPath;
  const relaunchArgs = process.env.APPIMAGE
    ? ['--ozone-platform=x11', ...process.argv.slice(1)]
    : ['--ozone-platform=x11', ...process.argv.slice(1)];
  try {
    const child = spawn(relaunchBin, relaunchArgs, {
      env: { ...process.env, AURA_X11_RELAUNCH: '1', MALLOC_ARENA_MAX: '2' },
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    process.exit(0);
  } catch {
    // Fall through if relaunch fails
  }
}

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-transparent-visuals');
}

// Allow notification chime Web Audio playback even before first click in notchWindow
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Low-RAM Chromium/V8 tuning (preserves true 32-bit RGBA_8888 smooth gradients, 60fps springs, and zero banding!)
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=96 --optimize-for-size');
app.commandLine.appendSwitch('num-raster-threads', '1');
app.commandLine.appendSwitch('renderer-process-limit', '2');
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('gpu-program-cache-size-kb', '2048');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch(
  'disable-features',
  'SpareRendererForSitePerProcess,BackForwardCache,Translate,OptimizationHints,MediaRouter,CalculateNativeWinOcclusion,HardwareMediaKeyHandling,AutofillServerCommunication,HeavyAdIntervention,InterestFeedContentSuggestions',
);

// Single instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // If Discover / dnf / apt replaced our binary on disk while running, immediately hand off to the new version!
    if (getDiskPackageStatus() === 'upgraded') {
      relaunchIntoUpdatedPackage();
      return;
    }
    if (notchWindow && !notchWindow.isDestroyed()) {
      if (!notchWindow.isVisible()) notchWindow.showInactive();
      setExpandedState(!isExpanded, true);
    }
  });
}

const isDev = !app.isPackaged && !!process.env.VITE_DEV_SERVER_URL;

// ONE permanent fixed window size — NEVER resized or moved on hover!
// Eliminates the XWayland left-jump completely. Input click-through is handled via ShapeInput.
const FIXED_WIN = { width: 612, height: 260 };

const DEFAULT_ENABLED_PAGES: NotchPage[] = [
  'music',
  'control',
  'system',
  'notifications',
  'pomodoro',
  'calendar',
  'shelf',
  'todo',
];

const DEFAULT_SETTINGS: AuraSettings = {
  size: 'auto',
  islandShape: 'notch',
  minimalNotch: true,
  mascotEyes: false,
  showDateAndTime: true,
  reminderSounds: true,
  hoverToExpand: true,
  showLyricsPanel: true,
  showHudPopups: true,
  demoMode: false,
  pomodoroWorkMin: 25,
  pomodoroShortMin: 5,
  pomodoroLongMin: 15,
  pomodoroRounds: 4,
  enabledPages: [...DEFAULT_ENABLED_PAGES],
  knownPages: [...ALL_NOTCH_PAGES],
  firstRunDone: false,
};

let notchWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let bridge: SystemBridge | null = null;
let updater: AppUpdater | null = null;
let notchShare: NotchShareService | null = null;
let lastTrayUpdatePhase = '';
let inputShapeProc: ChildProcess | null = null;
let isQuitting = false;
let keepAwakeBlockerId: number | null = null;

// Linux installed-package (.rpm/.deb) hot-upgrade guard:
// Watches /opt/Aura Island/resources via kernel inotify + /proc/self/exe so upgrading via Discover/dnf/apt
// while Aura Island is running NEVER leaves a stale (deleted) app.asar process that renders raw JS!
const IS_LINUX_INSTALLED_PKG =
  process.platform === 'linux' && app.isPackaged && !process.env.APPIMAGE;
let initialAsarPath = '';
let initialAsarIno = 0;
let initialExeIno = 0;
let pkgWatchers: fs.FSWatcher[] = [];
let pkgRelaunchTimer: NodeJS.Timeout | null = null;
let pkgRelaunching = false;

function withNoAsar<T>(fn: () => T): T {
  const proc = process as NodeJS.Process & { noAsar?: boolean };
  const prev = proc.noAsar;
  proc.noAsar = true;
  try {
    return fn();
  } finally {
    proc.noAsar = prev;
  }
}

function getDiskPackageStatus(): 'unchanged' | 'upgraded' | 'removed' {
  if (!IS_LINUX_INSTALLED_PKG || !initialAsarPath) return 'unchanged';
  try {
    return withNoAsar(() => {
      const exeExists = fs.existsSync(process.execPath);
      const asarExists = fs.existsSync(initialAsarPath);
      if (!exeExists || !asarExists) return 'removed';

      const curAsarIno = fs.statSync(initialAsarPath).ino;
      const curExeIno = fs.statSync(process.execPath).ino;
      if (
        (initialAsarIno > 0 && curAsarIno !== initialAsarIno) ||
        (initialExeIno > 0 && curExeIno !== initialExeIno)
      ) {
        return 'upgraded';
      }
      try {
        if (fs.readlinkSync('/proc/self/exe').includes(' (deleted)')) {
          return 'upgraded';
        }
      } catch {
        // ignore
      }
      return 'unchanged';
    });
  } catch {
    return 'unchanged';
  }
}

function closePkgWatchers() {
  if (pkgRelaunchTimer) {
    clearTimeout(pkgRelaunchTimer);
    pkgRelaunchTimer = null;
  }
  for (const w of pkgWatchers) {
    try {
      w.close();
    } catch {
      // ignore
    }
  }
  pkgWatchers = [];
}

function relaunchIntoUpdatedPackage(reopenSettingsSection?: string) {
  if (pkgRelaunching) return;
  pkgRelaunching = true;
  isQuitting = true;
  closePkgWatchers();
  if (cursorTimer) clearTimeout(cursorTimer);
  if (shrinkTimer) clearTimeout(shrinkTimer);
  if (hudTimer) clearTimeout(hudTimer);
  if (keepAwakeBlockerId !== null && powerSaveBlocker.isStarted(keepAwakeBlockerId)) {
    powerSaveBlocker.stop(keepAwakeBlockerId);
    keepAwakeBlockerId = null;
  }
  try {
    inputShapeProc?.kill();
  } catch {
    // ignore
  }
  globalShortcut.unregisterAll();
  updater?.stop();
  notchShare?.stop();
  bridge?.stop();
  try {
    app.releaseSingleInstanceLock();
  } catch {
    // ignore
  }

  const status = getDiskPackageStatus();
  if (status === 'upgraded') {
    const args = ['--ozone-platform=x11'];
    if (reopenSettingsSection) {
      args.push(`--open-settings=${reopenSettingsSection}`);
    }
    try {
      const child = spawn(process.execPath, args, {
        env: { ...process.env, MALLOC_ARENA_MAX: '2' },
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    } catch {
      // ignore spawn errors
    }
  }
  app.exit(0);
}

function initLinuxPackageUpgradeGuard() {
  if (!IS_LINUX_INSTALLED_PKG) return;
  try {
    initialAsarPath = app.getAppPath();
    withNoAsar(() => {
      if (fs.existsSync(initialAsarPath)) {
        initialAsarIno = fs.statSync(initialAsarPath).ino;
      }
      if (fs.existsSync(process.execPath)) {
        initialExeIno = fs.statSync(process.execPath).ino;
      }
    });

    const scheduleCheck = () => {
      if (pkgRelaunching || isQuitting) return;
      if (pkgRelaunchTimer) clearTimeout(pkgRelaunchTimer);
      // Wait 1.2s so rpm/dpkg/Discover finishes replacing all files before relaunching!
      pkgRelaunchTimer = setTimeout(() => {
        pkgRelaunchTimer = null;
        const st = getDiskPackageStatus();
        if (st === 'upgraded' || st === 'removed') {
          relaunchIntoUpdatedPackage();
        }
      }, 1200);
    };

    const dirs = Array.from(
      new Set([path.dirname(initialAsarPath), path.dirname(process.execPath)]),
    );
    for (const dir of dirs) {
      try {
        if (!withNoAsar(() => fs.existsSync(dir))) continue;
        const watcher = fs.watch(dir, { persistent: false }, () => scheduleCheck());
        watcher.on('error', () => {});
        pkgWatchers.push(watcher);
      } catch {
        // ignore watch errors
      }
    }
  } catch {
    // non-fatal
  }
}

// Shared state in main process (single source of truth for Notch + Settings window!)
let settings: AuraSettings = { ...DEFAULT_SETTINGS };
let notificationsHistory: DesktopNotification[] = [];

// Cursor-driven hover state machine (60Hz live-border tracking + instant mid-flight reversal!)
let isExpanded = false;
let isHudActive = false;
let keepOpenLock = false;
let pointerInNotchWindow = false;
let closedNotchW = 180;
let closedNotchH = 32;
let expandedNotchW = 408;
let expandedNotchH = 178;
// Keeps horizontal hitbox generous briefly when user clicks 💬 to narrow 556px -> 408px
// so the notch stays open instead of closing because cursor was on the old left button!
let prevExpandedW = 408;
let widthShrinkGraceUntil = 0;
let prevExpandedH = 178;
let heightShrinkGraceUntil = 0;
// Mirrors the live visual notch size in main process so border detection & mid-close re-entry are exact!
let liveNotchW = 180;
let liveNotchH = 32;
let hoverEnterSince = 0;
let hoverLeaveSince = 0;
let shrinkTimer: NodeJS.Timeout | null = null;
let hudTimer: NodeJS.Timeout | null = null;
let cursorTimer: NodeJS.Timeout | null = null;
let cachedPrimaryBounds = { x: 0, y: 0, width: 1366, height: 768 };

function refreshPrimaryDisplayBounds() {
  try {
    cachedPrimaryBounds = screen.getPrimaryDisplay().bounds;
  } catch {
    // keep cached fallback
  }
}

function getSettingsFilePath(): string {
  return path.join(app.getPath('userData'), 'aura-settings-v4.json');
}

function loadSettingsFromDisk(): { settings: AuraSettings; isFirstRun: boolean } {
  const settingsPath = getSettingsFilePath();
  const fileExists = fs.existsSync(settingsPath);
  try {
    if (!fileExists) throw new Error('missing');
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    const migratedPages = migrateEnabledPages(parsed.enabledPages, parsed.knownPages);
    const next: AuraSettings = {
      ...merged,
      islandShape: merged.islandShape === 'pill' ? 'pill' : 'notch',
      demoMode: false,
      enabledPages: migratedPages,
      knownPages: [...ALL_NOTCH_PAGES],
      firstRunDone: true,
    };
    if (
      JSON.stringify(parsed.enabledPages) !== JSON.stringify(migratedPages) ||
      JSON.stringify(parsed.knownPages) !== JSON.stringify(ALL_NOTCH_PAGES) ||
      parsed.firstRunDone !== true
    ) {
      saveSettingsToDisk(next);
    }
    return { settings: next, isFirstRun: false };
  } catch {
    const fresh: AuraSettings = {
      ...DEFAULT_SETTINGS,
      enabledPages: [...DEFAULT_ENABLED_PAGES],
      knownPages: [...ALL_NOTCH_PAGES],
      firstRunDone: true,
    };
    saveSettingsToDisk(fresh);
    return { settings: fresh, isFirstRun: !fileExists };
  }
}

function saveSettingsToDisk(next: AuraSettings) {
  try {
    fs.mkdirSync(path.dirname(getSettingsFilePath()), { recursive: true });
    fs.writeFileSync(getSettingsFilePath(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

function resolveHelpersDir(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'helpers');
  const candidate = path.join(__dirname, '..', 'electron', 'helpers');
  return fs.existsSync(candidate) ? candidate : path.join(process.cwd(), 'electron', 'helpers');
}

function resolveAppIcon(): Electron.NativeImage | undefined {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(process.cwd(), 'build', 'icon.png'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) return img;
      }
    } catch {
      // try next
    }
  }
  return undefined;
}

/**
 * Automatically ensures the exact-title KWin window rule exists on KDE Plasma (Wayland/X11)
 * so new Linux KDE users get always-on-top, borderless, taskbar-hidden Aura Island on first launch.
 */
async function ensureKdeKwinRule(): Promise<void> {
  if (process.platform !== 'linux') return;
  const desktop = `${process.env.XDG_CURRENT_DESKTOP || ''} ${process.env.DESKTOP_SESSION || ''}`.toLowerCase();
  if (!desktop.includes('kde') && !desktop.includes('plasma')) return;

  const RULE_ID = 'aura-island-overlay-rule';
  const rulesPath = path.join(os.homedir(), '.config', 'kwinrulesrc');

  try {
    const existingText = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath, 'utf8') : '';

    // Parse INI cleanly preserving all existing sections and entries
    const sections: Array<{ name: string; lines: string[] }> = [];
    let current: { name: string; lines: string[] } | null = null;
    for (const rawLine of existingText.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      const match = trimmed.match(/^\[(.+)\]$/);
      if (match) {
        current = { name: match[1], lines: [] };
        sections.push(current);
      } else if (current) {
        if (trimmed.length > 0) current.lines.push(rawLine);
      }
    }

    const general = sections.find((s) => s.name === 'General');
    const rulesLine = general?.lines.find((l) => /^(rules|Order)\s*=/.test(l.trim()));
    const currentRuleIds = rulesLine
      ? rulesLine
          .replace(/^(rules|Order)\s*=\s*/, '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
      : [];

    // Already configured cleanly (supports both Plasma 5/6.0 rules=/noborder and Plasma 6.5+ Order=/decorationpolicy)?
    const alreadyActive = sections.some((s) => {
      if (!currentRuleIds.includes(s.name)) return false;
      const body = s.lines.join('\n');
      return (
        /(?:^|\n)title\s*=\s*Aura Island(?:\n|$)/.test(body) &&
        /(?:^|\n)above\s*=\s*true(?:\n|$)/.test(body) &&
        (/(?:^|\n)noborder\s*=\s*true(?:\n|$)/.test(body) ||
          /(?:^|\n)decorationpolicy\s*=\s*none(?:\n|$)/.test(body))
      );
    });
    if (alreadyActive) return;

    // Collect any legacy rule section IDs (except General and our own ID)
    const orderedIds = [...currentRuleIds];
    if (orderedIds.length === 0) {
      for (const s of sections) {
        if (s.name !== 'General' && s.name !== RULE_ID && !orderedIds.includes(s.name)) {
          orderedIds.push(s.name);
        }
      }
    }
    if (!orderedIds.includes(RULE_ID)) orderedIds.push(RULE_ID);

    const newGeneralLines = [
      `count=${orderedIds.length}`,
      `rules=${orderedIds.join(',')}`,
    ];
    if (general) {
      // Preserve any unrelated keys in [General] except stale count/rules/Order
      const extraGeneral = general.lines.filter(
        (l) => !/^(count|rules|Order)\s*=/.test(l.trim()),
      );
      general.lines = [...newGeneralLines, ...extraGeneral];
    } else {
      sections.unshift({ name: 'General', lines: newGeneralLines });
    }

    const auraRuleLines = [
      'Description=Aura Island Always On Top',
      'above=true',
      'aboverule=2',
      'noborder=true',
      'noborderrule=2',
      'skippager=true',
      'skippagerrule=2',
      'skipswitcher=true',
      'skipswitcherrule=2',
      'skiptaskbar=true',
      'skiptaskbarrule=2',
      'title=Aura Island',
      'titlematch=1',
    ];
    const existingRuleSection = sections.find((s) => s.name === RULE_ID);
    if (existingRuleSection) {
      existingRuleSection.lines = auraRuleLines;
    } else {
      sections.push({ name: RULE_ID, lines: auraRuleLines });
    }

    const serialized =
      sections.map((s) => `[${s.name}]\n${s.lines.join('\n')}`).join('\n\n') + '\n';
    fs.mkdirSync(path.dirname(rulesPath), { recursive: true });
    fs.writeFileSync(rulesPath, serialized, 'utf8');

    // Ask KWin to reload rules immediately (non-fatal, capped at 300ms)
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = setTimeout(finish, 300);
      const tryCmd = (cmds: string[]) => {
        const cmd = cmds[0];
        if (!cmd) {
          clearTimeout(timer);
          finish();
          return;
        }
        try {
          const proc = spawn(cmd, ['org.kde.KWin', '/KWin', 'reconfigure'], {
            stdio: 'ignore',
          });
          proc.on('error', () => tryCmd(cmds.slice(1)));
          proc.on('exit', (code) => {
            if (code === 0) {
              clearTimeout(timer);
              finish();
            } else {
              tryCmd(cmds.slice(1));
            }
          });
        } catch {
          tryCmd(cmds.slice(1));
        }
      };
      tryCmd(['qdbus6', 'qdbus-qt6', 'qdbus']);
    });
  } catch {
    // Non-fatal: app still launches normally
  }
}

function getLinuxAutostartPath(): string {
  return path.join(os.homedir(), '.config', 'autostart', 'aura-island.desktop');
}

function getAutostartEnabled(): boolean {
  if (process.platform === 'linux') return fs.existsSync(getLinuxAutostartPath());
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

function setAutostartEnabled(enabled: boolean): boolean {
  if (process.platform === 'linux') {
    const filePath = getLinuxAutostartPath();
    try {
      if (enabled) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        const appPath = app.getAppPath();
        let execCmd: string;
        let pathLine = '';
        if (app.isPackaged) {
          if (process.env.APPIMAGE) {
            execCmd = `"${process.env.APPIMAGE}" --ozone-platform=x11`;
          } else {
            execCmd = `"${process.execPath}" --ozone-platform=x11`;
          }
        } else {
          execCmd = `"${process.execPath}" --ozone-platform=x11 "${appPath}"`;
          pathLine = `Path=${appPath}\n`;
        }
        fs.writeFileSync(
          filePath,
          `[Desktop Entry]
Type=Application
Name=Aura Island
Comment=Isla dinámica multiplataforma para Linux y Windows
${pathLine}Exec=${execCmd}
Icon=aura-island
Terminal=false
X-GNOME-Autostart-enabled=true
Categories=Utility;
StartupNotify=false
`,
          'utf8',
        );
        return true;
      } else {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        return false;
      }
    } catch {
      return getAutostartEnabled();
    }
  }
  try {
    app.setLoginItemSettings({ openAtLogin: enabled });
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

function createTrayIcon() {
  if (process.platform === 'win32') {
    const appIcon = resolveAppIcon();
    if (appIcon) return appIcon.resize({ width: 16, height: 16 });
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <rect x="2" y="6" width="20" height="12" rx="6" fill="#000000" stroke="#38bdf8" stroke-width="1.6"/>
    <circle cx="8" cy="12" r="2.2" fill="#38bdf8"/>
    <rect x="12.5" y="10" width="1.5" height="4" rx="0.75" fill="#ffffff"/>
    <rect x="15" y="8.5" width="1.5" height="7" rx="0.75" fill="#ffffff"/>
    <rect x="17.5" y="10.5" width="1.5" height="3" rx="0.75" fill="#ffffff"/>
  </svg>`;
  return nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
  );
}

function startLinuxInputShapeHelper() {
  if (process.platform !== 'linux' || inputShapeProc) return;
  try {
    const script = path.join(resolveHelpersDir(), 'linux-input-shape.py');
    inputShapeProc = spawn('python3', [script], { stdio: ['pipe', 'ignore', 'ignore'] });
    inputShapeProc.on('exit', () => {
      inputShapeProc = null;
    });
    inputShapeProc.on('error', () => {
      inputShapeProc = null;
    });
  } catch {
    inputShapeProc = null;
  }
}

function setLinuxInputRegion(x: number, y: number, width: number, height: number) {
  if (process.platform !== 'linux' || !notchWindow || notchWindow.isDestroyed()) return;
  try {
    const xid = notchWindow.getNativeWindowHandle().readUInt32LE(0);
    // Preferred: unified Linux daemon (saves a separate Python process!)
    if (bridge?.setLinuxInputShape(xid, x, y, width, height)) {
      return;
    }
    if (!inputShapeProc || !inputShapeProc.stdin || inputShapeProc.stdin.destroyed) {
      startLinuxInputShapeHelper();
    }
    if (!inputShapeProc?.stdin || inputShapeProc.stdin.destroyed) return;
    inputShapeProc.stdin.write(`${xid} ${Math.round(x)} ${Math.round(y)} ${Math.round(width)} ${Math.round(height)}\n`);
  } catch {
    // ignore transient XID errors
  }
}

function getPillTopOffset(): number {
  return settings.islandShape === 'pill' ? 8 : 0;
}

function syncInputRegion() {
  if (process.platform !== 'linux') return;
  const topOff = getPillTopOffset();
  if (isExpanded || shrinkTimer !== null) {
    // Keep full interactive region open while expanded AND while smoothly shrinking
    // so re-entering mid-animation reverses immediately!
    setLinuxInputRegion(0, 0, FIXED_WIN.width, FIXED_WIN.height);
  } else if (isHudActive) {
    const w = 340;
    const x = Math.round((FIXED_WIN.width - w) / 2);
    setLinuxInputRegion(x, 0, w, 66 + topOff);
  } else {
    // Tight input region around the closed notch/pill — everything else is 100% click-through!
    const w = Math.max(176, closedNotchW + 12);
    const h = Math.max(36, closedNotchH + 4 + topOff);
    const x = Math.round((FIXED_WIN.width - w) / 2);
    setLinuxInputRegion(x, 0, w, h);
  }
}

function positionNotchWin() {
  if (!notchWindow || notchWindow.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const { x: bx, y: by, width: bw } = display.bounds;
  const targetX = Math.round(bx + (bw - FIXED_WIN.width) / 2);
  const b = notchWindow.getBounds();
  if (b.x !== targetX || b.y !== by || b.width !== FIXED_WIN.width || b.height !== FIXED_WIN.height) {
    notchWindow.setBounds({ x: targetX, y: by, width: FIXED_WIN.width, height: FIXED_WIN.height }, false);
  }
}

// Instant zero-jump expansion/contraction with mid-flight reversal!
function setExpandedState(nextExpanded: boolean, focusWindow = false) {
  if (!notchWindow || notchWindow.isDestroyed()) return;

  if (shrinkTimer) {
    clearTimeout(shrinkTimer);
    shrinkTimer = null;
  }

  if (nextExpanded) {
    if (isExpanded) {
      if (focusWindow) notchWindow.focus();
      return;
    }
    isExpanded = true;
    pointerInNotchWindow = true;
    hoverLeaveSince = 0;

    if (process.platform === 'linux') {
      setLinuxInputRegion(0, 0, FIXED_WIN.width, FIXED_WIN.height);
      if (focusWindow) notchWindow.focus();
    } else {
      notchWindow.setIgnoreMouseEvents(false);
      if (focusWindow) notchWindow.focus();
    }
    notchWindow.webContents.send('event:expanded', true);
  } else {
    if (!isExpanded) return;
    isExpanded = false;
    keepOpenLock = false;
    hoverEnterSince = 0;

    // Immediately trigger smooth cushioned exit spring; keep input region alive during
    // contraction so moving cursor back in mid-close immediately reverses the spring!
    notchWindow.webContents.send('event:expanded', false);

    shrinkTimer = setTimeout(() => {
      shrinkTimer = null;
      if (!notchWindow || notchWindow.isDestroyed() || isExpanded) return;
      liveNotchW = closedNotchW;
      liveNotchH = closedNotchH;
      if (process.platform === 'linux') {
        syncInputRegion();
      } else {
        notchWindow.setIgnoreMouseEvents(true, { forward: true });
      }
    }, 460);
  }
}

function triggerTransientHud(durationMs = 2200) {
  if (!settings.showHudPopups || isExpanded) return;
  const wasActive = isHudActive;
  isHudActive = true;
  if (!wasActive && process.platform === 'linux') syncInputRegion();
  if (hudTimer) clearTimeout(hudTimer);
  hudTimer = setTimeout(() => {
    isHudActive = false;
    if (!isExpanded && process.platform === 'linux') {
      syncInputRegion();
    }
  }, durationMs);
}

// Adaptive exact-border cursor tracker:
// - 60Hz (16ms) when expanded, mid-close, or cursor is near the top bezel (y <= 96px)
// - 9Hz (110ms) when closed & idle far below the notch (saves ~90% idle Main CPU!)
function wakeCursorLoop() {
  if (cursorTimer) {
    clearTimeout(cursorTimer);
    cursorTimer = null;
  }
  runCursorHoverTick();
}

function runCursorHoverTick() {
  if (isQuitting) return;
  let nextDelayMs = 110;

  if (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) {
    const pt = screen.getCursorScreenPoint();
    const display = cachedPrimaryBounds;
    const centerX = display.x + display.width / 2;
    const now = Date.now();
    const nearTop = pt.y <= display.y + 96;

    if (isExpanded || shrinkTimer !== null || pointerInNotchWindow || nearTop) {
      nextDelayMs = 16;
    }

    // Smoothly track current visual notch edge when active
    if (isExpanded || shrinkTimer !== null) {
      const targetW = isExpanded ? expandedNotchW : closedNotchW;
      const targetH = isExpanded ? expandedNotchH : closedNotchH;
      const lerp = isExpanded ? 0.24 : 0.2;
      liveNotchW += (targetW - liveNotchW) * lerp;
      liveNotchH += (targetH - liveNotchH) * lerp;
    }

    if (!isExpanded) {
      if (settings.hoverToExpand) {
        const checkW = shrinkTimer !== null ? Math.max(closedNotchW, liveNotchW) : closedNotchW;
        const checkH = shrinkTimer !== null ? Math.max(closedNotchH, liveNotchH) : closedNotchH;
        const halfW = checkW / 2 + 6;
        const hitH = checkH + 4 + getPillTopOffset();

        const insideVisualCoords =
          pt.x >= centerX - halfW &&
          pt.x <= centerX + halfW &&
          pt.y >= display.y &&
          pt.y <= display.y + hitH;

        const inside =
          process.platform === 'linux'
            ? pointerInNotchWindow && insideVisualCoords
            : insideVisualCoords;

        if (inside) {
          if (shrinkTimer !== null) {
            hoverEnterSince = 0;
            setExpandedState(true, false);
          } else {
            if (hoverEnterSince === 0) hoverEnterSince = now;
            if (now - hoverEnterSince >= 25) {
              hoverEnterSince = 0;
              setExpandedState(true, false);
            }
          }
        } else {
          hoverEnterSince = 0;
        }
      }
    } else {
      const effectiveW =
        now < widthShrinkGraceUntil ? Math.max(expandedNotchW, prevExpandedW) : expandedNotchW;
      const effectiveH =
        now < heightShrinkGraceUntil ? Math.max(expandedNotchH, prevExpandedH) : expandedNotchH;
      const halfW = effectiveW / 2 + 6;
      const hitH = effectiveH + 6 + getPillTopOffset();
      const insideExpandedCoords =
        pt.x >= centerX - halfW &&
        pt.x <= centerX + halfW &&
        pt.y >= display.y &&
        pt.y <= display.y + hitH;

      const insideExpanded =
        process.platform === 'linux'
          ? pointerInNotchWindow && insideExpandedCoords
          : insideExpandedCoords;

      if (insideExpanded || keepOpenLock) {
        hoverLeaveSince = 0;
      } else {
        if (hoverLeaveSince === 0) hoverLeaveSince = now;
        if (now - hoverLeaveSince >= 32) {
          hoverLeaveSince = 0;
          setExpandedState(false, false);
        }
      }
    }
  }

  cursorTimer = setTimeout(runCursorHoverTick, nextDelayMs);
}

function startCursorHoverLoop() {
  refreshPrimaryDisplayBounds();
  wakeCursorLoop();
}

function createNotchWindow() {
  const display = screen.getPrimaryDisplay();
  const startX = Math.round(display.bounds.x + (display.bounds.width - FIXED_WIN.width) / 2);

  notchWindow = new BrowserWindow({
    title: 'Aura Island',
    icon: resolveAppIcon(),
    width: FIXED_WIN.width,
    height: FIXED_WIN.height,
    x: startX,
    y: display.bounds.y,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    backgroundColor: '#00000000',
    ...(process.platform === 'win32'
      ? { backgroundMaterial: 'none' as const, type: 'toolbar' }
      : {}),
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    focusable: true,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      enableWebSQL: false,
      v8CacheOptions: 'none',
    },
  });

  notchWindow.setMenu(null);
  notchWindow.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform !== 'win32') {
    notchWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  if (process.platform !== 'linux') {
    notchWindow.setIgnoreMouseEvents(true, { forward: true });
  }

  notchWindow.once('ready-to-show', () => {
    if (!notchWindow) return;
    positionNotchWin();
    notchWindow.showInactive();
    if (process.platform === 'linux') {
      syncInputRegion();
      setTimeout(() => syncInputRegion(), 150);
    }
  });

  notchWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      notchWindow?.hide();
    }
  });

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    notchWindow.loadURL(`${process.env.VITE_DEV_SERVER_URL}#notch`);
  } else {
    notchWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { hash: 'notch' });
  }

  notchWindow.on('closed', () => {
    notchWindow = null;
  });

  const onDisplayChange = () => {
    refreshPrimaryDisplayBounds();
    if (!notchWindow || notchWindow.isDestroyed()) return;
    positionNotchWin();
    syncInputRegion();
  };
  screen.on('display-metrics-changed', onDisplayChange);
  screen.on('display-added', onDisplayChange);
  screen.on('display-removed', onDisplayChange);
}

function openSettingsWindow(section = 'general') {
  // Never load settings from a stale replaced app.asar (prevents raw JS rendering after rpm/deb upgrades!)
  const pkgStatus = getDiskPackageStatus();
  if (pkgStatus === 'upgraded') {
    relaunchIntoUpdatedPackage(section);
    return;
  }
  if (pkgStatus === 'removed') {
    isQuitting = true;
    app.quit();
    return;
  }

  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    settingsWindow.webContents.send('event:settings-section', section);
    return;
  }

  settingsWindow = new BrowserWindow({
    title: 'Aura Island Settings',
    icon: resolveAppIcon(),
    width: 650,
    height: 510,
    minWidth: 580,
    minHeight: 440,
    frame: false,
    autoHideMenuBar: true,
    transparent: true,
    backgroundColor: '#00000000',
    ...(process.platform === 'win32' ? { backgroundMaterial: 'none' as const } : {}),
    resizable: true,
    center: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      enableWebSQL: false,
      v8CacheOptions: 'none',
    },
  });

  settingsWindow.setMenu(null);

  // Never show settingsWindow unless the React root actually mounted (zero chance of raw JS text flashing!)
  settingsWindow.once('ready-to-show', () => {
    if (!settingsWindow || settingsWindow.isDestroyed()) return;
    if (getDiskPackageStatus() === 'upgraded') {
      relaunchIntoUpdatedPackage(section);
      return;
    }
    void settingsWindow.webContents
      .executeJavaScript('Boolean(document.getElementById("root"))')
      .then((hasRoot) => {
        if (!settingsWindow || settingsWindow.isDestroyed()) return;
        if (!hasRoot) {
          if (getDiskPackageStatus() === 'upgraded') {
            relaunchIntoUpdatedPackage(section);
          } else {
            settingsWindow.close();
          }
          return;
        }
        settingsWindow.show();
        settingsWindow.focus();
        settingsWindow.webContents.send('event:settings-section', section);
      })
      .catch(() => {
        if (settingsWindow && !settingsWindow.isDestroyed()) {
          settingsWindow.close();
        }
      });
  });

  settingsWindow.webContents.on('did-fail-load', () => {
    if (getDiskPackageStatus() === 'upgraded') {
      relaunchIntoUpdatedPackage(section);
      return;
    }
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
    }
  });

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    settingsWindow.loadURL(`${process.env.VITE_DEV_SERVER_URL}#settings`);
  } else {
    settingsWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      hash: 'settings',
    });
  }

  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

function broadcast(channel: string, payload?: unknown) {
  if (notchWindow && !notchWindow.isDestroyed()) {
    notchWindow.webContents.send(channel, payload);
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send(channel, payload);
  }
}

const TRAY_PAGE_LABELS: Record<NotchPage, string> = {
  music: 'Música y Letras',
  pomodoro: 'Pomodoro',
  notifications: 'Notificaciones',
  calendar: 'Calendario',
  system: 'Sistema',
  control: 'Centro de control',
  shelf: 'Archivos',
  todo: 'Tareas',
};

function buildTrayMenu() {
  const openPage = (page: NotchPage) => {
    if (!notchWindow) return;
    if (!notchWindow.isVisible()) notchWindow.showInactive();
    setExpandedState(true, true);
    setTimeout(() => notchWindow?.webContents.send('event:open-page', page), 45);
  };

  const activePages = sanitizeEnabledPages(settings.enabledPages);

  return Menu.buildFromTemplate([
    {
      label: 'Abrir / Cerrar isla (Ctrl+Alt+Space)',
      click: () => setExpandedState(!isExpanded, true),
    },
    { type: 'separator' },
    ...activePages.map((p) => ({
      label: TRAY_PAGE_LABELS[p] || p,
      click: () => openPage(p),
    })),
    { type: 'separator' },
    { label: 'Personalizar pestañas…', click: () => openSettingsWindow('tabs') },
    { label: 'Configuración…', click: () => openSettingsWindow('general') },
    (() => {
      const up = updater?.getState();
      if (up && (up.phase === 'available' || up.phase === 'downloaded') && up.latestVersion) {
        return {
          label: `Actualizar a v${up.latestVersion}…`,
          click: () => openSettingsWindow('general'),
        };
      }
      return {
        label: 'Buscar actualizaciones…',
        click: () => {
          openSettingsWindow('general');
          void updater?.check(false);
        },
      };
    })(),
    {
      label: 'Mostrar / Ocultar isla',
      click: () => {
        if (!notchWindow) return;
        if (notchWindow.isVisible()) notchWindow.hide();
        else notchWindow.showInactive();
      },
    },
    { type: 'separator' },
    {
      label: 'Salir de Aura Island',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('Aura Island (Ctrl+Alt+Space)');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => setExpandedState(!isExpanded, true));
}

function registerIpc() {
  ipcMain.handle('system:get-autostart', () => getAutostartEnabled());
  ipcMain.handle('system:set-autostart', (_e, enabled: boolean) => setAutostartEnabled(enabled));

  ipcMain.handle('system:snapshot', async () => {
    const autostart = getAutostartEnabled();
    if (!bridge) {
      return {
        platform: process.platform,
        autostart,
        settings,
        media: {
          active: false,
          player: '',
          title: '',
          artist: '',
          album: '',
          artUrl: '',
          status: 'Stopped',
          positionSec: 0,
          durationSec: 0,
          canGoNext: false,
          canGoPrevious: false,
          updatedAt: Date.now(),
        },
        volume: { level: 50, muted: false, available: false },
        brightness: { level: 75, available: false },
        notifications: notificationsHistory,
        update: updater?.getState(),
      };
    }
    const [media, volume, brightness] = await Promise.all([
      bridge.getMediaState(),
      bridge.getVolume(),
      bridge.getBrightness(),
    ]);
    return {
      platform: process.platform,
      autostart,
      settings,
      media,
      volume,
      brightness,
      notifications: notificationsHistory,
      update: updater?.getState(),
    };
  });

  ipcMain.handle('settings:save', (_e, patch: Partial<AuraSettings>) => {
    const merged = { ...settings, ...patch };
    settings = {
      ...merged,
      islandShape: merged.islandShape === 'pill' ? 'pill' : 'notch',
      enabledPages: sanitizeEnabledPages(merged.enabledPages),
      knownPages: [...ALL_NOTCH_PAGES],
    };
    saveSettingsToDisk(settings);
    if (patch.islandShape !== undefined && !isExpanded && process.platform === 'linux') {
      syncInputRegion();
    }
    if (patch.enabledPages && tray) {
      tray.setContextMenu(buildTrayMenu());
    }
    broadcast('event:settings', settings);
    return settings;
  });

  ipcMain.on('settings:open', (_e, section?: string) => {
    openSettingsWindow(section || 'general');
  });

  ipcMain.on('settings:close', () => {
    settingsWindow?.close();
  });

  ipcMain.on('notch:geometry', (_e, w: number, h: number, keepOpen: boolean) => {
    keepOpenLock = keepOpen;
    if (isExpanded) {
      if (w < expandedNotchW - 20) {
        prevExpandedW = expandedNotchW;
        widthShrinkGraceUntil = Date.now() + 1800;
      }
      if (h < expandedNotchH - 12) {
        prevExpandedH = expandedNotchH;
        heightShrinkGraceUntil = Date.now() + 1400;
      }
      expandedNotchW = w;
      expandedNotchH = h;
    } else {
      const changed = closedNotchW !== w || closedNotchH !== h;
      closedNotchW = w;
      closedNotchH = h;
      // Only tighten ShapeInput once settled (never while mid-shrink!)
      if (changed && shrinkTimer === null && process.platform === 'linux') {
        syncInputRegion();
      }
    }
  });

  ipcMain.on('notch:pointer', (_e, inside: boolean) => {
    pointerInNotchWindow = inside;
    if (inside) wakeCursorLoop();
  });

  ipcMain.on('notch:request-expand', (_e, nextExpanded: boolean, focusWin = false) => {
    setExpandedState(nextExpanded, focusWin);
    if (nextExpanded) wakeCursorLoop();
  });

  ipcMain.on('audio-meter:set', (_e, active: boolean) => {
    bridge?.setAudioMeterWanted(Boolean(active));
  });

  ipcMain.handle(
    'media:control',
    async (_e, action: 'play-pause' | 'next' | 'previous' | 'seek', value?: number) => {
      if (!bridge) return;
      await bridge.mediaControl(action, value);
      if (!bridge.hasLiveMediaEvents()) {
        const updated = await bridge.getMediaState();
        broadcast('event:media', updated);
      }
    },
  );

  ipcMain.on('media:open-app', (_e, target: 'spotify' | 'youtube-music') => {
    setExpandedState(false);
    if (target === 'youtube-music') {
      void shell.openExternal('https://music.youtube.com');
      return;
    }
    if (process.platform === 'linux') {
      const nativeBins = ['/usr/bin/spotify', '/usr/local/bin/spotify', '/snap/bin/spotify'];
      for (const bin of nativeBins) {
        if (withNoAsar(() => fs.existsSync(bin))) {
          try {
            const child = spawn(bin, [], { detached: true, stdio: 'ignore' });
            child.on('error', () => {});
            child.unref();
            return;
          } catch {
            // try next
          }
        }
      }
      const flatpakDirs = [
        '/var/lib/flatpak/app/com.spotify.Client',
        path.join(os.homedir(), '.local', 'share', 'flatpak', 'app', 'com.spotify.Client'),
      ];
      if (flatpakDirs.some((d) => withNoAsar(() => fs.existsSync(d)))) {
        try {
          const child = spawn('flatpak', ['run', 'com.spotify.Client'], {
            detached: true,
            stdio: 'ignore',
          });
          child.on('error', () => {});
          child.unref();
          return;
        } catch {
          // fallback below
        }
      }
    }
    void shell.openExternal('spotify:').catch(() => {
      void shell.openExternal('https://open.spotify.com');
    });
  });

  ipcMain.handle('volume:set', async (_e, level: number) => {
    if (!bridge) return { level, muted: false, available: false };
    return await bridge.setVolume(level);
  });

  ipcMain.handle('volume:toggle-mute', async () => {
    if (!bridge) return { level: 50, muted: false, available: false };
    return await bridge.toggleMute();
  });

  ipcMain.handle('brightness:set', async (_e, level: number) => {
    if (!bridge) return { level, available: false };
    return await bridge.setBrightness(level);
  });

  ipcMain.handle('system:stats', async () => {
    if (!bridge) {
      return {
        cpuPct: 0,
        cpuTempC: null,
        cpuCores: os.cpus().length || 1,
        uptimeSec: Math.max(0, Math.floor(os.uptime())),
        ramPct: 0,
        ramUsedGb: 0,
        ramTotalGb: 0,
        batteryPct: null,
        batteryCharging: false,
        micMuted: false,
        micAvailable: false,
      };
    }
    return await bridge.getSystemStats();
  });

  ipcMain.handle('mic:toggle-mute', async () => {
    if (!bridge) return { muted: false, available: false };
    return await bridge.toggleMicMute();
  });

  ipcMain.handle('control:get', async () => {
    const awake =
      keepAwakeBlockerId !== null && powerSaveBlocker.isStarted(keepAwakeBlockerId);
    if (!bridge) {
      return {
        wifiEnabled: false,
        wifiAvailable: false,
        wifiSsid: '',
        bluetoothEnabled: false,
        bluetoothAvailable: false,
        bluetoothDevice: '',
        powerProfile: null,
        keepAwake: awake,
      };
    }
    return await bridge.getControlCenterState(awake);
  });

  ipcMain.handle('control:toggle-wifi', async () => {
    const awake =
      keepAwakeBlockerId !== null && powerSaveBlocker.isStarted(keepAwakeBlockerId);
    if (!bridge) {
      return {
        wifiEnabled: false,
        wifiAvailable: false,
        wifiSsid: '',
        bluetoothEnabled: false,
        bluetoothAvailable: false,
        bluetoothDevice: '',
        powerProfile: null,
        keepAwake: awake,
      };
    }
    return await bridge.toggleWifi(awake);
  });

  ipcMain.handle('control:toggle-bt', async () => {
    const awake =
      keepAwakeBlockerId !== null && powerSaveBlocker.isStarted(keepAwakeBlockerId);
    if (!bridge) {
      return {
        wifiEnabled: false,
        wifiAvailable: false,
        wifiSsid: '',
        bluetoothEnabled: false,
        bluetoothAvailable: false,
        bluetoothDevice: '',
        powerProfile: null,
        keepAwake: awake,
      };
    }
    return await bridge.toggleBluetooth(awake);
  });

  ipcMain.handle('control:cycle-power', async () => {
    const awake =
      keepAwakeBlockerId !== null && powerSaveBlocker.isStarted(keepAwakeBlockerId);
    if (!bridge) {
      return {
        wifiEnabled: false,
        wifiAvailable: false,
        wifiSsid: '',
        bluetoothEnabled: false,
        bluetoothAvailable: false,
        bluetoothDevice: '',
        powerProfile: null,
        keepAwake: awake,
      };
    }
    return await bridge.cyclePowerProfile(awake);
  });

  ipcMain.handle('control:toggle-awake', () => {
    if (keepAwakeBlockerId !== null && powerSaveBlocker.isStarted(keepAwakeBlockerId)) {
      powerSaveBlocker.stop(keepAwakeBlockerId);
      keepAwakeBlockerId = null;
      return false;
    }
    keepAwakeBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    return true;
  });

  ipcMain.on('control:screenshot', () => {
    setExpandedState(false);
    setTimeout(() => bridge?.takeScreenshot(), 240);
  });

  ipcMain.on('control:lock', () => {
    setExpandedState(false);
    setTimeout(() => bridge?.lockScreen(), 120);
  });

  ipcMain.handle(
    'web:lyrics',
    async (_e, title: string, artist: string, album: string, durationSec: number) => {
      return await fetchLyrics(title, artist, album, durationSec);
    },
  );

  // File Shelf IPC
  ipcMain.handle('shelf:pick', async () => {
    keepOpenLock = true;
    const res = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      title: 'Agregar archivos',
    });
    keepOpenLock = false;
    if (res.canceled) return [];
    const items: ShelfFile[] = [];
    for (const filePath of res.filePaths) {
      try {
        const st = fs.statSync(filePath);
        items.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: path.basename(filePath),
          path: filePath,
          size: st.size,
          addedAt: Date.now(),
        });
      } catch {
        // ignore unreadable
      }
    }
    return items;
  });

  ipcMain.handle('shelf:open', async (_e, filePath: string) => {
    if (filePath && fs.existsSync(filePath)) {
      await shell.openPath(filePath);
    }
  });

  ipcMain.handle('shelf:copy', async (_e, filePath: string) => {
    if (filePath) clipboard.writeText(filePath);
  });

  ipcMain.on('shelf:drag', (event, filePath: string) => {
    if (!filePath || !fs.existsSync(filePath)) return;
    event.sender.startDrag({
      file: filePath,
      icon: createTrayIcon(),
    });
  });

  ipcMain.handle('share:start', async (_e, filePath: string) => {
    if (!notchShare) {
      return {
        active: false,
        fileName: '',
        filePath: filePath || '',
        fileSize: 0,
        fileExt: '',
        previewDataUrl: '',
        url: '',
        ip: '',
        port: 0,
        qrDataUrl: '',
        expiresAt: 0,
        ttlMs: 300_000,
        visits: 0,
        downloads: 0,
        error: 'Servicio Notch-Share no inicializado',
      };
    }
    return await notchShare.start(filePath);
  });

  ipcMain.handle('share:stop', () => {
    notchShare?.stop();
  });

  ipcMain.handle('share:state', () => notchShare?.getState() ?? null);

  ipcMain.handle('notify:test', async (_e, title: string, body: string) => {
    const payload: DesktopNotification = {
      id: `local-${Date.now()}`,
      appName: 'Aura Island',
      title,
      body,
      timestamp: Date.now(),
      read: false,
    };
    notificationsHistory = [payload, ...notificationsHistory].slice(0, 40);
    triggerTransientHud(3200);
    broadcast('event:notification', payload);
    broadcast('event:notifications-list', notificationsHistory);
    if (Notification.isSupported()) {
      new Notification({ title, body, silent: true }).show();
    }
  });

  ipcMain.on('notify:dismiss', (_e, id: string) => {
    notificationsHistory = notificationsHistory.filter((n) => n.id !== id);
    broadcast('event:notifications-list', notificationsHistory);
  });

  ipcMain.on('notify:mark-read', () => {
    let changed = false;
    notificationsHistory = notificationsHistory.map((n) => {
      if (!n.read) {
        changed = true;
        return { ...n, read: true };
      }
      return n;
    });
    if (changed) broadcast('event:notifications-list', notificationsHistory);
  });

  ipcMain.on('notify:clear', () => {
    notificationsHistory = [];
    broadcast('event:notifications-list', notificationsHistory);
  });

  ipcMain.on('app:quit', () => {
    isQuitting = true;
    app.quit();
  });

  ipcMain.handle('update:get-state', () => updater?.getState() ?? null);
  ipcMain.handle('update:check', async () => (updater ? updater.check(false) : null));
  ipcMain.handle('update:download', async () => (updater ? updater.download() : null));
  ipcMain.handle('update:install', async () => (updater ? updater.install() : false));
  ipcMain.on('update:open-release', () => updater?.openReleasePage());
}

app.whenReady().then(async () => {
  const loaded = loadSettingsFromDisk();
  settings = loaded.settings;
  initLyricsCache(app.getPath('userData'));

  // First-launch onboarding for packaged builds: enable autostart once (user can disable anytime in Settings)
  if (loaded.isFirstRun && app.isPackaged && !getAutostartEnabled()) {
    setAutostartEnabled(true);
  }

  // Ensure KDE Plasma (Wayland/X11) exact-title KWin rule before creating the overlay window
  await ensureKdeKwinRule();

  updater = new AppUpdater({
    onChange: (state) => {
      broadcast('event:update-state', state);
      if (state.phase !== lastTrayUpdatePhase) {
        lastTrayUpdatePhase = state.phase;
        tray?.setContextMenu(buildTrayMenu());
      }
    },
    onNotifyAvailable: (state) => {
      const notif: DesktopNotification = {
        id: `update-${state.latestVersion}-${Date.now()}`,
        appName: 'Aura Island',
        title: `Nueva actualización v${state.latestVersion}`,
        body: 'Abre Configuración → General para actualizar en un clic.',
        timestamp: Date.now(),
        read: false,
      };
      notificationsHistory = [notif, ...notificationsHistory].slice(0, 40);
      triggerTransientHud(4200);
      broadcast('event:notification', notif);
      broadcast('event:notifications-list', notificationsHistory);
    },
    onBeforeQuitForInstall: () => {
      isQuitting = true;
    },
  });

  initLinuxPackageUpgradeGuard();
  notchShare = new NotchShareService(
    (state) => {
      broadcast('event:qr-share', state);
    },
    (imgPath) => {
      try {
        const img = nativeImage.createFromPath(imgPath);
        if (img.isEmpty()) return '';
        const sz = img.getSize();
        const resized = sz.width > 320 ? img.resize({ width: 320 }) : img;
        const jpg = resized.toJPEG(82);
        return jpg.byteLength > 0 ? `data:image/jpeg;base64,${jpg.toString('base64')}` : '';
      } catch {
        return '';
      }
    },
  );
  registerIpc();
  bridge = new SystemBridge(resolveHelpersDir());
  createNotchWindow();
  createTray();
  startCursorHoverLoop();
  updater.startAutoSchedule();

  // If relaunched straight after a live rpm/deb upgrade when the user clicked Settings, reopen Settings cleanly!
  const openSettingsArg = process.argv.find((a) => a.startsWith('--open-settings='));
  if (openSettingsArg) {
    const targetSec = openSettingsArg.slice('--open-settings='.length) || 'general';
    setTimeout(() => openSettingsWindow(targetSec), 320);
  }

  const emitBatteryEvent = (ev: import('../src/shared/types').BatteryEvent) => {
    triggerTransientHud(3000);
    broadcast('event:battery', ev);
  };

  let lastPrefetchedTrackKey = '';
  await bridge.startWatchers({
    onMedia: (media) => {
      // Prefetch lyrics at t=0ms in main process BEFORE IPC + React render roundtrip!
      if (media.active && media.title && media.title !== 'Sin título') {
        const key = `${media.title}::${media.artist}`.toLowerCase();
        if (key !== lastPrefetchedTrackKey) {
          lastPrefetchedTrackKey = key;
          prefetchLyrics(media.title, media.artist, media.album, media.durationSec);
        }
      }
      broadcast('event:media', media);
    },
    onVolume: (volume) => {
      triggerTransientHud(1900);
      broadcast('event:volume', volume);
    },
    onBrightness: (brightness) => {
      triggerTransientHud(1900);
      broadcast('event:brightness', brightness);
    },
    onNotification: (notif) => {
      notificationsHistory = [notif, ...notificationsHistory].slice(0, 40);
      triggerTransientHud(3400);
      broadcast('event:notification', notif);
      broadcast('event:notifications-list', notificationsHistory);
    },
    onBattery: emitBatteryEvent,
    onAudioLevel: (audio) => {
      if (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) {
        notchWindow.webContents.send('event:audio-level', audio);
      }
    },
  });

  // Instant OS-level AC / Battery events (0ms on Windows WM_POWERBROADCAST + backup on Linux)
  powerMonitor.on('on-ac', () => {
    void bridge?.notifyPowerSourceChanged(true, emitBatteryEvent);
  });
  powerMonitor.on('on-battery', () => {
    void bridge?.notifyPowerSourceChanged(false, emitBatteryEvent);
  });

  globalShortcut.register('CommandOrControl+Alt+Space', () => {
    if (!notchWindow || notchWindow.isDestroyed()) return;
    if (!notchWindow.isVisible()) notchWindow.showInactive();
    setExpandedState(!isExpanded, true);
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  closePkgWatchers();
  if (cursorTimer) clearTimeout(cursorTimer);
  if (shrinkTimer) clearTimeout(shrinkTimer);
  if (hudTimer) clearTimeout(hudTimer);
  if (keepAwakeBlockerId !== null && powerSaveBlocker.isStarted(keepAwakeBlockerId)) {
    powerSaveBlocker.stop(keepAwakeBlockerId);
    keepAwakeBlockerId = null;
  }
  try {
    inputShapeProc?.kill();
  } catch {}
  globalShortcut.unregisterAll();
  updater?.stop();
  notchShare?.stop();
  bridge?.stop();
});

app.on('window-all-closed', () => {
  if (isQuitting) app.quit();
});
