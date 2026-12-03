import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  Bell,
  ChevronLeft,
  ChevronRight,
  Sun,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  ALL_NOTCH_PAGES,
  sanitizeEnabledPages,
  type AuraSettings,
  type BatteryEvent,
  type BrightnessState,
  type CalendarEvent,
  type ControlCenterState,
  type DesktopNotification,
  type HudOverlayKind,
  type LyricsResult,
  type MediaInfo,
  type NotchPage,
  type ShareSessionState,
  type ShelfFile,
  type SystemStats,
  type TaskItem,
  type VolumeState,
} from './shared/types';
import { extractAccentPalette, formatDuration } from './utils/themes';
import {
  playBatterySound,
  playFocusChime,
  playNotificationChime,
} from './utils/demoData';
import {
  NotchDock,
  NotificationRingBadge,
  PomodoroRingBadge,
  TinyWaveform,
} from './components/NotchAtoms';
import { NotchEyes } from './components/NotchEyes';
import { MusicPage } from './components/MusicPage';
import { PomodoroPage, type PomoPhase } from './components/PomodoroPage';
import { NotificationsPage } from './components/NotificationsPage';
import { CalendarPage } from './components/CalendarPage';
import { SystemPage } from './components/SystemPage';
import { ControlPage } from './components/ControlPage';
import { ShelfPage } from './components/ShelfPage';
import { TodoPage } from './components/TodoPage';

const DEFAULT_SETTINGS: AuraSettings = {
  size: 'auto',
  islandShape: 'notch',
  minimalNotch: false,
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
  enabledPages: [...ALL_NOTCH_PAGES],
};

const EMPTY_MEDIA: MediaInfo = {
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
};

function loadArray<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function formatTime12h(date: Date): { clock: string; period: 'AM' | 'PM'; full: string } {
  const h24 = date.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mins = String(date.getMinutes()).padStart(2, '0');
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  return {
    clock: `${h12}:${mins}`,
    period,
    full: `${h12}:${mins} ${period}`,
  };
}

function formatDateBadge(d: Date) {
  const weekday = d
    .toLocaleDateString('es-ES', { weekday: 'short' })
    .replace('.', '')
    .toLowerCase();
  const day = d.getDate();
  const rawMonth = d.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '');
  const month = rawMonth.charAt(0).toUpperCase() + rawMonth.slice(1) + '.';
  const year = d.getFullYear();
  return `${weekday} ${day} ${month} ${year}`;
}

