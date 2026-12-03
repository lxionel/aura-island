import React, { useEffect, useState } from 'react';
import {
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Inbox,
  Info,
  LayoutGrid,
  ListChecks,
  Music,
  Power,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sun,
  Timer,
  Trash2,
  Volume2,
  Wifi,
} from 'lucide-react';
import {
  ALL_NOTCH_PAGES,
  sanitizeEnabledPages,
  type AuraSettings,
  type BrightnessState,
  type DesktopNotification,
  type IslandShape,
  type NotchPage,
  type NotchScale,
  type UpdateState,
  type VolumeState,
} from '../shared/types';

type Section = 'general' | 'tabs' | 'music' | 'notifications' | 'pomodoro' | 'about';

const SIDEBAR: Array<{
  id: Section;
  label: string;
  bg: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'general', label: 'General', bg: '#636366', icon: Settings },
  { id: 'tabs', label: 'Pestañas', bg: '#6366f1', icon: LayoutGrid },
  { id: 'music', label: 'Música y letras', bg: '#f43f5e', icon: Music },
  { id: 'notifications', label: 'Notificaciones y HUD', bg: '#0ea5e9', icon: Bell },
  { id: 'pomodoro', label: 'Pomodoro', bg: '#8b5cf6', icon: Timer },
  { id: 'about', label: 'Acerca de', bg: '#64748b', icon: Info },
];

const TAB_CATALOG: Record<
  NotchPage,
  {
    title: string;
    subtitle: string;
    bg: string;
    icon: React.FC<{ className?: string }>;
  }
> = {
  music: {
    title: 'Música y letras',
    subtitle: 'Reproductor multimedia y letras sincronizadas',
    bg: '#f43f5e',
    icon: Music,
  },
  pomodoro: {
    title: 'Pomodoro',
    subtitle: 'Temporizador de enfoque y descansos en vivo',
    bg: '#8b5cf6',
    icon: Timer,
  },
  notifications: {
    title: 'Notificaciones',
    subtitle: 'Historial y avisos recientes del escritorio',
    bg: '#0ea5e9',
    icon: Bell,
  },
  calendar: {
    title: 'Calendario',
    subtitle: 'Mini calendario mensual y recordatorios por día',
    bg: '#ef4444',
    icon: CalendarDays,
  },
  system: {
    title: 'Sistema',
    subtitle: 'Monitor de CPU, RAM, batería y controles rápidos',
    bg: '#06b6d4',
    icon: SlidersHorizontal,
  },
  control: {
    title: 'Centro de control',
    subtitle: 'Wi-Fi, Bluetooth, energía, pantalla activa y bloqueo',
    bg: '#3b82f6',
    icon: Wifi,
  },
  shelf: {
    title: 'Archivos',
    subtitle: 'Zona rápida para soltar, abrir o arrastrar archivos',
    bg: '#f59e0b',
    icon: Inbox,
  },
  todo: {
    title: 'Tareas',
    subtitle: 'Lista diaria de pendientes y progreso',
    bg: '#22c55e',
    icon: ListChecks,
  },
};

