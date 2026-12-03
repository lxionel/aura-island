import React, { useMemo } from 'react';
import { Mic, MicOff, Zap } from 'lucide-react';
import type { SystemStats } from '../shared/types';

interface SystemPageProps {
  stats: SystemStats;
  cpuHistory: number[];
  onToggleMic: () => void;
}

function formatUptime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 60) return 'Recién iniciado';
  const totalMin = Math.floor(sec / 60);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `Activo ${days}d ${hours}h`;
  if (hours > 0) return `Activo ${hours}h ${mins}m`;
  return `Activo ${mins}m`;
}

function buildSmoothCurve(values: number[], width: number, height: number): {
  line: string;
  area: string;
} {
  const safe = values.length >= 2 ? values : [0, 0];
  const step = width / (safe.length - 1);
  const pts = safe.map((v, i) => {
    const x = i * step;
    const norm = Math.max(0.05, Math.min(0.94, v / 100));
    const y = height - norm * (height - 6) - 2;
    return [x, y] as const;
  });

  let line = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const mx = ((x0 + x1) / 2).toFixed(1);
    line += ` C ${mx} ${y0.toFixed(1)}, ${mx} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }

  return {
    line,
    area: `${line} L ${width} ${height} L 0 ${height} Z`,
  };
}

export const SystemPage: React.FC<SystemPageProps> = ({
  stats,
  cpuHistory,
  onToggleMic,
}) => {
  const curve = useMemo(
    () => buildSmoothCurve(cpuHistory.length >= 2 ? cpuHistory : Array(12).fill(stats.cpuPct), 186, 56),
    [cpuHistory, stats.cpuPct],
  );

  const batPct = stats.batteryPct;
  const batColor =
    batPct === null
      ? '#ffffff'
      : stats.batteryCharging
        ? '#30d158'
        : batPct <= 15
          ? '#ff453a'
          : batPct <= 30
            ? '#ff9f0a'
            : '#30d158';

  const ramDetail =
    stats.ramTotalGb > 0
      ? `${stats.ramUsedGb.toFixed(1)} / ${Math.round(stats.ramTotalGb)} GB`
      : `${stats.ramPct}%`;

  const cpuMeta =
    stats.cpuTempC !== null
      ? `${stats.cpuTempC} °C`
      : stats.cpuCores > 0
        ? `${stats.cpuCores} núcleos`
        : '';

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      {/* Clean Executive Header: Sistema + real uptime + quick Mic toggle */}
      <div className="flex items-center justify-between text-[11px] shrink-0">
        <span className="text-[13px] font-bold text-white">Sistema</span>
        <span className="text-white/40 tabular-nums">{formatUptime(stats.uptimeSec)}</span>
        <button
          type="button"
          disabled={!stats.micAvailable}
          onClick={onToggleMic}
          title={stats.micMuted ? 'Activar micrófono' : 'Silenciar micrófono'}
          className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition active:scale-95 outline-none disabled:opacity-35 disabled:cursor-not-allowed ${
            stats.micMuted
              ? 'bg-[#ff453a] text-white hover:brightness-110'
              : 'bg-[#1a1a1d] hover:bg-[#242429] text-white/80 hover:text-white'
          }`}
        >
          {stats.micMuted ? (
            <MicOff className="w-3 h-3 shrink-0" />
          ) : (
            <Mic className="w-3 h-3 shrink-0" />
          )}
          <span>{stats.micMuted ? 'Mudo' : 'Mic'}</span>
        </button>
      </div>

      {/* S1 · Monitor Apple: Open cardless telemetry directly on pure #000000 OLED */}
      <div className="flex items-stretch gap-6 my-auto px-1">
        {/* Left: Live CPU Telemetry Curve + real temp/cores */}
        <div className="w-[48%] flex flex-col justify-between min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[24px] font-bold tracking-tight text-white tabular-nums leading-none">
                {stats.cpuPct}%
              </span>
              <span className="text-[10.5px] font-medium text-white/45">CPU</span>
            </div>
            {cpuMeta && (
              <span className="text-[10.5px] text-white/45 tabular-nums truncate">{cpuMeta}</span>
            )}
          </div>

          <svg viewBox="0 0 186 56" className="w-full h-[56px] overflow-visible mt-2">
            <defs>
              <linearGradient id="auraCpuFade" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={curve.area} fill="url(#auraCpuFade)" />
            <path
              d={curve.line}
              fill="none"
              stroke="#ffffff"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>

        {/* Right: Clean DynaKeys-style RAM & Battery telemetry bars */}
        <div className="flex-1 flex flex-col justify-center gap-4 min-w-0">
          {/* RAM */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[11px]">
              <span className="font-semibold text-white">RAM</span>
              <span className="text-white/50 tabular-nums text-[10px] truncate">{ramDetail}</span>
            </div>
            <div className="h-[6px] rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full rounded-full bg-white transition-all duration-300"
                style={{ width: `${Math.max(3, Math.min(100, stats.ramPct))}%` }}
              />
            </div>
          </div>

          {/* Battery / AC Power */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[11px]">
              <span className="font-semibold text-white inline-flex items-center gap-1">
                <span>{batPct === null ? 'Energía' : 'Batería'}</span>
                {stats.batteryCharging && (
                  <Zap className="w-2.5 h-2.5 text-[#30d158] fill-[#30d158] shrink-0" />
                )}
              </span>
              <span className="text-white/80 font-semibold tabular-nums text-[10.5px]">
                {batPct !== null ? `${batPct}%` : 'Corriente'}
              </span>
            </div>
            <div className="h-[6px] rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${batPct !== null ? Math.max(4, Math.min(100, batPct)) : 100}%`,
                  background: batColor,
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
