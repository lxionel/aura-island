import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  Inbox,
  Link2,
  Minimize2,
  QrCode,
  Smartphone,
  Square,
  Wifi,
  X,
} from 'lucide-react';
import type { ShareSessionState, ShelfFile } from '../shared/types';
import { NotchHeader } from './NotchAtoms';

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

export const ShelfPage: React.FC<ShelfPageProps> = ({
  files,
  shareState,
  shareLoading,
  shareError,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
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

  // Tick countdown ONLY while a QR share session is visibly active (0% idle overhead!)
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

  // ACTIVE NOTCH-SHARE QR VIEW
  if (shareState?.active) {
    const remainingMs = Math.max(0, shareState.expiresAt - nowTs);
    return (
      <div
        className="nusa-fade flex flex-col justify-between h-full"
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
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-white">
              <QrCode className="w-3.5 h-3.5 text-emerald-400" />
              Notch-Share
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[10px] font-semibold text-emerald-300 tabular-nums">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              {formatCountdown(remainingMs)}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onMinimizeQr}
              title="Minimizar (mantiene el enlace activo)"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[10px] font-medium text-white/75 hover:text-white cursor-pointer transition"
            >
              <Minimize2 className="w-2.5 h-2.5" />
              Ocultar
            </button>
            <button
              type="button"
              onClick={onStopQrShare}
              title="Detener servidor local"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 hover:bg-rose-500/28 border border-rose-400/25 text-[10px] font-semibold text-rose-300 cursor-pointer transition"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              Detener
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3.5 my-auto pt-1">
          {/* Crisp high-contrast vector QR code card (instant iPhone/Android scan) */}
          <div className="w-[116px] h-[116px] rounded-2xl bg-white p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.45)] shrink-0 flex items-center justify-center">
            {shareState.qrDataUrl ? (
              <img
                src={shareState.qrDataUrl}
                alt="Código QR para descargar"
                className="w-full h-full block rounded-lg"
                draggable={false}
              />
            ) : (
              <QrCode className="w-10 h-10 text-zinc-900" />
            )}
          </div>

          {/* Right info & live transfer status */}
          <div className="flex-1 min-w-0 flex flex-col justify-between gap-2 h-[116px] py-0.5">
            <div className="min-w-0">
              <div className="text-[12.5px] font-bold text-white truncate leading-tight" title={shareState.fileName}>
                {shareState.fileName}
              </div>
              <div className="flex items-center gap-1.5 text-[10.5px] text-white/50 mt-0.5">
                <span className="tabular-nums">{formatFileSize(shareState.fileSize)}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 truncate text-white/60">
                  <Wifi className="w-2.5 h-2.5 text-emerald-400 shrink-0" />
                  {shareState.ip}
                </span>
              </div>
            </div>

            {/* Live phone scan / download status pill */}
            {shareState.downloads > 0 ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/16 border border-emerald-400/30 text-[11px] font-semibold text-emerald-300 w-fit">
                <Check className="w-3.5 h-3.5 shrink-0" />
                {shareState.downloads === 1
                  ? 'Descargado en tu celular'
                  : `Descargado ${shareState.downloads} veces`}
              </div>
            ) : shareState.visits > 0 ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-sky-500/15 border border-sky-400/25 text-[11px] font-medium text-sky-300 w-fit">
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                Celular conectado…
              </div>
            ) : (
              <div className="text-[10.5px] text-white/55 leading-snug">
                Escanea con la cámara de tu celular en el <span className="text-white/85 font-medium">mismo Wi-Fi</span>.
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyShareUrl}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-[10.5px] font-semibold text-white/85 hover:text-white cursor-pointer transition"
              >
                {copiedUrl ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Link2 className="w-3 h-3" />
                    Copiar enlace
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handlePickForQr}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[10.5px] font-medium text-white/65 hover:text-white cursor-pointer transition"
              >
                Cambiar archivo
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="nusa-fade flex flex-col justify-between h-full"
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
      <NotchHeader
        left={<span className="text-[14px] font-bold text-white">Archivos</span>}
        unreadCount={unreadCount}
        dateLabel={dateLabel}
        timeLabel={timeLabel}
        showDateAndTime={showDateAndTime}
        playing={playing}
      />

      {shareError && (
        <div className="mt-1 px-2.5 py-1 rounded-xl bg-rose-500/15 border border-rose-400/25 flex items-center justify-between gap-2 text-[10.5px] text-rose-200">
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
        <div className="flex-1 mt-2 grid grid-cols-2 gap-2">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragZone('shelf');
            }}
            onDrop={handleDropToShelf}
            className={`rounded-2xl border border-dashed flex flex-col items-center justify-center text-center px-2 transition ${
              dragZone === 'shelf'
                ? 'border-sky-400 bg-sky-500/15'
                : 'border-white/20 bg-white/[0.04]'
            }`}
          >
            <Inbox className="w-5 h-5 text-sky-300 mb-1" />
            <div className="text-[11.5px] font-semibold text-white">Guardar aquí</div>
            <div className="text-[9.5px] text-white/50">Bandeja rápida</div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragZone('qr');
            }}
            onDrop={handleDropToQr}
            className={`rounded-2xl border border-dashed flex flex-col items-center justify-center text-center px-2 transition ${
              dragZone === 'qr'
                ? 'border-emerald-400 bg-emerald-500/18'
                : 'border-emerald-400/35 bg-emerald-500/[0.07]'
            }`}
          >
            <QrCode className="w-5 h-5 text-emerald-300 mb-1" />
            <div className="text-[11.5px] font-semibold text-white">Enviar por QR</div>
            <div className="text-[9.5px] text-emerald-200/75">Directo a tu celular</div>
          </div>
        </div>
      ) : files.length === 0 ? (
        <div
          onDrop={handleDropToQr}
          className="flex-1 mt-2 rounded-2xl border border-dashed border-white/15 bg-white/[0.025] flex flex-col items-center justify-center text-center px-3 gap-2"
        >
          <div className="flex flex-col items-center">
            <div className="text-[12.5px] font-semibold text-white">
              Arrastra un archivo aquí
            </div>
            <div className="text-[10px] text-white/45 mt-0.5">
              Guárdalo en tu bandeja o pásalo al celular por QR sin cables
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={shareLoading}
              onClick={handlePickForQr}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/30 text-emerald-200 cursor-pointer transition disabled:opacity-50"
            >
              <QrCode className="w-3.5 h-3.5 text-emerald-400" />
              {shareLoading ? 'Generando QR…' : 'Enviar al celular (QR)'}
            </button>
            <button
              type="button"
              onClick={handlePickToShelf}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-medium bg-white/[0.07] hover:bg-white/[0.14] text-white/80 hover:text-white cursor-pointer transition"
            >
              + Añadir
            </button>
          </div>
        </div>
      ) : (
        <div
          onDrop={handleDropToShelf}
          className="flex-1 mt-2 rounded-2xl border border-dashed border-white/15 bg-white/[0.025] p-2 flex flex-col justify-between gap-1.5 overflow-hidden"
        >
          <div className="flex flex-wrap gap-1.5 overflow-y-auto nusa-scroll max-h-[68px]">
            {files.map((item) => (
              <div
                key={item.id}
                draggable={!!item.path}
                onDragStart={(e) => {
                  if (item.path) {
                    e.preventDefault();
                    window.auraAPI?.startFileDrag(item.path);
                  }
                }}
                className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] max-w-[185px] transition"
              >
                <button
                  type="button"
                  onClick={() => item.path && window.auraAPI?.openShelfFile(item.path)}
                  title={item.path || item.name}
                  className="inline-flex items-center gap-1.5 min-w-0 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="text-[11px] text-white truncate">{item.name}</span>
                </button>
                {item.path && (
                  <button
                    type="button"
                    disabled={shareLoading}
                    onClick={() => onStartQrShare(item.path)}
                    title="Enviar al celular por QR"
                    className="text-emerald-400/80 hover:text-emerald-300 cursor-pointer shrink-0"
                  >
                    <QrCode className="w-3 h-3" />
                  </button>
                )}
                {item.path && (
                  <button
                    type="button"
                    onClick={() => window.auraAPI?.copyPath(item.path)}
                    title="Copiar ruta"
                    className="text-white/40 hover:text-white cursor-pointer shrink-0"
                  >
                    <Copy className="w-2.5 h-2.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onRemoveFile(item.id)}
                  title="Quitar"
                  className="text-white/40 hover:text-rose-400 cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={shareLoading}
              onClick={handlePickForQr}
              className="inline-flex items-center gap-1 text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/25 text-emerald-300 cursor-pointer transition disabled:opacity-50"
            >
              <QrCode className="w-2.5 h-2.5" />
              {shareLoading ? 'Creando QR…' : 'Enviar por QR'}
            </button>
            <button
              type="button"
              onClick={handlePickToShelf}
              className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/18 text-white/80 cursor-pointer"
            >
              + Añadir archivo
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
