import React, { useMemo, useState } from 'react';
import { Bell, BellOff, Check, Settings2, Trash2, X } from 'lucide-react';
import type { DesktopNotification } from '../shared/types';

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

function normalizeAppLabel(appName: string): string {
  const clean = (appName || 'Sistema').trim();
  return clean.length > 0 ? clean : 'Sistema';
}

function getAppMonogram(appName: string): string {
  const clean = normalizeAppLabel(appName);
  const words = clean.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  notifications,
  popupsEnabled,
  nowMs,
  onDismiss,
  onClearAll,
  onTogglePopups,
  onOpenSettings,
}) => {
  const [selectedApp, setSelectedApp] = useState<string>('Todas');

  const appGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of notifications) {
      const label = normalizeAppLabel(n.appName);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const list: Array<{ label: string; count: number }> = [
      { label: 'Todas', count: notifications.length },
    ];
    for (const [label, count] of counts.entries()) {
      list.push({ label, count });
    }
    return list;
  }, [notifications]);

  const activeFilter = appGroups.some((g) => g.label === selectedApp) ? selectedApp : 'Todas';

  const filtered = useMemo(() => {
    if (activeFilter === 'Todas') return notifications;
    return notifications.filter((n) => normalizeAppLabel(n.appName) === activeFilter);
  }, [notifications, activeFilter]);

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      {/* Row 1: N3 Agrupada Pro solid app filter capsules (NotchNook Pro style) + quiet utility actions */}
      <div className="flex items-center justify-between gap-2 pb-1.5 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0">
          {appGroups.map((g) => {
            const isOn = activeFilter === g.label;
            return (
              <button
                key={g.label}
                type="button"
                onClick={() => setSelectedApp(g.label)}
                className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold shrink-0 max-w-[126px] truncate cursor-pointer transition active:scale-95 outline-none ${
                  isOn
                    ? 'bg-white text-black'
                    : 'bg-[#1a1a1d] hover:bg-[#242429] text-white/70 hover:text-white'
                }`}
              >
                <span>{g.label}</span>
                {g.count > 0 && (
                  <span className="opacity-60 ml-1 tabular-nums">{g.count}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onTogglePopups}
            title={popupsEnabled ? 'Silenciar avisos en la isla' : 'Activar avisos en la isla'}
            className={`w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition outline-none ${
              !popupsEnabled
                ? 'bg-white text-black'
                : 'text-white/45 hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            {popupsEnabled ? <Bell className="w-3 h-3" /> : <BellOff className="w-3 h-3" />}
          </button>

          {notifications.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              title="Limpiar todas las notificaciones"
              className="w-6 h-6 rounded-full text-white/45 hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer transition outline-none"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            title="Configurar notificaciones"
            className="w-6 h-6 rounded-full text-white/45 hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer transition outline-none"
          >
            <Settings2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Body: Full-width borderless flat rows directly on pure #000000 OLED (zero static cards!) */}
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col justify-center">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 text-center py-2">
            <span className="w-8 h-8 rounded-full bg-[#161619] flex items-center justify-center text-white/45">
              <Check className="w-4 h-4" />
            </span>
            <div className="text-[12.5px] font-medium text-white/80 leading-tight">
              Todo al día
            </div>
            <div className="text-[10.5px] text-white/40 leading-tight">
              {!popupsEnabled
                ? 'Avisos silenciados en la isla'
                : 'Sin notificaciones pendientes'}
            </div>
          </div>
        ) : (
          <div className="h-full overflow-y-auto nusa-scroll space-y-0.5 pr-0.5">
            {filtered.map((n, idx) => (
              <div
                key={n.id}
                className="anim-row group px-2 py-1.5 rounded-xl hover:bg-[#141417] flex items-center gap-2.5 transition"
                style={{ animationDelay: `${Math.min(idx, 5) * 28}ms` }}
              >
                <span
                  className={`w-7 h-7 rounded-full bg-[#1a1a1d] text-[9.5px] font-bold flex items-center justify-center shrink-0 tracking-tight ${
                    !n.read ? 'text-white' : 'text-white/45'
                  }`}
                >
                  {getAppMonogram(n.appName)}
                </span>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-semibold text-white truncate leading-tight">
                      {n.title}
                    </span>
                    <span className="text-[9.5px] text-white/35 shrink-0 tabular-nums group-hover:hidden">
                      {formatRelativeTime(n.timestamp, nowMs)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDismiss(n.id)}
                      title="Descartar"
                      className="hidden group-hover:flex text-white/45 hover:text-white cursor-pointer transition shrink-0 outline-none"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="text-[10.5px] text-white/50 truncate leading-tight mt-0.5">
                    {n.body || normalizeAppLabel(n.appName)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
