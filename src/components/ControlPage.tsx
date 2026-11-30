import React, { useState } from 'react';
import {
  Bluetooth,
  BluetoothOff,
  Coffee,
  Crop,
  Gauge,
  Leaf,
  Lock,
  Moon,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { ControlCenterState, PowerProfile } from '../shared/types';
import { NotchHeader } from './NotchAtoms';

interface ControlPageProps {
  control: ControlCenterState;
  dndEnabled: boolean;
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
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
  { label: string; dot: string; icon: React.FC<{ className?: string }> }
> = {
  'power-saver': { label: 'Ahorro', dot: '#22c55e', icon: Leaf },
  balanced: { label: 'Equilibrado', dot: '#a1a1aa', icon: Gauge },
  performance: { label: 'Rendimiento', dot: '#ffffff', icon: Zap },
};

export const ControlPage: React.FC<ControlPageProps> = ({
  control,
  dndEnabled,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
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

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      <NotchHeader
        left={<span className="text-[14px] font-bold text-white">Control</span>}
        unreadCount={unreadCount}
        dateLabel={dateLabel}
        timeLabel={timeLabel}
        showDateAndTime={showDateAndTime}
        playing={playing}
      />

      <div className="flex items-stretch gap-2.5 flex-1 mt-2 min-h-0">
        {/* Left: Connectivity Tiles (Wi-Fi + Bluetooth) */}
        <div className="w-[46%] flex flex-col justify-between gap-2 min-w-0">
          {/* Wi-Fi */}
          <button
            type="button"
            disabled={!control.wifiAvailable || busyKey === 'wifi'}
            onClick={() => runBusy('wifi', onToggleWifi)}
            className="flex-1 rounded-2xl bg-[#141416] hover:bg-[#1c1c20] px-3 flex items-center gap-2.5 text-left cursor-pointer transition outline-none disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <span
              className={`w-[30px] h-[30px] rounded-full flex items-center justify-center shrink-0 transition ${
                control.wifiEnabled
                  ? 'bg-white text-black'
                  : 'bg-white/[0.08] text-white/45'
              }`}
            >
              {control.wifiEnabled ? (
                <Wifi className="w-4 h-4" />
              ) : (
                <WifiOff className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[11.5px] font-semibold text-white leading-tight">Wi-Fi</div>
              <div className="text-[10px] text-white/45 truncate leading-tight mt-0.5">
                {busyKey === 'wifi'
                  ? 'Cambiando…'
                  : !control.wifiAvailable
                    ? 'No disponible'
                    : control.wifiEnabled
                      ? control.wifiSsid || 'Activado'
                      : 'Desactivado'}
              </div>
            </div>
          </button>

          {/* Bluetooth */}
          <button
            type="button"
            disabled={!control.bluetoothAvailable || busyKey === 'bt'}
            onClick={() => runBusy('bt', onToggleBluetooth)}
            className="flex-1 rounded-2xl bg-[#141416] hover:bg-[#1c1c20] px-3 flex items-center gap-2.5 text-left cursor-pointer transition outline-none disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <span
              className={`w-[30px] h-[30px] rounded-full flex items-center justify-center shrink-0 transition ${
                control.bluetoothEnabled
                  ? 'bg-white text-black'
                  : 'bg-white/[0.08] text-white/45'
              }`}
            >
              {control.bluetoothEnabled ? (
                <Bluetooth className="w-4 h-4" />
              ) : (
                <BluetoothOff className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[11.5px] font-semibold text-white leading-tight">Bluetooth</div>
              <div className="text-[10px] text-white/45 truncate leading-tight mt-0.5">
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

        {/* Right: 2x2 Spatial Monochrome Quick Tiles */}
        <div className="flex-1 grid grid-cols-2 grid-rows-2 gap-2 min-w-0">
          {/* Power Profile */}
          <button
            type="button"
            disabled={!powerInfo || busyKey === 'power'}
            onClick={() => runBusy('power', onCyclePowerProfile)}
            title="Cambiar perfil de energía"
            className="rounded-2xl bg-[#141416] hover:bg-[#1c1c20] px-2.5 flex flex-col items-start justify-center gap-1 cursor-pointer transition outline-none disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <div className="flex items-center justify-between w-full">
              <PowerIcon className="w-3.5 h-3.5 text-white/85" />
              {powerInfo && (
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: powerInfo.dot }}
                />
              )}
            </div>
            <span className="text-[10.5px] font-semibold text-white truncate w-full text-left leading-tight">
              {powerInfo ? powerInfo.label : 'Energía'}
            </span>
          </button>

          {/* Keep Awake (Caffeine) */}
          <button
            type="button"
            onClick={() => void onToggleKeepAwake()}
            title={
              control.keepAwake
                ? 'Permitir suspensión de pantalla'
                : 'Mantener pantalla siempre encendida'
            }
            className={`rounded-2xl px-2.5 flex flex-col items-start justify-center gap-1 cursor-pointer transition outline-none ${
              control.keepAwake
                ? 'bg-white text-black hover:brightness-95'
                : 'bg-[#141416] hover:bg-[#1c1c20] text-white'
            }`}
          >
            <Coffee
              className={`w-3.5 h-3.5 ${control.keepAwake ? 'text-black' : 'text-white/80'}`}
            />
            <span className="text-[10.5px] font-semibold truncate w-full text-left leading-tight">
              {control.keepAwake ? 'Activa' : 'Reposo'}
            </span>
          </button>

          {/* Do Not Disturb */}
          <button
            type="button"
            onClick={onToggleDnd}
            title={dndEnabled ? 'Desactivar No molestar' : 'Silenciar avisos en la isla'}
            className={`rounded-2xl px-2.5 flex flex-col items-start justify-center gap-1 cursor-pointer transition outline-none ${
              dndEnabled
                ? 'bg-white text-black hover:brightness-95'
                : 'bg-[#141416] hover:bg-[#1c1c20] text-white'
            }`}
          >
            <Moon
              className={`w-3.5 h-3.5 ${
                dndEnabled ? 'text-black fill-black' : 'text-white/80'
              }`}
            />
            <span className="text-[10.5px] font-semibold truncate w-full text-left leading-tight">
              Silencio
            </span>
          </button>

          {/* Split Utilities: Screenshot + Lock Screen */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onScreenshot}
              title="Captura de pantalla"
              className="rounded-2xl bg-[#141416] hover:bg-[#1c1c20] text-white/80 hover:text-white flex items-center justify-center cursor-pointer transition outline-none"
            >
              <Crop className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onLockScreen}
              title="Bloquear pantalla"
              className="rounded-2xl bg-[#141416] hover:bg-[#1c1c20] text-white/80 hover:text-white flex items-center justify-center cursor-pointer transition outline-none"
            >
              <Lock className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
