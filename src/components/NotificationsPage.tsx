import React from 'react';
import { Bell, BellOff, Settings2, Trash2, X } from 'lucide-react';
import type { DesktopNotification } from '../shared/types';
import { NotchHeader } from './NotchAtoms';

interface NotificationsPageProps {
  notifications: DesktopNotification[];
  unreadCount: number;
  popupsEnabled: boolean;
  nowMs: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
  onDismiss: (id: string) => void;
  onClearAll: () => void;
  onTogglePopups: () => void;
  onOpenSettings: () => void;
}

function formatRelativeTime(ts: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'ahora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h`;
  const diffD = Math.floor(diffH / 24);
  return `${diffD}d`;
}

function getAppMonogram(appName: string): string {
  const clean = (appName || 'OS').trim();
  const words = clean.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  notifications,
  unreadCount,
  popupsEnabled,
  nowMs,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
  onDismiss,
  onClearAll,
  onTogglePopups,
  onOpenSettings,
}) => (
  <div className="nusa-fade flex flex-col justify-between h-full">
    <NotchHeader
      left={<span className="text-[14px] font-bold text-white">Notificaciones</span>}
      unreadCount={unreadCount}
      dateLabel={dateLabel}
      timeLabel={timeLabel}
      showDateAndTime={showDateAndTime}
      playing={playing}
    />

    <div className="flex items-stretch gap-3 flex-1 mt-2 min-h-0">
      {/* Left: Spatial Monochrome Editorial Summary (zero outer box) */}
      <div className="w-[32%] flex flex-col justify-between py-0.5 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[30px] font-bold text-white leading-none tracking-tight tabular-nums">
              {notifications.length}
            </span>
            <button
              type="button"
              onClick={onTogglePopups}
              title={popupsEnabled ? 'Silenciar avisos en la isla' : 'Activar avisos en la isla'}
              className={`w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition outline-none ${
                popupsEnabled
                  ? 'bg-[#18181b] text-white/85 hover:bg-white/[0.16]'
                  : 'bg-white text-black hover:brightness-95'
              }`}
            >
              {popupsEnabled ? (
                <Bell className="w-3 h-3" />
              ) : (
                <BellOff className="w-3 h-3" />
              )}
            </button>
          </div>
          <div className="text-[10.5px] text-white/45 mt-1">
            {!popupsEnabled
              ? 'Silenciadas'
              : unreadCount > 0
                ? `${unreadCount} sin leer`
                : 'Al día'}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={notifications.length === 0}
            onClick={onClearAll}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-[#18181b] hover:bg-white/[0.15] text-white/85 disabled:opacity-35 disabled:hover:bg-[#18181b] disabled:cursor-not-allowed cursor-pointer transition outline-none"
          >
            <Trash2 className="w-2.5 h-2.5" />
            Limpiar
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Configurar notificaciones"
            className="w-6 h-6 rounded-full bg-[#18181b] hover:bg-white/[0.15] text-white/60 hover:text-white flex items-center justify-center cursor-pointer transition outline-none"
          >
            <Settings2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Right: Titanium Monochrome Floating Pill Feed (no nested boxes!) */}
      <div className="flex-1 min-w-0 flex flex-col justify-center overflow-hidden">
        {notifications.length === 0 ? (
          <div className="h-full rounded-2xl bg-[#141416] flex flex-col items-center justify-center gap-1 text-white/35">
            <Bell className="w-4 h-4 text-white/30" />
            <span className="text-[11px]">Sin notificaciones</span>
          </div>
        ) : (
          <div className="h-full overflow-y-auto nusa-scroll space-y-1.5 pr-0.5">
            {notifications.map((n, idx) => (
              <div
                key={n.id}
                className="anim-row group flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl bg-[#141416] hover:bg-[#1c1c20] transition"
                style={{ animationDelay: `${Math.min(idx, 5) * 35}ms` }}
              >
                <span className="relative w-6 h-6 rounded-lg bg-white/[0.08] text-white text-[9.5px] font-bold flex items-center justify-center shrink-0 tracking-tight">
                  {getAppMonogram(n.appName)}
                  {!n.read && (
                    <span className="absolute -top-[2px] -right-[2px] w-[5px] h-[5px] rounded-full bg-white ring-1 ring-[#141416]" />
                  )}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-semibold text-white truncate leading-tight">
                      {n.title}
                    </span>
                    <span className="text-[9px] text-white/35 shrink-0 tabular-nums">
                      {formatRelativeTime(n.timestamp, nowMs)}
                    </span>
                  </div>
                  <div className="text-[10px] text-white/50 truncate leading-tight mt-0.5">
                    {n.body || n.appName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(n.id)}
                  title="Descartar"
                  className="opacity-0 group-hover:opacity-100 text-white/40 hover:text-white cursor-pointer transition shrink-0 outline-none"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  </div>
);
