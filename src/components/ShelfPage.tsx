import React, { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Link2,
  Minimize2,
  Plus,
  QrCode,
  Wifi,
  X,
} from 'lucide-react';
import type { ShareSessionState, ShelfFile } from '../shared/types';

interface ShelfPageProps {
  files: ShelfFile[];
  shareState: ShareSessionState | null;
  shareLoading: boolean;
  shareError: string;
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
  onAddFiles: (newFiles: ShelfFile[]) => void;
  onRemoveFile: (id: string) => void;
  onStartQrShare: (filePath: string) => void;
  onStopQrShare: () => void;
  onMinimizeQr: () => void;
  onClearShareError: () => void;
}

declare global {
  interface Window {
    auraFileUtils?: {
      getPathForFile: (file: File) => string;
    };
  }
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function getFileAccent(extRaw: string): {
  tag: string;
  bgGlow: string;
  badgeBg: string;
  badgeText: string;
  lineColor: string;
  chipStyle: string;
} {
  const ext = (extRaw || '').toUpperCase();
  if (ext === 'PDF') {
    return {
      tag: 'PDF',
      bgGlow: 'rgba(244, 63, 94, 0.16)',
      badgeBg: 'rgba(251, 113, 133, 0.88)',
      badgeText: '#09090b',
      lineColor: 'rgba(253, 164, 175, 0.6)',
      chipStyle: 'bg-rose-400/15 border-rose-300/20 text-rose-300',
    };
  }
  if (['MP4', 'MOV', 'MKV', 'WEBM', 'AVI'].includes(ext)) {
    return {
      tag: ext,
      bgGlow: 'rgba(139, 92, 246, 0.18)',
      badgeBg: 'rgba(196, 181, 253, 0.9)',
      badgeText: '#09090b',
      lineColor: 'rgba(196, 181, 253, 0.6)',
      chipStyle: 'bg-violet-400/15 border-violet-300/20 text-violet-300',
    };
  }
  if (['MP3', 'WAV', 'FLAC', 'M4A', 'OGG'].includes(ext)) {
    return {
      tag: ext,
      bgGlow: 'rgba(236, 72, 153, 0.16)',
      badgeBg: 'rgba(249, 168, 212, 0.9)',
      badgeText: '#09090b',
      lineColor: 'rgba(249, 168, 212, 0.55)',
      chipStyle: 'bg-pink-400/15 border-pink-300/20 text-pink-300',
    };
  }
  if (['ZIP', 'RAR', '7Z', 'TAR', 'GZ', 'APK', 'EXE', 'RPM', 'DEB'].includes(ext)) {
    return {
      tag: ext,
      bgGlow: 'rgba(245, 158, 11, 0.16)',
      badgeBg: 'rgba(252, 211, 77, 0.9)',
      badgeText: '#09090b',
      lineColor: 'rgba(252, 211, 77, 0.58)',
      chipStyle: 'bg-amber-400/15 border-amber-300/20 text-amber-300',
    };
  }
  if (['JPG', 'JPEG', 'PNG', 'WEBP', 'GIF', 'AVIF', 'SVG'].includes(ext)) {
    return {
      tag: ext,
      bgGlow: 'rgba(56, 189, 248, 0.16)',
      badgeBg: 'rgba(125, 211, 252, 0.9)',
      badgeText: '#09090b',
      lineColor: 'rgba(125, 211, 252, 0.6)',
      chipStyle: 'bg-sky-400/15 border-sky-300/20 text-sky-300',
    };
  }
  return {
    tag: ext || 'FILE',
    bgGlow: 'rgba(56, 189, 248, 0.15)',
    badgeBg: 'rgba(228, 228, 231, 0.9)',
    badgeText: '#09090b',
    lineColor: 'rgba(255, 255, 255, 0.45)',
    chipStyle: 'bg-white/[0.08] border-white/15 text-white/80',
  };
}

function fileExtFromName(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return 'FILE';
  return name.slice(dot + 1).toUpperCase().slice(0, 4);
}

export const ShelfPage: React.FC<ShelfPageProps> = ({
  files,
  shareState,
  shareLoading,
  shareError,
  onAddFiles,
  onRemoveFile,
  onStartQrShare,
  onStopQrShare,
  onMinimizeQr,
  onClearShareError,
}) => {
  const [draggingOver, setDraggingOver] = useState(false);
  const [dragZone, setDragZone] = useState<'shelf' | 'qr' | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());

  useEffect(() => {
    if (!shareState?.active) return;
    setNowTs(Date.now());
    const id = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [shareState?.active, shareState?.expiresAt]);

  const extractDroppedFiles = (e: React.DragEvent): ShelfFile[] => {
    const dropped = Array.from(e.dataTransfer.files || []);
    return dropped.map((f) => {
      const resolvedPath = window.auraFileUtils?.getPathForFile(f) || '';
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: f.name,
        path: resolvedPath,
        size: f.size,
        addedAt: Date.now(),
      };
    });
  };

  const handleDropToShelf = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDraggingOver(false);
    setDragZone(null);
    const added = extractDroppedFiles(e);
    if (added.length > 0) onAddFiles(added);
  };

  const handleDropToQr = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDraggingOver(false);
    setDragZone(null);
    const added = extractDroppedFiles(e);
    if (added.length === 0) return;
    onAddFiles(added);
    const firstValid = added.find((item) => item.path);
    if (firstValid) {
      onStartQrShare(firstValid.path);
    }
  };

  const handlePickToShelf = async () => {
    const picked = await window.auraAPI?.pickShelfFiles();
    if (picked && picked.length > 0) onAddFiles(picked);
  };

  const handlePickForQr = async () => {
    const picked = await window.auraAPI?.pickShelfFiles();
    if (!picked || picked.length === 0) return;
    onAddFiles(picked);
    const firstValid = picked.find((item) => item.path);
    if (firstValid) {
      onStartQrShare(firstValid.path);
    }
  };

  const handleCopyShareUrl = async () => {
    if (!shareState?.url) return;
    await window.auraAPI?.copyPath(shareState.url);
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 1500);
  };

  // =========================================================================
  // 1. ACTIVE NOTCH-SHARE PORTAL (Fusión aprobada: Vista Previa + NameDrop QR)
  // =========================================================================
  if (shareState?.active) {
    const remainingMs = Math.max(0, shareState.expiresAt - nowTs);
    const ttlMs = shareState.ttlMs > 0 ? shareState.ttlMs : 300_000;
    const pctLeft = Math.max(0, Math.min(100, (remainingMs / ttlMs) * 100));
    const isDone = shareState.downloads > 0;
    const isConnected = !isDone && shareState.visits > 0;
    const hasPhoto = Boolean(shareState.previewDataUrl);
    const accent = getFileAccent(shareState.fileExt || fileExtFromName(shareState.fileName));
    const beamColor = isDone ? '#34d399' : '#ffffff';

    const topOverlay = (
      <div className="absolute top-2 inset-x-2 z-10 flex items-center justify-between gap-1.5">
        {isDone ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full backdrop-blur-md text-[10px] font-semibold bg-emerald-500/22 border border-emerald-300/35 text-emerald-200">
            <Check className="w-2.5 h-2.5 stroke-[2.8]" />
            {shareState.downloads === 1 ? 'Recibido' : `Recibido (${shareState.downloads})`}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full backdrop-blur-md text-[10px] font-medium bg-black/50 border border-white/10 text-white/85 tabular-nums">
            <Wifi className="w-2.5 h-2.5 opacity-75" />
            {isConnected ? 'Conectado' : formatCountdown(remainingMs)}
          </span>
        )}

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopyShareUrl}
            title={copiedUrl ? 'Enlace copiado' : 'Copiar enlace'}
            className="p-1 rounded-full bg-black/50 hover:bg-black/80 border border-white/10 backdrop-blur-md text-white/80 hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            {copiedUrl ? (
              <Check className="w-2.5 h-2.5 text-emerald-300" />
            ) : (
              <Link2 className="w-2.5 h-2.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onMinimizeQr}
            title="Ocultar (mantiene el enlace activo)"
            className="p-1 rounded-full bg-black/50 hover:bg-black/80 border border-white/10 backdrop-blur-md text-white/80 hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            <Minimize2 className="w-2.5 h-2.5" />
          </button>
          <button
            type="button"
            onClick={onStopQrShare}
            title="Detener servidor local"
            className="p-1 rounded-full bg-black/50 hover:bg-rose-500/80 border border-white/10 backdrop-blur-md text-white/80 hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            <X className="w-2.5 h-2.5" />
          </button>
        </div>
      </div>
    );

    return (
      <div
        className="nusa-fade relative flex flex-col justify-between h-full pb-2.5"
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDraggingOver(false);
          }
        }}
        onDrop={handleDropToQr}
      >
        <div
          className="pointer-events-none absolute -inset-x-2 -inset-y-1"
          style={{
            background: isDone
              ? 'radial-gradient(circle at 78% 52%, rgba(52,211,153,0.18), transparent 56%)'
              : 'radial-gradient(circle at 78% 52%, rgba(255,255,255,0.07), transparent 56%)',
          }}
        />

        <div className="relative flex items-stretch gap-2 flex-1 min-h-0 pt-0.5">
          {/* LEFT: Real Photo Preview OR Floating Glass-Vellum Document Card */}
          {hasPhoto ? (
            <div className="relative flex-1 rounded-[18px] overflow-hidden border border-white/10 min-w-0">
              <img
                src={shareState.previewDataUrl}
                alt={shareState.fileName}
                className="w-full h-full object-cover"
                draggable={false}
              />
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(180deg, rgba(0,0,0,0.44) 0%, transparent 38%, rgba(0,0,0,0.88) 100%)',
                }}
              />
              {topOverlay}
              <div className="absolute bottom-2 inset-x-2.5 z-10">
                <div
                  className="text-[12.5px] font-bold text-white truncate leading-tight drop-shadow"
                  title={shareState.fileName}
                >
                  {shareState.fileName}
                </div>
                <div className="text-[10px] text-white/75 mt-0.5 tabular-nums">
                  {formatFileSize(shareState.fileSize)} · Calidad original
                </div>
              </div>
            </div>
          ) : (
            <div
              className="relative flex-1 rounded-[18px] overflow-hidden border border-white/10 min-w-0"
              style={{
                background: `radial-gradient(circle at 78% 28%, rgba(255,255,255,0.08), transparent 58%), radial-gradient(circle at 18% 82%, ${accent.bgGlow}, transparent 60%), linear-gradient(155deg, #17171c 0%, #09090c 100%)`,
              }}
            >
              {topOverlay}

              {/* Subtle architectural editorial watermark */}
              <div className="pointer-events-none absolute -right-1 top-5 text-[50px] font-black tracking-[-0.06em] text-white/[0.045] leading-none select-none">
                {accent.tag}
              </div>

              {/* Floating miniature glass-vellum document sheet */}
              <div className="pointer-events-none absolute right-4 top-7 w-[58px] h-[72px] ns-doc-float">
                <div className="absolute inset-0 translate-x-2 translate-y-1 rotate-[6deg] rounded-[9px] bg-white/[0.05] border border-white/10" />
                <div
                  className="relative w-full h-full rounded-[9px] p-2 flex flex-col justify-between shadow-[0_14px_26px_rgba(0,0,0,0.75)]"
                  style={{
                    background:
                      'linear-gradient(160deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.05) 100%)',
                    border: '1px solid rgba(255,255,255,0.22)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="px-1 py-[1px] rounded text-[6px] font-extrabold tracking-wider"
                      style={{ background: accent.badgeBg, color: accent.badgeText }}
                    >
                      {accent.tag.slice(0, 4)}
                    </span>
                    <span className="w-1.5 h-1.5 rounded-full bg-white/25" />
                  </div>
                  <div className="space-y-1.5 my-auto">
                    <div className="h-[2px] w-full rounded-full bg-white/55" />
                    <div className="h-[2px] w-4/5 rounded-full bg-white/35" />
                    <div className="h-[2px] w-full rounded-full bg-white/25" />
                    <div className="h-[2px] w-3/5 rounded-full bg-white/20" />
                  </div>
                  <div
                    className="h-[2px] w-1/2 rounded-full"
                    style={{ background: accent.lineColor }}
                  />
                </div>
              </div>

              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 h-14"
                style={{
                  background: 'linear-gradient(180deg, transparent, rgba(0,0,0,0.9) 82%)',
                }}
              />
              <div className="absolute bottom-2 inset-x-2.5 z-10">
                <div
                  className="text-[12.5px] font-bold text-white truncate leading-tight"
                  title={shareState.fileName}
                >
                  {shareState.fileName}
                </div>
                <div className="text-[10px] text-white/60 mt-0.5 tabular-nums">
                  {formatFileSize(shareState.fileSize)} · {accent.tag}
                </div>
              </div>
            </div>
          )}

          {/* CENTER: NameDrop Proximity Beam Arcs */}
          <div className="w-6 flex items-center justify-center shrink-0">
            <svg width="24" height="60" viewBox="0 0 26 64" fill="none" aria-hidden="true">
              <path
                className="ns-beam-1"
                d="M4 22 C10 27 10 37 4 42"
                stroke={beamColor}
                strokeOpacity="0.5"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <path
                className="ns-beam-2"
                d="M11 16 C19 24 19 40 11 48"
                stroke={beamColor}
                strokeOpacity="0.68"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <path
                className="ns-beam-3"
                d="M18 10 C27 21 27 43 18 54"
                stroke={beamColor}
                strokeOpacity="0.82"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </div>

          {/* RIGHT: Floating NameDrop Rounded-Dot QR Portal */}
          <div className="relative flex items-center justify-center shrink-0 pr-0.5">
            <span
              className={`ns-halo-1 pointer-events-none absolute inset-0 rounded-[21px] border ${
                isDone ? 'border-emerald-400/50' : 'border-white/25'
              }`}
            />
            <span
              className={`ns-halo-2 pointer-events-none absolute inset-0 rounded-[21px] border ${
                isDone ? 'border-emerald-400/30' : 'border-white/15'
              }`}
            />
            <div className="relative w-[130px] h-[130px] rounded-[19px] bg-[#f8fafc] p-1.5 shadow-[0_12px_30px_rgba(0,0,0,0.7)] flex items-center justify-center overflow-hidden">
              {shareState.qrDataUrl ? (
                <img
                  src={shareState.qrDataUrl}
                  alt="Código QR para descargar"
                  className="w-full h-full block rounded-[12px]"
                  draggable={false}
                />
              ) : (
                <QrCode className="w-10 h-10 text-zinc-900" />
              )}
              {isDone && (
                <div className="absolute inset-0 bg-black/74 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1">
                  <div className="ns-check-pop w-10 h-10 rounded-full bg-emerald-400 text-black flex items-center justify-center shadow-[0_0_24px_rgba(52,211,153,0.55)]">
                    <Check className="w-5 h-5 stroke-[3]" />
                  </div>
                  <span className="text-[10.5px] font-bold text-white">Descargado</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Ultra-slim bottom hairline countdown bar */}
        <div className="absolute inset-x-1 bottom-0.5 h-[2px] rounded-full bg-white/10 overflow-hidden">
          <div
            className={`h-full rounded-full origin-left transition-transform duration-500 ${
              isDone ? 'bg-emerald-400' : 'bg-white/75'
            }`}
            style={{ transform: `scaleX(${pctLeft / 100})` }}
          />
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. DRAGGING OVER / EMPTY / SAVED SHELF VIEWS (Unified Obsidian Glass)
  // =========================================================================
  return (
    <div
      className="nusa-fade relative flex flex-col justify-between h-full"
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDraggingOver(false);
          setDragZone(null);
        }
      }}
    >
      {shareError && (
        <div className="mb-1 px-2.5 py-1 rounded-xl bg-rose-500/15 border border-rose-400/25 flex items-center justify-between gap-2 text-[10.5px] text-rose-200">
          <span className="truncate">{shareError}</span>
          <button
            type="button"
            onClick={onClearShareError}
            className="text-rose-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {draggingOver ? (
        <div className="flex-1 flex items-stretch gap-2.5 py-1">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragZone('shelf');
            }}
            onDrop={handleDropToShelf}
            className={`flex-1 rounded-[18px] border flex flex-col items-center justify-center text-center p-3 transition ${
              dragZone === 'shelf'
                ? 'border-white/30 bg-white/[0.09]'
                : 'border-white/10 bg-white/[0.04]'
            }`}
          >
            <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center mb-1.5">
              <ArrowDownToLine className="w-4 h-4 text-white" />
            </div>
            <div className="text-[12px] font-semibold text-white">Guardar en bandeja</div>
            <div className="text-[10px] text-white/45 mt-0.5">Tener a mano aquí</div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragZone('qr');
            }}
            onDrop={handleDropToQr}
            className={`relative flex-1 rounded-[18px] border flex flex-col items-center justify-center text-center p-3 overflow-hidden transition ${
              dragZone === 'qr' ? 'border-white/45' : 'border-white/25'
            }`}
            style={{
              background:
                'radial-gradient(circle at 50% 35%, rgba(255,255,255,0.18), rgba(255,255,255,0.05))',
            }}
          >
            <div className="relative flex items-center justify-center mb-1.5">
              <span className="ns-halo-1 absolute w-11 h-11 rounded-full border border-white/35" />
              <div className="relative w-9 h-9 rounded-full bg-white text-black flex items-center justify-center">
                <QrCode className="w-4 h-4" />
              </div>
            </div>
            <div className="text-[12px] font-bold text-white">Portal QR</div>
            <div className="text-[10px] text-white/75 mt-0.5">Enviar al celular ya</div>
          </div>
        </div>
      ) : files.length === 0 ? (
        <div
          onDrop={handleDropToQr}
          className="relative flex-1 flex flex-col items-center justify-center text-center px-4"
        >
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: 'radial-gradient(circle at 50% 45%, rgba(255,255,255,0.07), transparent 62%)',
            }}
          />
          <button
            type="button"
            onClick={handlePickToShelf}
            title="Guardar archivo en bandeja sin compartir"
            className="absolute top-0.5 right-0.5 w-6 h-6 rounded-full bg-white/[0.06] hover:bg-white/[0.14] text-white/55 hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <div className="relative flex items-center justify-center mb-2.5">
            <span className="ns-halo-1 pointer-events-none absolute w-14 h-14 rounded-full border border-white/25" />
            <span className="ns-halo-2 pointer-events-none absolute w-14 h-14 rounded-full border border-white/15" />
            <button
              type="button"
              disabled={shareLoading}
              onClick={handlePickForQr}
              className="relative w-11 h-11 rounded-full bg-white text-black flex items-center justify-center shadow-[0_0_28px_rgba(255,255,255,0.22)] hover:scale-105 active:scale-95 cursor-pointer transition disabled:opacity-60"
            >
              <ArrowUpFromLine className="w-4.5 h-4.5 stroke-[2.2]" />
            </button>
          </div>
          <div className="relative text-[13px] font-semibold tracking-tight text-white">
            {shareLoading ? 'Abriendo portal QR…' : 'Arrastra o toca para enviar por QR'}
          </div>
          <div className="relative text-[10.5px] text-white/40 mt-0.5">
            Directo a tu celular por Wi-Fi · Sin perder calidad
          </div>
        </div>
      ) : (
        <div onDrop={handleDropToShelf} className="flex-1 flex flex-col justify-between gap-2 pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-white/95 tracking-tight">
              Archivos <span className="text-white/35 font-normal ml-0.5">{files.length}</span>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={shareLoading}
                onClick={handlePickForQr}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white text-black text-[10.5px] font-semibold hover:opacity-90 cursor-pointer transition disabled:opacity-60"
              >
                <QrCode className="w-2.5 h-2.5" />
                {shareLoading ? 'Creando…' : 'Enviar QR'}
              </button>
              <button
                type="button"
                onClick={handlePickToShelf}
                className="px-2 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[10.5px] text-white/75 hover:text-white cursor-pointer transition"
              >
                + Añadir
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 overflow-y-auto nusa-scroll max-h-[86px] pr-0.5 my-auto">
            {files.map((item) => {
              const ext = fileExtFromName(item.name);
              const accent = getFileAccent(ext);
              return (
                <div
                  key={item.id}
                  draggable={!!item.path}
                  onDragStart={(e) => {
                    if (item.path) {
                      e.preventDefault();
                      window.auraAPI?.startFileDrag(item.path);
                    }
                  }}
                  className="group relative rounded-[14px] bg-white/[0.045] hover:bg-white/[0.08] border border-white/[0.08] px-2.5 py-2 flex items-center justify-between gap-1.5 transition min-w-0"
                >
                  <button
                    type="button"
                    onClick={() => item.path && window.auraAPI?.openShelfFile(item.path)}
                    title={item.path || item.name}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <span
                      className={`w-7 h-7 rounded-[9px] border flex items-center justify-center text-[8.5px] font-bold shrink-0 ${accent.chipStyle}`}
                    >
                      {ext.slice(0, 3)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11px] font-semibold text-white truncate leading-tight">
                        {item.name}
                      </span>
                      <span className="block text-[9.5px] text-white/40 tabular-nums mt-0.5">
                        {formatFileSize(item.size)}
                      </span>
                    </span>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    {item.path && (
                      <button
                        type="button"
                        disabled={shareLoading}
                        onClick={() => onStartQrShare(item.path)}
                        title="Enviar al celular por QR"
                        className="w-6 h-6 rounded-full bg-white/[0.09] hover:bg-white text-white hover:text-black flex items-center justify-center cursor-pointer transition"
                      >
                        <QrCode className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveFile(item.id)}
                      title="Quitar"
                      className="w-5 h-5 rounded-full text-white/35 hover:text-rose-300 hover:bg-white/10 flex items-center justify-center cursor-pointer transition"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
