import type { LyricsResult, MediaInfo } from '../shared/types';

// Crisp procedural SVG album art so Demo Mode works 100% offline with vibrant dynamic glow
const demoArtSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="45%" stop-color="#4f46e5"/>
      <stop offset="100%" stop-color="#ec4899"/>
    </linearGradient>
    <radialGradient id="orb" cx="65%" cy="35%" r="55%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.95"/>
      <stop offset="60%" stop-color="#a855f7" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="240" height="240" fill="url(#bg)"/>
  <circle cx="156" cy="84" r="95" fill="url(#orb)"/>
  <circle cx="120" cy="120" r="64" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
  <circle cx="120" cy="120" r="42" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="1.5"/>
  <circle cx="120" cy="120" r="14" fill="rgba(255,255,255,0.9)"/>
</svg>`;

export const DEMO_ART_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(demoArtSvg)}`;

export const DEMO_TRACKS: Array<{ media: MediaInfo; lyrics: LyricsResult }> = [
  {
    media: {
      active: true,
      player: 'Aura Demo',
      title: 'Midnight Horizon',
      artist: 'Aura Synth Collective',
      album: 'Neon Drift',
      artUrl: DEMO_ART_URL,
      status: 'Playing',
      positionSec: 12,
      durationSec: 196,
      canGoNext: true,
      canGoPrevious: true,
      updatedAt: Date.now(),
    },
    lyrics: {
      trackKey: 'midnight horizon::aura synth collective',
      synced: true,
      plain: '',
      source: 'demo',
      lines: [
        { timeSec: 0, text: 'Luces en la ciudad sobre el horizonte' },
        { timeSec: 6, text: 'El pulso de la noche empieza a respirar' },
        { timeSec: 12, text: 'Aura Island sincroniza cada nota en tiempo real' },
        { timeSec: 18, text: 'Brillo dinámico adaptado a tu portada' },
        { timeSec: 24, text: 'Abre Spotify, YouTube Music o VLC para escuchar tu música real' },
        { timeSec: 32, text: 'Las letras se obtienen automáticamente desde LRCLIB' },
        { timeSec: 40, text: 'Flotando sobre tu escritorio sin estorbar' },
        { timeSec: 48, text: 'Presiona Ctrl + Alt + Espacio para expandir o contraer' },
        { timeSec: 56, text: 'Controla volumen y brillo con tus teclas o desde la isla' },
        { timeSec: 65, text: 'Enfoque Pomodoro, clima y notas rápidas en un solo lugar' },
      ],
    },
  },
];

export function describeWeatherCode(code: number): { label: string; kind: 'sun' | 'partly' | 'cloud' | 'rain' | 'snow' | 'storm' | 'fog' } {
  if (code === 0) return { label: 'Despejado', kind: 'sun' };
  if (code <= 2) return { label: 'Parcialmente nublado', kind: 'partly' };
  if (code === 3) return { label: 'Nublado', kind: 'cloud' };
  if (code === 45 || code === 48) return { label: 'Niebla', kind: 'fog' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { label: 'Lluvia', kind: 'rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { label: 'Nieve', kind: 'snow' };
  if (code >= 95) return { label: 'Tormenta', kind: 'storm' };
  return { label: 'Variable', kind: 'partly' };
}

let sharedAudioCtx: AudioContext | null = null;
let audioCloseTimer: number | null = null;

function getSharedAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    // Auto-close AudioContext 2.8s after sound ends so Chromium releases the ~67MB AudioService!
    if (audioCloseTimer !== null) window.clearTimeout(audioCloseTimer);
    audioCloseTimer = window.setTimeout(() => {
      audioCloseTimer = null;
      if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
        const ctxToClose = sharedAudioCtx;
        sharedAudioCtx = null;
        void ctxToClose.close().catch(() => {});
      }
    }, 2800);
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/** Campanita cristalina (E6 -> B6 warm bell chime with crystalline harmonic shimmer) */
export function playNotificationChime() {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [
      { f: 1318.5, t: 0, dur: 0.42, g: 0.13 },
      { f: 2637.0, t: 0, dur: 0.22, g: 0.035 },
      { f: 1975.5, t: 0.095, dur: 0.52, g: 0.12 },
      { f: 3951.0, t: 0.095, dur: 0.24, g: 0.025 },
    ];
    notes.forEach(({ f, t, dur, g }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + t);
      gain.gain.setValueAtTime(0.0001, now + t);
      gain.gain.linearRampToValueAtTime(g, now + t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t);
      osc.stop(now + t + dur + 0.02);
    });
  } catch {
    // ignore Web Audio failures
  }
}

function synthTone(
  ctx: AudioContext,
  freq: number,
  start: number,
  dur: number,
  gainPeak: number,
  type: OscillatorType = 'sine',
  endFreq: number | null = null,
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, start + Math.min(dur * 0.7, 0.14));
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainPeak, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

/**
 * Battery sound pack chosen by user:
 * - charging:  A · Energía iOS (G5 -> D6 crystalline MagSafe-style chime)
 * - unplugged: B · Pulso descendente (soft downward pitch sweep)
 * - low:       B · Campanita grave (E5 -> C5 warm descending bell)
 */
export function playBatterySound(kind: 'charging' | 'unplugged' | 'low') {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    const t = ctx.currentTime;

    if (kind === 'charging') {
      synthTone(ctx, 783.99, t, 0.36, 0.12);
      synthTone(ctx, 1567.98, t, 0.22, 0.03);
      synthTone(ctx, 1174.66, t + 0.09, 0.56, 0.14);
      synthTone(ctx, 2349.32, t + 0.09, 0.28, 0.035);
    } else if (kind === 'unplugged') {
      synthTone(ctx, 760, t, 0.22, 0.11, 'sine', 410);
      synthTone(ctx, 380, t + 0.08, 0.24, 0.06, 'triangle', 310);
    } else {
      synthTone(ctx, 659.25, t, 0.4, 0.12);
      synthTone(ctx, 1318.5, t, 0.18, 0.025);
      synthTone(ctx, 523.25, t + 0.14, 0.56, 0.12);
      synthTone(ctx, 1046.5, t + 0.14, 0.22, 0.02);
    }
  } catch {
    // ignore Web Audio failures
  }
}

export function playFocusChime() {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    const notes = [523.25, 659.25, 783.99]; // C5 -> E5 -> G5 soft harmonic triad
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.11, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.75);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.8);
    });
  } catch {
    // ignore Web Audio failures
  }
}
