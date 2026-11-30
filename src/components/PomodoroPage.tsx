import React from 'react';
import { RotateCcw } from 'lucide-react';
import { formatDuration } from '../utils/themes';
import { NotchHeader } from './NotchAtoms';

export type PomoPhase = 'focus' | 'short' | 'long';

interface PomodoroPageProps {
  phase: PomoPhase;
  round: number;
  totalRounds: number;
  remainingSec: number;
  totalSec: number;
  running: boolean;
  workMin: number;
  shortMin: number;
  longMin: number;
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
  onToggleRun: () => void;
  onReset: () => void;
  onJumpRound: (r: number, phase: PomoPhase) => void;
}

export const PomodoroPage: React.FC<PomodoroPageProps> = ({
  phase,
  round,
  totalRounds,
  remainingSec,
  totalSec,
  running,
  workMin,
  shortMin,
  longMin,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
  onToggleRun,
  onReset,
  onJumpRound,
}) => {
  const pct = totalSec > 0 ? Math.min(100, Math.max(0, ((totalSec - remainingSec) / totalSec) * 100)) : 0;
  const totalCycleMin = workMin * totalRounds + shortMin * (totalRounds - 1) + longMin;
  const cycleH = Math.floor(totalCycleMin / 60);
  const cycleM = totalCycleMin % 60;

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      <NotchHeader
        left={<span className="text-[14px] font-bold text-white">Pomodoro</span>}
        unreadCount={unreadCount}
        dateLabel={dateLabel}
        timeLabel={timeLabel}
        showDateAndTime={showDateAndTime}
        playing={playing}
      />

      <div className="flex items-center gap-4 flex-1 mt-1">
        {/* Left: Timer readout */}
        <div className="w-[45%] flex flex-col justify-center">
          <span className="text-[11px] text-white/55">
            {phase === 'focus'
              ? `Enfoque · ${round} de ${totalRounds}`
              : phase === 'short'
                ? `Descanso · ${round} de ${totalRounds}`
                : 'Descanso largo'}
          </span>
          <div className="text-[30px] font-extrabold tracking-tight text-white tabular-nums leading-none mt-1">
            {formatDuration(remainingSec)}
          </div>
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold mt-1.5">
            <span className="text-white">{Math.round(totalSec / 60)} min</span>
            <span className="text-violet-400">
              {running ? (phase === 'focus' ? 'Enfocando' : 'Descansando') : 'Listo'}
            </span>
          </div>
          <div className="w-full h-[3px] rounded-full bg-white/12 mt-2 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-400 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* Hairline Divider */}
        <div className="w-[1px] h-[78%] bg-white/10 shrink-0" />

        {/* Right: Round controls & 4-session timeline */}
        <div className="flex-1 flex flex-col justify-between h-[88%]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-white/55">Esta ronda</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleRun}
                className="px-4 py-1 rounded-full text-[11.5px] font-semibold text-white cursor-pointer transition hover:brightness-110"
                style={{
                  background: 'linear-gradient(90deg, #6366f1 0%, #9333ea 100%)',
                }}
              >
                {running ? 'Pausar' : 'Iniciar'}
              </button>
              <button
                type="button"
                onClick={onReset}
                title="Reiniciar"
                className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/18 flex items-center justify-center text-white/80 cursor-pointer transition"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="mt-2">
            <div className="flex items-center gap-1.5">
              {Array.from({ length: totalRounds }, (_, i) => {
                const idx = i + 1;
                const isDone = idx < round;
                const isCur = idx === round && phase !== 'long';
                return (
                  <React.Fragment key={idx}>
                    <button
                      type="button"
                      onClick={() => onJumpRound(idx, 'focus')}
                      className="flex-1 flex flex-col items-center gap-1 cursor-pointer group"
                    >
                      <span
                        className="w-full h-[4px] rounded-full transition"
                        style={{
                          background: isDone
                            ? '#8b5cf6'
                            : isCur
                              ? 'rgba(168, 85, 247, 0.7)'
                              : 'rgba(255,255,255,0.14)',
                        }}
                      />
                      <span
                        className={`text-[10px] ${
                          isCur ? 'text-white font-bold' : 'text-white/40 group-hover:text-white/75'
                        }`}
                      >
                        {idx}
                      </span>
                    </button>
                    {idx < totalRounds && (
                      <span className="w-1 h-1 rounded-full bg-white/20 -mt-3.5 shrink-0" />
                    )}
                  </React.Fragment>
                );
              })}
              <button
                type="button"
                onClick={() => onJumpRound(totalRounds, 'long')}
                className="flex flex-col items-center gap-1 pl-1 cursor-pointer group"
              >
                <span
                  className="w-5 h-[4px] rounded-full transition"
                  style={{
                    background: phase === 'long' ? '#38bdf8' : 'rgba(255,255,255,0.14)',
                  }}
                />
                <span
                  className={`text-[10px] ${
                    phase === 'long' ? 'text-sky-400 font-bold' : 'text-white/40 group-hover:text-white/75'
                  }`}
                >
                  Largo
                </span>
              </button>
            </div>
            <div className="text-[10px] text-white/40 mt-1">
              {cycleH} h {cycleM} min · {totalRounds} sesiones
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
