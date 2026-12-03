import React, { useEffect, useRef, useState } from 'react';
import {
  Disc3,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LyricsResult, MediaInfo, VolumeState } from '../shared/types';
import { formatDuration } from '../utils/themes';
import { NotificationRingBadge, TinyWaveform } from './NotchAtoms';

/** Clean minimal Spotify wave emblem */
const SpotifyIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.59 14.42a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.15a.75.75 0 0 1-.33-1.46c4.57-1.05 8.5-.6 11.66 1.33a.75.75 0 0 1 .25 1.03Zm1.22-2.73a.94.94 0 0 1-1.29.31c-3.23-1.99-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.37-1.33 9.79-.68 13.5 1.6a.94.94 0 0 1 .31 1.29Zm.11-2.84C14.05 8.55 7.66 8.34 3.96 9.46a1.12 1.12 0 1 1-.65-2.15c4.25-1.29 11.31-1.04 15.77 1.61a1.12 1.12 0 1 1-1.16 1.93Z" />
  </svg>
);

/** Clean YouTube Music circular play emblem */
const YouTubeMusicIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9.5" />
    <polygon points="10,8.3 16.4,12 10,15.7" fill="currentColor" stroke="none" />
  </svg>
);

/** Clean speech-bubble quote icon for synchronized lyrics */
const LyricsBubbleIcon: React.FC<{ active: boolean }> = ({ active }) =>
  active ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 4h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7.8L6.8 21.3A.8.8 0 0 1 5.5 20.6V18H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"
        fill="#ffffff"
      />
      <path
        d="M8.4 9.2h2.2v2.4c0 1.3-.6 2.1-1.8 2.5l-.4-.9c.6-.2.9-.7.9-1.4H8.4V9.2Zm5 0h2.2v2.4c0 1.3-.6 2.1-1.8 2.5l-.4-.9c.6-.2.9-.7.9-1.4h-.9V9.2Z"
        fill="#0a0a0c"
      />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 4.5h14a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5h-7.6L6.6 20.8a.4.4 0 0 1-.6-.35V17.5H5A2.5 2.5 0 0 1 2.5 15V7A2.5 2.5 0 0 1 5 4.5Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 9.3h2v2.2c0 1.2-.5 1.9-1.6 2.3l-.4-.8c.5-.2.8-.6.8-1.3h-.8V9.3Zm4.9 0h2v2.2c0 1.2-.5 1.9-1.6 2.3l-.4-.8c.5-.2.8-.6.8-1.3h-.8V9.3Z"
        fill="currentColor"
      />
    </svg>
  );

/** Sculpted Vinyl Sleeve + Peeking Obsidian Vinyl Disc (Vinilo A) */
const VinylArtwork: React.FC<{
  artUrl: string;
  playing: boolean;
  size?: 'compact' | 'stage' | 'default';
}> = ({ artUrl, playing, size = 'default' }) => {
  const wrapW = size === 'compact' ? 74 : size === 'stage' ? 90 : 94;
  const wrapH = size === 'compact' ? 58 : size === 'stage' ? 68 : 78;
  const coverSz = size === 'compact' ? 54 : size === 'stage' ? 68 : 74;
  const discSz = size === 'compact' ? 50 : size === 'stage' ? 62 : 68;
  const labelSz = size === 'compact' ? 17 : size === 'stage' ? 20 : 22;

  return (
    <div
      className="relative shrink-0 flex items-center select-none"
      style={{ width: `${wrapW}px`, height: `${wrapH}px` }}
    >
      {/* Peeking obsidian grooved vinyl disc behind the album sleeve */}
      <div
        className={`vinyl-spin ${playing ? '' : 'vinyl-paused'} absolute right-0 rounded-full flex items-center justify-center`}
        style={{
          width: `${discSz}px`,
          height: `${discSz}px`,
          background:
            'repeating-radial-gradient(circle at center, #0c0c0f 0px, #0c0c0f 2.4px, #1f1f27 3.1px, #08080a 4.8px)',
          border: '1px solid rgba(255,255,255,0.14)',
          boxShadow: 'inset 0 0 10px rgba(255,255,255,0.06)',
        }}
      >
        {/* Subtle specular glint so vinyl spin is effortlessly legible */}
        <div
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            background:
              'conic-gradient(from 0deg, transparent 0deg, rgba(255,255,255,0.14) 28deg, transparent 62deg, transparent 180deg, rgba(255,255,255,0.09) 212deg, transparent 250deg)',
          }}
        />
        <div
          className="rounded-full flex items-center justify-center"
          style={{
            width: `${labelSz}px`,
            height: `${labelSz}px`,
            background: 'linear-gradient(145deg, #27272e, #101014)',
            border: '1px solid rgba(255,255,255,0.2)',
          }}
        >
          <div className="w-[5px] h-[5px] rounded-full bg-black border border-white/30" />
        </div>
      </div>

      {/* Crisp album art sleeve in foreground */}
      <div
        className="relative z-10 rounded-[14px] overflow-hidden bg-[#141417] border border-white/[0.14]"
        style={{ width: `${coverSz}px`, height: `${coverSz}px` }}
      >
        {artUrl ? (
          <img src={artUrl} alt="" className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-white/35">
            <Disc3 className={size === 'compact' ? 'w-5 h-5' : 'w-6 h-6'} />
          </div>
        )}
      </div>
    </div>
  );
};

