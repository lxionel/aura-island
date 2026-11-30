import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Inbox,
  ListChecks,
  Music,
  Settings,
  SlidersHorizontal,
  Timer,
  Wifi,
} from 'lucide-react';
import type { NotchPage } from '../shared/types';

export const NotificationRingBadge: React.FC<{ unreadCount: number; size?: number }> = ({
  unreadCount,
  size = 18,
}) => {
  const hasUnread = unreadCount > 0;
  const r = 7;

  return (
    <div
      className="relative flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox="0 0 18 18">
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          stroke={hasUnread ? '#38bdf8' : 'rgba(56, 189, 248, 0.28)'}
          strokeWidth="2.1"
          style={{ transition: 'stroke 0.25s ease' }}
        />
      </svg>
      <svg
        width={size * 0.5}
        height={size * 0.5}
        viewBox="0 0 14 14"
        className="absolute"
        fill="#ffffff"
      >
        <path d="M7 1.4a.7.7 0 0 1 .7.7v.38a3.2 3.2 0 0 1 2.6 3.14v2.1c0 .54.22 1.06.6 1.44l.36.36a.55.55 0 0 1-.39.94H3.13a.55.55 0 0 1-.39-.94l.36-.36c.38-.38.6-.9.6-1.44v-2.1A3.2 3.2 0 0 1 6.3 2.48V2.1a.7.7 0 0 1 .7-.7Zm-1.35 9.8h2.7a1.35 1.35 0 0 1-2.7 0Z" />
      </svg>
      {hasUnread && (
        <span
          className="absolute -top-[1px] -right-[1px] w-[6px] h-[6px] rounded-full bg-rose-500 ring-1 ring-black"
          aria-hidden="true"
        />
      )}
    </div>
  );
};

export const PomodoroRingBadge: React.FC<{
  pct: number;
  phase: 'focus' | 'short' | 'long';
  size?: number;
}> = ({ pct, phase, size = 18 }) => {
  const clamped = Math.max(0, Math.min(100, pct));
  const r = 7;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const isBreak = phase !== 'focus';
  const trackColor = isBreak ? 'rgba(52, 211, 153, 0.28)' : 'rgba(168, 85, 247, 0.30)';
  const strokeColor = isBreak ? '#34d399' : '#a855f7';

  return (
    <div
      className="relative flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox="0 0 18 18" className="-rotate-90">
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          stroke={trackColor}
          strokeWidth="2.1"
        />
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 0.35s linear' }}
        />
      </svg>
      <svg
        width={size * 0.56}
        height={size * 0.56}
        viewBox="0 0 14 14"
        className="absolute"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M7 3.6V7.2L9.5 8.6" />
      </svg>
    </div>
  );
};

export const TinyWaveform: React.FC<{ playing: boolean }> = ({ playing }) => (
  <div
    className={`flex items-center gap-[2px] h-3.5 shrink-0 ${playing ? 'wf-playing' : ''}`}
    aria-hidden="true"
  >
    {[5, 9, 13, 8, 5].map((h, i) => (
      <span
        key={i}
        className="w-[2px] rounded-full bg-white"
        style={{
          height: `${h}px`,
          opacity: playing ? 0.95 : 0.72,
        }}
      />
    ))}
  </div>
);

interface NotchHeaderProps {
  left: React.ReactNode;
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
}

export const NotchHeader: React.FC<NotchHeaderProps> = ({
  left,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
}) => (
  <div className="flex items-center justify-between gap-2 w-full">
    <div className="shrink-0">{left}</div>
    {showDateAndTime && (
      <div className="flex items-center gap-1.5 text-[11.5px] tracking-tight">
        <NotificationRingBadge unreadCount={unreadCount} size={17} />
        <span className="text-white/85 font-normal">{dateLabel}</span>
        <span className="text-white font-bold tabular-nums">{timeLabel}</span>
      </div>
    )}
    <TinyWaveform playing={playing} />
  </div>
);

interface NotchDockProps {
  pages: NotchPage[];
  activePage: NotchPage;
  expanded?: boolean;
  onSelectPage: (p: NotchPage) => void;
  onOpenSettings: () => void;
}

const DOCK_ITEMS: Record<
  NotchPage,
  {
    id: NotchPage;
    label: string;
    activeColor: string;
    icon: React.FC<{ className?: string }>;
  }
