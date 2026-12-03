import { nativeImage } from 'electron';
import { execFile, spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AudioLevel,
  BatteryEvent,
  BrightnessState,
  ControlCenterState,
  DesktopNotification,
  MediaInfo,
  PowerProfile,
  SystemStats,
  VolumeState,
} from '../../src/shared/types';

const execFileAsync = promisify(execFile);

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

export interface BridgeCallbacks {
  onMedia: (media: MediaInfo) => void;
  onVolume: (volume: VolumeState) => void;
  onBrightness: (brightness: BrightnessState) => void;
  onNotification: (notif: DesktopNotification) => void;
  onBattery: (ev: BatteryEvent) => void;
  onAudioLevel?: (audio: AudioLevel) => void;
}

export class SystemBridge {
  private helpersDir: string;
  private watchers: ChildProcess[] = [];
  private timers: NodeJS.Timeout[] = [];
  private imageCache = new Map<string, string>();
  private fallbackArtCache = new Map<string, string>();
  private lastVolumeKey = '';
  private lastMuted = false;
  private lastBrightnessLevel = -1;
  private lastMediaKey = '';
  private backlightDir: string | null = null;
  private sysfsMaxBrightness = 0;
  private batteryDir: string | null = null;
  private acDir: string | null = null;
  private lastCpuTotals: { idle: number; total: number } | null = null;
  private winBatteryCache: { ts: number; pct: number | null; charging: boolean } | null = null;
  private lastBatteryCharging: boolean | null = null;
  private lowAlert20Sent = false;
  private lowAlert10Sent = false;

  // Unified ultra-low-RAM Linux daemon (replaces 5 Python helpers + udevadm + pactl with 1 process!)
  private unifiedLinuxProc: ChildProcess | null = null;
  private unifiedLinuxReady = false;
  private unifiedBrightReady = false;
  private unifiedBrightEvtReady = false;
  private unifiedVolInit = false;
  private unifiedVolReady = false;
  private linuxLastVolume: VolumeState | null = null;
  private unifiedPowerReady = false;
  private unifiedNotifReady = false;
  private unifiedAudioActive = false;
  private audioMeterWanted = false;
  private unifiedReadyPromise: Promise<boolean> = Promise.resolve(false);

  // Legacy Linux MPRIS fallback daemon (used only if unified daemon fails to launch)
  private mprisProc: ChildProcess | null = null;
  private mprisReady = false;
  private mprisEventsEnabled = false;
  private mprisReqSeq = 0;
  private mprisPending = new Map<
    number,
    { resolve: (val: string) => void; timer: NodeJS.Timeout }
  >();
  // Persistent Windows native WinRT + CoreAudio + WMI Brightness + Power daemon (0 PowerShell polling!)
  private winMediaProc: ChildProcess | null = null;
  private winMediaReady = false;
  private winNativeVolReady = false;
  private winNativeBatReady = false;
  private winNativeBrightReady = false;
  private winNativeBrightUnavail = false;
  private winLastVolume: VolumeState | null = null;
  private winLastBrightness: BrightnessState | null = null;
  private winReadyPromise: Promise<boolean> = Promise.resolve(false);
  private winMediaRestartTimer: NodeJS.Timeout | null = null;
  private lastLiveMedia: MediaInfo | null = null;
  private onMediaCb: ((media: MediaInfo) => void) | null = null;
  private onAudioLevelCb: ((audio: AudioLevel) => void) | null = null;
  private onVolumeCb: ((volume: VolumeState) => void) | null = null;
  private onBrightnessCb: ((brightness: BrightnessState) => void) | null = null;
  private onNotificationCb: ((notif: DesktopNotification) => void) | null = null;
  private onBatteryCb: ((ev: BatteryEvent) => void) | null = null;
  private linuxAudioProc: ChildProcess | null = null;
  private linuxAudioStopTimer: NodeJS.Timeout | null = null;
  private artFetchSeq = 0;
  private mediaPollBusy = false;
  private stopped = false;
  private linuxCpuTempPath: string | null | undefined = undefined;

  // Single-flight coalescing queues + echo suppression (ZERO subprocess pileup & ZERO slider bounce!)
  private volumeInFlight = false;
  private pendingVolume: number | null = null;
  private suppressVolumeEchoUntil = 0;

  private brightnessProc: ChildProcess | null = null;
  private brightnessReady = false;
  private brightnessInFlight = false;
  private pendingBrightness: number | null = null;
  private cachedMaxBrightness: number | null = null;
  private suppressBrightnessEchoUntil = 0;

  constructor(helpersDir: string) {
    this.helpersDir = helpersDir;
    this.detectBacklightDir();
    this.detectBatteryDir();
    this.sampleCpuTotals();
    if (process.platform === 'linux') {
      this.startUnifiedLinuxDaemon();
    } else if (process.platform === 'win32') {
      this.startWinMediaDaemon();
    }
  }

  /** Fast-path X11 ShapeInput via the unified Linux daemon (saves a separate Python process!). */
  setLinuxInputShape(xid: number, x: number, y: number, w: number, h: number): boolean {
    if (
      process.platform !== 'linux' ||
      !this.unifiedLinuxProc ||
      this.unifiedLinuxProc.killed ||
      !this.unifiedLinuxProc.stdin ||
      this.unifiedLinuxProc.stdin.destroyed
    ) {
      return false;
    }
    try {
      this.unifiedLinuxProc.stdin.write(
        `SHAPE ${xid} ${Math.round(x)} ${Math.round(y)} ${Math.round(w)} ${Math.round(h)}\n`,
      );
      return true;
    } catch {
      return false;
    }
  }

  hasLiveMediaEvents(): boolean {
    return this.unifiedLinuxReady || this.mprisEventsEnabled || this.winMediaReady;
  }

  /** Only run system audio capture (parec) when the audio-reactive glow is actually visible on screen! */
  setAudioMeterWanted(wanted: boolean) {
    this.audioMeterWanted = wanted;
    if (process.platform === 'linux') {
      const playing = this.lastLiveMedia?.active === true && this.lastLiveMedia?.status === 'Playing';
      this.syncLinuxAudioMeter(wanted && playing);
    }
  }

  private compressDataUrlIfHuge(dataUrl: string): string {
    if (!dataUrl || !dataUrl.startsWith('data:image/') || dataUrl.length <= 120_000) {
      return dataUrl;
    }
    try {
      const comma = dataUrl.indexOf(',');
      if (comma < 0) return dataUrl;
      const buf = Buffer.from(dataUrl.slice(comma + 1), 'base64');
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return dataUrl;
      const sz = img.getSize();
      const target = sz.width > 192 || sz.height > 192 ? img.resize({ width: 192 }) : img;
      const jpg = target.toJPEG(84);
      if (jpg.byteLength > 0 && jpg.byteLength < buf.byteLength) {
        return `data:image/jpeg;base64,${jpg.toString('base64')}`;
      }
    } catch {
      // keep original
    }
    return dataUrl;
  }

  private emitMediaWithNonBlockingArt(rawMedia: MediaInfo) {
    const m: MediaInfo = { ...rawMedia };
    const trackSig = `${m.title}|${m.artist}`.toLowerCase();

    let needsRemoteInline = false;
    let needsFallbackArt = false;

    if (m.artUrl && m.artUrl.startsWith('data:image/') && m.artUrl.length > 120_000) {
      m.artUrl = this.compressDataUrlIfHuge(m.artUrl);
    }

    if (m.artUrl && m.artUrl.startsWith('http')) {
      const cached = this.imageCache.get(m.artUrl);
      if (cached) {
        m.artUrl = cached;
      } else {
        needsRemoteInline = true;
      }
    } else if (!m.artUrl && m.active && m.title) {
      const cleanKey = this.getFallbackArtCacheKey(m.title, m.artist);
      if (cleanKey && this.fallbackArtCache.has(cleanKey)) {
        m.artUrl = this.fallbackArtCache.get(cleanKey) || '';
      } else {
        needsFallbackArt = true;
      }
    }

    this.lastLiveMedia = m;
    if (process.platform === 'linux') {
      this.syncLinuxAudioMeter(this.audioMeterWanted && m.active && m.status === 'Playing');
    }

    const key = `${m.active}|${m.status}|${m.title}|${m.artist}|${Math.floor(m.positionSec)}|${m.artUrl ? m.artUrl.length : 0}`;
    if (key !== this.lastMediaKey) {
      this.lastMediaKey = key;
      this.onMediaCb?.(m);
    }

    // Resolve remote/fallback art in background WITHOUT blocking song change or lyrics start!
    if (needsRemoteInline && m.artUrl) {
      const remoteUrl = m.artUrl;
      const seq = ++this.artFetchSeq;
      void this.inlineRemoteImage(remoteUrl).then((inlined) => {
        if (this.stopped || seq !== this.artFetchSeq) return;
        if (!inlined || inlined === remoteUrl) return;
        if (!this.lastLiveMedia) return;
        const curSig = `${this.lastLiveMedia.title}|${this.lastLiveMedia.artist}`.toLowerCase();
        if (curSig !== trackSig) return;
        const updated: MediaInfo = { ...this.lastLiveMedia, artUrl: inlined };
        this.lastLiveMedia = updated;
        this.lastMediaKey = `${updated.active}|${updated.status}|${updated.title}|${updated.artist}|${Math.floor(updated.positionSec)}|${updated.artUrl.length}`;
        this.onMediaCb?.(updated);
      });
    } else if (needsFallbackArt) {
      const seq = ++this.artFetchSeq;
      // On Windows native daemon, wait 450ms so native SMTC thumbnail arrives first before hitting iTunes fallback
      const delayMs = process.platform === 'win32' && this.winMediaReady ? 450 : 0;
      const runFallback = () => {
        if (this.stopped || seq !== this.artFetchSeq) return;
        if (
          this.lastLiveMedia &&
          `${this.lastLiveMedia.title}|${this.lastLiveMedia.artist}`.toLowerCase() === trackSig &&
          this.lastLiveMedia.artUrl
        ) {
          return;
        }
        void this.fetchFallbackAlbumArt(m.title, m.artist).then((foundArt) => {
          if (this.stopped || seq !== this.artFetchSeq || !foundArt) return;
          if (!this.lastLiveMedia) return;
          const curSig = `${this.lastLiveMedia.title}|${this.lastLiveMedia.artist}`.toLowerCase();
          if (curSig !== trackSig || this.lastLiveMedia.artUrl) return;
          const updated: MediaInfo = { ...this.lastLiveMedia, artUrl: foundArt };
          this.lastLiveMedia = updated;
          this.lastMediaKey = `${updated.active}|${updated.status}|${updated.title}|${updated.artist}|${Math.floor(updated.positionSec)}|${updated.artUrl.length}`;
          this.onMediaCb?.(updated);
        });
      };
      if (delayMs > 0) setTimeout(runFallback, delayMs);
      else runFallback();
    } else if (m.artUrl) {
      // Cancel any pending fallback fetch from earlier empty-art emit of this track
      ++this.artFetchSeq;
    }
  }

