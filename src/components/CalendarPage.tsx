import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import type { CalendarEvent } from '../shared/types';
import { NotchHeader } from './NotchAtoms';

interface CalendarPageProps {
  now: Date;
  events: CalendarEvent[];
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
  onAddEvent: (dateKey: string, title: string) => void;
  onDeleteEvent: (id: string) => void;
  onTypingChange: (typing: boolean) => void;
}

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const MONTHS = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function toLocalDateKey(year: number, monthIdx: number, day: number): string {
  const m = String(monthIdx + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

export const CalendarPage: React.FC<CalendarPageProps> = ({
  now,
  events,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
  onAddEvent,
  onDeleteEvent,
  onTypingChange,
}) => {
  const todayYear = now.getFullYear();
  const todayMonth = now.getMonth();
  const todayDay = now.getDate();
  const todayKey = toLocalDateKey(todayYear, todayMonth, todayDay);

  const [viewYear, setViewYear] = useState(todayYear);
  const [viewMonth, setViewMonth] = useState(todayMonth);
  const [selectedKey, setSelectedKey] = useState(todayKey);
  const prevTodayRef = useRef(todayKey);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  // Follow midnight rollover automatically when user was looking at today
  useEffect(() => {
    if (todayKey !== prevTodayRef.current) {
      if (selectedKey === prevTodayRef.current) {
        setSelectedKey(todayKey);
        setViewYear(todayYear);
        setViewMonth(todayMonth);
      }
      prevTodayRef.current = todayKey;
    }
  }, [todayKey, todayYear, todayMonth, selectedKey]);

  const eventDateSet = useMemo(() => {
    const s = new Set<string>();
    for (const ev of events) s.add(ev.dateKey);
    return s;
  }, [events]);

  const selectedEvents = useMemo(
    () => events.filter((ev) => ev.dateKey === selectedKey),
    [events, selectedKey],
  );

  const selectedDateObj = useMemo(() => {
    const [y, m, d] = selectedKey.split('-').map(Number);
    return new Date(y || todayYear, (m || 1) - 1, d || todayDay);
  }, [selectedKey, todayYear, todayDay]);

  const selectedWeekdayFull = selectedDateObj
    .toLocaleDateString('es-ES', { weekday: 'long' })
    .replace(/^\w/, (c) => c.toUpperCase());
  const selectedMonthShort = selectedDateObj
    .toLocaleDateString('es-ES', { month: 'short' })
    .replace('.', '')
    .toUpperCase();
  const selectedDayNum = selectedDateObj.getDate();

  // Build Monday-first month calendar grid (only as many rows as needed: 5 or 6)
  const cells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const totalSlots = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    const result: Array<{ day: number | null; key: string }> = [];
    for (let i = 0; i < totalSlots; i++) {
      const dayNum = i - startOffset + 1;
      if (dayNum >= 1 && dayNum <= daysInMonth) {
        result.push({ day: dayNum, key: toLocalDateKey(viewYear, viewMonth, dayNum) });
      } else {
        result.push({ day: null, key: `empty-${i}` });
      }
    }
    return result;
  }, [viewYear, viewMonth]);

  const rowCount = Math.max(5, Math.ceil(cells.length / 7));
  const isViewingToday =
    selectedKey === todayKey && viewYear === todayYear && viewMonth === todayMonth;

  const shiftMonth = (delta: -1 | 1) => {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 0) {
      m = 11;
      y -= 1;
    } else if (m > 11) {
      m = 0;
      y += 1;
    }
    setViewMonth(m);
    setViewYear(y);
  };

  const jumpToToday = () => {
    setViewYear(todayYear);
    setViewMonth(todayMonth);
    setSelectedKey(todayKey);
  };

  const submitEvent = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (cleaned) onAddEvent(selectedKey, cleaned);
    setDraft('');
    setAdding(false);
    onTypingChange(false);
  };

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      <NotchHeader
        left={<span className="text-[14px] font-bold text-white">Calendario</span>}
        unreadCount={unreadCount}
        dateLabel={dateLabel}
        timeLabel={timeLabel}
        showDateAndTime={showDateAndTime}
        playing={playing}
      />

      <div className="flex items-stretch gap-3 flex-1 mt-2 min-h-0">
        {/* Left: Structured Selected-Day Panel */}
        <div className="w-[40%] flex flex-col justify-between min-w-0 py-0.5">
          {/* Date Hero */}
          <div>
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-bold tracking-wider text-rose-400 truncate">
                {selectedWeekdayFull.toUpperCase()}
              </span>
              {!isViewingToday && (
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="px-2 py-[1px] rounded-full text-[9.5px] font-semibold bg-rose-500/20 text-rose-300 hover:bg-rose-500/35 cursor-pointer transition shrink-0"
                >
                  Hoy
                </button>
              )}
            </div>

            <div className="flex items-end justify-between gap-2 mt-1">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[32px] font-extrabold text-white leading-none tracking-tight tabular-nums">
                  {selectedDayNum}
                </span>
                <span className="text-[11px] font-semibold text-white/45">
                  {selectedMonthShort}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAdding((v) => {
                    const next = !v;
                    onTypingChange(next);
                    return next;
                  });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-white/[0.1] hover:bg-white/[0.18] text-white cursor-pointer transition shrink-0"
              >
                <Plus className="w-3 h-3 text-rose-400" />
                Evento
              </button>
            </div>
          </div>

          {/* Events Card */}
          <div className="flex-1 min-h-0 mt-2 rounded-xl bg-[#111113] border border-white/[0.05] px-2.5 py-1.5 flex flex-col justify-center overflow-hidden">
            {adding ? (
              <form onSubmit={submitEvent} className="flex flex-col gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={draft}
                  onFocus={() => onTypingChange(true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setDraft('');
                      setAdding(false);
                      onTypingChange(false);
                    }
                  }}
                  onBlur={() => {
                    if (!draft.trim()) {
                      setAdding(false);
                      onTypingChange(false);
                    }
                  }}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Nuevo evento…"
                  className="w-full rounded-lg bg-white/[0.08] px-2 py-1 text-[10.5px] text-white outline-none border border-white/10 focus:border-rose-400"
                />
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDraft('');
                      setAdding(false);
                      onTypingChange(false);
                    }}
                    className="text-[9.5px] px-1.5 py-0.5 text-white/50 hover:text-white cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="text-[9.5px] px-2.5 py-0.5 rounded-full bg-rose-500 text-white font-semibold cursor-pointer"
                  >
                    Guardar
                  </button>
                </div>
              </form>
            ) : selectedEvents.length === 0 ? (
              <div className="flex items-center justify-center gap-1.5 text-white/35">
                <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[10.5px]">Sin eventos</span>
              </div>
            ) : (
              <div className="h-full overflow-y-auto nusa-scroll space-y-1 pr-0.5">
                {selectedEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="group flex items-center gap-1.5 px-1.5 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.08] transition"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                    <span className="flex-1 text-[10.5px] text-white/90 truncate">{ev.title}</span>
                    <button
                      type="button"
                      onClick={() => onDeleteEvent(ev.id)}
                      title="Eliminar"
                      className="opacity-0 group-hover:opacity-100 text-white/40 hover:text-rose-400 cursor-pointer transition shrink-0"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Spacious, Organized Month Grid Card */}
        <div className="flex-1 min-h-0 rounded-2xl bg-[#111113] border border-white/[0.05] px-3 pt-2 pb-2.5 flex flex-col overflow-hidden">
          {/* Month Header */}
          <div className="flex items-center justify-between h-[18px] mb-1 shrink-0">
            <span className="text-[11.5px] font-bold text-white tracking-tight leading-none">
              {MONTHS[viewMonth]}{' '}
              <span className="text-white/40 font-medium">{viewYear}</span>
            </span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                title="Mes anterior"
                className="w-[18px] h-[18px] rounded-full hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white cursor-pointer transition"
              >
                <ChevronLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                title="Mes siguiente"
                className="w-[18px] h-[18px] rounded-full hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white cursor-pointer transition"
              >
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Weekday Labels */}
          <div className="grid grid-cols-7 text-center h-[12px] items-center mb-1 shrink-0">
            {WEEKDAYS.map((w) => (
              <span
                key={w}
                className="text-[9px] font-semibold text-white/35 leading-none"
              >
                {w}
              </span>
            ))}
          </div>

          {/* Days Grid (strict min-h-0 + guaranteed room for 6 rows with bottom breathing room) */}
          <div
            className="flex-1 min-h-0 grid grid-cols-7 items-center text-center"
            style={{
              gridTemplateRows: `repeat(${rowCount}, minmax(0, 1fr))`,
            }}
          >
            {cells.map((cell) => {
              if (cell.day === null) {
                return <span key={cell.key} />;
              }
              const isToday = cell.key === todayKey;
              const isSelected = cell.key === selectedKey;
              const hasEvents = eventDateSet.has(cell.key);
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => setSelectedKey(cell.key)}
                  className={`relative mx-auto flex items-center justify-center rounded-full leading-none tabular-nums cursor-pointer outline-none transition ${
                    rowCount >= 6
                      ? 'w-[22px] h-[15px] text-[9.5px]'
                      : 'w-[22px] h-[18px] text-[10.5px]'
                  } ${
                    isToday
                      ? 'bg-rose-500 text-white font-bold shadow-[0_0_8px_rgba(244,63,94,0.45)]'
                      : isSelected
                        ? 'bg-white/22 text-white font-bold ring-1 ring-white/25'
                        : 'text-white/75 hover:bg-white/12 hover:text-white'
                  }`}
                >
                  {cell.day}
                  {hasEvents && (
                    <span
                      className={`absolute top-[1px] right-[2px] w-[3px] h-[3px] rounded-full ${
                        isToday ? 'bg-white' : 'bg-rose-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
