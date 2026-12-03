export type NotchPage =
  | 'music'
  | 'pomodoro'
  | 'notifications'
  | 'calendar'
  | 'system'
  | 'control'
  | 'shelf'
  | 'todo';

export const ALL_NOTCH_PAGES: NotchPage[] = [
  'music',
  'pomodoro',
  'notifications',
  'calendar',
  'system',
  'control',
  'shelf',
  'todo',
];

const LEGACY_INITIAL_PAGES: NotchPage[] = [
  'music',
  'pomodoro',
  'notifications',
  'shelf',
  'todo',
];

export function sanitizeEnabledPages(raw: unknown): NotchPage[] {
  if (!Array.isArray(raw)) return [...ALL_NOTCH_PAGES];
  const valid = raw.filter(
    (p): p is NotchPage =>
      typeof p === 'string' && (ALL_NOTCH_PAGES as string[]).includes(p),
  );
  const deduped = Array.from(new Set(valid));
  return deduped.length > 0 ? deduped : [...ALL_NOTCH_PAGES];
}

/** Auto-enables newly introduced modules while preserving tabs the user intentionally hid. */
export function migrateEnabledPages(rawEnabled: unknown, rawKnown: unknown): NotchPage[] {
  const base = sanitizeEnabledPages(rawEnabled);
  if (!Array.isArray(rawEnabled)) return [...ALL_NOTCH_PAGES];
  const known = Array.isArray(rawKnown)
    ? rawKnown.filter((p): p is NotchPage => typeof p === 'string')
    : LEGACY_INITIAL_PAGES;
  const newlyAdded = ALL_NOTCH_PAGES.filter((p) => !known.includes(p) && !base.includes(p));
  return [...base, ...newlyAdded];
}

export type HudOverlayKind = 'volume' | 'brightness' | 'notification' | 'battery';

export interface BatteryEvent {
  kind: 'charging' | 'unplugged' | 'low';
  pct: number;
  charging: boolean;
}

export interface AudioLevel {
  level: number;
  beat: number;
}

export type NotchScale = 'auto' | '100' | '115' | '130';
export type IslandShape = 'notch' | 'pill';

export interface MediaInfo {
  active: boolean;
  player: string;
  title: string;
  artist: string;
  album: string;
  artUrl: string;
  status: 'Playing' | 'Paused' | 'Stopped';
  positionSec: number;
  durationSec: number;
  canGoNext: boolean;
  canGoPrevious: boolean;
  updatedAt: number;
}

export interface LyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsResult {
  trackKey: string;
  synced: boolean;
  lines: LyricLine[];
  plain: string;
  source: 'lrclib' | 'demo' | 'none';
}

export interface VolumeState {
  level: number;
  muted: boolean;
  available: boolean;
}

export interface BrightnessState {
  level: number;
  available: boolean;
}

export interface SystemStats {
  cpuPct: number;
  cpuTempC: number | null;
  cpuCores: number;
  uptimeSec: number;
  ramPct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  batteryPct: number | null;
  batteryCharging: boolean;
  micMuted: boolean;
  micAvailable: boolean;
}

export type PowerProfile = 'power-saver' | 'balanced' | 'performance';

export interface ControlCenterState {
  wifiEnabled: boolean;
  wifiAvailable: boolean;
  wifiSsid: string;
  bluetoothEnabled: boolean;
  bluetoothAvailable: boolean;
  bluetoothDevice: string;
  powerProfile: PowerProfile | null;
  keepAwake: boolean;
}

export interface DesktopNotification {
  id: string;
  appName: string;
  title: string;
  body: string;
  timestamp: number;
  read: boolean;
}

export interface ShelfFile {
  id: string;
  name: string;
  path: string;
  size: number;
  addedAt: number;
}

export interface ShareSessionState {
  active: boolean;
  fileName: string;
  filePath: string;
  fileSize: number;
  fileExt: string;
  previewDataUrl: string;
  url: string;
  ip: string;
  port: number;
  qrDataUrl: string;
  expiresAt: number;
  ttlMs: number;
  visits: number;
  downloads: number;
  error?: string;
}

export interface TaskItem {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
}

export interface CalendarEvent {
  id: string;
  dateKey: string; // YYYY-MM-DD (local date)
  title: string;
  createdAt: number;
}