/** M2 · Onda Reactiva — Interactive live liquid audio ribbons reacting to cursor & hovered player */
const ReactiveWaveEmptyState: React.FC<{
  expanded: boolean;
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  onOpenMusicApp: (app: 'spotify' | 'youtube-music') => void;
}> = ({ expanded, unreadCount, dateLabel, timeLabel, showDateAndTime, onOpenMusicApp }) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverBrandRef = useRef<'neutral' | 'spotify' | 'yt'>('neutral');
  const mouseXRef = useRef(0.5);

  useEffect(() => {
    if (!expanded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let t = 0;
    let curR = 185;
    let curG = 202;
    let curB = 255;

    const lines = [
      { amp: 13.5, freq: 0.018, speed: 1.0, alpha: 0.52, width: 1.45 },
      { amp: 9.5, freq: 0.025, speed: -1.35, alpha: 0.3, width: 1.05 },
      { amp: 6.5, freq: 0.033, speed: 1.75, alpha: 0.2, width: 0.85 },
    ];

    const draw = () => {
      const brand = hoverBrandRef.current;
      t += brand === 'neutral' ? 0.032 : 0.056;

      const [tr, tg, tb] =
        brand === 'spotify'
          ? [29, 185, 84]
          : brand === 'yt'
            ? [251, 113, 133]
            : [180, 198, 255];

      curR += (tr - curR) * 0.08;
      curG += (tg - curG) * 0.08;
      curB += (tb - curB) * 0.08;

      const w = canvas.width;
      const h = canvas.height;
      const mx = mouseXRef.current;
      ctx.clearRect(0, 0, w, h);

      // Soft bottom ambient aura reactive to pointer X & active brand
      const grad = ctx.createRadialGradient(mx * w, h * 0.94, 8, mx * w, h * 0.94, 190);
      grad.addColorStop(
        0,
        `rgba(${curR | 0}, ${curG | 0}, ${curB | 0}, ${brand === 'neutral' ? 0.13 : 0.28})`,
      );
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // 3 silky intertwined audio ribbons rippling toward cursor proximity
      for (const l of lines) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 4) {
          const nx = x / w;
          const edgeFade = Math.sin(nx * Math.PI);
          const dist = Math.abs(nx - mx);
          const boost = 1 + Math.exp(-dist * dist * 16) * (brand === 'neutral' ? 0.85 : 1.35);
          const y = h * 0.58 + Math.sin(x * l.freq + t * l.speed) * l.amp * edgeFade * boost;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(${curR | 0}, ${curG | 0}, ${curB | 0}, ${l.alpha})`;
        ctx.lineWidth = l.width;
        ctx.stroke();
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [expanded]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    mouseXRef.current = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  };

  return (
    <div
      ref={wrapRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => {
        mouseXRef.current = 0.5;
        hoverBrandRef.current = 'neutral';
      }}
      className="nusa-fade relative flex flex-col justify-between h-full overflow-hidden rounded-[20px]"
    >
      <canvas
        ref={canvasRef}
        width={400}
        height={150}
        className="pointer-events-none absolute inset-0 w-full h-full"
      />

      {/* Minimal Header */}
      <div className="relative z-10 flex items-center justify-between">
        <span className="text-[13px] font-bold text-white">Música</span>
        {showDateAndTime && (
          <div className="flex items-center gap-1.5 text-[11px]">
            <NotificationRingBadge unreadCount={unreadCount} size={16} />
            <span className="text-white/70">{dateLabel}</span>
            <span className="text-white font-bold tabular-nums">{timeLabel}</span>
          </div>
        )}
        <TinyWaveform playing={false} />
      </div>

      {/* Floating Kinetic Launch Capsules over live wave */}
      <div className="relative z-10 flex items-center justify-center gap-3 my-auto">
        <button
          type="button"
          onMouseEnter={() => {
            hoverBrandRef.current = 'spotify';
          }}
          onMouseLeave={() => {
            hoverBrandRef.current = 'neutral';
          }}
          onClick={() => onOpenMusicApp('spotify')}
          className="group inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#0d0d10]/80 hover:bg-[#141418]/90 border border-white/[0.14] hover:border-[#1DB954]/50 text-[12px] font-semibold text-white cursor-pointer transition-all duration-200 hover:scale-[1.04] active:scale-[0.97]"
          style={{ backdropFilter: 'blur(12px)' }}
        >
          <SpotifyIcon className="w-4 h-4 text-[#1DB954] shrink-0 transition group-hover:scale-105" />
          <span>Spotify</span>
        </button>

        <button
          type="button"
          onMouseEnter={() => {
            hoverBrandRef.current = 'yt';
          }}
          onMouseLeave={() => {
            hoverBrandRef.current = 'neutral';
          }}
          onClick={() => onOpenMusicApp('youtube-music')}
          className="group inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#0d0d10]/80 hover:bg-[#141418]/90 border border-white/[0.14] hover:border-rose-400/50 text-[12px] font-semibold text-white cursor-pointer transition-all duration-200 hover:scale-[1.04] active:scale-[0.97]"
          style={{ backdropFilter: 'blur(12px)' }}
        >
          <YouTubeMusicIcon className="w-4 h-4 text-rose-400 shrink-0 transition group-hover:scale-105" />
          <span>YouTube Music</span>
        </button>
      </div>

      <div className="relative z-10 h-1" />
    </div>
  );
};

interface MusicPageProps {
  media: MediaInfo;
  expanded: boolean;
  positionSec: number;
  lyrics: LyricsResult | null;
  lyricsLoading: boolean;
  activeLyricIdx: number;
  splitLyrics: boolean;
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  volume: VolumeState;
  onToggleSplitLyrics: () => void;
  onControl: (action: 'play-pause' | 'next' | 'previous' | 'seek', value?: number) => void;
  onVolumeChange: (level: number) => void;
  onToggleMute: () => void;
  onOpenMusicApp: (app: 'spotify' | 'youtube-music') => void;
}

export const MusicPage: React.FC<MusicPageProps> = ({
  media,
  expanded,
  positionSec,
  lyrics,
  lyricsLoading,
  activeLyricIdx,
  splitLyrics,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  volume,
  onToggleSplitLyrics,
  onControl,
  onVolumeChange,
  onToggleMute,
  onOpenMusicApp,
}) => {
  const [showVolBar, setShowVolBar] = useState(false);

  const dur = Math.max(0, media.durationSec);
  const pos = Math.min(dur || positionSec, Math.max(0, positionSec));
  const remaining = Math.max(0, dur - pos);
  const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
  const isPlaying = media.status === 'Playing';

  if (!media.active) {
    return (
      <ReactiveWaveEmptyState
        expanded={expanded}
        unreadCount={unreadCount}
        dateLabel={dateLabel}
        timeLabel={timeLabel}
        showDateAndTime={showDateAndTime}
        onOpenMusicApp={onOpenMusicApp}
      />
    );
  }

  // L3 · STAGE ASIMÉTRICO COMPACTO (468 x 176 px) — Uncluttered Vinilo A Showcase + Masked Karaoke + Single Bottom Control Rail
  if (splitLyrics) {
    const lines = lyrics?.lines || [];
    const hasLines = lines.length > 0;
    const prevLine = activeLyricIdx > 0 && hasLines ? lines[activeLyricIdx - 1]?.text || '' : '';
    const currLine =
      activeLyricIdx >= 0 && hasLines
        ? lines[activeLyricIdx]?.text || ''
        : lyricsLoading
          ? 'Buscando letras…'
          : hasLines
            ? '♪ ♪ ♪'
            : 'Sin letras disponibles';
    const nextLine =
      hasLines && activeLyricIdx + 1 < lines.length
        ? lines[activeLyricIdx + 1]?.text || ''
        : '';

    return (
      <div className="nusa-fade flex items-center gap-5 h-full py-1 px-0.5">
        {/* Left: Compact, Ordered Vinilo A Album Showcase (126 px) */}
        <div className="w-[126px] shrink-0 h-full flex flex-col justify-between">
          <VinylArtwork artUrl={media.artUrl} playing={isPlaying} size="stage" />

          <div className="flex items-end justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold tracking-tight text-white truncate leading-tight">
                {media.title}
              </div>
              <div className="text-[10.5px] text-white/50 truncate mt-0.5 leading-tight">
                {media.artist}
              </div>
            </div>
            <div className="shrink-0 mb-0.5">
              <TinyWaveform playing={isPlaying} />
            </div>
          </div>
        </div>

        {/* Right: Divider-free Apple Music Karaoke Stack + Single Unified Bottom Control Rail */}
        <div className="flex-1 min-w-0 h-full flex flex-col justify-between">
          <div
            key={`${lyrics?.trackKey || 'none'}-${activeLyricIdx}`}
            className="lyric-step lyrics-mask flex-1 min-h-0 flex flex-col justify-center gap-1 pr-0.5"
          >
            <div
              onClick={() =>
                activeLyricIdx > 0 &&
                lines[activeLyricIdx - 1] &&
                onControl('seek', lines[activeLyricIdx - 1].timeSec)
              }
              className="text-[11px] font-medium text-white/26 leading-snug line-clamp-1 cursor-pointer hover:text-white/55 transition"
            >
              {prevLine || '\u00A0'}
            </div>
            <div className="text-[15.5px] font-bold tracking-tight text-white leading-snug line-clamp-2">
              {currLine}
            </div>
            <div
              onClick={() =>
                hasLines &&
                activeLyricIdx + 1 < lines.length &&
                onControl('seek', lines[activeLyricIdx + 1].timeSec)
              }
              className="text-[11.5px] font-medium text-white/46 leading-snug line-clamp-1 cursor-pointer hover:text-white/80 transition"
            >
              {nextLine || '\u00A0'}
            </div>
          </div>

          {/* Single Unified Bottom Scrubber + Compact Transport Rail */}
          <div className="flex items-center gap-2.5 pt-2 border-t border-white/[0.08] shrink-0">
            <span className="text-[9.5px] text-white/45 tabular-nums shrink-0">
              {formatDuration(pos)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, Math.round(dur))}
              value={Math.min(Math.round(pos), Math.max(1, Math.round(dur)))}
              onChange={(e) => onControl('seek', Number(e.target.value))}
              className="nusa-scrubber flex-1 min-w-0"
              style={{
                background: `linear-gradient(to right, #ffffff ${pct}%, rgba(255,255,255,0.18) ${pct}%)`,
                height: '3px',
                borderRadius: '9999px',
              }}
            />
            <div className="flex items-center gap-2 shrink-0 pl-0.5">
              <button
                type="button"
                onClick={() => onControl('previous')}
                className="text-white/75 hover:text-white cursor-pointer transition active:scale-90"
                aria-label="Anterior"
              >
                <SkipBack className="w-3.5 h-3.5 fill-current" />
              </button>
              <button
                type="button"
                onClick={() => onControl('play-pause')}
                className="w-6 h-6 rounded-full bg-white text-black flex items-center justify-center cursor-pointer transition hover:opacity-90 active:scale-95"
                aria-label="Reproducir o pausar"
              >
                {isPlaying ? (
                  <Pause className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3 h-3 fill-current ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onControl('next')}
                className="text-white/75 hover:text-white cursor-pointer transition active:scale-90"
                aria-label="Siguiente"
              >
                <SkipForward className="w-3.5 h-3.5 fill-current" />
              </button>
              <button
                type="button"
                onClick={onToggleSplitLyrics}
                title="Ocultar letras"
                className="ml-0.5 text-white cursor-pointer transition hover:scale-110"
              >
                <LyricsBubbleIcon active={true} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // VINILO A · EDITORIAL COMPACT PLAYING VIEW (with horizontal beat-reactive OLED aura underneath)
  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      {/* Subtle top status whisper */}
      <div className="flex items-center justify-between text-[10.5px]">
        <span className="font-semibold text-white/60 tracking-tight">
          {media.player || 'Música'}
        </span>
        {showDateAndTime ? (
          <div className="flex items-center gap-1.5">
            <NotificationRingBadge unreadCount={unreadCount} size={15} />
            <span className="text-white/65">{dateLabel}</span>
            <span className="text-white/95 font-bold tabular-nums">{timeLabel}</span>
          </div>
        ) : (
          <span />
        )}
        <TinyWaveform playing={isPlaying} />
      </div>

      {/* Main Vinilo A Stage: Album sleeve + peeking rotating obsidian vinyl on left, controls on right */}
      <div className="flex items-center gap-4 my-auto">
        <VinylArtwork artUrl={media.artUrl} playing={isPlaying} />

        <div className="flex-1 min-w-0 flex flex-col justify-between h-[82px]">
          {/* Track & Artist */}
          <div className="min-w-0">
            <div className="text-[14.5px] font-semibold tracking-tight text-white truncate leading-tight">
              {media.title}
            </div>
            <div className="text-[11px] text-white/50 truncate mt-0.5">
              {media.artist}
              {media.album && media.album !== media.title ? ` · ${media.album}` : ''}
            </div>
          </div>

          {/* Ultra-thin hairline scrubber + timecodes */}
          <div className="space-y-0.5">
            <input
              type="range"
              min={0}
              max={Math.max(1, Math.round(dur))}
              value={Math.min(Math.round(pos), Math.max(1, Math.round(dur)))}
              onChange={(e) => onControl('seek', Number(e.target.value))}
              className="nusa-scrubber w-full block"
              style={{
                background: `linear-gradient(to right, #ffffff ${pct}%, rgba(255,255,255,0.2) ${pct}%)`,
                height: '3px',
                borderRadius: '9999px',
              }}
            />
            <div className="flex items-center justify-between text-[9.5px] text-white/45 tabular-nums leading-none">
              <span>{formatDuration(pos)}</span>
              <span>-{formatDuration(remaining)}</span>
            </div>
          </div>

          {/* Tactile Transport Row (or inline volume slider when toggled) */}
          <div className="flex items-center justify-between pt-0.5">
            <button
              type="button"
              onClick={onToggleSplitLyrics}
              title="Ver letras sincronizadas"
              className="inline-flex items-center gap-1 text-white/70 hover:text-white cursor-pointer transition"
            >
              <LyricsBubbleIcon active={false} />
            </button>

            {showVolBar ? (
              <div className="flex items-center gap-2 flex-1 max-w-[160px] mx-2.5">
                <button
                  type="button"
                  onClick={onToggleMute}
                  className="text-white/75 hover:text-white cursor-pointer shrink-0"
                >
                  {volume.muted || volume.level === 0 ? (
                    <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={volume.muted ? 0 : volume.level}
                  onChange={(e) => onVolumeChange(Number(e.target.value))}
                  className="nusa-scrubber flex-1"
                  style={{
                    background: `linear-gradient(to right, #ffffff ${volume.muted ? 0 : volume.level}%, rgba(255,255,255,0.2) ${volume.muted ? 0 : volume.level}%)`,
                    height: '3px',
                    borderRadius: '9999px',
                  }}
                />
                <span className="text-[10px] text-white/65 tabular-nums w-6 text-right">
                  {volume.muted ? '0%' : `${volume.level}%`}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => onControl('previous')}
                  className="text-white/75 hover:text-white cursor-pointer transition active:scale-90"
                  aria-label="Anterior"
                >
                  <SkipBack className="w-4 h-4 fill-current" />
                </button>
                <button
                  type="button"
                  onClick={() => onControl('play-pause')}
                  className="w-7 h-7 rounded-full bg-white text-black flex items-center justify-center cursor-pointer transition hover:opacity-90 active:scale-95"
                  aria-label="Reproducir o pausar"
                >
                  {isPlaying ? (
                    <Pause className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onControl('next')}
                  className="text-white/75 hover:text-white cursor-pointer transition active:scale-90"
                  aria-label="Siguiente"
                >
                  <SkipForward className="w-4 h-4 fill-current" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowVolBar((v) => !v)}
              title="Control de volumen"
              className={`cursor-pointer transition ${
                showVolBar ? 'text-white' : 'text-white/65 hover:text-white'
              }`}
            >
              {volume.muted || volume.level === 0 ? (
                <VolumeX className="w-4 h-4 text-rose-400" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
