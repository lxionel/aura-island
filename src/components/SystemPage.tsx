import React from 'react';
import { Mic, MicOff, Moon, Sun, Volume2, VolumeX } from 'lucide-react';
import type { BrightnessState, SystemStats, VolumeState } from '../shared/types';
import { NotchHeader } from './NotchAtoms';

interface SystemPageProps {
  stats: SystemStats;
  volume: VolumeState;
  brightness: BrightnessState;
  dndEnabled: boolean;
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
  onVolumeChange: (level: number) => void;
  onToggleMute: () => void;
  onBrightnessChange: (level: number) => void;
  onToggleMic: () => void;
  onToggleDnd: () => void;
}

const RadialGauge: React.FC<{
  pct: number;
  valueLabel: string;
  code: string;
  sub: string;
  stroke: string;
  size?: number;
}> = ({ pct, valueLabel, code, sub, stroke, size = 58 }) => {
  const clamped = Math.max(0, Math.min(100, pct));
  const r = 23;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);

  return (
    <div className="flex flex-col items-center">
      <div
        className="relative flex items-center justify-center"
        style={{ width: size, height: size }}
      >
        <svg width={size} height={size} viewBox="0 0 56 56" className="-rotate-90">
          <circle
            cx="28"
            cy="28"
            r={r}
            fill="none"
            stroke="rgba(255, 255, 255, 0.10)"
            strokeWidth="4.2"
          />
          <circle
            cx="28"
            cy="28"
            r={r}
            fill="none"
            stroke={stroke}
            strokeWidth="4.2"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            style={{ transition: 'stroke-dashoffset 450ms cubic-bezier(0.22, 1, 0.36, 1)' }}
          />
        </svg>
        <div className="absolute flex flex-col items-center leading-none">
          <span className="text-[12px] font-bold text-white tabular-nums">{valueLabel}</span>
          <span className="text-[8px] font-semibold text-white/45 mt-0.5 uppercase tracking-wider">
            {code}
          </span>
        </div>
      </div>
      <span className="text-[9.5px] text-white/45 tabular-nums mt-1 leading-none">{sub}</span>
    </div>
  );
};

export const SystemPage: React.FC<SystemPageProps> = ({
  stats,
  volume,
  brightness,
  dndEnabled,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
  onVolumeChange,
  onToggleMute,
  onBrightnessChange,
  onToggleMic,
  onToggleDnd,
}) => {
  const batPct = stats.batteryPct;
  const batStroke =
    batPct === null
      ? '#ffffff'
      : stats.batteryCharging
        ? '#22c55e'
        : batPct <= 15
          ? '#f43f5e'
          : batPct <= 30
            ? '#f59e0b'
            : '#22c55e';

  const batSub =
    batPct === null ? 'Corriente' : stats.batteryCharging ? 'Cargando' : 'Batería';
  const ramSub =
    stats.ramTotalGb > 0 ? `${stats.ramUsedGb.toFixed(1)} GB` : 'Memoria';
  const volVal = volume.muted ? 0 : volume.level;

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      <NotchHeader
        left={<span className="text-[14px] font-bold text-white">Sistema</span>}
        unreadCount={unreadCount}
        dateLabel={dateLabel}
        timeLabel={timeLabel}
        showDateAndTime={showDateAndTime}
        playing={playing}
      />

      <div className="flex items-center gap-3.5 flex-1 mt-1.5 min-h-0">
        {/* Left: 3 Precision SVG Radial Telemetry Rings (Apple Watch style, zero boxes) */}
        <div className="flex items-center justify-between gap-2.5 pr-3.5 border-r border-white/[0.1] shrink-0">
          <RadialGauge
            pct={stats.cpuPct}
            valueLabel={`${stats.cpuPct}%`}
            code="CPU"
            sub="Proceso"
            stroke="#ffffff"
          />
          <RadialGauge
            pct={stats.ramPct}
            valueLabel={`${stats.ramPct}%`}
            code="RAM"
            sub={ramSub}
            stroke="#a1a1aa"
          />
          <RadialGauge
            pct={batPct !== null ? batPct : 100}
            valueLabel={batPct !== null ? `${batPct}%` : 'AC'}
            code="BAT"
            sub={batSub}
            stroke={batStroke}
          />
        </div>

        {/* Right: Precision Machined Sliders + Monochrome Pills */}
        <div className="flex-1 flex flex-col justify-between h-[88%] min-w-0">
          <div className="space-y-3">
            {/* Volume */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleMute}
                title={volume.muted ? 'Activar sonido' : 'Silenciar sonido'}
                className="text-white/75 hover:text-white cursor-pointer shrink-0 transition outline-none"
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
                value={volVal}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                className="hw-slider flex-1"
                style={{
                  background: `linear-gradient(to right, #ffffff ${volVal}%, rgba(255,255,255,0.18) ${volVal}%)`,
                }}
              />
              <span className="text-[10.5px] font-semibold text-white/80 tabular-nums w-7 text-right">
                {volVal}%
              </span>
            </div>

            {/* Brightness */}
            <div className="flex items-center gap-2">
              <Sun className="w-3.5 h-3.5 text-white/75 shrink-0" />
              <input
                type="range"
                min={5}
                max={100}
                value={brightness.level}
                disabled={!brightness.available}
                onChange={(e) => onBrightnessChange(Number(e.target.value))}
                className="hw-slider flex-1 disabled:opacity-40"
                style={{
                  background: `linear-gradient(to right, #ffffff ${brightness.level}%, rgba(255,255,255,0.18) ${brightness.level}%)`,
                }}
              />
              <span className="text-[10.5px] font-semibold text-white/80 tabular-nums w-7 text-right">
                {brightness.available ? `${brightness.level}%` : 'N/D'}
              </span>
            </div>
          </div>

          {/* Quick Monochrome Controls */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!stats.micAvailable}
              onClick={onToggleMic}
              title={stats.micMuted ? 'Activar micrófono' : 'Silenciar micrófono'}
              className={`flex items-center justify-center gap-1.5 h-[28px] rounded-full text-[10.5px] font-semibold cursor-pointer transition border outline-none disabled:opacity-40 disabled:cursor-not-allowed ${
                stats.micMuted
                  ? 'bg-rose-500/20 border-rose-500/45 text-rose-300 hover:bg-rose-500/30'
                  : 'bg-white/[0.08] border-white/[0.08] text-white hover:bg-white/[0.15]'
              }`}
            >
              {stats.micMuted ? (
                <MicOff className="w-3 h-3 text-rose-400 shrink-0" />
              ) : (
                <Mic className="w-3 h-3 shrink-0" />
              )}
              <span className="truncate">{stats.micMuted ? 'Mudo' : 'Mic'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleDnd}
              title={dndEnabled ? 'Desactivar silencio de avisos' : 'Silenciar avisos en la isla'}
              className={`flex items-center justify-center gap-1.5 h-[28px] rounded-full text-[10.5px] font-semibold cursor-pointer transition border outline-none ${
                dndEnabled
                  ? 'bg-white text-black border-white hover:brightness-95'
                  : 'bg-white/[0.08] border-white/[0.08] text-white/80 hover:bg-white/[0.15] hover:text-white'
              }`}
            >
              <Moon className={`w-3 h-3 shrink-0 ${dndEnabled ? 'fill-black' : ''}`} />
              <span className="truncate">Silencio</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