> = {
  music: { id: 'music', label: 'Música', activeColor: '#f43f5e', icon: Music },
  pomodoro: { id: 'pomodoro', label: 'Pomodoro', activeColor: '#a855f7', icon: Timer },
  notifications: {
    id: 'notifications',
    label: 'Notificaciones',
    activeColor: '#38bdf8',
    icon: Bell,
  },
  calendar: {
    id: 'calendar',
    label: 'Calendario',
    activeColor: '#ef4444',
    icon: CalendarDays,
  },
  system: {
    id: 'system',
    label: 'Sistema',
    activeColor: '#06b6d4',
    icon: SlidersHorizontal,
  },
  control: {
    id: 'control',
    label: 'Control',
    activeColor: '#ffffff',
    icon: Wifi,
  },
  shelf: { id: 'shelf', label: 'Archivos', activeColor: '#f59e0b', icon: Inbox },
  todo: { id: 'todo', label: 'Tareas', activeColor: '#22c55e', icon: ListChecks },
};

export const NotchDock: React.FC<NotchDockProps> = ({
  pages,
  activePage,
  expanded = true,
  onSelectPage,
  onOpenSettings,
}) => {
  const [dockOpen, setDockOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const visibleItems = pages.map((id) => DOCK_ITEMS[id]).filter(Boolean);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openDock = () => {
    clearCloseTimer();
    setDockOpen(true);
  };

  const scheduleCloseDock = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setDockOpen(false);
      closeTimerRef.current = null;
    }, 110);
  };

  // Reset cleanly to dots whenever the notch collapses
  useEffect(() => {
    if (!expanded) {
      clearCloseTimer();
      setDockOpen(false);
    }
  }, [expanded]);

  useEffect(() => () => clearCloseTimer(), []);

  return (
    <div className="flex items-center justify-center pt-1 h-[26px] shrink-0">
      <div
        className="relative inline-flex items-center justify-center h-[24px]"
        onMouseLeave={scheduleCloseDock}
      >
        {/* Default State: Crisp active-page indicator dots */}
        <div
          onMouseEnter={openDock}
          className="absolute inset-y-0 left-1/2 -translate-x-1/2 flex items-center justify-center gap-[5px] px-7 cursor-pointer"
          style={{
            opacity: dockOpen ? 0 : 1,
            transform: dockOpen ? 'scale(0.72)' : 'scale(1)',
            pointerEvents: dockOpen ? 'none' : 'auto',
            transition: dockOpen
              ? 'opacity 120ms ease, transform 180ms cubic-bezier(0.4, 0, 0.2, 1)'
              : 'opacity 190ms ease 55ms, transform 250ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {visibleItems.map((item) => {
            const active = item.id === activePage;
            return (
              <span
                key={item.id}
                className="block rounded-full"
                style={{
                  width: active ? '16px' : '4px',
                  height: '4px',
                  backgroundColor: active ? '#ffffff' : 'rgba(255, 255, 255, 0.35)',
                  transition: 'width 240ms cubic-bezier(0.22, 1, 0.36, 1), background-color 200ms ease',
                }}
              />
            );
          })}
        </div>

        {/* Hovered State: Animated floating dark icon dock pill */}
        <div
          onMouseEnter={openDock}
          className="inline-flex items-center gap-2.5 px-3 py-1 rounded-full bg-[#161618] border border-white/[0.06] shadow-[0_4px_14px_rgba(0,0,0,0.45)]"
          style={{
            opacity: dockOpen ? 1 : 0,
            transform: dockOpen ? 'scaleX(1) scaleY(1) translateY(0px)' : 'scaleX(0.46) scaleY(0.72) translateY(1px)',
            pointerEvents: dockOpen ? 'auto' : 'none',
            transformOrigin: 'center center',
            transition: dockOpen
              ? 'opacity 180ms ease, transform 280ms cubic-bezier(0.22, 1.18, 0.36, 1)'
              : 'opacity 140ms ease, transform 210ms cubic-bezier(0.4, 0, 0.2, 1)',
          }}
        >
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const active = item.id === activePage;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onSelectPage(item.id);
                }}
                className="p-0.5 cursor-pointer outline-none focus:outline-none focus-visible:outline-none transition-transform duration-150 hover:scale-115 active:scale-95"
                style={{ color: active ? item.activeColor : 'rgba(255,255,255,0.48)' }}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
          <span className="w-[1px] h-3 bg-white/12 mx-0.5" />
          <button
            type="button"
            title="Configuración"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenSettings();
            }}
            className="p-0.5 cursor-pointer outline-none focus:outline-none focus-visible:outline-none transition-transform duration-150 hover:scale-115 active:scale-95 text-white/50 hover:text-white"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