const GreenToggle: React.FC<{
  checked: boolean;
  disabled?: boolean;
  title?: string;
  onChange: (v: boolean) => void;
}> = ({ checked, disabled = false, title, onChange }) => (
  <button
    type="button"
    disabled={disabled}
    title={title}
    onClick={() => !disabled && onChange(!checked)}
    className={`w-10 h-6 rounded-full p-0.5 transition shrink-0 flex items-center ${
      disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
    }`}
    style={{ background: checked ? '#22c55e' : 'rgba(255,255,255,0.16)' }}
  >
    <span
      className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
        checked ? 'translate-x-4' : 'translate-x-0'
      }`}
    />
  </button>
);

export const SettingsWindowApp: React.FC = () => {
  const [section, setSection] = useState<Section>('general');
  const [platform, setPlatform] = useState('linux');
  const [autostart, setAutostart] = useState(false);
  const [settings, setSettings] = useState<AuraSettings | null>(null);
  const [notifications, setNotifications] = useState<DesktopNotification[]>([]);
  const [volume, setVolume] = useState<VolumeState>({ level: 50, muted: false, available: true });
  const [brightness, setBrightness] = useState<BrightnessState>({ level: 70, available: true });
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);

  useEffect(() => {
    if (!window.auraAPI) return;
    window.auraAPI.getSnapshot().then((snap) => {
      setPlatform(snap.platform);
      setAutostart(snap.autostart);
      setSettings(snap.settings);
      setNotifications(snap.notifications || []);
      setVolume(snap.volume);
      setBrightness(snap.brightness);
      if (snap.update) setUpdateState(snap.update);
    });
    window.auraAPI.getUpdateState?.().then((u) => {
      if (u) setUpdateState(u);
    });

    const unsubs = [
      window.auraAPI.onSettingsChange((s) => setSettings(s)),
      window.auraAPI.onSettingsSection((sec) => {
        if (SIDEBAR.some((i) => i.id === sec)) setSection(sec as Section);
      }),
      window.auraAPI.onNotificationsList((list) => setNotifications(list)),
      window.auraAPI.onVolumeUpdate((v) => setVolume(v)),
      window.auraAPI.onBrightnessUpdate((b) => setBrightness(b)),
      ...(window.auraAPI.onUpdateState
        ? [window.auraAPI.onUpdateState((u) => setUpdateState(u))]
        : []),
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  const updateSetting = async (patch: Partial<AuraSettings>) => {
    if (!settings) return;
    const optimistic = { ...settings, ...patch };
    setSettings(optimistic);
    const saved = await window.auraAPI?.saveSettings(patch);
    if (saved) setSettings(saved);
  };

  const row = (
    title: string,
    subtitle: string | null,
    control: React.ReactNode,
  ) => (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div>
        <div className="text-[13px] font-medium text-white">{title}</div>
        {subtitle && <div className="text-[11px] text-white/45 mt-0.5">{subtitle}</div>}
      </div>
      {control}
    </div>
  );

  return (
    <div className="w-full h-full flex rounded-2xl overflow-hidden bg-[#1e1e20] border border-white/[0.1] shadow-2xl select-none">
      {/* Left Sidebar (macOS Settings aesthetic from Image 9) */}
      <aside className="w-[196px] bg-[#161618] border-r border-white/[0.06] flex flex-col">
        {/* Draggable Top Bar + macOS Close Dot */}
        <div className="drag-region flex items-center gap-2 px-4 pt-3.5 pb-3">
          <button
            type="button"
            onClick={() => window.auraAPI?.closeSettingsWindow()}
            title="Cerrar configuración"
            className="no-drag w-3 h-3 rounded-full bg-[#ff5f57] hover:brightness-110 cursor-pointer transition"
          />
          <span className="text-[11px] font-semibold text-white/45 ml-1">Aura Island</span>
        </div>

        <nav className="flex-1 px-2.5 space-y-0.5 overflow-y-auto nusa-scroll">
          {SIDEBAR.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12.5px] font-medium cursor-pointer transition ${
                  active ? 'bg-white/[0.1] text-white' : 'text-white/70 hover:bg-white/[0.05]'
                }`}
              >
                <span
                  className="w-5 h-5 rounded-md flex items-center justify-center shrink-0 text-white"
                  style={{ background: item.bg }}
                >
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <span className="truncate">{item.label}</span>
                {item.id === 'general' &&
                  (updateState?.phase === 'available' || updateState?.phase === 'downloaded') && (
                    <span className="ml-auto w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={() => window.auraAPI?.quitApp()}
            className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 cursor-pointer transition"
          >
            <Power className="w-3.5 h-3.5" />
            Salir de Aura Island
          </button>
        </div>
      </aside>

      {/* Right Content Panel */}
      <main className="flex-1 flex flex-col min-w-0 bg-[#1e1e20]">
        <div className="drag-region px-6 pt-5 pb-3">
          <h1 className="text-[18px] font-bold text-white">
            {SIDEBAR.find((s) => s.id === section)?.label}
          </h1>
        </div>

        <div className="flex-1 overflow-y-auto px-6 pb-6 space-y-5 nusa-scroll">
          {!settings ? (
            <div className="text-xs text-white/40 py-8">Cargando…</div>
          ) : (
            <>
              {section === 'general' && (
                <>
                  <div>
                    <div className="text-[11px] font-medium text-white/45 mb-1.5 px-1">Inicio</div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06]">
                      {row(
                        platform === 'win32' ? 'Iniciar con Windows' : 'Iniciar con Linux',
                        'Mantiene Aura Island ejecutándose al iniciar sesión',
                        <GreenToggle
                          checked={autostart}
                          onChange={async (v) => {
                            const res = await window.auraAPI?.setAutostart(v);
                            if (typeof res === 'boolean') setAutostart(res);
                          }}
                        />,
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-medium text-white/45 mb-1.5 px-1">
                      Actualizaciones
                    </div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] px-4 py-3 space-y-2.5">
                      {(() => {
                        const up = updateState;
                        const phase = up?.phase || 'idle';
                        const curVer = up?.currentVersion || '2.0.3';
                        const nextVer = up?.latestVersion || '';
                        const sizeMb =
                          up && up.assetSizeBytes > 0
                            ? `${(up.assetSizeBytes / (1024 * 1024)).toFixed(1)} MB`
                            : '';

                        const titleText =
                          phase === 'checking'
                            ? 'Buscando actualizaciones…'
                            : phase === 'available'
                              ? `Nueva versión v${nextVer} disponible`
                              : phase === 'downloading'
                                ? `Descargando v${nextVer}… ${up?.progressPct ?? 0}%`
                                : phase === 'downloaded'
                                  ? `v${nextVer} lista para instalar`
                                  : phase === 'installing'
                                    ? 'Aplicando actualización…'
                                    : phase === 'up-to-date'
                                      ? `Estás al día (v${curVer})`
                                      : phase === 'error'
                                        ? 'Error al buscar actualizaciones'
                                        : `Aura Island v${curVer}`;

                        const subText =
                          phase === 'available'
                            ? `${up?.assetName || 'Instalador'}${sizeMb ? ` · ${sizeMb}` : ''}`
                            : phase === 'downloaded'
                              ? up?.installMode === 'nsis' || up?.installMode === 'appimage'
                                ? 'Se actualizará y reiniciará automáticamente.'
                                : up?.installMode === 'package'
                                  ? 'Se abrirá el instalador del sistema para completar.'
                                  : 'Descargada en tu carpeta Descargas.'
                              : phase === 'error'
                                ? up?.error || 'Revisa tu conexión a internet.'
                                : 'Comprueba automáticamente nuevas versiones en GitHub.';

                        const installLabel =
                          up?.installMode === 'nsis' || up?.installMode === 'appimage'
                            ? 'Instalar y reiniciar'
                            : up?.installMode === 'package'
                              ? 'Abrir instalador'
                              : 'Ver en carpeta';

                        return (
                          <>
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-[13px] font-medium text-white flex items-center gap-1.5">
                                  {phase === 'up-to-date' && (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                  )}
                                  <span className="truncate">{titleText}</span>
                                </div>
                                <div className="text-[11px] text-white/45 mt-0.5 truncate">
                                  {subText}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {(phase === 'available' || phase === 'downloaded') && (
                                  <button
                                    type="button"
                                    onClick={() => window.auraAPI?.openReleasePage()}
                                    title="Ver cambios en GitHub"
                                    className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/70 hover:text-white cursor-pointer transition"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </button>
                                )}

                                {phase === 'available' ? (
                                  <button
                                    type="button"
                                    onClick={() => void window.auraAPI?.downloadUpdate()}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-semibold bg-white text-black hover:bg-white/90 cursor-pointer transition"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Actualizar
                                  </button>
                                ) : phase === 'downloaded' ? (
                                  <button
                                    type="button"
                                    onClick={() => void window.auraAPI?.installUpdate()}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-semibold bg-emerald-500 text-black hover:bg-emerald-400 cursor-pointer transition"
                                  >
                                    {installLabel}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={
                                      phase === 'checking' ||
                                      phase === 'downloading' ||
                                      phase === 'installing'
                                    }
                                    onClick={() => void window.auraAPI?.checkForUpdates()}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-medium bg-white/[0.08] hover:bg-white/[0.15] text-white disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition"
                                  >
                                    <RefreshCw
                                      className={`w-3.5 h-3.5 ${
                                        phase === 'checking' || phase === 'installing'
                                          ? 'animate-spin'
                                          : ''
                                      }`}
                                    />
                                    {phase === 'downloading'
                                      ? `${up?.progressPct ?? 0}%`
                                      : phase === 'checking'
                                        ? 'Buscando'
                                        : 'Buscar'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {phase === 'downloading' && (
                              <div className="w-full h-1.5 rounded-full bg-white/[0.1] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-white transition-all duration-150"
                                  style={{ width: `${Math.max(3, up?.progressPct ?? 0)}%` }}
                                />
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-medium text-white/45 mb-1.5 px-1">
                      Isla dinámica
                    </div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06]">
                      <div className="px-4 py-3">
                        <div className="text-[13px] font-medium text-white">Forma de la isla</div>
                        <div className="text-[11px] text-white/45 mt-0.5 mb-2.5">
                          Elige entre notch pegado al borde superior o píldora circular flotante
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {(
                            [
                              {
                                val: 'notch' as IslandShape,
                                title: 'Notch clásico',
                                sub: 'Pegado arriba',
                              },
                              {
                                val: 'pill' as IslandShape,
                                title: 'Píldora circular',
                                sub: 'Flotante redondeada',
                              },
                            ]
                          ).map((item) => {
                            const active = (settings.islandShape || 'notch') === item.val;
                            return (
                              <button
                                key={item.val}
                                type="button"
                                onClick={() => updateSetting({ islandShape: item.val })}
                                className={`flex flex-col items-center gap-2 p-2.5 rounded-xl border text-center cursor-pointer transition ${
                                  active
                                    ? 'bg-white/[0.12] border-white/30 text-white'
                                    : 'bg-black/30 border-white/[0.06] text-white/55 hover:text-white/85 hover:border-white/15'
                                }`}
                              >
                                <div className="w-full h-9 rounded-lg bg-white/[0.06] relative flex justify-center overflow-hidden">
                                  {item.val === 'notch' ? (
                                    <div className="w-16 h-4 bg-black rounded-b-lg" />
                                  ) : (
                                    <div className="w-16 h-4 bg-black rounded-full mt-1.5 border border-white/15" />
                                  )}
                                </div>
                                <div>
                                  <div className="text-[11.5px] font-semibold leading-tight">
                                    {item.title}
                                  </div>
                                  <div className="text-[10px] text-white/45 mt-0.5">{item.sub}</div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="px-4 py-3">
                        <div className="text-[13px] font-medium text-white">Tamaño</div>
                        <div className="text-[11px] text-white/45 mt-0.5 mb-2.5">
                          Escala visual de la isla para tu pantalla
                        </div>
                        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-black/35">
                          {(
                            [
                              ['auto', 'Auto'],
                              ['100', '100%'],
                              ['115', '115%'],
                              ['130', '130%'],
                            ] as Array<[NotchScale, string]>
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => updateSetting({ size: val })}
                              className={`py-1 rounded-md text-[11.5px] font-medium cursor-pointer transition ${
                                settings.size === val
                                  ? 'bg-white/[0.16] text-white'
                                  : 'text-white/50 hover:text-white/80'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {row(
                        'Abrir al pasar el cursor',
                        'Despliega la isla automáticamente al acercar el cursor',
                        <GreenToggle
                          checked={settings.hoverToExpand}
                          onChange={(v) => updateSetting({ hoverToExpand: v })}
                        />,
                      )}
                      {row(
                        'Isla compacta',
                        'Una isla más compacta cuando está cerrada',
                        <GreenToggle
                          checked={settings.minimalNotch}
                          onChange={(v) => updateSetting({ minimalNotch: v })}
                        />,
                      )}
                      {row(
                        'Ojos interactivos',
                        'Muestra ojos animados en la isla cuando está cerrada',
                        <GreenToggle
                          checked={settings.mascotEyes}
                          onChange={(v) => updateSetting({ mascotEyes: v })}
                        />,
                      )}
                      {row(
                        'Fecha y hora',
                        'Muestra fecha y hora (12 h) en la cabecera de la isla',
                        <GreenToggle
                          checked={settings.showDateAndTime}
                          onChange={(v) => updateSetting({ showDateAndTime: v })}
                        />,
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-medium text-white/45 mb-1.5 px-1">Sonidos</div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.06]">
                      {row(
                        'Sonidos de aviso',
                        'Notificaciones, conexión/batería baja y fin de Pomodoro',
                        <GreenToggle
                          checked={settings.reminderSounds}
                          onChange={(v) => updateSetting({ reminderSounds: v })}
                        />,
                      )}
                    </div>
                  </div>
                </>
              )}

              {section === 'tabs' &&
                (() => {
                  const enabled = sanitizeEnabledPages(settings.enabledPages);
                  const hidden = ALL_NOTCH_PAGES.filter((p) => !enabled.includes(p));
                  const isDefault =
                    enabled.length === ALL_NOTCH_PAGES.length &&
                    enabled.every((p, i) => p === ALL_NOTCH_PAGES[i]);

                  const toggleTab = (id: NotchPage, nextOn: boolean) => {
                    if (nextOn) {
                      if (enabled.includes(id)) return;
                      updateSetting({ enabledPages: [...enabled, id] });
                    } else {
                      if (enabled.length <= 1) return;
                      updateSetting({ enabledPages: enabled.filter((p) => p !== id) });
                    }
                  };

                  const moveTab = (idx: number, dir: -1 | 1) => {
                    const target = idx + dir;
                    if (target < 0 || target >= enabled.length) return;
                    const copy = [...enabled];
                    [copy[idx], copy[target]] = [copy[target], copy[idx]];
                    updateSetting({ enabledPages: copy });
                  };

                  return (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="text-[11.5px] text-white/55">
                          Elige qué pestañas aparecen en la isla y su orden al deslizar.
                        </span>
                        {!isDefault && (
                          <button
                            type="button"
                            onClick={() => updateSetting({ enabledPages: [...ALL_NOTCH_PAGES] })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.08] hover:bg-white/[0.15] text-white/80 hover:text-white cursor-pointer transition shrink-0"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restaurar
                          </button>
                        )}
                      </div>

                      <div>
                        <div className="text-[11px] font-medium text-white/45 mb-1.5 px-1">
                          Pestañas activas ({enabled.length})
                        </div>
                        <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06]">
                          {enabled.map((id, idx) => {
                            const meta = TAB_CATALOG[id];
                            const Icon = meta.icon;
                            const isOnlyOne = enabled.length <= 1;
                            return (
                              <div
                                key={id}
                                className="flex items-center justify-between gap-3 px-4 py-2.5"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span
                                    className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-white"
                                    style={{ background: meta.bg }}
                                  >
                                    <Icon className="w-4 h-4" />
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-[13px] font-medium text-white truncate">
                                      {meta.title}
                                    </div>
                                    <div className="text-[11px] text-white/45 truncate">
                                      {meta.subtitle}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <div className="flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => moveTab(idx, -1)}
                                      title="Mover antes"
                                      className="p-1 rounded-md text-white/55 hover:text-white hover:bg-white/10 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer transition"
                                    >
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === enabled.length - 1}
                                      onClick={() => moveTab(idx, 1)}
                                      title="Mover después"
                                      className="p-1 rounded-md text-white/55 hover:text-white hover:bg-white/10 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer transition"
                                    >
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                  <GreenToggle
                                    checked={true}
                                    disabled={isOnlyOne}
                                    title={
                                      isOnlyOne
                                        ? 'Debe quedar al menos 1 pestaña activa'
                                        : `Ocultar ${meta.title}`
                                    }
                                    onChange={(v) => toggleTab(id, v)}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {hidden.length > 0 && (
                        <div>
                          <div className="text-[11px] font-medium text-white/45 mb-1.5 px-1">
                            Pestañas ocultas ({hidden.length})
                          </div>
                          <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] divide-y divide-white/[0.06]">
                            {hidden.map((id) => {
                              const meta = TAB_CATALOG[id];
                              const Icon = meta.icon;
                              return (
                                <div
                                  key={id}
                                  className="flex items-center justify-between gap-3 px-4 py-2.5 opacity-75 hover:opacity-100 transition"
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <span
                                      className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-white/85"
                                      style={{ background: meta.bg }}
                                    >
                                      <Icon className="w-4 h-4" />
                                    </span>
                                    <div className="min-w-0">
                                      <div className="text-[13px] font-medium text-white/85 truncate">
                                        {meta.title}
                                      </div>
                                      <div className="text-[11px] text-white/40 truncate">
                                        {meta.subtitle}
                                      </div>
                                    </div>
                                  </div>
                                  <GreenToggle
                                    checked={false}
                                    title={`Activar ${meta.title}`}
                                    onChange={(v) => toggleTab(id, v)}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

              {section === 'music' && (
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06]">
                  {row(
                    'Vista dividida de letras (LRCLIB)',
                    'Muestra letras sincronizadas a la derecha con brillo de la portada',
                    <GreenToggle
                      checked={settings.showLyricsPanel}
                      onChange={(v) => updateSetting({ showLyricsPanel: v })}
                    />,
                  )}
                </div>
              )}

              {section === 'notifications' && (
                <div className="space-y-4">
                  <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06]">
                    {row(
                      'HUD de Volumen, Brillo y Notificaciones',
                      'Muestra avisos breves en el notch al usar tus teclas o recibir notificaciones',
                      <GreenToggle
                        checked={settings.showHudPopups}
                        onChange={(v) => updateSetting({ showHudPopups: v })}
                      />,
                    )}
                    <div className="px-4 py-3 space-y-2.5">
                      <div className="flex items-center gap-3">
                        <Volume2 className="w-4 h-4 text-white/70 shrink-0" />
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={volume.muted ? 0 : volume.level}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setVolume((prev) => ({ ...prev, level: val, muted: val === 0 }));
                            void window.auraAPI?.setVolume(val);
                          }}
                          className="nusa-scrubber flex-1"
                          style={{
                            background: `linear-gradient(to right, #ffffff ${volume.muted ? 0 : volume.level}%, rgba(255,255,255,0.2) ${volume.muted ? 0 : volume.level}%)`,
                            height: '4px',
                            borderRadius: '9999px',
                          }}
                        />
                        <span className="text-xs text-white/70 w-9 text-right tabular-nums">
                          {volume.level}%
                        </span>
                      </div>

                      <div className="flex items-center gap-3">
                        <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                        <input
                          type="range"
                          min={5}
                          max={100}
                          value={brightness.level}
                          disabled={!brightness.available}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setBrightness((prev) => ({ ...prev, level: val }));
                            void window.auraAPI?.setBrightness(val);
                          }}
                          className="nusa-scrubber flex-1 disabled:opacity-40"
                          style={{
                            background: `linear-gradient(to right, #f59e0b ${brightness.level}%, rgba(255,255,255,0.2) ${brightness.level}%)`,
                            height: '4px',
                            borderRadius: '9999px',
                          }}
                        />
                        <span className="text-xs text-white/70 w-9 text-right tabular-nums">
                          {brightness.available ? `${brightness.level}%` : 'N/D'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5 px-1">
                      <span className="text-[11px] font-medium text-white/45">
                        Historial ({notifications.length})
                      </span>
                      <div className="flex items-center gap-2">
                        {notifications.length > 0 && (
                          <button
                            type="button"
                            onClick={() => window.auraAPI?.clearNotifications()}
                            className="inline-flex items-center gap-1 text-[11px] text-white/50 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Limpiar
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06] max-h-44 overflow-y-auto nusa-scroll">
                      {notifications.length === 0 ? (
                        <div className="p-4 text-center text-xs text-white/40">
                          Sin notificaciones recientes.
                        </div>
                      ) : (
                        notifications.map((n) => (
                          <div key={n.id} className="px-3.5 py-2">
                            <div className="text-[10px] font-semibold text-sky-400 uppercase">
                              {n.appName}
                            </div>
                            <div className="text-xs font-medium text-white truncate">{n.title}</div>
                            {n.body && (
                              <div className="text-[11px] text-white/50 truncate">{n.body}</div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {section === 'pomodoro' && (
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06]">
                  {row(
                    'Duración de enfoque (min)',
                    'Minutos por sesión de enfoque',
                    <input
                      type="number"
                      min={5}
                      max={90}
                      value={settings.pomodoroWorkMin}
                      onChange={(e) =>
                        updateSetting({
                          pomodoroWorkMin: Math.max(5, Math.min(90, Number(e.target.value) || 25)),
                        })
                      }
                      className="w-16 rounded-lg bg-black/40 border border-white/10 px-2.5 py-1 text-xs text-white text-center outline-none"
                    />,
                  )}
                  {row(
                    'Descanso corto (min)',
                    'Descanso entre rondas',
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={settings.pomodoroShortMin}
                      onChange={(e) =>
                        updateSetting({
                          pomodoroShortMin: Math.max(1, Math.min(30, Number(e.target.value) || 5)),
                        })
                      }
                      className="w-16 rounded-lg bg-black/40 border border-white/10 px-2.5 py-1 text-xs text-white text-center outline-none"
                    />,
                  )}
                  {row(
                    'Descanso largo (min)',
                    'Pausa larga tras completar todas las rondas',
                    <input
                      type="number"
                      min={5}
                      max={45}
                      value={settings.pomodoroLongMin}
                      onChange={(e) =>
                        updateSetting({
                          pomodoroLongMin: Math.max(5, Math.min(45, Number(e.target.value) || 15)),
                        })
                      }
                      className="w-16 rounded-lg bg-black/40 border border-white/10 px-2.5 py-1 text-xs text-white text-center outline-none"
                    />,
                  )}
                </div>
              )}

              {section === 'about' && (
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-5 space-y-2">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-black border border-white/15 flex items-center justify-center">
                      <Inbox className="w-5 h-5 text-sky-400" />
                    </div>
                    <div>
                      <div className="text-sm font-bold text-white">
                        Aura Island v{updateState?.currentVersion || '2.0.3'}
                      </div>
                      <div className="text-[11px] text-white/50">
                        Isla dinámica de código abierto · Licencia MIT · Linux y Windows
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-white/60 leading-relaxed pt-2">
                    Atajo global: <strong className="text-white">Ctrl + Alt + Espacio</strong> para
                    expandir o contraer desde cualquier aplicación. Rueda del ratón sobre la isla
                    cerrada para ajustar el volumen.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
};
