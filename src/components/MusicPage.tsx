import React, { useState } from 'react';
import {
  Disc3,
  FastForward,
  Pause,
  Play,
  PlayCircle,
  Rewind,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LyricsResult, MediaInfo, VolumeState } from '../shared/types';
import { formatDuration } from '../utils/themes';
import { NotificationRingBadge, TinyWaveform } from './NotchAtoms';

/** Clean minimal Spotify wave emblem */
const SpotifyIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.59 14.42a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.15a.75.75 0 0 1-.33-1.46c4.57-1.05 8.5-.6 11.66 1.33a.75.75 0 0 1 .25 1.03Zm1.22-2.73a.94.94 0 0 1-1.29.31c-3.23-1.99-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.37-1.33 9.79-.68 13.5 1.6a.94.94 0 0 1 .31 1.29Zm.11-2.84C14.05 8.55 7.66 8.34 3.96 9.46a1.12 1.12 0 1 1-.65-2.15c4.25-1.29 11.31-1.04 15.77 1.61a1.12 1.12 0 1 1-1.16 1.93Z" />
  </svg>
);

/** Clean Nusa-style speech-bubble quote icon: pure white solid when active, crisp white outline when off */
const LyricsBubbleIcon: React.FC<{ active: boolean }> = ({ active }) =>
  active ? (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 4h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7.8L6.8 21.3A.8.8 0 0 1 5.5 20.6V18H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"
        fill="#ffffff"
      />
      {/* Crisp subtle dark quote marks punched cleanly inside the solid white bubble */}
      <path
        d="M8.4 9.2h2.2v2.4c0 1.3-.6 2.1-1.8 2.5l-.4-.9c.6-.2.9-.7.9-1.4H8.4V9.2Zm5 0h2.2v2.4c0 1.3-.6 2.1-1.8 2.5l-.4-.9c.6-.2.9-.7.9-1.4h-.9V9.2Z"
        fill="#0a0a0c"
      />
    </svg>
  ) : (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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

interface MusicPageProps {
  media: MediaInfo;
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

  if (!media.active) {
    return (
      <div className="nusa-fade flex flex-col justify-between h-full">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-bold text-white">Música</span>
          {showDateAndTime && (
            <div className="flex items-center gap-1.5 text-[11.5px]">
              <NotificationRingBadge unreadCount={unreadCount} size={17} />
              <span className="text-white/80">{dateLabel}</span>
              <span className="text-white font-bold tabular-nums">{timeLabel}</span>
            </div>
          )}
          <TinyWaveform playing={false} />
        </div>

        <div className="flex flex-col gap-2 my-auto">
          <div className="flex items-center gap-2.5 px-3 py-2 rounded-2xl bg-white/[0.04] border border-white/[0.06]">
            <div className="w-9 h-9 rounded-xl bg-white/[0.06] flex items-center justify-center shrink-0 text-white/60">
              <Disc3 className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-white truncate leading-tight">
                Sin música activa
              </p>
              <p className="text-[10.5px] text-white/45 truncate mt-0.5">
                Abre tu reproductor para controlar y ver letras
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onOpenMusicApp('spotify')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-semibold bg-[#1DB954]/16 hover:bg-[#1DB954]/26 border border-[#1DB954]/30 text-white cursor-pointer transition active:scale-[0.98]"
            >
              <SpotifyIcon className="w-3.5 h-3.5 text-[#1DB954] shrink-0" />
              Abrir Spotify
            </button>
            <button
              type="button"
              onClick={() => onOpenMusicApp('youtube-music')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-semibold bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white/85 hover:text-white cursor-pointer transition active:scale-[0.98]"
            >
              <PlayCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              YouTube Music
            </button>
          </div>
        </div>
      </div>
    );
  }

  // SIDE-BY-SIDE SPLIT MUSIC + SYNCHRONIZED LYRICS VIEW (Image 1 / Image 2)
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
      <div className="nusa-fade flex items-center gap-4 h-full">
        {/* Left Column: Art + Track + Scrubber + Transport */}
        <div className="w-[244px] shrink-0 flex flex-col justify-between h-full py-0.5">
          <div className="flex items-center gap-3">
            <div className="w-[50px] h-[50px] rounded-xl overflow-hidden bg-white/10 shrink-0 shadow-lg">
              {media.artUrl ? (
                <img src={media.artUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-white/40">
                  <Disc3 className="w-6 h-6" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-bold text-white truncate leading-tight">
                {media.title}
              </div>
              <div className="text-[11px] text-white/50 truncate mt-0.5">
                {media.artist}
                {media.album && media.album !== media.title ? ` - ${media.album}` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-white/85 tabular-nums my-1">
            <span>{formatDuration(pos)}</span>
            <input
              type="range"
              min={0}
              max={Math.max(1, Math.round(dur))}
              value={Math.min(Math.round(pos), Math.max(1, Math.round(dur)))}
              onChange={(e) => onControl('seek', Number(e.target.value))}
              className="nusa-scrubber flex-1"
              style={{
                background: `linear-gradient(to right, #ffffff ${pct}%, rgba(255,255,255,0.25) ${pct}%)`,
                height: '4px',
                borderRadius: '9999px',
              }}
            />
            <span>-{formatDuration(remaining)}</span>
          </div>

          <div className="flex items-center justify-between px-2">
            <button
              type="button"
              onClick={onToggleSplitLyrics}
              title="Ocultar letras"
              className="p-1 text-white cursor-pointer transition hover:scale-110"
            >
              <LyricsBubbleIcon active={true} />
            </button>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => onControl('previous')}
                className="text-white cursor-pointer transition hover:scale-110"
                aria-label="Anterior"
              >
                <Rewind className="w-5 h-5 fill-current" />
              </button>
              <button
                type="button"
                onClick={() => onControl('play-pause')}
                className="text-white cursor-pointer transition hover:scale-110"
                aria-label="Reproducir o pausar"
              >
                {media.status === 'Playing' ? (
                  <Pause className="w-5 h-5 fill-current" />
                ) : (
                  <Play className="w-5 h-5 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onControl('next')}
                className="text-white cursor-pointer transition hover:scale-110"
                aria-label="Siguiente"
              >
                <FastForward className="w-5 h-5 fill-current" />
              </button>
            </div>
            <div className="w-5" />
          </div>
        </div>

        {/* Hairline Vertical Divider */}
        <div className="w-[1px] h-[82%] bg-white/10 shrink-0" />

        {/* Right Column: Smooth 3-Line Karaoke Lyrics */}
        <div
          key={`${lyrics?.trackKey || 'none'}-${activeLyricIdx}`}
          className="lyric-step flex-1 min-w-0 flex flex-col justify-center gap-1.5 pr-1"
        >
          <div
            onClick={() =>
              activeLyricIdx > 0 &&
              lines[activeLyricIdx - 1] &&
              onControl('seek', lines[activeLyricIdx - 1].timeSec)
            }
            className="text-[12px] font-medium text-white/18 leading-snug line-clamp-1 cursor-pointer"
          >
            {prevLine || '\u00A0'}
          </div>
          <div className="text-[14.5px] font-bold text-white leading-snug line-clamp-2">
            {currLine}
          </div>
          <div
            onClick={() =>
              hasLines &&
              activeLyricIdx + 1 < lines.length &&
              onControl('seek', lines[activeLyricIdx + 1].timeSec)
            }
            className="text-[12.5px] font-medium text-white/44 leading-snug line-clamp-1 cursor-pointer hover:text-white/75 transition"
          >
            {nextLine || '\u00A0'}
          </div>
        </div>
      </div>
    );
  }

  // STANDARD COMPACT MUSIC VIEW
  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      <div className="flex items-start gap-3">
        <div className="w-[54px] h-[54px] rounded-xl overflow-hidden bg-white/10 shrink-0 shadow-lg">
          {media.artUrl ? (
            <img src={media.artUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-white/40">
              <Disc3 className="w-6 h-6" />
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            {showDateAndTime ? (
              <div className="flex items-center gap-1.5 text-[11px]">
                <NotificationRingBadge unreadCount={unreadCount} size={16} />
                <span className="text-white/85">{dateLabel}</span>
                <span className="text-white font-bold tabular-nums">{timeLabel}</span>
              </div>
            ) : (
              <span />
            )}
            <TinyWaveform playing={media.status === 'Playing'} />
          </div>

          <div className="text-[14px] font-bold text-white truncate leading-tight mt-1">
            {media.title}
          </div>
          <div className="text-[11.5px] text-white/45 truncate">
            {media.artist}
            {media.album && media.album !== media.title ? ` - ${media.album}` : ''}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2.5 text-[11.5px] text-white/90 tabular-nums mt-1.5">
        <span className="w-9">{formatDuration(pos)}</span>
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.round(dur))}
          value={Math.min(Math.round(pos), Math.max(1, Math.round(dur)))}
          onChange={(e) => onControl('seek', Number(e.target.value))}
          className="nusa-scrubber flex-1"
          style={{
            background: `linear-gradient(to right, #ffffff ${pct}%, rgba(255,255,255,0.22) ${pct}%)`,
            height: '4px',
            borderRadius: '9999px',
          }}
        />
        <span className="w-10 text-right">-{formatDuration(remaining)}</span>
      </div>

      <div className="flex items-center justify-between px-3 mt-1">
        <button
          type="button"
          onClick={onToggleSplitLyrics}
          title="Ver letras sincronizadas"
          className="p-1 text-white/75 hover:text-white cursor-pointer transition hover:scale-110"
        >
          <LyricsBubbleIcon active={false} />
        </button>

        {showVolBar ? (
          <div className="flex items-center gap-2 flex-1 max-w-[185px] mx-3">
            <button
              type="button"
              onClick={onToggleMute}
              className="text-white/80 hover:text-white cursor-pointer"
            >
              {volume.muted || volume.level === 0 ? (
                <VolumeX className="w-4 h-4 text-rose-400" />
              ) : (
                <Volume2 className="w-4 h-4" />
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
                background: `linear-gradient(to right, #ffffff ${volume.muted ? 0 : volume.level}%, rgba(255,255,255,0.22) ${volume.muted ? 0 : volume.level}%)`,
                height: '4px',
                borderRadius: '9999px',
              }}
            />
            <span className="text-[10.5px] text-white/70 tabular-nums w-7 text-right">
              {volume.muted ? '0%' : `${volume.level}%`}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => onControl('previous')}
              className="text-white cursor-pointer transition hover:scale-110"
              aria-label="Anterior"
            >
              <Rewind className="w-5 h-5 fill-current" />
            </button>
            <button
              type="button"
              onClick={() => onControl('play-pause')}
              className="text-white cursor-pointer transition hover:scale-110"
              aria-label="Reproducir o pausar"
            >
              {media.status === 'Playing' ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onControl('next')}
              className="text-white cursor-pointer transition hover:scale-110"
              aria-label="Siguiente"
            >
              <FastForward className="w-5 h-5 fill-current" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setShowVolBar((v) => !v)}
          title="Control de volumen"
          className={`p-1 cursor-pointer transition hover:scale-110 ${
            showVolBar ? 'text-white' : 'text-white/70 hover:text-white'
          }`}
        >
          {volume.muted || volume.level === 0 ? (
            <VolumeX className="w-[18px] h-[18px] text-rose-400" />
          ) : (
            <Volume2 className="w-[18px] h-[18px]" />
          )}
        </button>
      </div>
    </div>
  );
};