  private startUnifiedLinuxDaemon() {
    if (process.platform !== 'linux' || this.stopped) return;
    const script = path.join(this.helpersDir, 'linux-daemon.py');
    if (!fs.existsSync(script)) {
      this.startBrightnessHelper();
      this.startMprisDaemon();
      return;
    }

    this.unifiedReadyPromise = new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(startupTimer);
        if (!ok && !this.stopped) {
          this.startBrightnessHelper();
          this.startMprisDaemon();
        }
        resolve(ok);
      };
      const startupTimer = setTimeout(() => finish(false), 2500);

      try {
        const proc = spawn('python3', [script], { stdio: ['pipe', 'pipe', 'ignore'] });
        this.unifiedLinuxProc = proc;
        let buf = '';

        proc.stdout?.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;

            if (line.startsWith('BRIGHT_READY')) {
              this.unifiedBrightReady = true;
              continue;
            }
            if (line === 'BRIGHT_EVT_READY') {
              this.unifiedBrightEvtReady = true;
              continue;
            }
            if (line === 'VOL_INIT') {
              this.unifiedVolInit = true;
              continue;
            }
            if (line === 'VOL_READY') {
              this.unifiedVolReady = true;
              continue;
            }
            if (line === 'POWER_READY') {
              this.unifiedPowerReady = true;
              continue;
            }
            if (line === 'NOTIF_READY') {
              this.unifiedNotifReady = true;
              continue;
            }
            if (line === 'READY UNIFIED') {
              this.unifiedLinuxReady = true;
              this.mprisEventsEnabled = true;
              finish(true);
              continue;
            }
            if (line.startsWith('VOL ')) {
              const parts = line.split(' ');
              const level = Math.min(100, Math.max(0, Math.round(Number(parts[1]))));
              const muted = parts[2] === '1';
              if (!Number.isNaN(level)) {
                const vol: VolumeState = { level, muted, available: true };
                this.unifiedVolReady = true;
                this.linuxLastVolume = vol;
                this.lastMuted = muted;
                const k = `${level}:${muted}`;
                if (
                  this.lastVolumeKey !== '' &&
                  k !== this.lastVolumeKey &&
                  Date.now() >= this.suppressVolumeEchoUntil
                ) {
                  this.lastVolumeKey = k;
                  this.onVolumeCb?.(vol);
                } else {
                  this.lastVolumeKey = k;
                }
              }
              continue;
            }
            if (line.startsWith('BRIGHT ')) {
              const lvl = Math.min(100, Math.max(0, Math.round(Number(line.slice(7).trim()))));
              if (!Number.isNaN(lvl)) {
                if (Date.now() < this.suppressBrightnessEchoUntil) {
                  this.lastBrightnessLevel = lvl;
                } else if (this.lastBrightnessLevel !== -1 && lvl !== this.lastBrightnessLevel) {
                  this.lastBrightnessLevel = lvl;
                  this.onBrightnessCb?.({ level: lvl, available: true });
                } else if (this.lastBrightnessLevel === -1) {
                  this.lastBrightnessLevel = lvl;
                }
              }
              continue;
            }
            if (line === 'POWER') {
              if (this.batteryDir && this.onBatteryCb) {
                const b = this.readLinuxBattery();
                this.evaluateBatteryState(b.pct, b.charging, this.onBatteryCb);
              }
              continue;
            }
            if (line.startsWith('EVT ')) {
              try {
                const parsed = JSON.parse(line.slice(4)) as MediaInfo;
                this.emitMediaWithNonBlockingArt(parsed);
              } catch {
                // ignore malformed event line
              }
              continue;
            }
            if (line.startsWith('NOTIF ')) {
              try {
                const data = JSON.parse(line.slice(6)) as {
                  appName: string;
                  title: string;
                  body: string;
                  timestamp: number;
                };
                this.onNotificationCb?.({
                  id: `${data.timestamp}-${Math.random().toString(36).slice(2, 7)}`,
                  appName: data.appName,
                  title: data.title,
                  body: data.body,
                  timestamp: data.timestamp || Date.now(),
                  read: false,
                });
              } catch {
                // ignore malformed notification
              }
              continue;
            }
            if (line.startsWith('LVL ')) {
              const parts = line.split(' ');
              const level = Number(parts[1]);
              const beat = Number(parts[2] ?? parts[1]);
              if (!Number.isNaN(level) && !Number.isNaN(beat)) {
                this.onAudioLevelCb?.({
                  level: Math.max(0, Math.min(1, level)),
                  beat: Math.max(0, Math.min(1, beat)),
                });
              }
              continue;
            }
            if (line.startsWith('RES ')) {
              const rest = line.slice(4);
              const sp = rest.indexOf(' ');
              if (sp <= 0) continue;
              const id = Number(rest.slice(0, sp));
              const payload = rest.slice(sp + 1);
              const entry = this.mprisPending.get(id);
              if (entry) {
                clearTimeout(entry.timer);
                this.mprisPending.delete(id);
                entry.resolve(payload);
              }
            }
          }
        });

        const reset = () => {
          const wasReady = this.unifiedLinuxReady;
          this.unifiedLinuxReady = false;
          this.unifiedBrightReady = false;
          this.unifiedBrightEvtReady = false;
          this.unifiedVolInit = false;
          this.unifiedVolReady = false;
          this.unifiedPowerReady = false;
          this.unifiedNotifReady = false;
          this.unifiedAudioActive = false;
          this.unifiedLinuxProc = null;
          if (wasReady) this.mprisEventsEnabled = false;
          for (const [, entry] of this.mprisPending) {
            clearTimeout(entry.timer);
            entry.resolve('');
          }
          this.mprisPending.clear();
          finish(false);
        };
        proc.on('exit', reset);
        proc.on('error', reset);
      } catch {
        this.unifiedLinuxProc = null;
        finish(false);
      }
    });
  }

  private startMprisDaemon() {
    if (process.platform !== 'linux') return;
    try {
      const script = path.join(this.helpersDir, 'linux-mpris.py');
      if (!fs.existsSync(script)) return;
      const proc = spawn('python3', [script, '--daemon'], { stdio: ['pipe', 'pipe', 'ignore'] });
      this.mprisProc = proc;
      let buf = '';
      proc.stdout?.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line === 'READY' || line === 'READY EVENTS') {
            this.mprisReady = true;
            this.mprisEventsEnabled = line === 'READY EVENTS';
            continue;
          }
          if (line.startsWith('EVT ')) {
            try {
              const parsed = JSON.parse(line.slice(4)) as MediaInfo;
              this.emitMediaWithNonBlockingArt(parsed);
            } catch {
              // ignore malformed event line
            }
            continue;
          }
          const sp = line.indexOf(' ');
          if (sp <= 0) continue;
          const id = Number(line.slice(0, sp));
          const payload = line.slice(sp + 1);
          const entry = this.mprisPending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.mprisPending.delete(id);
            entry.resolve(payload);
          }
        }
      });
      const reset = () => {
        this.mprisReady = false;
        this.mprisEventsEnabled = false;
        this.mprisProc = null;
        for (const [, entry] of this.mprisPending) {
          clearTimeout(entry.timer);
          entry.resolve('');
        }
        this.mprisPending.clear();
      };
      proc.on('exit', reset);
      proc.on('error', reset);
    } catch {
      this.mprisReady = false;
      this.mprisEventsEnabled = false;
      this.mprisProc = null;
    }
  }

  private startWinMediaDaemon() {
    if (process.platform !== 'win32' || this.stopped) return;
    let resolveWinReady: (ok: boolean) => void = () => {};
    let winReadySettled = false;
    const finishWinReady = (ok: boolean) => {
      if (winReadySettled) return;
      winReadySettled = true;
      clearTimeout(winReadyTimer);
      resolveWinReady(ok);
    };
    const winReadyTimer = setTimeout(() => finishWinReady(false), 1800);
    this.winReadyPromise = new Promise<boolean>((resolve) => {
      resolveWinReady = resolve;
    });

    try {
      const nativeExe = path.join(this.helpersDir, 'aura-win-media.exe');
      const psScript = path.join(this.helpersDir, 'win-media-daemon.ps1');
      let proc: ChildProcess;
      if (fs.existsSync(nativeExe)) {
        // Preferred: compiled C# WinRT event daemon (<5ms OS callbacks, 0 PowerShell!)
        proc = spawn(nativeExe, [], {
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
        });
      } else if (fs.existsSync(psScript)) {
        proc = spawn(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript],
          {
            stdio: ['pipe', 'pipe', 'ignore'],
            windowsHide: true,
          },
        );
      } else {
        finishWinReady(false);
        return;
      }
      this.winMediaProc = proc;
      let buf = '';
      proc.stdout?.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line === 'READY' || line === 'READY EVENTS') {
            this.winMediaReady = true;
            finishWinReady(true);
            continue;
          }
          if (line.startsWith('EVT ')) {
            try {
              const parsed = JSON.parse(line.slice(4)) as MediaInfo;
              this.emitMediaWithNonBlockingArt(parsed);
            } catch {
              // ignore malformed event line
            }
          } else if (line.startsWith('LVL ')) {
            const parts = line.split(' ');
            const level = Number(parts[1]);
            const beat = Number(parts[2] ?? parts[1]);
            if (!Number.isNaN(level) && !Number.isNaN(beat)) {
              this.onAudioLevelCb?.({
                level: Math.max(0, Math.min(1, level)),
                beat: Math.max(0, Math.min(1, beat)),
              });
            }
          } else if (line.startsWith('VOL ')) {
            const parts = line.split(' ');
            const level = Math.min(100, Math.max(0, Math.round(Number(parts[1]))));
            const muted = parts[2] === '1';
            if (!Number.isNaN(level)) {
              const vol: VolumeState = { level, muted, available: true };
              this.winNativeVolReady = true;
              this.winLastVolume = vol;
              this.lastMuted = muted;
              const k = `${level}:${muted}`;
              if (
                this.lastVolumeKey !== '' &&
                k !== this.lastVolumeKey &&
                Date.now() >= this.suppressVolumeEchoUntil
              ) {
                this.lastVolumeKey = k;
                this.onVolumeCb?.(vol);
              } else {
                this.lastVolumeKey = k;
              }
            }
          } else if (line.startsWith('BAT ')) {
            const parts = line.split(' ');
            const rawPct = Math.round(Number(parts[1]));
            const charging = parts[2] === '1';
            if (!Number.isNaN(rawPct)) {
              const pct = rawPct >= 0 && rawPct <= 100 ? rawPct : null;
              this.winNativeBatReady = true;
              this.winBatteryCache = { ts: Date.now(), pct, charging };
              if (this.onBatteryCb) {
                this.evaluateBatteryState(pct, charging, this.onBatteryCb);
              }
            }
          } else if (line === 'BRIGHT_READY') {
            this.winNativeBrightReady = true;
            this.winNativeBrightUnavail = false;
          } else if (line === 'BRIGHT_UNAVAIL') {
            this.winNativeBrightReady = false;
            this.winNativeBrightUnavail = true;
            this.winLastBrightness = { level: 75, available: false };
          } else if (line.startsWith('BRIGHT ')) {
            const lvl = Math.min(100, Math.max(0, Math.round(Number(line.slice(7).trim()))));
            if (!Number.isNaN(lvl)) {
              this.winNativeBrightReady = true;
              this.winNativeBrightUnavail = false;
              this.winLastBrightness = { level: lvl, available: true };
              if (Date.now() < this.suppressBrightnessEchoUntil) {
                this.lastBrightnessLevel = lvl;
              } else if (this.lastBrightnessLevel !== -1 && lvl !== this.lastBrightnessLevel) {
                this.lastBrightnessLevel = lvl;
                this.onBrightnessCb?.({ level: lvl, available: true });
              } else if (this.lastBrightnessLevel === -1) {
                this.lastBrightnessLevel = lvl;
              }
            }
          }
        }
      });
      const reset = () => {
        this.winMediaReady = false;
        this.winNativeVolReady = false;
        this.winNativeBatReady = false;
        this.winNativeBrightReady = false;
        this.winNativeBrightUnavail = false;
        this.winMediaProc = null;
        finishWinReady(false);
        if (!this.stopped && !this.winMediaRestartTimer) {
          this.winMediaRestartTimer = setTimeout(() => {
            this.winMediaRestartTimer = null;
            this.startWinMediaDaemon();
          }, 3000);
        }
      };
      proc.on('exit', reset);
      proc.on('error', reset);
    } catch {
      this.winMediaReady = false;
      this.winMediaProc = null;
    }
  }

  private sendMprisDaemon(cmd: string, arg = '', timeoutMs = 1800): Promise<string> {
    return new Promise((resolve) => {
      const activeProc =
        this.unifiedLinuxReady && this.unifiedLinuxProc
          ? this.unifiedLinuxProc
          : this.mprisReady && this.mprisProc
            ? this.mprisProc
            : null;
      if (!activeProc || !activeProc.stdin || activeProc.killed || activeProc.stdin.destroyed) {
        resolve('');
        return;
      }
      const id = ++this.mprisReqSeq;
      const timer = setTimeout(() => {
        this.mprisPending.delete(id);
        resolve('');
      }, timeoutMs);
      this.mprisPending.set(id, { resolve, timer });
      try {
        const msg = arg ? `${id} ${cmd} ${arg}\n` : `${id} ${cmd}\n`;
        activeProc.stdin.write(msg);
      } catch {
        clearTimeout(timer);
        this.mprisPending.delete(id);
        resolve('');
      }
    });
  }

  private startBrightnessHelper() {
    if (process.platform !== 'linux') return;
    try {
      const script = path.join(this.helpersDir, 'linux-brightness.py');
      if (!fs.existsSync(script)) return;
      const proc = spawn('python3', [script], { stdio: ['pipe', 'pipe', 'ignore'] });
      this.brightnessProc = proc;
      proc.stdout?.on('data', (chunk: Buffer) => {
        if (chunk.toString('utf8').includes('READY')) {
          this.brightnessReady = true;
        }
      });
      proc.on('exit', () => {
        this.brightnessReady = false;
        this.brightnessProc = null;
      });
      proc.on('error', () => {
        this.brightnessReady = false;
        this.brightnessProc = null;
      });
    } catch {
      this.brightnessReady = false;
      this.brightnessProc = null;
    }
  }

  private detectBatteryDir() {
    if (process.platform !== 'linux') return;
    try {
      const base = '/sys/class/power_supply';
      if (fs.existsSync(base)) {
        const entries = fs.readdirSync(base);
        const bat = entries.find((e) => e.startsWith('BAT'));
        if (bat) this.batteryDir = path.join(base, bat);
        const ac = entries.find((e) => {
          if (e.startsWith('AC') || e.startsWith('ADP')) return true;
          try {
            return fs.readFileSync(path.join(base, e, 'type'), 'utf8').trim() === 'Mains';
          } catch {
            return false;
          }
        });
        if (ac) this.acDir = path.join(base, ac);
      }
    } catch {
      this.batteryDir = null;
      this.acDir = null;
    }
  }

  private readLinuxBattery(): { pct: number | null; charging: boolean } {
    if (!this.batteryDir) return { pct: null, charging: false };
    try {
      const cap = Number(
        fs.readFileSync(path.join(this.batteryDir, 'capacity'), 'utf8').trim(),
      );
      if (Number.isNaN(cap)) return { pct: null, charging: false };
      const pct = Math.min(100, Math.max(0, Math.round(cap)));

      // ACAD/online flips in <1ms on hardware plug/unplug (far faster than BAT0/status!)
      if (this.acDir) {
        try {
          const onlineRaw = fs.readFileSync(path.join(this.acDir, 'online'), 'utf8').trim();
          if (onlineRaw === '0' || onlineRaw === '1') {
            return { pct, charging: onlineRaw === '1' };
          }
        } catch {
          // fallback to BAT0/status
        }
      }

      const status = fs
        .readFileSync(path.join(this.batteryDir, 'status'), 'utf8')
        .trim()
        .toLowerCase();
      return {
        pct,
        charging: status === 'charging' || status === 'full',
      };
    } catch {
      // ignore
    }
    return { pct: null, charging: false };
  }

  /** Instant external trigger (e.g. Electron powerMonitor on-ac / on-battery on Windows & Linux) */
  async notifyPowerSourceChanged(charging: boolean, onBattery: (ev: BatteryEvent) => void) {
    if (process.platform === 'linux' && this.batteryDir) {
      const b = this.readLinuxBattery();
      this.evaluateBatteryState(b.pct, charging, onBattery);
      return;
    }
    if (process.platform === 'win32') {
      let pct = this.winBatteryCache?.pct ?? null;
      if (pct === null) {
        try {
          const script = path.join(this.helpersDir, 'win-system.ps1');
          const raw = await this.runHelper(
            'powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'get-battery'],
            3000,
          );
          const parsed = JSON.parse(raw) as { pct: number | null; charging: boolean };
          pct = parsed.pct;
        } catch {
          pct = null;
        }
      }
      this.winBatteryCache = { ts: Date.now(), pct, charging };
      this.evaluateBatteryState(pct, charging, onBattery);
    }
  }

  private evaluateBatteryState(
    pct: number | null,
    charging: boolean,
    onBattery: (ev: BatteryEvent) => void,
  ) {
    if (pct === null) return;

    // Seed baseline on first read so startup never fires a false alert
    if (this.lastBatteryCharging === null) {
      this.lastBatteryCharging = charging;
      if (!charging && pct <= 20) this.lowAlert20Sent = true;
      if (!charging && pct <= 10) this.lowAlert10Sent = true;
      return;
    }

    if (charging !== this.lastBatteryCharging) {
      this.lastBatteryCharging = charging;
      if (charging) {
        this.lowAlert20Sent = false;
        this.lowAlert10Sent = false;
        onBattery({ kind: 'charging', pct, charging: true });
      } else {
        onBattery({ kind: 'unplugged', pct, charging: false });
      }
      return;
    }

    if (charging) {
      if (pct > 24) {
        this.lowAlert20Sent = false;
        this.lowAlert10Sent = false;
      }
      return;
    }

    // Discharging: alert cleanly at <= 10% and <= 20%
    if (pct <= 10 && !this.lowAlert10Sent) {
      this.lowAlert10Sent = true;
      this.lowAlert20Sent = true;
      onBattery({ kind: 'low', pct, charging: false });
    } else if (pct <= 20 && !this.lowAlert20Sent) {
      this.lowAlert20Sent = true;
      onBattery({ kind: 'low', pct, charging: false });
    }
  }

  private sampleCpuTotals(): { idle: number; total: number } {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    if (!this.lastCpuTotals) {
      this.lastCpuTotals = { idle, total };
    }
    return { idle, total };
  }

  private detectBacklightDir() {
    if (process.platform !== 'linux') return;
    try {
      const base = '/sys/class/backlight';
      if (fs.existsSync(base)) {
        const entries = fs.readdirSync(base);
        if (entries.length > 0) {
          this.backlightDir = path.join(base, entries[0]);
          const maxRaw = fs.readFileSync(path.join(this.backlightDir, 'max_brightness'), 'utf8').trim();
          const parsed = Number(maxRaw);
          if (parsed > 0 && !Number.isNaN(parsed)) {
            this.sysfsMaxBrightness = parsed;
          }
        }
      }
    } catch {
      this.backlightDir = null;
      this.sysfsMaxBrightness = 0;
    }
  }

  private async runHelper(cmd: string, args: string[], timeout = 4500): Promise<string> {
    const { stdout } = await execFileAsync(cmd, args, {
      timeout,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout.trim();
  }

  private async inlineRemoteImage(url: string): Promise<string> {
    if (!url || url.startsWith('data:')) return url;
    if (!url.startsWith('http://') && !url.startsWith('https://')) return '';
    const cached = this.imageCache.get(url);
    if (cached) return cached;

    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(t);
      if (!res.ok) return url;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > 2_500_000) return url;
      let dataUrl = '';
      if (buf.byteLength > 55_000) {
        try {
          const img = nativeImage.createFromBuffer(buf);
          if (!img.isEmpty()) {
            const sz = img.getSize();
            const resized = sz.width > 192 || sz.height > 192 ? img.resize({ width: 192 }) : img;
            const jpg = resized.toJPEG(84);
            if (jpg.byteLength > 0) {
              dataUrl = `data:image/jpeg;base64,${jpg.toString('base64')}`;
            }
          }
        } catch {
          // fallback to raw bytes if small enough
        }
      }
      if (!dataUrl) {
        if (buf.byteLength > 450_000) return url;
        const mime = res.headers.get('content-type') || 'image/jpeg';
        dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      }
      if (this.imageCache.size >= 12) {
        const firstKey = this.imageCache.keys().next().value;
        if (firstKey) this.imageCache.delete(firstKey);
      }
      this.imageCache.set(url, dataUrl);
      return dataUrl;
    } catch {
      return url;
    }
  }

  private getFallbackArtCacheKey(title: string, artist: string): string {
    const cleanTitle = (title || '')
      .replace(/\s*[\[(](?:official|video|audio|lyric|lyrics|hd|4k|remaster|feat\.|ft\.)[^)\]]*[\])]/gi, '')
      .trim();
    const cleanArtist = (artist || '').split(',')[0].split(' - ')[0].trim();
    if (!cleanTitle) return '';
    return `${cleanTitle}|${cleanArtist}`.toLowerCase();
  }

  private async fetchFallbackAlbumArt(title: string, artist: string): Promise<string> {
    const key = this.getFallbackArtCacheKey(title, artist);
    if (!key) return '';
    const [cleanTitle, cleanArtist] = key.split('|');

    if (this.fallbackArtCache.has(key)) {
      return this.fallbackArtCache.get(key) || '';
    }

    const remember = (val: string) => {
      if (this.fallbackArtCache.size >= 20) {
        const firstKey = this.fallbackArtCache.keys().next().value;
        if (firstKey) this.fallbackArtCache.delete(firstKey);
      }
      this.fallbackArtCache.set(key, val);
      return val;
    };

    try {
      const term = encodeURIComponent(cleanArtist ? `${cleanArtist} ${cleanTitle}` : cleanTitle);
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 2800);
      const res = await fetch(`https://itunes.apple.com/search?term=${term}&entity=song&limit=1`, {
        signal: controller.signal,
      });
      clearTimeout(t);
      if (!res.ok) return remember('');
      const json = (await res.json()) as { results?: Array<{ artworkUrl100?: string }> };
      const rawUrl = json?.results?.[0]?.artworkUrl100;
      if (!rawUrl) return remember('');
      const hiResUrl = rawUrl.replace(/\d+x\d+bb/, '160x160bb');
      const inlined = await this.inlineRemoteImage(hiResUrl);
      return remember(inlined || '');
    } catch {
      return remember('');
    }
  }

  async getMediaState(): Promise<MediaInfo> {
    try {
      if (process.platform === 'win32' && this.winMediaReady && this.lastLiveMedia) {
        return { ...this.lastLiveMedia };
      }
      let raw = '';
      if (process.platform === 'linux') {
        raw = await this.sendMprisDaemon('state');
        if (!raw) {
          const script = path.join(this.helpersDir, 'linux-mpris.py');
          raw = await this.runHelper('python3', [script, 'state'], 3000);
        }
      } else if (process.platform === 'win32') {
        const script = path.join(this.helpersDir, 'win-media.ps1');
        raw = await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'state'],
          5000,
        );
      }
      if (!raw) return { ...EMPTY_MEDIA, updatedAt: Date.now() };
      const parsed = JSON.parse(raw) as MediaInfo;
      if (parsed.artUrl && parsed.artUrl.startsWith('http')) {
        const cached = this.imageCache.get(parsed.artUrl);
        if (cached) parsed.artUrl = cached;
      } else if (!parsed.artUrl && parsed.active && parsed.title) {
        const cleanKey = this.getFallbackArtCacheKey(parsed.title, parsed.artist);
        if (cleanKey && this.fallbackArtCache.has(cleanKey)) {
          parsed.artUrl = this.fallbackArtCache.get(cleanKey) || '';
        }
      }
      this.lastLiveMedia = parsed;
      return parsed;
    } catch {
      return { ...EMPTY_MEDIA, updatedAt: Date.now() };
    }
  }

  async mediaControl(
    action: 'play-pause' | 'next' | 'previous' | 'seek',
    value?: number,
  ): Promise<void> {
    try {
      if (process.platform === 'linux') {
        const arg = action === 'seek' && typeof value === 'number' ? String(value) : '';
        const viaDaemon = await this.sendMprisDaemon(action, arg, 1800);
        if (!viaDaemon) {
          const script = path.join(this.helpersDir, 'linux-mpris.py');
          const args = [script, action];
          if (arg) args.push(arg);
          await this.runHelper('python3', args, 3000);
        }
      } else if (process.platform === 'win32') {
        if (
          this.winMediaReady &&
          this.winMediaProc?.stdin &&
          !this.winMediaProc.killed &&
          !this.winMediaProc.stdin.destroyed
        ) {
          const line =
            action === 'seek' && typeof value === 'number'
              ? `${action} ${value}\n`
              : `${action}\n`;
          this.winMediaProc.stdin.write(line);
          return;
        }
        const script = path.join(this.helpersDir, 'win-media.ps1');
        const args = [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          script,
          '-Action',
          action,
        ];
        if (action === 'seek' && typeof value === 'number') {
          args.push('-Value', String(value));
        }
        await this.runHelper('powershell.exe', args, 4000);
      }
    } catch {
      // Ignore transient player errors
    }
  }

  async getVolume(): Promise<VolumeState> {
    try {
      if (process.platform === 'linux') {
        if (this.unifiedVolReady && this.linuxLastVolume) {
          return { ...this.linuxLastVolume };
        }
        const out = await this.runHelper('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@'], 2000);
        // Example: "Volume: 0.80" or "Volume: 0.80 [MUTED]"
        const match = out.match(/Volume:\s*([0-9.]+)/i);
        const level = match ? Math.min(100, Math.max(0, Math.round(parseFloat(match[1]) * 100))) : 50;
        const muted = out.includes('MUTED');
        this.lastMuted = muted;
        this.linuxLastVolume = { level, muted, available: true };
        return { level, muted, available: true };
      }
      if (process.platform === 'win32') {
        if (this.winNativeVolReady && this.winLastVolume) {
          return { ...this.winLastVolume };
        }
        const script = path.join(this.helpersDir, 'win-system.ps1');
        const raw = await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'get-volume'],
          4000,
        );
        const res = JSON.parse(raw) as VolumeState;
        this.lastMuted = res.muted;
        this.winLastVolume = res;
        return res;
      }
    } catch {
      // Fallback below
    }
    return { level: 50, muted: false, available: false };
  }

  async setVolume(level: number): Promise<VolumeState> {
    const clamped = Math.min(100, Math.max(0, Math.round(level)));
    const nextMuted = clamped === 0 ? this.lastMuted : false;
    this.lastMuted = nextMuted;
    this.lastVolumeKey = `${clamped}:${nextMuted}`;
    this.suppressVolumeEchoUntil = Date.now() + 220;

    // Zero-latency direct pipe fast-path (<0.4ms on Linux libpulse & Windows Core Audio, 0 forks!)
    if (
      process.platform === 'linux' &&
      this.unifiedVolReady &&
      this.unifiedLinuxProc?.stdin &&
      !this.unifiedLinuxProc.killed &&
      !this.unifiedLinuxProc.stdin.destroyed
    ) {
      try {
        this.unifiedLinuxProc.stdin.write(`VOL_SET ${clamped}\n`);
        this.linuxLastVolume = { level: clamped, muted: nextMuted, available: true };
        return { level: clamped, muted: nextMuted, available: true };
      } catch {
        this.unifiedVolReady = false;
      }
    }
    if (
      process.platform === 'win32' &&
      this.winNativeVolReady &&
      this.winMediaProc?.stdin &&
      !this.winMediaProc.killed &&
      !this.winMediaProc.stdin.destroyed
    ) {
      try {
        this.winMediaProc.stdin.write(`vol ${clamped}\n`);
        this.winLastVolume = { level: clamped, muted: nextMuted, available: true };
        return { level: clamped, muted: nextMuted, available: true };
      } catch {
        this.winNativeVolReady = false;
      }
    }

    this.pendingVolume = clamped;
    void this.flushVolumeQueue();
    return { level: clamped, muted: nextMuted, available: true };
  }

  private async flushVolumeQueue(): Promise<void> {
    if (this.volumeInFlight) return;
    this.volumeInFlight = true;
    try {
      while (this.pendingVolume !== null) {
        const target = this.pendingVolume;
        this.pendingVolume = null;
        this.suppressVolumeEchoUntil = Date.now() + 220;
        try {
          if (process.platform === 'linux') {
            if (this.lastMuted && target > 0) {
              await this.runHelper('wpctl', ['set-mute', '@DEFAULT_AUDIO_SINK@', '0'], 2000);
              this.lastMuted = false;
            }
            await this.runHelper('wpctl', ['set-volume', '@DEFAULT_AUDIO_SINK@', `${target}%`], 2000);
            this.lastVolumeKey = `${target}:${this.lastMuted}`;
          } else if (process.platform === 'win32') {
            const script = path.join(this.helpersDir, 'win-system.ps1');
            await this.runHelper(
              'powershell.exe',
              [
                '-NoProfile',
                '-ExecutionPolicy',
                'Bypass',
                '-File',
                script,
                '-Action',
                'set-volume',
                '-Value',
                String(target),
              ],
              4000,
            );
            this.lastMuted = target === 0 ? this.lastMuted : false;
            this.lastVolumeKey = `${target}:${this.lastMuted}`;
          }
        } catch {
          // ignore transient audio errors
        }
      }
    } finally {
      this.volumeInFlight = false;
    }
  }

  async toggleMute(): Promise<VolumeState> {
    this.suppressVolumeEchoUntil = Date.now() + 220;
    try {
      if (process.platform === 'linux') {
        if (
          this.unifiedVolReady &&
          this.unifiedLinuxProc?.stdin &&
          !this.unifiedLinuxProc.killed &&
          !this.unifiedLinuxProc.stdin.destroyed
        ) {
          this.unifiedLinuxProc.stdin.write('VOL_MUTE\n');
          const nextMuted = !this.lastMuted;
          const level = this.linuxLastVolume?.level ?? 50;
          this.lastMuted = nextMuted;
          this.lastVolumeKey = `${level}:${nextMuted}`;
          this.linuxLastVolume = { level, muted: nextMuted, available: true };
          return { ...this.linuxLastVolume };
        }
        await this.runHelper('wpctl', ['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], 2000);
        const vol = await this.getVolume();
        this.lastVolumeKey = `${vol.level}:${vol.muted}`;
        return vol;
      }
      if (process.platform === 'win32') {
        if (
          this.winNativeVolReady &&
          this.winMediaProc?.stdin &&
          !this.winMediaProc.killed &&
          !this.winMediaProc.stdin.destroyed
        ) {
          this.winMediaProc.stdin.write('mute\n');
          const nextMuted = !this.lastMuted;
          const level = this.winLastVolume?.level ?? 50;
          this.lastMuted = nextMuted;
          this.lastVolumeKey = `${level}:${nextMuted}`;
          this.winLastVolume = { level, muted: nextMuted, available: true };
          return { ...this.winLastVolume };
        }
        const script = path.join(this.helpersDir, 'win-system.ps1');
        const raw = await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'toggle-mute'],
          4000,
        );
        const vol = JSON.parse(raw) as VolumeState;
        this.lastMuted = vol.muted;
        this.lastVolumeKey = `${vol.level}:${vol.muted}`;
        this.winLastVolume = vol;
        return vol;
      }
    } catch {
      // ignore
    }
    return { level: 50, muted: false, available: false };
  }

  async getBrightness(): Promise<BrightnessState> {
    try {
      if (process.platform === 'linux') {
        // Read sysfs directly first (0.05ms, 0 forks, 100% consistent linear scale with login1.SetBrightness!)
        if (this.backlightDir) {
          try {
            const cur = Number(fs.readFileSync(path.join(this.backlightDir, 'brightness'), 'utf8').trim());
            const max = Number(fs.readFileSync(path.join(this.backlightDir, 'max_brightness'), 'utf8').trim());
            if (max > 0 && !Number.isNaN(cur)) {
              return {
                level: Math.min(100, Math.max(0, Math.round((cur / max) * 100))),
                available: true,
              };
            }
          } catch {
            // fallback to PowerDevil D-Bus
          }
        }
        try {
          const [curStr, maxStr] = await Promise.all([
            this.runHelper(
              'qdbus-qt6',
              [
                'org.kde.Solid.PowerManagement',
                '/org/kde/Solid/PowerManagement/Actions/BrightnessControl',
                'org.kde.Solid.PowerManagement.Actions.BrightnessControl.brightness',
              ],
              1500,
            ),
            this.runHelper(
              'qdbus-qt6',
              [
                'org.kde.Solid.PowerManagement',
                '/org/kde/Solid/PowerManagement/Actions/BrightnessControl',
                'org.kde.Solid.PowerManagement.Actions.BrightnessControl.brightnessMax',
              ],
              1500,
            ),
          ]);
          const cur = Number(curStr);
          const max = Number(maxStr);
          if (max > 0 && !Number.isNaN(cur)) {
            return {
              level: Math.min(100, Math.max(0, Math.round((cur / max) * 100))),
              available: true,
            };
          }
        } catch {
          // ignore
        }
      } else if (process.platform === 'win32') {
        if (this.winNativeBrightReady && this.winLastBrightness) {
          return { ...this.winLastBrightness };
        }
        if (this.winNativeBrightUnavail) {
          return { level: 75, available: false };
        }
        const script = path.join(this.helpersDir, 'win-system.ps1');
        const raw = await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'get-brightness'],
          4000,
        );
        const parsed = JSON.parse(raw) as BrightnessState;
        this.winLastBrightness = parsed;
        return parsed;
      }
    } catch {
      // ignore
    }
    return { level: 75, available: false };
  }

  async setBrightness(level: number): Promise<BrightnessState> {
    const clamped = Math.min(100, Math.max(5, Math.round(level)));
    this.lastBrightnessLevel = clamped;
    this.suppressBrightnessEchoUntil = Date.now() + 240;

    // Fast path on Linux: unified daemon or standalone D-Bus helper (~0.22ms, 0% CPU, zero forks!)
    if (
      process.platform === 'linux' &&
      this.unifiedLinuxReady &&
      this.unifiedBrightReady &&
      this.unifiedLinuxProc?.stdin &&
      !this.unifiedLinuxProc.killed &&
      !this.unifiedLinuxProc.stdin.destroyed
    ) {
      try {
        this.unifiedLinuxProc.stdin.write(`BRIGHT ${clamped}\n`);
        return { level: clamped, available: true };
      } catch {
        this.unifiedBrightReady = false;
      }
    }
    // Fast path on Windows: native WmiSetBrightness inside aura-win-media.exe (<3ms, 0 PowerShell!)
    if (
      process.platform === 'win32' &&
      this.winNativeBrightReady &&
      this.winMediaProc?.stdin &&
      !this.winMediaProc.killed &&
      !this.winMediaProc.stdin.destroyed
    ) {
      try {
        this.winMediaProc.stdin.write(`bright ${clamped}\n`);
        this.winLastBrightness = { level: clamped, available: true };
        return { level: clamped, available: true };
      } catch {
        this.winNativeBrightReady = false;
      }
    }
    if (
      process.platform === 'linux' &&
      this.brightnessReady &&
      this.brightnessProc &&
      this.brightnessProc.stdin &&
      !this.brightnessProc.killed
    ) {
      try {
        this.brightnessProc.stdin.write(`${clamped}\n`);
        return { level: clamped, available: true };
      } catch {
        this.brightnessReady = false;
      }
    }

    // Fallback (non-KDE Linux or Windows): single-flight coalesced writer
    this.pendingBrightness = clamped;
    void this.flushBrightnessQueue();
    return { level: clamped, available: true };
  }

  private async flushBrightnessQueue(): Promise<void> {
    if (this.brightnessInFlight) return;
    this.brightnessInFlight = true;
    try {
      while (this.pendingBrightness !== null) {
        const targetPct = this.pendingBrightness;
        this.pendingBrightness = null;
        this.suppressBrightnessEchoUntil = Date.now() + 700;
        try {
          if (process.platform === 'linux') {
            if (!this.cachedMaxBrightness) {
              const maxStr = await this.runHelper(
                'qdbus-qt6',
                [
                  'org.kde.Solid.PowerManagement',
                  '/org/kde/Solid/PowerManagement/Actions/BrightnessControl',
                  'org.kde.Solid.PowerManagement.Actions.BrightnessControl.brightnessMax',
                ],
                1500,
              );
              const parsed = Number(maxStr);
              if (parsed > 0) this.cachedMaxBrightness = parsed;
            }
            if (this.cachedMaxBrightness && this.cachedMaxBrightness > 0) {
              const target = Math.round((targetPct / 100) * this.cachedMaxBrightness);
              await this.runHelper(
                'qdbus-qt6',
                [
                  'org.kde.Solid.PowerManagement',
                  '/org/kde/Solid/PowerManagement/Actions/BrightnessControl',
                  'org.kde.Solid.PowerManagement.Actions.BrightnessControl.setBrightnessSilent',
                  String(target),
                ],
                1500,
              );
            }
          } else if (process.platform === 'win32') {
            const script = path.join(this.helpersDir, 'win-system.ps1');
            await this.runHelper(
              'powershell.exe',
              [
                '-NoProfile',
                '-ExecutionPolicy',
                'Bypass',
                '-File',
                script,
                '-Action',
                'set-brightness',
                '-Value',
                String(targetPct),
              ],
              4000,
            );
          }
          this.lastBrightnessLevel = targetPct;
        } catch {
          // ignore
        }
      }
    } finally {
      this.brightnessInFlight = false;
    }
  }

  async getMicMute(): Promise<{ muted: boolean; available: boolean }> {
    try {
      if (process.platform === 'linux') {
        const out = await this.runHelper('wpctl', ['get-volume', '@DEFAULT_AUDIO_SOURCE@'], 1500);
        return { muted: out.includes('MUTED'), available: true };
      }
      if (process.platform === 'win32') {
        const script = path.join(this.helpersDir, 'win-system.ps1');
        const raw = await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'get-mic'],
          3500,
        );
        return JSON.parse(raw) as { muted: boolean; available: boolean };
      }
    } catch {
      // ignore
    }
    return { muted: false, available: false };
  }

  async toggleMicMute(): Promise<{ muted: boolean; available: boolean }> {
    try {
      if (process.platform === 'linux') {
        await this.runHelper('wpctl', ['set-mute', '@DEFAULT_AUDIO_SOURCE@', 'toggle'], 1500);
        return await this.getMicMute();
      }
      if (process.platform === 'win32') {
        const script = path.join(this.helpersDir, 'win-system.ps1');
        const raw = await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'toggle-mic'],
          3500,
        );
        return JSON.parse(raw) as { muted: boolean; available: boolean };
      }
    } catch {
      // ignore
    }
    return { muted: false, available: false };
  }

  private discoverLinuxCpuTempPath(): string | null {
    if (process.platform !== 'linux') return null;
    try {
      const hwmonRoot = '/sys/class/hwmon';
      if (fs.existsSync(hwmonRoot)) {
        const preferred = ['k10temp', 'coretemp', 'zenpower', 'cpu_thermal', 'soc_thermal', 'acpitz'];
        const found: Array<{ prio: number; file: string }> = [];
        for (const entry of fs.readdirSync(hwmonRoot)) {
          const dir = path.join(hwmonRoot, entry);
          const nameFile = path.join(dir, 'name');
          const tempFile = path.join(dir, 'temp1_input');
          if (!fs.existsSync(nameFile) || !fs.existsSync(tempFile)) continue;
          const name = fs.readFileSync(nameFile, 'utf8').trim().toLowerCase();
          const prio = preferred.findIndex((p) => name.includes(p));
          if (prio >= 0) found.push({ prio, file: tempFile });
        }
        found.sort((a, b) => a.prio - b.prio);
        if (found[0]) return found[0].file;
      }
    } catch {
      // fallback to thermal_zone
    }
    try {
      const tzRoot = '/sys/class/thermal';
      if (fs.existsSync(tzRoot)) {
        const preferred = ['x86_pkg_temp', 'k10temp', 'coretemp', 'tcpu', 'acpitz'];
        const found: Array<{ prio: number; file: string }> = [];
        for (const entry of fs.readdirSync(tzRoot)) {
          if (!entry.startsWith('thermal_zone')) continue;
          const dir = path.join(tzRoot, entry);
          const typeFile = path.join(dir, 'type');
          const tempFile = path.join(dir, 'temp');
          if (!fs.existsSync(typeFile) || !fs.existsSync(tempFile)) continue;
          const kind = fs.readFileSync(typeFile, 'utf8').trim().toLowerCase();
          const prio = preferred.findIndex((p) => kind.includes(p));
          if (prio >= 0) found.push({ prio, file: tempFile });
        }
        found.sort((a, b) => a.prio - b.prio);
        if (found[0]) return found[0].file;
      }
    } catch {
      // ignore
    }
    return null;
  }

  private readLinuxCpuTempC(): number | null {
    if (process.platform !== 'linux') return null;
    if (this.linuxCpuTempPath === undefined) {
      this.linuxCpuTempPath = this.discoverLinuxCpuTempPath();
    }
    if (!this.linuxCpuTempPath) return null;
    try {
      const raw = Number(fs.readFileSync(this.linuxCpuTempPath, 'utf8').trim());
      if (!Number.isFinite(raw)) return null;
      const c = raw > 200 ? Math.round(raw / 1000) : Math.round(raw);
      return c >= 10 && c <= 125 ? c : null;
    } catch {
      return null;
    }
  }

  async getSystemStats(): Promise<SystemStats> {
    // 1. Real CPU percentage via tick delta
    const nowCpu = this.sampleCpuTotals();
    let cpuPct = 0;
    if (this.lastCpuTotals) {
      const diffTotal = nowCpu.total - this.lastCpuTotals.total;
      const diffIdle = nowCpu.idle - this.lastCpuTotals.idle;
      if (diffTotal > 0) {
        cpuPct = Math.min(100, Math.max(0, Math.round(((diffTotal - diffIdle) / diffTotal) * 100)));
      }
    }
    this.lastCpuTotals = nowCpu;

    // 2. Real RAM usage (uses MemAvailable on Linux to exclude reclaimable page cache)
    const totalBytes = os.totalmem();
    let availBytes = os.freemem();
    if (process.platform === 'linux') {
      try {
        const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
        const availMatch = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB/m);
        if (availMatch) availBytes = Number(availMatch[1]) * 1024;
      } catch {
        // fallback to os.freemem
      }
    }
    const usedBytes = Math.max(0, totalBytes - availBytes);
    const ramPct = totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0;
    const ramTotalGb = Number((totalBytes / 1024 ** 3).toFixed(1));
    const ramUsedGb = Number((usedBytes / 1024 ** 3).toFixed(1));

    // 3. Battery status (instant sysfs read on Linux, 10s cached WMI on Windows)
    let batteryPct: number | null = null;
    let batteryCharging = false;
    if (process.platform === 'linux' && this.batteryDir) {
      const b = this.readLinuxBattery();
      batteryPct = b.pct;
      batteryCharging = b.charging;
    } else if (process.platform === 'win32') {
      const now = Date.now();
      if (this.winNativeBatReady && this.winBatteryCache) {
        batteryPct = this.winBatteryCache.pct;
        batteryCharging = this.winBatteryCache.charging;
      } else {
        if (!this.winBatteryCache || now - this.winBatteryCache.ts > 10_000) {
          try {
            const script = path.join(this.helpersDir, 'win-system.ps1');
            const raw = await this.runHelper(
              'powershell.exe',
              ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'get-battery'],
              3500,
            );
            const parsed = JSON.parse(raw) as { pct: number | null; charging: boolean };
            this.winBatteryCache = { ts: now, pct: parsed.pct, charging: !!parsed.charging };
          } catch {
            this.winBatteryCache = { ts: now, pct: null, charging: false };
          }
        }
        batteryPct = this.winBatteryCache.pct;
        batteryCharging = this.winBatteryCache.charging;
      }
    }

    // 4. Mic mute state
    const mic = await this.getMicMute();

    return {
      cpuPct,
      cpuTempC: this.readLinuxCpuTempC(),
      cpuCores: os.cpus().length || 1,
      uptimeSec: Math.max(0, Math.floor(os.uptime())),
      ramPct,
      ramUsedGb,
      ramTotalGb,
      batteryPct,
      batteryCharging,
      micMuted: mic.muted,
      micAvailable: mic.available,
    };
  }

  private async getLinuxPowerProfile(): Promise<PowerProfile | null> {
    try {
      const out = await this.runHelper(
        'qdbus-qt6',
        [
          '--system',
          'net.hadess.PowerProfiles',
          '/net/hadess/PowerProfiles',
          'org.freedesktop.DBus.Properties.Get',
          'net.hadess.PowerProfiles',
          'ActiveProfile',
        ],
        1500,
      );
      if (out === 'power-saver' || out === 'balanced' || out === 'performance') {
        return out;
      }
    } catch {
      try {
        const out = await this.runHelper('powerprofilesctl', ['get'], 1500);
        if (out === 'power-saver' || out === 'balanced' || out === 'performance') {
          return out;
        }
      } catch {
        // not available
      }
    }
    return null;
  }

  async getControlCenterState(keepAwake: boolean): Promise<ControlCenterState> {
    const empty: ControlCenterState = {
      wifiEnabled: false,
      wifiAvailable: false,
      wifiSsid: '',
      bluetoothEnabled: false,
      bluetoothAvailable: false,
      bluetoothDevice: '',
      powerProfile: null,
      keepAwake,
    };

    if (process.platform === 'linux') {
      const [wifiRadio, wifiConn, btShow, btConn, powerProfile] = await Promise.all([
        this.runHelper('nmcli', ['radio', 'wifi'], 1800).catch(() => ''),
        this.runHelper('nmcli', ['-t', '-f', 'NAME,TYPE', 'con', 'show', '--active'], 1800).catch(
          () => '',
        ),
        this.runHelper('bluetoothctl', ['show'], 1800).catch(() => ''),
        this.runHelper('bluetoothctl', ['devices', 'Connected'], 1800).catch(() => ''),
        this.getLinuxPowerProfile(),
      ]);

      const wifiAvailable = wifiRadio === 'enabled' || wifiRadio === 'disabled';
      const wifiEnabled = wifiRadio === 'enabled';
      let wifiSsid = '';
      if (wifiEnabled && wifiConn) {
        const line = wifiConn
          .split('\n')
          .find((l) => l.includes(':802-11-wireless') || l.includes(':wifi'));
        if (line) wifiSsid = line.split(':')[0] || '';
      }

      const btAvailable = btShow.includes('Powered:');
      const btEnabled = /Powered:\s*yes/i.test(btShow);
      let bluetoothDevice = '';
      if (btEnabled && btConn) {
        const first = btConn.split('\n').find((l) => l.startsWith('Device '));
        if (first) {
          // Format: "Device AA:BB:CC:DD:EE:FF Device Name"
          bluetoothDevice = first.replace(/^Device\s+[0-9A-Fa-f:]+\s+/, '').trim();
        }
      }

      return {
        wifiEnabled,
        wifiAvailable,
        wifiSsid,
        bluetoothEnabled: btEnabled,
        bluetoothAvailable: btAvailable,
        bluetoothDevice,
        powerProfile,
        keepAwake,
      };
    }

    if (process.platform === 'win32') {
      try {
        const script = path.join(this.helpersDir, 'win-system.ps1');
        const raw = await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'get-control'],
          5000,
        );
        const parsed = JSON.parse(raw) as Partial<ControlCenterState>;
        return {
          ...empty,
          ...parsed,
          keepAwake,
        };
      } catch {
        return empty;
      }
    }

    return empty;
  }

  async toggleWifi(keepAwake: boolean): Promise<ControlCenterState> {
    try {
      if (process.platform === 'linux') {
        const cur = await this.runHelper('nmcli', ['radio', 'wifi'], 1800).catch(() => 'disabled');
        const next = cur === 'enabled' ? 'off' : 'on';
        await this.runHelper('nmcli', ['radio', 'wifi', next], 3000);
      } else if (process.platform === 'win32') {
        const script = path.join(this.helpersDir, 'win-system.ps1');
        await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'toggle-wifi'],
          5000,
        );
      }
    } catch {
      // ignore
    }
    return await this.getControlCenterState(keepAwake);
  }

  async toggleBluetooth(keepAwake: boolean): Promise<ControlCenterState> {
    try {
      if (process.platform === 'linux') {
        const show = await this.runHelper('bluetoothctl', ['show'], 1800).catch(() => '');
        const isOn = /Powered:\s*yes/i.test(show);
        if (!isOn) {
          await this.runHelper('rfkill', ['unblock', 'bluetooth'], 1500).catch(() => '');
          await this.runHelper('bluetoothctl', ['power', 'on'], 2500);
        } else {
          await this.runHelper('bluetoothctl', ['power', 'off'], 2500);
        }
      } else if (process.platform === 'win32') {
        const script = path.join(this.helpersDir, 'win-system.ps1');
        await this.runHelper(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'toggle-bt'],
          5000,
        );
      }
    } catch {
      // ignore
    }
    return await this.getControlCenterState(keepAwake);
  }

  async cyclePowerProfile(keepAwake: boolean): Promise<ControlCenterState> {
    try {
      if (process.platform === 'linux') {
        const order: PowerProfile[] = ['power-saver', 'balanced', 'performance'];
        const cur = await this.getLinuxPowerProfile();
        const idx = cur ? order.indexOf(cur) : 0;
        const next = order[(idx + 1) % order.length];
        try {
          await this.runHelper(
            'gdbus',
            [
              'call',
              '--system',
              '--dest',
              'net.hadess.PowerProfiles',
              '--object-path',
              '/net/hadess/PowerProfiles',
              '--method',
              'org.freedesktop.DBus.Properties.Set',
              'net.hadess.PowerProfiles',
              'ActiveProfile',
              `<'${next}'>`,
            ],
            2000,
          );
        } catch {
          await this.runHelper('powerprofilesctl', ['set', next], 2000).catch(() => '');
        }
      }
    } catch {
      // ignore
    }
    return await this.getControlCenterState(keepAwake);
  }

  takeScreenshot() {
    try {
      if (process.platform === 'linux') {
        const child = spawn('spectacle', ['-r'], { detached: true, stdio: 'ignore' });
        child.on('error', () => {
          const fallback = spawn('gnome-screenshot', ['-a'], { detached: true, stdio: 'ignore' });
          fallback.on('error', () => {});
          fallback.unref();
        });
        child.unref();
      } else if (process.platform === 'win32') {
        const child = spawn('explorer.exe', ['ms-screenclip:'], {
          detached: true,
          stdio: 'ignore',
        });
        child.on('error', () => {});
        child.unref();
      }
    } catch {
      // ignore
    }
  }

  lockScreen() {
    try {
      if (process.platform === 'linux') {
        const child = spawn('loginctl', ['lock-session'], { detached: true, stdio: 'ignore' });
        child.on('error', () => {});
        child.unref();
      } else if (process.platform === 'win32') {
        const child = spawn('rundll32.exe', ['user32.dll,LockWorkStation'], {
          detached: true,
          stdio: 'ignore',
        });
        child.on('error', () => {});
        child.unref();
      }
    } catch {
      // ignore
    }
  }

  private syncLinuxAudioMeter(playing: boolean) {
    if (process.platform !== 'linux' || this.stopped) return;

    // Preferred: unified Linux daemon (0 extra Python processes!)
    if (
      this.unifiedLinuxReady &&
      this.unifiedLinuxProc?.stdin &&
      !this.unifiedLinuxProc.killed &&
      !this.unifiedLinuxProc.stdin.destroyed
    ) {
      if (playing) {
        if (this.linuxAudioStopTimer) {
          clearTimeout(this.linuxAudioStopTimer);
          this.linuxAudioStopTimer = null;
        }
        if (!this.unifiedAudioActive) {
          this.unifiedAudioActive = true;
          try {
            this.unifiedLinuxProc.stdin.write('AUDIO 1\n');
          } catch {
            this.unifiedAudioActive = false;
          }
        }
      } else if (this.unifiedAudioActive && !this.linuxAudioStopTimer) {
        this.linuxAudioStopTimer = setTimeout(() => {
          this.linuxAudioStopTimer = null;
          this.unifiedAudioActive = false;
          try {
            if (this.unifiedLinuxProc?.stdin && !this.unifiedLinuxProc.stdin.destroyed) {
              this.unifiedLinuxProc.stdin.write('AUDIO 0\n');
            }
          } catch {
            // ignore
          }
          this.onAudioLevelCb?.({ level: 0, beat: 0 });
        }, 1200);
      }
      return;
    }

    if (playing) {
      if (this.linuxAudioStopTimer) {
        clearTimeout(this.linuxAudioStopTimer);
        this.linuxAudioStopTimer = null;
      }
      if (this.linuxAudioProc && !this.linuxAudioProc.killed) return;
      try {
        const script = path.join(this.helpersDir, 'linux-audio-level.py');
        if (!fs.existsSync(script)) return;
        const proc = spawn('python3', [script], { stdio: ['ignore', 'pipe', 'ignore'] });
        this.linuxAudioProc = proc;
        let buf = '';
        proc.stdout?.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('LVL ')) continue;
            const parts = line.split(' ');
            const level = Number(parts[1]);
            const beat = Number(parts[2] ?? parts[1]);
            if (!Number.isNaN(level) && !Number.isNaN(beat)) {
              this.onAudioLevelCb?.({
                level: Math.max(0, Math.min(1, level)),
                beat: Math.max(0, Math.min(1, beat)),
              });
            }
          }
        });
        const cleanup = () => {
          if (this.linuxAudioProc === proc) this.linuxAudioProc = null;
        };
        proc.on('exit', cleanup);
        proc.on('error', cleanup);
      } catch {
        this.linuxAudioProc = null;
      }
    } else {
      if (!this.linuxAudioProc) return;
      if (!this.linuxAudioStopTimer) {
        this.linuxAudioStopTimer = setTimeout(() => {
          this.linuxAudioStopTimer = null;
          if (this.linuxAudioProc) {
            try {
              this.linuxAudioProc.kill();
            } catch {
              // ignore
            }
            this.linuxAudioProc = null;
          }
          this.onAudioLevelCb?.({ level: 0, beat: 0 });
        }, 1200);
      }
    }
  }

  async startWatchers(callbacks: BridgeCallbacks) {
    this.onMediaCb = callbacks.onMedia;
    this.onAudioLevelCb = callbacks.onAudioLevel ?? null;
    this.onVolumeCb = callbacks.onVolume;
    this.onBrightnessCb = callbacks.onBrightness;
    this.onNotificationCb = callbacks.onNotification;
    this.onBatteryCb = callbacks.onBattery;

    if (process.platform === 'linux') {
      await this.unifiedReadyPromise;
    } else if (process.platform === 'win32') {
      await this.winReadyPromise;
    }
    if (this.lastLiveMedia) {
      this.emitMediaWithNonBlockingArt(this.lastLiveMedia);
    }

    // Seed initial baseline so we don't fire fake HUD popups on startup
    const initVol = await this.getVolume();
    this.lastVolumeKey = `${initVol.level}:${initVol.muted}`;
    const initBright = await this.getBrightness();
    this.lastBrightnessLevel = initBright.level;

    // Gentle heartbeat / fallback poller:
    // - Windows with persistent daemon: 0 polls (daemon pushes EVT directly!)
    // - Linux with D-Bus events: only resyncs playback position every 3.6s while Playing (0 idle work!)
    // - Fallback (if daemon unavailable): polls every 1.8s
    let heartbeatTick = 0;
    const mediaInterval = setInterval(async () => {
      heartbeatTick++;
      if (process.platform === 'win32' && this.winMediaReady) return;
      if (process.platform === 'linux' && this.mprisEventsEnabled) {
        if (this.lastLiveMedia?.status !== 'Playing' || heartbeatTick % 2 !== 0) return;
      }
      if (this.mediaPollBusy) return;
      this.mediaPollBusy = true;
      try {
        const m = await this.getMediaState();
        this.emitMediaWithNonBlockingArt(m);
      } finally {
        this.mediaPollBusy = false;
      }
    }, 1800);
    this.timers.push(mediaInterval);

    if (process.platform === 'linux') {
      // 1. Audio volume fallback (SKIPPED when unified daemon libpulse handles real-time <1ms events!)
      if (!this.unifiedVolInit) {
        try {
          const pactl = spawn('pactl', ['subscribe'], { stdio: ['ignore', 'pipe', 'ignore'] });
          let volBusy = false;
          let volPending = false;
          let volThrottleTimer: NodeJS.Timeout | null = null;
          const pullVolumeNow = async () => {
            if (Date.now() < this.suppressVolumeEchoUntil) return;
            if (volBusy) {
              volPending = true;
              return;
            }
            volBusy = true;
            try {
              const vol = await this.getVolume();
              const k = `${vol.level}:${vol.muted}`;
              if (k !== this.lastVolumeKey) {
                this.lastVolumeKey = k;
                callbacks.onVolume(vol);
              }
            } finally {
              volBusy = false;
              if (volPending) {
                volPending = false;
                if (!volThrottleTimer) {
                  volThrottleTimer = setTimeout(() => {
                    volThrottleTimer = null;
                    void pullVolumeNow();
                  }, 25);
                }
              }
            }
          };
          pactl.stdout?.on('data', (chunk: Buffer) => {
            const text = chunk.toString('utf8');
            if (text.includes("Event 'change' on sink")) {
              if (Date.now() < this.suppressVolumeEchoUntil) return;
              // Leading-edge immediate pull (0ms delay on first press, 25ms throttle while holding!)
              void pullVolumeNow();
            }
          });
          pactl.on('error', () => {});
          this.watchers.push(pactl);
        } catch {
          // ignore
        }
      }

      // 2. Backlight sysfs fallback (SKIPPED on KDE/GNOME where unified daemon gets <1ms D-Bus signals!)
      if (!this.unifiedBrightEvtReady && this.backlightDir && this.sysfsMaxBrightness > 0) {
        const brightPath = path.join(this.backlightDir, 'brightness');
        const brightInterval = setInterval(() => {
          try {
            const cur = Number(fs.readFileSync(brightPath, 'utf8').trim());
            if (!Number.isNaN(cur)) {
              const lvl = Math.min(100, Math.max(0, Math.round((cur / this.sysfsMaxBrightness) * 100)));
              if (Date.now() < this.suppressBrightnessEchoUntil) {
                this.lastBrightnessLevel = lvl;
                return;
              }
              if (this.lastBrightnessLevel !== -1 && Math.abs(lvl - this.lastBrightnessLevel) >= 1) {
                this.lastBrightnessLevel = lvl;
                callbacks.onBrightness({ level: lvl, available: true });
              }
            }
          } catch {
            // ignore
          }
        }, 90);
        this.timers.push(brightInterval);
      }

      // 3. Real-time kernel uevent battery & charger watcher (<5ms latency, 0% CPU idle!)
      if (this.batteryDir) {
        const initBat = this.readLinuxBattery();
        this.evaluateBatteryState(initBat.pct, initBat.charging, callbacks.onBattery);

        // Only spawn separate udevadm if unified daemon netlink monitor is unavailable
        if (!this.unifiedPowerReady) {
          try {
            const udev = spawn(
              'udevadm',
              ['monitor', '--kernel', '--subsystem-match=power_supply'],
              { stdio: ['ignore', 'pipe', 'ignore'] },
            );
            udev.stdout?.on('data', (chunk: Buffer) => {
              if (chunk.toString('utf8').includes('power_supply')) {
                const b = this.readLinuxBattery();
                this.evaluateBatteryState(b.pct, b.charging, callbacks.onBattery);
              }
            });
            udev.on('error', () => {});
            this.watchers.push(udev);
          } catch {
            // fallback timer below handles it
          }
        }

        // Low-frequency safety fallback (12s) for gradual percentage drops (20% / 10%)
        const batInterval = setInterval(() => {
          const b = this.readLinuxBattery();
          this.evaluateBatteryState(b.pct, b.charging, callbacks.onBattery);
        }, 12_000);
        this.timers.push(batInterval);
      }

      // 4. Desktop notifications monitor fallback (skipped when unified daemon handles BecomeMonitor!)
      if (!this.unifiedNotifReady) {
        try {
          const script = path.join(this.helpersDir, 'linux-notify-watch.py');
          const notifProc = spawn('python3', [script], { stdio: ['ignore', 'pipe', 'ignore'] });
          let buffer = '';
          notifProc.stdout?.on('data', (chunk: Buffer) => {
            buffer += chunk.toString('utf8');
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              if (!line.trim()) continue;
              try {
                const data = JSON.parse(line) as {
                  appName: string;
                  title: string;
                  body: string;
                  timestamp: number;
                };
                callbacks.onNotification({
                  id: `${data.timestamp}-${Math.random().toString(36).slice(2, 7)}`,
                  appName: data.appName,
                  title: data.title,
                  body: data.body,
                  timestamp: data.timestamp || Date.now(),
                  read: false,
                });
              } catch {
                // ignore malformed lines
              }
            }
          });
          notifProc.on('error', () => {});
          this.watchers.push(notifProc);
        } catch {
          // ignore
        }
      }
    } else if (process.platform === 'win32') {
      // Native aura-win-media.exe pushes VOL, BRIGHT & BAT in <5ms with 0 PowerShell spawns!
      // Only fall back to PowerShell if native daemon isn't handling that channel.
      const winHasBacklight = initBright.available;
      let winPollBusy = false;
      const winPoll = setInterval(async () => {
        if (winPollBusy) return;
        const needVol = !this.winNativeVolReady && Date.now() >= this.suppressVolumeEchoUntil;
        const needBright =
          winHasBacklight &&
          !this.winNativeBrightReady &&
          !this.winNativeBrightUnavail &&
          Date.now() >= this.suppressBrightnessEchoUntil;
        if (!needVol && !needBright) return;
        winPollBusy = true;
        try {
          if (needVol) {
            const vol = await this.getVolume();
            const k = `${vol.level}:${vol.muted}`;
            if (vol.available && k !== this.lastVolumeKey) {
              this.lastVolumeKey = k;
              callbacks.onVolume(vol);
            }
          }
          if (needBright) {
            const br = await this.getBrightness();
            if (br.available && this.lastBrightnessLevel !== -1 && br.level !== this.lastBrightnessLevel) {
              this.lastBrightnessLevel = br.level;
              callbacks.onBrightness(br);
            }
          }
        } finally {
          winPollBusy = false;
        }
      }, 2400);
      this.timers.push(winPoll);

      // Gentle Windows battery fallback ONLY if native GetSystemPowerStatus isn't active
      const winBatPoll = setInterval(async () => {
        if (this.winNativeBatReady) return;
        try {
          const script = path.join(this.helpersDir, 'win-system.ps1');
          const raw = await this.runHelper(
            'powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', 'get-battery'],
            3500,
          );
          const parsed = JSON.parse(raw) as { pct: number | null; charging: boolean };
          this.winBatteryCache = { ts: Date.now(), pct: parsed.pct, charging: !!parsed.charging };
          this.evaluateBatteryState(parsed.pct, !!parsed.charging, callbacks.onBattery);
        } catch {
          // ignore
        }
      }, 5000);
      this.timers.push(winBatPoll);
    }
  }

  stop() {
    this.stopped = true;
    this.onMediaCb = null;
    this.onAudioLevelCb = null;
    this.onVolumeCb = null;
    this.onBrightnessCb = null;
    this.onNotificationCb = null;
    this.onBatteryCb = null;
    this.imageCache.clear();
    this.fallbackArtCache.clear();
    if (this.winMediaRestartTimer) {
      clearTimeout(this.winMediaRestartTimer);
      this.winMediaRestartTimer = null;
    }
    if (this.linuxAudioStopTimer) {
      clearTimeout(this.linuxAudioStopTimer);
      this.linuxAudioStopTimer = null;
    }
    if (this.linuxAudioProc) {
      try {
        this.linuxAudioProc.kill();
      } catch {
        // ignore
      }
      this.linuxAudioProc = null;
    }
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    if (this.unifiedLinuxProc) {
      try {
        this.unifiedLinuxProc.stdin?.write('quit\n');
      } catch {
        // ignore
      }
      try {
        this.unifiedLinuxProc.kill();
      } catch {
        // ignore
      }
      this.unifiedLinuxProc = null;
      this.unifiedLinuxReady = false;
      this.unifiedBrightReady = false;
      this.unifiedPowerReady = false;
      this.unifiedNotifReady = false;
      this.unifiedAudioActive = false;
    }
    if (this.winMediaProc) {
      try {
        this.winMediaProc.stdin?.write('quit\n');
      } catch {
        // ignore
      }
      try {
        this.winMediaProc.kill();
      } catch {
        // ignore
      }
      this.winMediaProc = null;
      this.winMediaReady = false;
    }
    if (this.mprisProc) {
      try {
        this.mprisProc.kill();
      } catch {
        // ignore
      }
      this.mprisProc = null;
      this.mprisReady = false;
      this.mprisEventsEnabled = false;
    }
    if (this.brightnessProc) {
      try {
        this.brightnessProc.kill();
      } catch {
        // ignore
      }
      this.brightnessProc = null;
      this.brightnessReady = false;
    }
    for (const p of this.watchers) {
      try {
        p.kill();
      } catch {
        // ignore
      }
    }
    this.watchers = [];
  }
}
