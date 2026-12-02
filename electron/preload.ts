import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AudioLevel,
  AuraAPI,
  AuraSettings,
  BatteryEvent,
  BrightnessState,
  DesktopNotification,
  MediaInfo,
  NotchPage,
  ShareSessionState,
  UpdateState,
  VolumeState,
} from '../src/shared/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: AuraAPI = {
  getSnapshot: () => ipcRenderer.invoke('system:snapshot'),
  getAutostart: () => ipcRenderer.invoke('system:get-autostart'),
  setAutostart: (enabled) => ipcRenderer.invoke('system:set-autostart', enabled),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  openSettingsWindow: (section) => ipcRenderer.send('settings:open', section || 'general'),
  closeSettingsWindow: () => ipcRenderer.send('settings:close'),

  reportNotchGeometry: (width, height, keepOpen) =>
    ipcRenderer.send('notch:geometry', width, height, keepOpen),
  reportWindowPointer: (inside) => ipcRenderer.send('notch:pointer', inside),
  requestExpand: (expanded, focusWindow = false) =>
    ipcRenderer.send('notch:request-expand', expanded, focusWindow),
  setAudioMeterActive: (active) => ipcRenderer.send('audio-meter:set', active),

  mediaControl: (action, value) => ipcRenderer.invoke('media:control', action, value),
  openMusicApp: (app) => ipcRenderer.send('media:open-app', app),
  setVolume: (level) => ipcRenderer.invoke('volume:set', level),
  toggleMute: () => ipcRenderer.invoke('volume:toggle-mute'),
  setBrightness: (level) => ipcRenderer.invoke('brightness:set', level),
  getSystemStats: () => ipcRenderer.invoke('system:stats'),
  toggleMicMute: () => ipcRenderer.invoke('mic:toggle-mute'),
  getControlCenter: () => ipcRenderer.invoke('control:get'),
  toggleWifi: () => ipcRenderer.invoke('control:toggle-wifi'),
  toggleBluetooth: () => ipcRenderer.invoke('control:toggle-bt'),
  cyclePowerProfile: () => ipcRenderer.invoke('control:cycle-power'),
  toggleKeepAwake: () => ipcRenderer.invoke('control:toggle-awake'),
  takeScreenshot: () => ipcRenderer.send('control:screenshot'),
  lockScreen: () => ipcRenderer.send('control:lock'),
  fetchLyrics: (title, artist, album, durationSec) =>
    ipcRenderer.invoke('web:lyrics', title, artist, album, durationSec),

  pickShelfFiles: () => ipcRenderer.invoke('shelf:pick'),
  openShelfFile: (filePath) => ipcRenderer.invoke('shelf:open', filePath),
  copyPath: (filePath) => ipcRenderer.invoke('shelf:copy', filePath),
  startFileDrag: (filePath) => ipcRenderer.send('shelf:drag', filePath),
  startQrShare: (filePath) => ipcRenderer.invoke('share:start', filePath),
  stopQrShare: () => ipcRenderer.invoke('share:stop'),
  getQrShareState: () => ipcRenderer.invoke('share:state'),

  sendTestNotification: (title, body) => ipcRenderer.invoke('notify:test', title, body),
  dismissNotification: (id) => ipcRenderer.send('notify:dismiss', id),
  markNotificationsRead: () => ipcRenderer.send('notify:mark-read'),
  clearNotifications: () => ipcRenderer.send('notify:clear'),
  quitApp: () => ipcRenderer.send('app:quit'),

  getUpdateState: () => ipcRenderer.invoke('update:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openReleasePage: () => ipcRenderer.send('update:open-release'),

  onExpandedChange: (cb) => subscribe('event:expanded', cb),
  onSettingsChange: (cb) => subscribe('event:settings', cb),
  onSettingsSection: (cb) => subscribe('event:settings-section', cb),
  onMediaUpdate: (cb: (media: MediaInfo) => void) => subscribe('event:media', cb),
  onVolumeUpdate: (cb: (volume: VolumeState) => void) => subscribe('event:volume', cb),
  onBrightnessUpdate: (cb: (brightness: BrightnessState) => void) =>
    subscribe('event:brightness', cb),
  onNotification: (cb: (notif: DesktopNotification) => void) =>
    subscribe('event:notification', cb),
  onNotificationsList: (cb: (list: DesktopNotification[]) => void) =>
    subscribe('event:notifications-list', cb),
  onBatteryEvent: (cb: (ev: BatteryEvent) => void) => subscribe('event:battery', cb),
  onAudioLevel: (cb: (audio: AudioLevel) => void) => subscribe('event:audio-level', cb),
  onOpenPage: (cb: (page: NotchPage) => void) => subscribe('event:open-page', cb),
  onUpdateState: (cb: (state: UpdateState) => void) => subscribe('event:update-state', cb),
  onQrShareUpdate: (cb: (state: ShareSessionState | null) => void) =>
    subscribe('event:qr-share', cb),
};

contextBridge.exposeInMainWorld('auraAPI', api);

// Expose safe Electron 35 File -> path resolver for drag-and-drop onto File Shelf
contextBridge.exposeInMainWorld('auraFileUtils', {
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
});
