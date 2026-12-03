import React, { useRef, useState } from 'react';
import {
  Bluetooth,
  BluetoothOff,
  Coffee,
  Crop,
  Gauge,
  Leaf,
  Lock,
  Moon,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type {
  BrightnessState,
  ControlCenterState,
  PowerProfile,
  VolumeState,
} from '../shared/types';
import { NotificationRingBadge } from './NotchAtoms';

interface ControlPageProps {
  control: ControlCenterState;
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
  onToggleWifi: () => Promise<void>;
  onToggleBluetooth: () => Promise<void>;
  onCyclePowerProfile: () => Promise<void>;
  onToggleKeepAwake: () => Promise<void>;
  onToggleDnd: () => void;
  onScreenshot: () => void;
  onLockScreen: () => void;
}

const POWER_META: Record<
  PowerProfile,
  { label: string; icon: React.FC<{ className?: string }> }
> = {
  'power-saver': { label: 'Ahorro', icon: Leaf },
  balanced: { label: 'Equilibrado', icon: Gauge },
  performance: { label: 'Rendimiento', icon: Zap },
};

/** DynamicLake DynaKeys style chrome-free, thumb-free draggable pill slider */
const PillTrack: React.FC<{
  value: number;
  min?: number;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (next: number) => void;
}> = ({ value, min = 0, disabled = false, ariaLabel, onChange }) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const clamped = Math.max(0, Math.min(100, Math.round(value)));

  const computeFromX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    const next = Math.max(min, Math.min(100, Math.round(raw)));
    onChange(next);
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={100}
      aria-valuenow={clamped}
      tabIndex={disabled ? -1 : 0}
      onPointerDown={(e) => {
        if (disabled) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        draggingRef.current = true;
        computeFromX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current || disabled) return;
        computeFromX(e.clientX);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          onChange(Math.min(100, clamped + 5));
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          onChange(Math.max(min, clamped - 5));
        }
      }}
      className={`dk-track flex-1 outline-none ${disabled ? 'opacity-30 cursor-not-allowed' : ''}`}
    >
      <div className="dk-fill" style={{ width: `${clamped}%` }} />
    </div>
  );
};