export interface AuraSettings {
  size: NotchScale;
  islandShape: IslandShape;
  minimalNotch: boolean;
  mascotEyes: boolean;
  showDateAndTime: boolean;
  reminderSounds: boolean;
  hoverToExpand: boolean;
  showLyricsPanel: boolean;
  showHudPopups: boolean;
  demoMode: boolean;
  pomodoroWorkMin: number;
  pomodoroShortMin: number;
  pomodoroLongMin: number;
  pomodoroRounds: number;
  enabledPages: NotchPage[];
  knownPages?: NotchPage[];
  firstRunDone?: boolean;
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

export type UpdateInstallMode = 'nsis' | 'portable' | 'appimage' | 'package' | 'manual';

export interface UpdateState {
  currentVersion: string;
  phase: UpdatePhase;
  latestVersion: string;
  releaseName: string;
  releaseUrl: string;
  notes: string;
  assetName: string;
  assetSizeBytes: number;
  progressPct: number;
  downloadedPath: string;
  installMode: UpdateInstallMode;
  error: string;
  checkedAt: number;
}

export interface SystemSnapshot {
  platform: string;
  autostart: boolean;
  settings: AuraSettings;
  media: MediaInfo;
  volume: VolumeState;
  brightness: BrightnessState;
  notifications: DesktopNotification[];
  update?: UpdateState;
}

export interface AuraAPI {
  getSnapshot: () => Promise<SystemSnapshot>;
  getAutostart: () => Promise<boolean>;
  setAutostart: (enabled: boolean) => Promise<boolean>;
  saveSettings: (patch: Partial<AuraSettings>) => Promise<AuraSettings>;
  openSettingsWindow: (section?: string) => void;
  closeSettingsWindow: () => void;

  // Hover & expand synchronization
  reportNotchGeometry: (width: number, height: number, keepOpen: boolean) => void;
  reportWindowPointer: (inside: boolean) => void;
  requestExpand: (expanded: boolean, focusWindow?: boolean) => void;
  setAudioMeterActive?: (active: boolean) => void;

  // Media & System
  mediaControl: (action: 'play-pause' | 'next' | 'previous' | 'seek', value?: number) => Promise<void>;
  openMusicApp: (app: 'spotify' | 'youtube-music') => void;
  setVolume: (level: number) => Promise<VolumeState>;
  toggleMute: () => Promise<VolumeState>;
  setBrightness: (level: number) => Promise<BrightnessState>;
  getSystemStats: () => Promise<SystemStats>;
  toggleMicMute: () => Promise<{ muted: boolean; available: boolean }>;
  getControlCenter: () => Promise<ControlCenterState>;
  toggleWifi: () => Promise<ControlCenterState>;
  toggleBluetooth: () => Promise<ControlCenterState>;
  cyclePowerProfile: () => Promise<ControlCenterState>;
  toggleKeepAwake: () => Promise<boolean>;
  takeScreenshot: () => void;
  lockScreen: () => void;
  fetchLyrics: (title: string, artist: string, album: string, durationSec: number) => Promise<LyricsResult>;

  // Shelf files & Notch-Share QR
  pickShelfFiles: () => Promise<ShelfFile[]>;
  openShelfFile: (filePath: string) => Promise<void>;
  copyPath: (filePath: string) => Promise<void>;
  startFileDrag: (filePath: string) => void;
  startQrShare: (filePath: string) => Promise<ShareSessionState>;
  stopQrShare: () => Promise<void>;
  getQrShareState: () => Promise<ShareSessionState | null>;

  // Notifications & App
  sendTestNotification: (title: string, body: string) => Promise<void>;
  dismissNotification: (id: string) => void;
  markNotificationsRead: () => void;
  clearNotifications: () => void;
  quitApp: () => void;

  // Built-in auto-updater
  getUpdateState: () => Promise<UpdateState>;
  checkForUpdates: () => Promise<UpdateState>;
  downloadUpdate: () => Promise<UpdateState>;
  installUpdate: () => Promise<boolean>;
  openReleasePage: () => void;

  // Events
  onExpandedChange: (cb: (expanded: boolean) => void) => () => void;
  onSettingsChange: (cb: (settings: AuraSettings) => void) => () => void;
  onSettingsSection: (cb: (section: string) => void) => () => void;
  onMediaUpdate: (cb: (media: MediaInfo) => void) => () => void;
  onVolumeUpdate: (cb: (volume: VolumeState) => void) => () => void;
  onBrightnessUpdate: (cb: (brightness: BrightnessState) => void) => () => void;
  onNotification: (cb: (notif: DesktopNotification) => void) => () => void;
  onNotificationsList: (cb: (list: DesktopNotification[]) => void) => () => void;
  onBatteryEvent: (cb: (ev: BatteryEvent) => void) => () => void;
  onAudioLevel: (cb: (audio: AudioLevel) => void) => () => void;
  onOpenPage: (cb: (page: NotchPage) => void) => () => void;
  onUpdateState: (cb: (state: UpdateState) => void) => () => void;
  onQrShareUpdate: (cb: (state: ShareSessionState | null) => void) => () => void;
}

declare global {
  interface Window {
    auraAPI: AuraAPI;
  }
}