export const App: React.FC = () => {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState<NotchPage>('music');
  const [pageSlideDir, setPageSlideDir] = useState<-1 | 0 | 1>(0);
  const [splitLyrics, setSplitLyrics] = useState(false);
  const [typingLock, setTypingLock] = useState(false);

  const [settings, setSettings] = useState<AuraSettings>(DEFAULT_SETTINGS);
  const [realMedia, setRealMedia] = useState<MediaInfo>(EMPTY_MEDIA);
  const [positionSec, setPositionSec] = useState(0);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsRetryNonce, setLyricsRetryNonce] = useState(0);
  const [accentRgb, setAccentRgb] = useState<[number, number, number]>([56, 152, 255]);
  const [secondaryRgb, setSecondaryRgb] = useState<[number, number, number]>([139, 92, 246]);

  const [volume, setVolume] = useState<VolumeState>({ level: 65, muted: false, available: true });
  const [brightness, setBrightness] = useState<BrightnessState>({ level: 70, available: true });
  const [systemStats, setSystemStats] = useState<SystemStats>({
    cpuPct: 0,
    ramPct: 0,
    ramUsedGb: 0,
    ramTotalGb: 0,
    batteryPct: null,
    batteryCharging: false,
    micMuted: false,
    micAvailable: false,
  });
  const [controlState, setControlState] = useState<ControlCenterState>({
    wifiEnabled: false,
    wifiAvailable: false,
    wifiSsid: '',
    bluetoothEnabled: false,
    bluetoothAvailable: false,
    bluetoothDevice: '',
    powerProfile: null,
    keepAwake: false,
  });
  const [hud, setHud] = useState<{
    kind: HudOverlayKind;
    notif?: DesktopNotification;
    battery?: BatteryEvent;
    id?: number;
  } | null>(null);
  const hudTimerRef = useRef<number | null>(null);

  // Pomodoro state
  const [pomoPhase, setPomoPhase] = useState<PomoPhase>('focus');
  const [pomoRound, setPomoRound] = useState(1);
  const [pomoTotalSec, setPomoTotalSec] = useState(25 * 60);
  const [pomoRemainingSec, setPomoRemainingSec] = useState(25 * 60);
  const [pomoRunning, setPomoRunning] = useState(false);

  // Notifications, Calendar, Shelf, Tasks
  const [notifications, setNotifications] = useState<DesktopNotification[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>(() =>
    loadArray<CalendarEvent>('aura_calendar_events_v4', []),
  );
  const [shelfFiles, setShelfFiles] = useState<ShelfFile[]>(() =>
    loadArray<ShelfFile>('aura_shelf_v4', []),
  );
  const [shareState, setShareState] = useState<ShareSessionState | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareError, setShareError] = useState('');
  const [qrPinned, setQrPinned] = useState(false);
  const prevShareDownloadsRef = useRef(0);
  const [tasks, setTasks] = useState<TaskItem[]>(() => loadArray<TaskItem>('aura_tasks_v4', []));

  // Clock & Date
  const [now, setNow] = useState(() => new Date());

  const media = realMedia;

  // Persist local stores
  useEffect(() => {
    try {
      localStorage.setItem('aura_calendar_events_v4', JSON.stringify(calendarEvents));
    } catch {}
  }, [calendarEvents]);
  useEffect(() => {
    try {
      localStorage.setItem('aura_shelf_v4', JSON.stringify(shelfFiles));
    } catch {}
  }, [shelfFiles]);

  useEffect(() => {
    try {
      localStorage.setItem('aura_tasks_v4', JSON.stringify(tasks));
    } catch {}
  }, [tasks]);

  // Clock updater
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Show HUD helper (preserves object identity while stepping volume/brightness -> zero animation restart!)
  const showHud = useCallback(
    (kind: HudOverlayKind, notif?: DesktopNotification, battery?: BatteryEvent) => {
      setHud((prev) =>
        (kind === 'volume' || kind === 'brightness') && prev?.kind === kind
          ? prev
          : { kind, notif, battery, id: Date.now() },
      );
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = window.setTimeout(
        () => setHud(null),
        kind === 'notification' ? 3200 : kind === 'battery' ? 2900 : 1800,
      );
    },
    [],
  );

  // Single mount IPC wiring (NEVER re-subscribes!)
  const localPosRef = useRef(0);
  const lastMediaTrackRef = useRef('');
  localPosRef.current = positionSec;

  useEffect(() => {
    if (!window.auraAPI) return;
    let mounted = true;

    window.auraAPI.getSnapshot().then((snap) => {
      if (!mounted) return;
      setSettings(snap.settings);
      setRealMedia(snap.media);
      lastMediaTrackRef.current = snap.media.active
        ? `${snap.media.title}::${snap.media.artist}`.toLowerCase()
        : '';
      localPosRef.current = snap.media.positionSec;
      setPositionSec(snap.media.positionSec);
      setVolume(snap.volume);
      setBrightness(snap.brightness);
      setNotifications(snap.notifications || []);
      setPomoTotalSec(snap.settings.pomodoroWorkMin * 60);
      setPomoRemainingSec(snap.settings.pomodoroWorkMin * 60);
    });

    const unsubs = [
      window.auraAPI.onExpandedChange((exp) => {
        setExpanded(exp);
        if (!exp) {
          setTypingLock(false);
          setQrPinned(false);
        }
      }),
      window.auraAPI.onSettingsChange((next) => {
        setSettings(next);
      }),
      window.auraAPI.onMediaUpdate((m) => {
        setRealMedia(m);
        const nextTrack = m.active ? `${m.title}::${m.artist}`.toLowerCase() : '';
        const trackChanged = nextTrack !== lastMediaTrackRef.current;
        lastMediaTrackRef.current = nextTrack;
        // Snap immediately on track change, pause/stop, or real seek (>1.2s drift);
        // ignore minor player heartbeat jitter so lyrics never jump backward!
        if (
          trackChanged ||
          m.status !== 'Playing' ||
          Math.abs(m.positionSec - localPosRef.current) > 1.2
        ) {
          localPosRef.current = m.positionSec;
          setPositionSec(m.positionSec);
        }
      }),
      window.auraAPI.onVolumeUpdate((v) => {
        if (Date.now() < localVolUntilRef.current) return;
        setVolume(v);
        showHud('volume');
      }),
      window.auraAPI.onBrightnessUpdate((b) => {
        if (Date.now() < localBrightUntilRef.current) return;
        setBrightness(b);
        showHud('brightness');
      }),
      window.auraAPI.onNotification((n) => {
        showHud('notification', n);
        if (reminderSoundsRef.current && showHudPopupsRef.current) {
          playNotificationChime();
        }
      }),
      window.auraAPI.onNotificationsList((list) => {
        setNotifications(list);
      }),
      window.auraAPI.onBatteryEvent((ev) => {
        setSystemStats((prev) => ({
          ...prev,
          batteryPct: ev.pct,
          batteryCharging: ev.charging,
        }));
        showHud('battery', undefined, ev);
        if (reminderSoundsRef.current && showHudPopupsRef.current) {
          playBatterySound(ev.kind);
        }
      }),
      ...(window.auraAPI.onAudioLevel
        ? [
            window.auraAPI.onAudioLevel(({ level, beat }) => {
              audioTargetRef.current.level = level;
              audioTargetRef.current.beat = beat;
              audioTargetRef.current.lastTs = performance.now();
            }),
          ]
        : []),
      window.auraAPI.onOpenPage((p) => {
        if (activePagesRef.current.includes(p)) {
          setPage(p);
        }
      }),
      ...(window.auraAPI.onQrShareUpdate
        ? [
            window.auraAPI.onQrShareUpdate((st) => {
              if (
                st?.active &&
                st.downloads > prevShareDownloadsRef.current &&
                reminderSoundsRef.current
              ) {
                playNotificationChime();
              }
              prevShareDownloadsRef.current = st?.downloads ?? 0;
              setShareState(st);
              if (!st?.active) setQrPinned(false);
            }),
          ]
        : []),
    ];

    void window.auraAPI.getQrShareState?.().then((st) => {
      if (mounted && st?.active) {
        prevShareDownloadsRef.current = st.downloads;
        setShareState(st);
      }
    });

    return () => {
      mounted = false;
      unsubs.forEach((u) => u());
    };
  }, [showHud]);

  // Track document-level pointer enter/leave:
  // On mouseenter over the closed notch, kick off expansion IMMEDIATELY (0ms latency!)
  // instead of waiting for main-process polling + IPC roundtrip.
  const expandedStateRef = useRef(false);
  const hoverToExpandRef = useRef(settings.hoverToExpand);
  const reminderSoundsRef = useRef(settings.reminderSounds);
  const showHudPopupsRef = useRef(settings.showHudPopups);
  expandedStateRef.current = expanded;
  hoverToExpandRef.current = settings.hoverToExpand;
  reminderSoundsRef.current = settings.reminderSounds;
  showHudPopupsRef.current = settings.showHudPopups;

  useEffect(() => {
    const onEnter = (e: MouseEvent) => {
      window.auraAPI?.reportWindowPointer(true);
      if (!expandedStateRef.current && hoverToExpandRef.current && notchElRef.current) {
        const rect = notchElRef.current.getBoundingClientRect();
        if (
          e.clientX >= rect.left - 10 &&
          e.clientX <= rect.right + 10 &&
          e.clientY >= 0 &&
          e.clientY <= rect.bottom + 8
        ) {
          setExpanded(true);
          window.auraAPI?.requestExpand(true, false);
        }
      }
    };
    const onLeave = () => window.auraAPI?.reportWindowPointer(false);
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      if (activePagesRef.current.includes('shelf')) {
        setPage('shelf');
      }
      if (!expandedStateRef.current) {
        setExpanded(true);
        window.auraAPI?.requestExpand(true, false);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
      }
    };
    document.documentElement.addEventListener('mouseenter', onEnter);
    document.documentElement.addEventListener('mouseleave', onLeave);
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    return () => {
      document.documentElement.removeEventListener('mouseenter', onEnter);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
    };
  }, []);

  // Escape collapses notch cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && expanded) {
        setTypingLock(false);
        setQrPinned(false);
        window.auraAPI?.requestExpand(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  // Drift-free playback position interpolation (performance.now() delta, 150ms when lyrics visible!)
  // ONLY runs when position/lyrics are actually visible on screen (0 idle React renders!)
  const needsLyricsTick =
    media.active &&
    media.status === 'Playing' &&
    splitLyrics &&
    settings.showLyricsPanel;
  const needsMusicTick = media.active && media.status === 'Playing' && expanded && page === 'music';

  useEffect(() => {
    if (!needsLyricsTick && !needsMusicTick) return;
    const stepMs = needsLyricsTick ? 150 : 1000;
    let lastTickTs = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dtSec = Math.max(0, Math.min(2, (now - lastTickTs) / 1000));
      lastTickTs = now;
      setPositionSec((prev) => {
        const next = prev + dtSec;
        if (media.durationSec > 0 && next >= media.durationSec) {
          return media.durationSec;
        }
        return next;
      });
    }, stepMs);
    return () => window.clearInterval(id);
  }, [needsLyricsTick, needsMusicTick, media.durationSec]);

  // LRCLIB lyrics lookup:
  // - Keyed strictly on `trackKey` (never cancels/restarts when durationSec or album arrives 150ms later!)
  // - Immediately clears stale previous-song lyrics on track change
  // - Shares the in-flight Promise prefetched by main process at t=0ms!
  const trackKey = media.active ? `${media.title}::${media.artist}` : '';
  const mediaMetaRef = useRef({
    title: media.title,
    artist: media.artist,
    album: media.album,
    durationSec: media.durationSec,
  });
  mediaMetaRef.current = {
    title: media.title,
    artist: media.artist,
    album: media.album,
    durationSec: media.durationSec,
  };

  useEffect(() => {
    if (!trackKey) {
      setLyrics(null);
      setLyricsLoading(false);
      return;
    }
    if (!window.auraAPI) return;
    let cancelled = false;
    setLyrics(null);
    setLyricsLoading(true);
    const { title, artist, album, durationSec } = mediaMetaRef.current;
    window.auraAPI
      .fetchLyrics(title, artist, album, durationSec)
      .then((res) => {
        if (!cancelled) setLyrics(res);
      })
      .finally(() => {
        if (!cancelled) setLyricsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [trackKey, lyricsRetryNonce]);

  // Dynamic vibrant bi-chromatic album-art palette extraction for living ambient glow
  useEffect(() => {
    if (!media.active || !media.artUrl) {
      setAccentRgb([56, 152, 255]);
      setSecondaryRgb([139, 92, 246]);
      return;
    }
    let cancelled = false;
    extractAccentPalette(media.artUrl).then((pal) => {
      if (!cancelled) {
        setAccentRgb(pal.primary);
        setSecondaryRgb(pal.secondary);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [media.active, media.artUrl]);

  const activeLyricIdx = useMemo(() => {
    if (!lyrics?.synced || lyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (positionSec + 0.35 >= lyrics.lines[i].timeSec) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, positionSec]);

  const currentClosedLyric = useMemo(() => {
    const lines = lyrics?.lines || [];
    if (lines.length === 0) return '';
    if (activeLyricIdx >= 0 && lines[activeLyricIdx]) return lines[activeLyricIdx].text;
    return `${media.title} — ${media.artist}`;
  }, [lyrics, activeLyricIdx, media.title, media.artist]);

  // Pomodoro timer tick
  useEffect(() => {
    if (!pomoRunning) return;
    const id = window.setInterval(() => {
      setPomoRemainingSec((prev) => {
        if (prev <= 1) {
          setPomoRunning(false);
          if (settings.reminderSounds) playFocusChime();
          if (pomoPhase === 'focus') {
            if (pomoRound >= settings.pomodoroRounds) {
              setPomoPhase('long');
              setPomoTotalSec(settings.pomodoroLongMin * 60);
              return settings.pomodoroLongMin * 60;
            }
            setPomoPhase('short');
            setPomoTotalSec(settings.pomodoroShortMin * 60);
            return settings.pomodoroShortMin * 60;
          } else {
            const nextRound = pomoPhase === 'long' ? 1 : Math.min(settings.pomodoroRounds, pomoRound + 1);
            setPomoRound(nextRound);
            setPomoPhase('focus');
            setPomoTotalSec(settings.pomodoroWorkMin * 60);
            return settings.pomodoroWorkMin * 60;
          }
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [
    pomoRunning,
    pomoPhase,
    pomoRound,
    settings.reminderSounds,
    settings.pomodoroRounds,
    settings.pomodoroWorkMin,
    settings.pomodoroShortMin,
    settings.pomodoroLongMin,
  ]);

  const handleMediaControl = async (
    action: 'play-pause' | 'next' | 'previous' | 'seek',
    value?: number,
  ) => {
    if (action === 'seek' && typeof value === 'number') {
      localPosRef.current = value;
      setPositionSec(value);
    } else if (action === 'play-pause') {
      setRealMedia((prev) =>
        prev.active
          ? { ...prev, status: prev.status === 'Playing' ? 'Paused' : 'Playing' }
          : prev,
      );
    }
    await window.auraAPI?.mediaControl(action, value);
  };

  const localVolUntilRef = useRef(0);
  const localBrightUntilRef = useRef(0);
  const volThrottleRef = useRef<{ timer: number | null; lastSent: number; pending: number | null }>({
    timer: null,
    lastSent: 0,
    pending: null,
  });
  const brightThrottleRef = useRef<{
    timer: number | null;
    lastSent: number;
    pending: number | null;
  }>({
    timer: null,
    lastSent: 0,
    pending: null,
  });

  useEffect(() => {
    return () => {
      if (volThrottleRef.current.timer !== null) window.clearTimeout(volThrottleRef.current.timer);
      if (brightThrottleRef.current.timer !== null) {
        window.clearTimeout(brightThrottleRef.current.timer);
      }
    };
  }, []);

  const handleVolumeChange = useCallback((level: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(level)));
    localVolUntilRef.current = Date.now() + 220;
    setVolume((prev) => ({ ...prev, level: clamped, muted: clamped === 0 }));

    const t = volThrottleRef.current;
    const nowTs = Date.now();
    const wait = 16 - (nowTs - t.lastSent);
    if (wait <= 0) {
      t.lastSent = nowTs;
      t.pending = null;
      if (t.timer !== null) {
        window.clearTimeout(t.timer);
        t.timer = null;
      }
      void window.auraAPI?.setVolume(clamped);
    } else {
      t.pending = clamped;
      if (t.timer === null) {
        t.timer = window.setTimeout(() => {
          t.timer = null;
          if (t.pending !== null) {
            const val = t.pending;
            t.pending = null;
            t.lastSent = Date.now();
            void window.auraAPI?.setVolume(val);
          }
        }, wait);
      }
    }
  }, []);

  const handleToggleMute = async () => {
    localVolUntilRef.current = Date.now() + 220;
    const updated = await window.auraAPI?.toggleMute();
    if (updated) setVolume(updated);
  };

  const handleBrightnessChange = useCallback((level: number) => {
    const clamped = Math.min(100, Math.max(5, Math.round(level)));
    localBrightUntilRef.current = Date.now() + 240;
    setBrightness((prev) => ({ ...prev, level: clamped }));

    const t = brightThrottleRef.current;
    const nowTs = Date.now();
    const wait = 16 - (nowTs - t.lastSent);
    if (wait <= 0) {
      t.lastSent = nowTs;
      t.pending = null;
      if (t.timer !== null) {
        window.clearTimeout(t.timer);
        t.timer = null;
      }
      void window.auraAPI?.setBrightness(clamped);
    } else {
      t.pending = clamped;
      if (t.timer === null) {
        t.timer = window.setTimeout(() => {
          t.timer = null;
          if (t.pending !== null) {
            const val = t.pending;
            t.pending = null;
            t.lastSent = Date.now();
            void window.auraAPI?.setBrightness(val);
          }
        }, wait);
      }
    }
  }, []);

  const handleToggleMic = async () => {
    const res = await window.auraAPI?.toggleMicMute();
    if (res) {
      setSystemStats((prev) => ({ ...prev, micMuted: res.muted, micAvailable: res.available }));
    }
  };

  const handleStartQrShare = useCallback(async (filePath: string) => {
    if (!window.auraAPI?.startQrShare || !filePath) return;
    setShareError('');
    setShareLoading(true);
    try {
      const res = await window.auraAPI.startQrShare(filePath);
      if (res.active) {
        prevShareDownloadsRef.current = res.downloads;
        setShareState(res);
        setQrPinned(true);
        setPage('shelf');
        window.auraAPI.requestExpand(true, false);
      } else {
        setShareError(res.error || 'No se pudo iniciar Notch-Share');
      }
    } catch {
      setShareError('No se pudo abrir el servidor local');
    } finally {
      setShareLoading(false);
    }
  }, []);

  const handleStopQrShare = useCallback(async () => {
    setQrPinned(false);
    setShareError('');
    setShareState(null);
    prevShareDownloadsRef.current = 0;
    await window.auraAPI?.stopQrShare?.();
  }, []);

  const handleMinimizeQr = useCallback(() => {
    setQrPinned(false);
    window.auraAPI?.requestExpand(false);
  }, []);

  // Poll CPU/RAM/Battery/Mic ONLY while System tab is visibly open (0% idle overhead!)
  useEffect(() => {
    if (!expanded || page !== 'system' || !window.auraAPI?.getSystemStats) return;
    let alive = true;
    const pull = () => {
      window.auraAPI?.getSystemStats().then((st) => {
        if (alive && st) setSystemStats(st);
      });
    };
    pull();
    const id = window.setInterval(pull, 2000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [expanded, page]);

  // Refresh Control Center (Wi-Fi / Bluetooth / Power profile) ONLY when Control tab is open
  useEffect(() => {
    if (!expanded || page !== 'control' || !window.auraAPI?.getControlCenter) return;
    let alive = true;
    const pull = () => {
      window.auraAPI?.getControlCenter().then((cc) => {
        if (alive && cc) setControlState(cc);
      });
    };
    pull();
    const id = window.setInterval(pull, 3500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [expanded, page]);

  const activePages = useMemo(
    () => sanitizeEnabledPages(settings.enabledPages),
    [settings.enabledPages],
  );
  const activePagesRef = useRef<NotchPage[]>(activePages);
  activePagesRef.current = activePages;

  // If the currently visible page is disabled in Settings, immediately fall back to the first active page
  useEffect(() => {
    if (!activePages.includes(page)) {
      setPageSlideDir(0);
      setTypingLock(false);
      setPage(activePages[0]);
    }
  }, [activePages, page]);

  const cyclePage = useCallback((dir: -1 | 1) => {
    const pages = activePagesRef.current;
    if (pages.length <= 1) return;
    setPageSlideDir(dir);
    setTypingLock(false);
    setPage((prev) => {
      const idx = pages.indexOf(prev);
      const cur = idx >= 0 ? idx : 0;
      return pages[(cur + dir + pages.length) % pages.length];
    });
  }, []);

  const selectPage = useCallback((next: NotchPage) => {
    const pages = activePagesRef.current;
    if (!pages.includes(next)) return;
    setTypingLock(false);
    setPage((prev) => {
      if (prev === next) return prev;
      setPageSlideDir(pages.indexOf(next) > pages.indexOf(prev) ? 1 : -1);
      return next;
    });
  }, []);

  const unreadCount = useMemo(
    () => notifications.reduce((acc, n) => acc + (n.read ? 0 : 1), 0),
    [notifications],
  );

  // Mark notifications read shortly after opening the Notifications tab
  useEffect(() => {
    if (!expanded || page !== 'notifications' || unreadCount === 0) return;
    const t = window.setTimeout(() => {
      window.auraAPI?.markNotificationsRead();
    }, 650);
    return () => window.clearTimeout(t);
  }, [expanded, page, unreadCount]);

  const isSplitLyricsActive =
    page === 'music' && splitLyrics && media.active && settings.showLyricsPanel;

  // Match the reference video (00:00, 00:09, 00:31): when Lyrics (💬) is active and
  // music is playing, the closed bar layer represents the live single-line lyrics bar.
  // Kept independent of `expanded` so hovering to open NEVER flashes the base clock bar
  // while the closed layer fades out!
  const hasClosedLyricsBar =
    splitLyrics &&
    media.active &&
    media.status === 'Playing' &&
    settings.showLyricsPanel &&
    currentClosedLyric.length > 0;

  // Live Pomodoro countdown pill in closed Dynamic Island whenever timer is running
  // (also independent of `expanded` so hover open/close never flashes the clock bar!)
  const hasClosedPomoBar = pomoRunning;
  const pomoPct =
    pomoTotalSec > 0
      ? Math.min(100, Math.max(0, ((pomoTotalSec - pomoRemainingSec) / pomoTotalSec) * 100))
      : 0;
  const pomoPhaseShort =
    pomoPhase === 'focus' ? 'Enfoque' : pomoPhase === 'short' ? 'Descanso' : 'Largo';

  const isHudVisible = !expanded && hud !== null && settings.showHudPopups;

  const isQrShareActive = page === 'shelf' && Boolean(shareState?.active);

  // Keep expanded content pinned to its own layout width/height during close fade-out
  // so shrinking the notch NEVER squishes or re-wraps text mid-animation!
  const expandedW = isSplitLyricsActive
    ? 556
    : isQrShareActive
      ? 448
      : page === 'system' || page === 'control'
        ? 444
        : page === 'calendar'
          ? 436
          : page === 'music'
            ? 432
            : page === 'notifications' || page === 'todo'
              ? 424
              : 408;
  const expandedH = isSplitLyricsActive
    ? 166
    : page === 'calendar'
      ? 226
      : isQrShareActive
        ? 214
        : page === 'system'
          ? 200
          : page === 'control'
            ? 192
            : page === 'music'
              ? 184
              : page === 'notifications' || page === 'todo'
                ? 186
                : 178;

  // Dynamic closed width for live lyrics bar (exact even integer for 0px symmetry!)
  const closedLyricsBaseW =
    Math.min(460, Math.max(250, currentClosedLyric.length * 6.8 + 56)) +
    (hasClosedPomoBar ? 78 : 0);
  const closedLyricsW = Math.round(Math.min(504, closedLyricsBaseW) / 2) * 2;
  const closedPomoW = settings.minimalNotch ? 168 : 226;
  const closedBaseW = settings.minimalNotch ? 148 : 180;

  // Exact Nusa proportions matching all 9 user screenshots + video
  const notchW = expanded
    ? expandedW
    : isHudVisible
      ? hud?.kind === 'notification'
        ? 316
        : hud?.kind === 'battery'
          ? 276
          : 254
      : hasClosedLyricsBar
        ? closedLyricsW
        : hasClosedPomoBar
          ? closedPomoW
          : closedBaseW;

  const notchH = expanded
    ? expandedH
    : isHudVisible
      ? hud?.kind === 'notification'
        ? 60
        : hud?.kind === 'battery'
          ? 44
          : 40
      : hasClosedLyricsBar
        ? 30
        : 32;

  const scaleFactor =
    settings.size === '130' ? 1.1 : settings.size === '115' ? 1.05 : 1;

  // Real damped harmonic spring physics (matches Nusa's liquid elastic feel from reference video!)
  // Sub-stepped at 240Hz; stops RAF automatically when settled => 0% idle CPU/GPU.
  const notchElRef = useRef<HTMLDivElement | null>(null);
  const clipElRef = useRef<HTMLDivElement | null>(null);
  const expandedLayerRef = useRef<HTMLDivElement | null>(null);
  const closedLayerRef = useRef<HTMLDivElement | null>(null);
  const glowLayerRef = useRef<HTMLDivElement | null>(null);
  const orbLeftRef = useRef<HTMLDivElement | null>(null);
  const orbRightRef = useRef<HTMLDivElement | null>(null);
  const beatRimRef = useRef<HTMLDivElement | null>(null);
  const audioTargetRef = useRef({ level: 0, beat: 0, lastTs: 0 });
  const isMusicGlowActive = page === 'music' && media.active;
  const isPillShape = settings.islandShape === 'pill';
  const isHudVisibleRef = useRef(isHudVisible);
  const isMusicGlowRef = useRef(isMusicGlowActive);
  const isPillShapeRef = useRef(isPillShape);
  const hasClosedLyricsRef = useRef(hasClosedLyricsBar);
  const expandedWRef = useRef(expandedW);
  const closedW = hasClosedLyricsBar
    ? closedLyricsW
    : hasClosedPomoBar
      ? closedPomoW
      : closedBaseW;
  const closedWRef = useRef(closedW);

  isHudVisibleRef.current = isHudVisible;
  isMusicGlowRef.current = isMusicGlowActive;
  isPillShapeRef.current = isPillShape;
  hasClosedLyricsRef.current = hasClosedLyricsBar;
  expandedWRef.current = expandedW;
  closedWRef.current = closedW;

  const springRef = useRef({
    w: 180,
    vw: 0,
    tw: 180,
    h: 32,
    vh: 0,
    th: 32,
    open: 0,
    vopen: 0,
    topen: 0,
    kw: 205,
    dw: 17.5,
    kh: 205,
    dh: 17.5,
    raf: 0,
    last: 0,
  });

  // Stable callback (ZERO dependencies!) using exact even-integer symmetry inside the
  // 612px window so neither the notch nor its inner layers ever jitter by even 0.5px!
  const applySpringDom = useCallback(() => {
    const s = springRef.current;
    const WINDOW_W = 612;
    const evenW = Math.max(112, Math.round(s.w / 2) * 2);
    const intH = Math.max(26, Math.round(s.h));
    const leftPx = (WINDOW_W - evenW) / 2; // Always an exact integer!

    const heightT = Math.max(0, Math.min(1.12, (intH - 32) / 146));
    const clampedT = Math.max(0, Math.min(1, heightT));
    const pill = isPillShapeRef.current;
    const radius = pill
      ? Math.round((intH / 2) * (1 - clampedT) + 28 * clampedT)
      : Math.round(14 + 10 * clampedT);
    const borderRadStr = pill ? `${radius}px` : `0 0 ${radius}px ${radius}px`;

    if (notchElRef.current) {
      notchElRef.current.style.top = pill ? '8px' : '0px';
      notchElRef.current.style.left = `${leftPx}px`;
      notchElRef.current.style.width = `${evenW}px`;
      notchElRef.current.style.height = `${intH}px`;
      notchElRef.current.style.borderRadius = borderRadStr;
    }
    if (clipElRef.current) {
      clipElRef.current.style.borderRadius = borderRadStr;
    }

    const p = Math.max(0, Math.min(1.1, s.open));
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const smoothstep = (e0: number, e1: number, x: number) => {
      const t = clamp01((x - e0) / (e1 - e0));
      return t * t * (3 - 2 * t);
    };

    if (expandedLayerRef.current) {
      // Exact screen-locked X: leftPx + (evenW - expW)/2 === (612 - expW)/2 (CONSTANT!)
      const expW = expandedWRef.current;
      const innerLeft = Math.round((evenW - expW) / 2);
      const rawOpacity = smoothstep(0.16, 0.82, p);
      const expOpacity = rawOpacity < 0.002 ? 0.001 : rawOpacity;
      const expScale = 0.9 + 0.1 * p;
      const expY = -8 * (1 - clamp01(p));
      expandedLayerRef.current.style.left = `${innerLeft}px`;
      expandedLayerRef.current.style.opacity = expOpacity.toFixed(3);
      expandedLayerRef.current.style.transform = `translate3d(0, ${expY.toFixed(1)}px, 0) scale(${expScale.toFixed(4)})`;
      expandedLayerRef.current.style.pointerEvents = p > 0.45 ? 'auto' : 'none';
    }

    const hudNow = isHudVisibleRef.current;
    if (closedLayerRef.current) {
      const cW = closedWRef.current;
      const cLeft = Math.round((evenW - cW) / 2);
      const closedOpacity = hudNow ? 0 : 1 - smoothstep(0.02, 0.34, p);
      const closedScale = 1 - 0.06 * clamp01(p);
      closedLayerRef.current.style.left = `${cLeft}px`;
      closedLayerRef.current.style.opacity = closedOpacity.toFixed(3);
      closedLayerRef.current.style.transform = `scale(${closedScale.toFixed(4)})`;
      closedLayerRef.current.style.pointerEvents = !hudNow && p < 0.25 ? 'auto' : 'none';
    }

    if (glowLayerRef.current) {
      const glowOp = isMusicGlowRef.current
        ? Math.max(hasClosedLyricsRef.current ? 1 : 0, smoothstep(0.18, 0.86, p))
        : hasClosedLyricsRef.current
          ? 1 - smoothstep(0.1, 0.45, p)
          : 0;
      glowLayerRef.current.style.opacity = glowOp.toFixed(3);
    }
  }, []);

  // Re-paint visibility flags immediately when HUD, lyrics, shape, or pomodoro mode toggles without killing RAF!
  useEffect(() => {
    applySpringDom();
  }, [isHudVisible, isMusicGlowActive, isPillShape, hasClosedLyricsBar, hasClosedPomoBar, applySpringDom]);

  useEffect(() => {
    const s = springRef.current;
    s.tw = notchW;
    s.th = notchH;
    s.topen = expanded ? 1 : 0;

    // Opening: silky elastic bloom (gentle organic overshoot)
    // HUD pop: ultra-snappy OSD snap (matches native KDE/Windows/macOS feel!)
    // Closing: CRITICALLY DAMPED (zeta = 1.03 -> mathematically ZERO bounce/vibration!)
    if (expanded) {
      s.kw = 210;
      s.dw = 19.2;
      s.kh = 205;
      s.dh = 19.0;
    } else if (isHudVisible) {
      s.kw = 400;
      s.dw = 35.5;
      s.kh = 400;
      s.dh = 35.5;
    } else {
      s.kw = 195;
      s.dw = 28.8;
      s.kh = 195;
      s.dh = 28.8;
    }

    let warmFrames = 0;

    const tick = (nowTs: number) => {
      // Clamp dt tightly on first 2 frames after idle wake so GPU wake never causes a visual leap!
      const rawDt = s.last ? (nowTs - s.last) / 1000 : 1 / 60;
      const dt = warmFrames < 2 ? Math.min(0.0167, Math.max(0.004, rawDt)) : Math.min(0.033, Math.max(0.004, rawDt));
      warmFrames++;
      s.last = nowTs;

      const steps = Math.max(1, Math.ceil(dt * 240));
      const hdt = dt / steps;
      for (let i = 0; i < steps; i++) {
        const aw = -s.kw * (s.w - s.tw) - s.dw * s.vw;
        s.vw += aw * hdt;
        s.w += s.vw * hdt;

        const ah = -s.kh * (s.h - s.th) - s.dh * s.vh;
        s.vh += ah * hdt;
        s.h += s.vh * hdt;

        const ao = -s.kh * (s.open - s.topen) - s.dh * s.vopen;
        s.vopen += ao * hdt;
        s.open += s.vopen * hdt;
      }

      applySpringDom();

      // Clean settle threshold prevents lingering sub-pixel 1px edge shimmer at tail!
      const settled =
        Math.abs(s.w - s.tw) < 0.35 &&
        Math.abs(s.vw) < 1.2 &&
        Math.abs(s.h - s.th) < 0.35 &&
        Math.abs(s.vh) < 1.2 &&
        Math.abs(s.open - s.topen) < 0.004 &&
        Math.abs(s.vopen) < 0.015;

      if (settled) {
        s.w = s.tw;
        s.vw = 0;
        s.h = s.th;
        s.vh = 0;
        s.open = s.topen;
        s.vopen = 0;
        applySpringDom();
        s.raf = 0;
        s.last = 0;
        return;
      }

      s.raf = requestAnimationFrame(tick);
    };

    if (!s.raf) {
      s.last = 0;
      s.raf = requestAnimationFrame(tick);
    }
  }, [notchW, notchH, expanded, isHudVisible, applySpringDom]);

  // Cleanup RAF ONLY on real component unmount (and always reset s.raf = 0!)
  useEffect(() => {
    applySpringDom();
    return () => {
      if (springRef.current.raf) {
        cancelAnimationFrame(springRef.current.raf);
        springRef.current.raf = 0;
      }
    };
  }, [applySpringDom]);

  // Keep main process cursor hover hitbox 100% synced to active notch geometry!
  // Also holds the notch steadily open while scanning a freshly generated Notch-Share QR code!
  const keepNotchOpen = typingLock || (qrPinned && isQrShareActive);
  useEffect(() => {
    window.auraAPI?.reportNotchGeometry(
      Math.round(notchW * scaleFactor),
      Math.round(notchH * scaleFactor),
      keepNotchOpen,
    );
  }, [notchW, notchH, scaleFactor, keepNotchOpen]);

  // Real-time beat-reactive ambient glow animator (pure GPU transform+opacity, ONLY runs when glow is visible!)
  const beatActive =
    media.active &&
    media.status === 'Playing' &&
    ((expanded && isMusicGlowActive) || (!expanded && hasClosedLyricsBar));
  useEffect(() => {
    window.auraAPI?.setAudioMeterActive?.(beatActive);
    return () => {
      window.auraAPI?.setAudioMeterActive?.(false);
    };
  }, [beatActive]);
  useEffect(() => {
    const orbL = orbLeftRef.current;
    const orbR = orbRightRef.current;
    const rim = beatRimRef.current;

    if (!beatActive) {
      audioTargetRef.current.level = 0;
      audioTargetRef.current.beat = 0;
      if (orbL) {
        orbL.style.transform = 'translate3d(0, 0, 0) scale(1)';
        orbL.style.opacity = '0.28';
      }
      if (orbR) {
        orbR.style.transform = 'translate3d(0, 0, 0) scale(1)';
        orbR.style.opacity = '0.24';
      }
      if (rim) {
        rim.style.transform = 'scaleY(0.55)';
        rim.style.opacity = '0.18';
      }
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let smoothLvl = 0;
    let smoothBeat = 0;
    let phase = 0;

    const tick = (nowTs: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (nowTs - lastTs) / 1000));
      lastTs = nowTs;

      const src = audioTargetRef.current;
      const hasLiveAudio = nowTs - src.lastTs < 1500;
      let targetLvl = src.level;
      let targetBeat = src.beat;

      // Gentle fallback harmonic pulse for Demo Mode or systems without monitor capture
      if (!hasLiveAudio) {
        const t = nowTs * 0.001;
        const pulse = Math.pow(Math.max(0, Math.sin(t * 6.28)), 4);
        targetLvl = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 2.7)) + pulse * 0.25;
        targetBeat = 0.2 + pulse * 0.65;
      }

      // Fast attack on kick/vocal hits, velvety smooth decay
      const lvlRate = targetLvl > smoothLvl ? 0.42 : 0.12;
      const beatRate = targetBeat > smoothBeat ? 0.52 : 0.13;
      smoothLvl += (targetLvl - smoothLvl) * lvlRate;
      smoothBeat += (targetBeat - smoothBeat) * beatRate;

      // Living liquid wave accelerates smoothly with the beat
      phase += dt * (1.1 + smoothBeat * 4.6 + smoothLvl * 1.4);
      const sway = Math.sin(phase);
      const sway2 = Math.cos(phase * 0.78 + 1.1);

      const lx = sway * (18 + smoothBeat * 26);
      const ly = -smoothBeat * 4;
      const lScaleX = 0.92 + smoothLvl * 0.22 + smoothBeat * 0.22;
      const lScaleY = 0.84 + smoothBeat * 0.42;
      const lOp = Math.min(0.78, 0.24 + smoothLvl * 0.22 + smoothBeat * 0.36);

      const rx = -sway2 * (18 + smoothBeat * 24);
      const ry = -smoothBeat * 3.5;
      const rScaleX = 0.9 + smoothLvl * 0.2 + smoothBeat * 0.24;
      const rScaleY = 0.82 + smoothBeat * 0.38;
      const rOp = Math.min(0.72, 0.2 + smoothLvl * 0.2 + smoothBeat * 0.34);

      const rimScaleY = 0.46 + smoothLvl * 0.34 + smoothBeat * 0.56;
      const rimOp = Math.min(0.68, 0.16 + smoothLvl * 0.2 + smoothBeat * 0.38);

      if (orbL) {
        orbL.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) scale(${lScaleX.toFixed(3)}, ${lScaleY.toFixed(3)})`;
        orbL.style.opacity = lOp.toFixed(3);
      }
      if (orbR) {
        orbR.style.transform = `translate3d(${rx.toFixed(1)}px, ${ry.toFixed(1)}px, 0) scale(${rScaleX.toFixed(3)}, ${rScaleY.toFixed(3)})`;
        orbR.style.opacity = rOp.toFixed(3);
      }
      if (rim) {
        rim.style.transform = `scaleY(${rimScaleY.toFixed(3)})`;
        rim.style.opacity = rimOp.toFixed(3);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [beatActive]);

  // Native non-passive wheel listener:
  // - Closed notch: vertical scroll adjusts system volume
  // - Expanded notch:
  //     * Laptop 2-finger horizontal swipe (deltaX) cycles pages with inertia rejection
  //     * Desktop PC vertical mouse wheel (deltaY) ALSO cycles pages when not scrolling an overflowing list!
  const volumeLevelRef = useRef(volume.level);
  volumeLevelRef.current = volume.level;
  const swipeRef = useRef({
    accX: 0,
    lastTs: 0,
    lockedUntil: 0,
    lastDir: 0,
    prevAbsX: 0,
    accY: 0,
    vLastTs: 0,
    vLockedUntil: 0,
    vLastDir: 0,
    prevAbsY: 0,
  });

  useEffect(() => {
    const el = notchElRef.current;
    if (!el) return;

    const canInnerListScroll = (target: EventTarget | null, deltaY: number): boolean => {
      let node = target instanceof HTMLElement ? target : null;
      while (node && node !== el) {
        if (node instanceof HTMLInputElement && node.type === 'range') return true;
        const style = window.getComputedStyle(node);
        const oy = style.overflowY;
        if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 2) {
          const canDown = deltaY > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 2;
          const canUp = deltaY < 0 && node.scrollTop > 2;
          if (canDown || canUp) return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const onWheel = (e: WheelEvent) => {
      const mul = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 120 : 1;
      const dx = e.deltaX * mul;
      const dy = e.deltaY * mul;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!expandedStateRef.current) {
        if (absY >= absX && absY > 0) {
          e.preventDefault();
          const step = dy < 0 ? 5 : -5;
          const nextVol = Math.min(100, Math.max(0, volumeLevelRef.current + step));
          volumeLevelRef.current = nextVol;
          handleVolumeChange(nextVol);
          showHud('volume');
        }
        return;
      }

      const nowTs = performance.now();
      const st = swipeRef.current;

      // 1) Horizontal 2-finger touchpad swipe
      if (absX > absY * 1.25 && absX >= 1.2) {
        e.preventDefault();
        const dir: -1 | 1 = dx > 0 ? 1 : -1;
        const gap = nowTs - st.lastTs;

        if (gap > 140 || (st.lastDir !== 0 && dir !== st.lastDir)) {
          st.accX = 0;
          st.lockedUntil = 0;
          st.prevAbsX = 0;
        }

        if (nowTs < st.lockedUntil) {
          const isNewFlick = absX > st.prevAbsX * 1.5 + 8 && gap > 20;
          st.lastTs = nowTs;
          st.lastDir = dir;
          st.prevAbsX = absX;
          if (!isNewFlick) return;
          st.lockedUntil = 0;
          st.accX = 0;
        }

        st.accX += dx;
        st.lastTs = nowTs;
        st.lastDir = dir;
        st.prevAbsX = absX;

        if (Math.abs(st.accX) >= 34) {
          cyclePage(dir);
          st.accX = 0;
          st.lockedUntil = nowTs + 380;
        }
        return;
      }

      // 2) Vertical PC mouse wheel tab switching (preserves sliders and scrollable lists!)
      if (absY >= absX && absY >= 4) {
        if (canInnerListScroll(e.target, dy)) return;
        e.preventDefault();

        const dir: -1 | 1 = dy > 0 ? 1 : -1;
        const gap = nowTs - st.vLastTs;

        if (gap > 180 || (st.vLastDir !== 0 && dir !== st.vLastDir)) {
          st.accY = 0;
          st.vLockedUntil = 0;
          st.prevAbsY = 0;
        }

        if (nowTs < st.vLockedUntil) {
          const isDiscreteMouseNotch = absY >= 48 && gap > 45;
          const isNewFlick = absY > st.prevAbsY * 1.5 + 10 && gap > 25;
          st.vLastTs = nowTs;
          st.vLastDir = dir;
          st.prevAbsY = absY;
          if (!isDiscreteMouseNotch && !isNewFlick) return;
          st.vLockedUntil = 0;
          st.accY = 0;
        }

        st.accY += dy;
        st.vLastTs = nowTs;
        st.vLastDir = dir;
        st.prevAbsY = absY;

        if (Math.abs(st.accY) >= 24) {
          cyclePage(dir);
          st.accY = 0;
          st.vLockedUntil = nowTs + 260;
        }
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [cyclePage, handleVolumeChange, showHud]);

  const time12 = formatTime12h(now);
  const timeLabel = time12.full;
  const dateLabel = formatDateBadge(now);
  const [r, g, b] = accentRgb;
  const [r2, g2, b2] = secondaryRgb;
  const lr = Math.min(255, r + 36);
  const lg = Math.min(255, g + 36);
  const lb = Math.min(255, b + 36);

  return (
    <div className="relative w-full h-full bg-transparent">
      <div
        ref={notchElRef}
        onClick={() => {
          if (!expanded) window.auraAPI?.requestExpand(true, true);
        }}
        className={`nusa-notch ${!expanded && !isHudVisible ? 'is-closed' : ''} ${isPillShape ? 'is-pill' : ''}`}
        style={{
          transform: scaleFactor !== 1 ? `scale(${scaleFactor})` : undefined,
          transformOrigin: 'top center',
        }}
      >
        {/* Clipped inner container so content & bottom album glow stay razor-clean inside #000000 */}
        <div
          ref={clipElRef}
          className="relative w-full h-full overflow-clip flex flex-col"
        >
          {/* Refined OLED Audio-Reactive Ambient Aura (deep obsidian #000 + velvety beat-synced glow) */}
          <div
            ref={glowLayerRef}
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div
              className="absolute inset-0"
              style={{
                background: `linear-gradient(to top, rgba(${r}, ${g}, ${b}, 0.26) 0%, rgba(${r2}, ${g2}, ${b2}, 0.09) 38%, rgba(0, 0, 0, 0) 72%)`,
              }}
            />
            <div
              ref={orbLeftRef}
              className={`absolute bottom-[-24%] left-[4%] w-[60%] h-[96%] rounded-full ${beatActive ? 'will-change-transform' : ''}`}
              style={{
                background: `radial-gradient(ellipse at 50% 80%, rgba(${r}, ${g}, ${b}, 0.64) 0%, rgba(${r}, ${g}, ${b}, 0.22) 44%, rgba(0, 0, 0, 0) 74%)`,
                opacity: 0.28,
              }}
            />
            <div
              ref={orbRightRef}
              className={`absolute bottom-[-24%] right-[4%] w-[58%] h-[94%] rounded-full ${beatActive ? 'will-change-transform' : ''}`}
              style={{
                background: `radial-gradient(ellipse at 50% 80%, rgba(${r2}, ${g2}, ${b2}, 0.58) 0%, rgba(${r2}, ${g2}, ${b2}, 0.18) 44%, rgba(0, 0, 0, 0) 74%)`,
                opacity: 0.24,
              }}
            />
            <div
              ref={beatRimRef}
              className={`absolute inset-x-0 bottom-0 h-[44%] ${beatActive ? 'will-change-transform' : ''}`}
              style={{
                background: `linear-gradient(to top, rgba(${lr}, ${lg}, ${lb}, 0.48) 0%, rgba(${r}, ${g}, ${b}, 0.14) 45%, rgba(0, 0, 0, 0) 100%)`,
                transformOrigin: 'bottom center',
                opacity: 0.18,
              }}
            />
            {/* Delicate dark-glass bottom refraction hairline */}
            <div
              className="absolute inset-x-4 bottom-0 h-[1px] rounded-full"
              style={{
                background: `linear-gradient(90deg, rgba(${r}, ${g}, ${b}, 0), rgba(${lr}, ${lg}, ${lb}, 0.44), rgba(${r2}, ${g2}, ${b2}, 0.36), rgba(${r}, ${g}, ${b}, 0))`,
              }}
            />
          </div>

          {/* LAYER 1: EXPANDED CONTENT (screen-locked integer X => 0px horizontal jitter!) */}
          <div
            ref={expandedLayerRef}
            className="notch-layer-expanded absolute top-0 z-10 flex flex-col justify-between px-4 pt-2.5 pb-2"
            style={{
              width: `${expandedW}px`,
              height: `${expandedH}px`,
            }}
          >
            {/* Subtle Left / Right page arrows (only when 2+ tabs are active) */}
            {!isSplitLyricsActive && activePages.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    cyclePage(-1);
                  }}
                  aria-label="Página anterior"
                  className="absolute left-1 top-1/2 -translate-y-1/2 p-0.5 text-white/25 hover:text-white/80 cursor-pointer transition"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    cyclePage(1);
                  }}
                  aria-label="Página siguiente"
                  className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 text-white/25 hover:text-white/80 cursor-pointer transition"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {/* Active Page Body */}
            <div className="flex-1 min-h-0 px-1.5 overflow-clip">
              <div
                key={page}
                className={`h-full ${
                  pageSlideDir > 0
                    ? 'nusa-slide-next'
                    : pageSlideDir < 0
                      ? 'nusa-slide-prev'
                      : ''
                }`}
              >
                {page === 'music' && (
                <MusicPage
                  media={media}
                  expanded={expanded}
                  positionSec={positionSec}
                  lyrics={lyrics}
                  lyricsLoading={lyricsLoading}
                  activeLyricIdx={activeLyricIdx}
                  splitLyrics={isSplitLyricsActive}
                  unreadCount={unreadCount}
                  dateLabel={dateLabel}
                  timeLabel={timeLabel}
                  showDateAndTime={settings.showDateAndTime}
                  volume={volume}
                  onToggleSplitLyrics={() => {
                    setSplitLyrics((v) => {
                      const next = !v;
                      if (next && (!lyrics || lyrics.lines.length === 0)) {
                        setLyricsRetryNonce((n) => n + 1);
                      }
                      return next;
                    });
                  }}
                  onControl={handleMediaControl}
                  onVolumeChange={handleVolumeChange}
                  onToggleMute={handleToggleMute}
                  onOpenMusicApp={(app) => window.auraAPI?.openMusicApp(app)}
                />
              )}

              {page === 'pomodoro' && (
                <PomodoroPage
                  phase={pomoPhase}
                  round={pomoRound}
                  totalRounds={settings.pomodoroRounds}
                  remainingSec={pomoRemainingSec}
                  totalSec={pomoTotalSec}
                  running={pomoRunning}
                  workMin={settings.pomodoroWorkMin}
                  shortMin={settings.pomodoroShortMin}
                  longMin={settings.pomodoroLongMin}
                  unreadCount={unreadCount}
                  dateLabel={dateLabel}
                  timeLabel={timeLabel}
                  showDateAndTime={settings.showDateAndTime}
                  playing={media.status === 'Playing'}
                  onToggleRun={() => setPomoRunning((v) => !v)}
                  onReset={() => {
                    setPomoRunning(false);
                    const mins =
                      pomoPhase === 'focus'
                        ? settings.pomodoroWorkMin
                        : pomoPhase === 'short'
                          ? settings.pomodoroShortMin
                          : settings.pomodoroLongMin;
                    setPomoTotalSec(mins * 60);
                    setPomoRemainingSec(mins * 60);
                  }}
                  onJumpRound={(rIdx, targetPhase) => {
                    setPomoRunning(false);
                    setPomoRound(rIdx);
                    setPomoPhase(targetPhase);
                    const mins =
                      targetPhase === 'focus'
                        ? settings.pomodoroWorkMin
                        : targetPhase === 'short'
                          ? settings.pomodoroShortMin
                          : settings.pomodoroLongMin;
                    setPomoTotalSec(mins * 60);
                    setPomoRemainingSec(mins * 60);
                  }}
                />
              )}

              {page === 'notifications' && (
                <NotificationsPage
                  notifications={notifications}
                  unreadCount={unreadCount}
                  popupsEnabled={settings.showHudPopups}
                  nowMs={now.getTime()}
                  dateLabel={dateLabel}
                  timeLabel={timeLabel}
                  showDateAndTime={settings.showDateAndTime}
                  playing={media.status === 'Playing'}
                  onDismiss={(id) => window.auraAPI?.dismissNotification(id)}
                  onClearAll={() => window.auraAPI?.clearNotifications()}
                  onTogglePopups={() =>
                    window.auraAPI?.saveSettings({ showHudPopups: !settings.showHudPopups })
                  }
                  onOpenSettings={() => window.auraAPI?.openSettingsWindow('notifications')}
                />
              )}

              {page === 'calendar' && (
                <CalendarPage
                  now={now}
                  events={calendarEvents}
                  unreadCount={unreadCount}
                  dateLabel={dateLabel}
                  timeLabel={timeLabel}
                  showDateAndTime={settings.showDateAndTime}
                  playing={media.status === 'Playing'}
                  onAddEvent={(dateKey, title) =>
                    setCalendarEvents((prev) => [
                      { id: `${Date.now()}`, dateKey, title, createdAt: Date.now() },
                      ...prev,
                    ])
                  }
                  onDeleteEvent={(id) =>
                    setCalendarEvents((prev) => prev.filter((ev) => ev.id !== id))
                  }
                  onTypingChange={setTypingLock}
                />
              )}

              {page === 'system' && (
                <SystemPage
                  stats={systemStats}
                  volume={volume}
                  brightness={brightness}
                  dndEnabled={!settings.showHudPopups}
                  unreadCount={unreadCount}
                  dateLabel={dateLabel}
                  timeLabel={timeLabel}
                  showDateAndTime={settings.showDateAndTime}
                  playing={media.status === 'Playing'}
                  onVolumeChange={handleVolumeChange}
                  onToggleMute={handleToggleMute}
                  onBrightnessChange={handleBrightnessChange}
                  onToggleMic={handleToggleMic}
                  onToggleDnd={() =>
                    window.auraAPI?.saveSettings({ showHudPopups: !settings.showHudPopups })
                  }
                />
              )}

              {page === 'control' && (
                <ControlPage
                  control={controlState}
                  volume={volume}
                  brightness={brightness}
                  dndEnabled={!settings.showHudPopups}
                  unreadCount={unreadCount}
                  dateLabel={dateLabel}
                  timeLabel={timeLabel}
                  showDateAndTime={settings.showDateAndTime}
                  playing={media.status === 'Playing'}
                  onVolumeChange={handleVolumeChange}
                  onToggleMute={handleToggleMute}
                  onBrightnessChange={handleBrightnessChange}
                  onToggleWifi={async () => {
                    const next = await window.auraAPI?.toggleWifi();
                    if (next) setControlState(next);
                  }}
                  onToggleBluetooth={async () => {
                    const next = await window.auraAPI?.toggleBluetooth();
                    if (next) setControlState(next);
                  }}
                  onCyclePowerProfile={async () => {
                    const next = await window.auraAPI?.cyclePowerProfile();
                    if (next) setControlState(next);
                  }}
                  onToggleKeepAwake={async () => {
                    const awake = await window.auraAPI?.toggleKeepAwake();
                    if (typeof awake === 'boolean') {
                      setControlState((prev) => ({ ...prev, keepAwake: awake }));
                    }
                  }}
                  onToggleDnd={() =>
                    window.auraAPI?.saveSettings({ showHudPopups: !settings.showHudPopups })
                  }
                  onScreenshot={() => window.auraAPI?.takeScreenshot()}
                  onLockScreen={() => window.auraAPI?.lockScreen()}
                />
              )}

              {page === 'shelf' && (
                <ShelfPage
                  files={shelfFiles}
                  shareState={shareState}
                  shareLoading={shareLoading}
                  shareError={shareError}
                  unreadCount={unreadCount}
                  dateLabel={dateLabel}
                  timeLabel={timeLabel}
                  showDateAndTime={settings.showDateAndTime}
                  playing={media.status === 'Playing'}
                  onAddFiles={(added) => setShelfFiles((prev) => [...added, ...prev].slice(0, 20))}
                  onRemoveFile={(id) =>
                    setShelfFiles((prev) => prev.filter((item) => item.id !== id))
                  }
                  onStartQrShare={handleStartQrShare}
                  onStopQrShare={handleStopQrShare}
                  onMinimizeQr={handleMinimizeQr}
                  onClearShareError={() => setShareError('')}
                />
              )}

              {page === 'todo' && (
                <TodoPage
                  tasks={tasks}
                  unreadCount={unreadCount}
                  dateLabel={dateLabel}
                  timeLabel={timeLabel}
                  showDateAndTime={settings.showDateAndTime}
                  playing={media.status === 'Playing'}
                  onAddTask={(text) =>
                    setTasks((prev) => [
                      { id: `${Date.now()}`, text, done: false, createdAt: Date.now() },
                      ...prev,
                    ])
                  }
                  onToggleTask={(id) =>
                    setTasks((prev) =>
                      prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)),
                    )
                  }
                  onDeleteTask={(id) => setTasks((prev) => prev.filter((t) => t.id !== id))}
                  onTypingChange={setTypingLock}
                />
              )}
              </div>
            </div>

            {/* Bottom Indicator Dots -> Hover Morph Icon Dock */}
            {!isSplitLyricsActive && (
              <NotchDock
                pages={activePages}
                activePage={page}
                expanded={expanded}
                onSelectPage={selectPage}
                onOpenSettings={() => window.auraAPI?.openSettingsWindow('general')}
              />
            )}
          </div>

          {/* LAYER 2: TRANSIENT HUD PILL (Volume / Brightness / Notification) */}
          {isHudVisible && hud && (
            <div className="nusa-hud-pop absolute inset-0 z-20 flex items-center gap-2.5 px-3.5">
              {hud.kind === 'volume' && (
                <>
                  {volume.muted || volume.level === 0 ? (
                    <VolumeX className="w-4 h-4 text-rose-400 shrink-0" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-white shrink-0" />
                  )}
                  <div className="flex-1 h-1.5 rounded-full bg-white/20 overflow-hidden">
                    <div
                      className="w-full h-full rounded-full bg-white origin-left transition-transform duration-[40ms] ease-out"
                      style={{
                        transform: `scaleX(${(volume.muted ? 0 : volume.level) / 100})`,
                      }}
                    />
                  </div>
                  <span className="text-[11px] font-bold text-white tabular-nums w-8 text-right">
                    {volume.muted ? '0%' : `${volume.level}%`}
                  </span>
                </>
              )}

              {hud.kind === 'brightness' && (
                <>
                  <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                  <div className="flex-1 h-1.5 rounded-full bg-white/20 overflow-hidden">
                    <div
                      className="w-full h-full rounded-full bg-amber-400 origin-left transition-transform duration-[40ms] ease-out"
                      style={{
                        transform: `scaleX(${brightness.level / 100})`,
                      }}
                    />
                  </div>
                  <span className="text-[11px] font-bold text-white tabular-nums w-8 text-right">
                    {brightness.level}%
                  </span>
                </>
              )}

              {hud.kind === 'notification' && hud.notif && (
                <>
                  <div className="w-8 h-8 rounded-full bg-white/[0.1] flex items-center justify-center shrink-0 text-white">
                    <Bell key={hud.notif.id} className="w-4 h-4 anim-bell" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[9.5px] font-bold text-white/50 uppercase tracking-wider truncate">
                        {hud.notif.appName}
                      </span>
                      <span className="text-[9px] text-white/40 shrink-0">ahora</span>
                    </div>
                    <div className="text-[12px] font-semibold text-white truncate leading-tight">
                      {hud.notif.title}
                    </div>
                    {hud.notif.body && (
                      <div className="text-[10.5px] text-white/55 truncate leading-tight">
                        {hud.notif.body}
                      </div>
                    )}
                  </div>
                  <div
                    key={`drain-${hud.notif.id}`}
                    className="anim-drain absolute bottom-0 left-4 right-4 h-[2px] rounded-full bg-white/70"
                  />
                </>
              )}

              {hud.kind === 'battery' &&
                hud.battery &&
                (() => {
                  const ev = hud.battery;
                  const pct = Math.max(0, Math.min(100, ev.pct));
                  const rBat = 10;
                  const circBat = 2 * Math.PI * rBat;
                  const offBat = circBat * (1 - pct / 100);
                  const strokeCol =
                    ev.kind === 'charging'
                      ? '#22c55e'
                      : ev.kind === 'low'
                        ? '#f43f5e'
                        : '#a1a1aa';

                  return (
                    <>
                      <div className="flex items-center justify-between w-full gap-2.5">
                        <div className="flex items-center gap-2">
                          <div className="relative flex items-center justify-center w-[26px] h-[26px] shrink-0">
                            <svg width="26" height="26" viewBox="0 0 26 26" className="-rotate-90">
                              <circle
                                cx="13"
                                cy="13"
                                r={rBat}
                                fill="none"
                                stroke="rgba(255,255,255,0.12)"
                                strokeWidth="2.4"
                              />
                              <circle
                                cx="13"
                                cy="13"
                                r={rBat}
                                fill="none"
                                stroke={strokeCol}
                                strokeWidth="2.4"
                                strokeLinecap="round"
                                strokeDasharray={circBat}
                                strokeDashoffset={offBat}
                              />
                            </svg>
                            <span
                              className={`absolute flex items-center justify-center ${
                                ev.kind === 'charging'
                                  ? 'anim-bolt'
                                  : ev.kind === 'low'
                                    ? 'anim-low'
                                    : ''
                              }`}
                            >
                              {ev.kind === 'charging' ? (
                                <Zap className="w-3 h-3 text-emerald-400 fill-emerald-400" />
                              ) : ev.kind === 'low' ? (
                                <AlertTriangle className="w-3 h-3 text-rose-400" />
                              ) : (
                                <Battery className="w-3 h-3 text-white/80" />
                              )}
                            </span>
                          </div>
                          <span className="text-[12px] font-semibold text-white">
                            {ev.kind === 'charging'
                              ? 'Cargando'
                              : ev.kind === 'low'
                                ? 'Batería baja'
                                : 'Sin cargador'}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {ev.kind !== 'unplugged' && (
                            <div className="w-12 h-[4px] rounded-full bg-white/15 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  ev.kind === 'charging' ? 'bg-emerald-400' : 'bg-rose-500'
                                }`}
                                style={{ width: `${Math.max(6, pct)}%` }}
                              />
                            </div>
                          )}
                          <span
                            className={`text-[12px] font-bold tabular-nums ${
                              ev.kind === 'charging'
                                ? 'text-emerald-400'
                                : ev.kind === 'low'
                                  ? 'text-rose-400'
                                  : 'text-white/80'
                            }`}
                          >
                            {pct}%
                          </span>
                        </div>
                      </div>
                      <div
                        key={`bat-drain-${hud.id}`}
                        className={`anim-drain-bat absolute bottom-0 left-4 right-4 h-[1.5px] rounded-full ${
                          ev.kind === 'charging'
                            ? 'bg-emerald-400/75'
                            : ev.kind === 'low'
                              ? 'bg-rose-500/80'
                              : 'bg-white/45'
                        }`}
                      />
                    </>
                  );
                })()}
            </div>
          )}

          {/* LAYER 3: CLOSED NOTCH BAR (screen-locked integer X => zero stretching/jitter!) */}
          <div
            ref={closedLayerRef}
            className="notch-layer-closed absolute top-0 z-10 flex items-center justify-between px-3 cursor-pointer"
            style={{
              width: `${closedW}px`,
              height: `${hasClosedLyricsBar ? 30 : 32}px`,
            }}
          >
            {hasClosedLyricsBar ? (
              <div className="w-full flex items-center justify-center gap-2 px-1 min-w-0">
                {media.artUrl && (
                  <img
                    src={media.artUrl}
                    alt=""
                    className="w-4 h-4 rounded-[4px] object-cover shrink-0"
                  />
                )}
                <span
                  key={activeLyricIdx}
                  className="lyric-step text-[11.5px] font-semibold text-white/95 truncate"
                >
                  {currentClosedLyric}
                </span>
                {hasClosedPomoBar && (
                  <div className="flex items-center gap-1.5 pl-2 ml-1 border-l border-white/15 shrink-0">
                    <PomodoroRingBadge pct={pomoPct} phase={pomoPhase} size={16} />
                    <span className="text-[11.5px] font-bold text-white tabular-nums">
                      {formatDuration(pomoRemainingSec)}
                    </span>
                  </div>
                )}
              </div>
            ) : hasClosedPomoBar ? (
              <>
                <PomodoroRingBadge pct={pomoPct} phase={pomoPhase} size={18} />
                <div className="flex items-center gap-1.5">
                  {!settings.minimalNotch && (
                    <span
                      className={`text-[11px] font-semibold ${
                        pomoPhase === 'focus' ? 'text-violet-400' : 'text-emerald-400'
                      }`}
                    >
                      {pomoPhaseShort}
                    </span>
                  )}
                  <span className="text-[13.5px] font-bold text-white tracking-tight tabular-nums">
                    {formatDuration(pomoRemainingSec)}
                  </span>
                </div>
                <TinyWaveform playing={media.status === 'Playing'} />
              </>
            ) : settings.mascotEyes ? (
              <div className="w-full flex items-center justify-center">
                <NotchEyes lookX={0} lookY={0} excited={false} accentRgb={accentRgb} />
              </div>
            ) : (
              <>
                <NotificationRingBadge unreadCount={unreadCount} size={18} />
                <div className="flex items-baseline gap-1">
                  {shareState?.active && (
                    <svg
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="text-white/75 self-center mr-0.5"
                    >
                      <path d="M5 12.55a11 11 0 0 1 14.08 0" />
                      <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                      <circle cx="12" cy="19.5" r="0.8" fill="currentColor" />
                    </svg>
                  )}
                  <span className="text-[13.5px] font-bold text-white tracking-tight tabular-nums">
                    {time12.clock}
                  </span>
                  <span className="text-[9.5px] font-semibold text-white/60 tracking-tight">
                    {time12.period}
                  </span>
                </div>
                <TinyWaveform playing={media.status === 'Playing'} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