export const ControlPage: React.FC<ControlPageProps> = ({
  control,
  volume,
  brightness,
  dndEnabled,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  onVolumeChange,
  onToggleMute,
  onBrightnessChange,
  onToggleWifi,
  onToggleBluetooth,
  onCyclePowerProfile,
  onToggleKeepAwake,
  onToggleDnd,
  onScreenshot,
  onLockScreen,
}) => {
  const [busyKey, setBusyKey] = useState<'wifi' | 'bt' | 'power' | null>(null);

  const runBusy = async (key: 'wifi' | 'bt' | 'power', fn: () => Promise<void>) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const powerInfo = control.powerProfile ? POWER_META[control.powerProfile] : null;
  const PowerIcon = powerInfo?.icon || Gauge;
  const volValue = volume.muted ? 0 : volume.level;

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      {/* Clean Borderless Header */}
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[13px] font-bold text-white">Control</span>
        {showDateAndTime && (
          <div className="flex items-center gap-1.5">
            <NotificationRingBadge unreadCount={unreadCount} size={16} />
            <span className="text-white/65">{dateLabel}</span>
            <span className="text-white font-bold tabular-nums">{timeLabel}</span>
          </div>
        )}
        <span className="text-[10.5px] font-medium text-white/45 truncate max-w-[82px] text-right">
          {powerInfo ? powerInfo.label : dndEnabled ? 'Silencio' : 'Activo'}
        </span>
      </div>

      {/* E1 · Apple Nativo: Open 2-column cardless layout directly on pure #000000 OLED */}
      <div className="flex items-center gap-6 my-auto px-1">
        {/* Left: Open Connectivity Rows (Wi-Fi & Bluetooth — flat Apple System Blue #0a84ff when ON, matte #1a1a1d when OFF) */}
        <div className="w-[41%] flex flex-col gap-3.5 min-w-0">
          <button
            type="button"
            disabled={!control.wifiAvailable || busyKey === 'wifi'}
            onClick={() => void runBusy('wifi', onToggleWifi)}
            className="flex items-center gap-3 text-left group cursor-pointer outline-none disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span
              className={`w-[34px] h-[34px] rounded-full shrink-0 flex items-center justify-center transition active:scale-95 ${
                control.wifiEnabled
                  ? 'bg-[#0a84ff] text-white group-hover:brightness-110'
                  : 'bg-[#1a1a1d] text-white/45 group-hover:bg-[#242428] group-hover:text-white/80'
              }`}
            >
              {control.wifiEnabled ? (
                <Wifi className="w-4 h-4" />
              ) : (
                <WifiOff className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-semibold text-white leading-tight">Wi-Fi</div>
              <div className="text-[10.5px] text-white/45 truncate leading-tight mt-0.5">
                {busyKey === 'wifi'
                  ? 'Cambiando…'
                  : !control.wifiAvailable
                    ? 'No disponible'
                    : control.wifiEnabled
                      ? control.wifiSsid || 'Conectado'
                      : 'Desactivado'}
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={!control.bluetoothAvailable || busyKey === 'bt'}
            onClick={() => void runBusy('bt', onToggleBluetooth)}
            className="flex items-center gap-3 text-left group cursor-pointer outline-none disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span
              className={`w-[34px] h-[34px] rounded-full shrink-0 flex items-center justify-center transition active:scale-95 ${
                control.bluetoothEnabled
                  ? 'bg-[#0a84ff] text-white group-hover:brightness-110'
                  : 'bg-[#1a1a1d] text-white/45 group-hover:bg-[#242428] group-hover:text-white/80'
              }`}
            >
              {control.bluetoothEnabled ? (
                <Bluetooth className="w-4 h-4" />
              ) : (
                <BluetoothOff className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-semibold text-white leading-tight">Bluetooth</div>
              <div className="text-[10.5px] text-white/45 truncate leading-tight mt-0.5">
                {busyKey === 'bt'
                  ? 'Cambiando…'
                  : !control.bluetoothAvailable
                    ? 'No disponible'
                    : control.bluetoothEnabled
                      ? control.bluetoothDevice || 'Activado'
                      : 'Desactivado'}
              </div>
            </div>
          </button>
        </div>

        {/* Right: Chrome-free DynaKeys Brightness & Volume Sliders + 5 Borderless Monochrome Quick Actions */}
        <div className="flex-1 flex flex-col gap-3.5 min-w-0">
          <div className="space-y-3">
            {/* Brightness */}
            <div
              className="flex items-center gap-2.5"
              title={brightness.available ? `Brillo: ${brightness.level}%` : 'Brillo no disponible'}
            >
              <Sun
                className={`w-3.5 h-3.5 shrink-0 ${
                  brightness.available ? 'text-white/75' : 'text-white/25'
                }`}
              />
              <PillTrack
                value={brightness.available ? brightness.level : 0}
                min={5}
                disabled={!brightness.available}
                ariaLabel="Brillo de pantalla"
                onChange={onBrightnessChange}
              />
            </div>

            {/* Volume */}
            <div className="flex items-center gap-2.5" title={`Volumen: ${volValue}%`}>
              <button
                type="button"
                onClick={onToggleMute}
                aria-label="Silenciar o activar audio"
                className="text-white/75 hover:text-white cursor-pointer shrink-0 transition"
              >
                {volume.muted || volume.level === 0 ? (
                  <VolumeX className="w-3.5 h-3.5 text-white/45" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
              <PillTrack
                value={volValue}
                min={0}
                disabled={!volume.available}
                ariaLabel="Volumen del sistema"
                onChange={onVolumeChange}
              />
            </div>
          </div>

          {/* 5 Borderless Monochrome Quick Actions */}
          <div className="flex items-center justify-between pt-0.5">
            <button
              type="button"
              disabled={!powerInfo || busyKey === 'power'}
              onClick={() => void runBusy('power', onCyclePowerProfile)}
              title={
                powerInfo
                  ? `Perfil de energía: ${powerInfo.label} (clic para cambiar)`
                  : 'Perfil de energía no disponible'
              }
              className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition active:scale-90 outline-none disabled:opacity-30 disabled:cursor-not-allowed ${
                control.powerProfile === 'performance'
                  ? 'bg-white text-black'
                  : 'text-white/55 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              <PowerIcon className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => void onToggleKeepAwake()}
              title={
                control.keepAwake
                  ? 'Pantalla siempre encendida (clic para permitir reposo)'
                  : 'Mantener pantalla encendida'
              }
              className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition active:scale-90 outline-none ${
                control.keepAwake
                  ? 'bg-white text-black'
                  : 'text-white/55 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              <Coffee className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onToggleDnd}
              title={dndEnabled ? 'Desactivar No molestar' : 'No molestar (silenciar avisos)'}
              className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition active:scale-90 outline-none ${
                dndEnabled
                  ? 'bg-white text-black'
                  : 'text-white/55 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              <Moon className={`w-3.5 h-3.5 ${dndEnabled ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onScreenshot}
              title="Captura de pantalla"
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/55 hover:text-white hover:bg-white/[0.08] cursor-pointer transition active:scale-90 outline-none"
            >
              <Crop className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onLockScreen}
              title="Bloquear pantalla"
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/55 hover:text-white hover:bg-white/[0.08] cursor-pointer transition active:scale-90 outline-none"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
