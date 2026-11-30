import React, { useState } from 'react';
import { Copy, FileText, Inbox, X } from 'lucide-react';
import type { ShelfFile } from '../shared/types';
import { NotchHeader } from './NotchAtoms';

interface ShelfPageProps {
  files: ShelfFile[];
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
  onAddFiles: (newFiles: ShelfFile[]) => void;
  onRemoveFile: (id: string) => void;
}

declare global {
  interface Window {
    auraFileUtils?: {
      getPathForFile: (file: File) => string;
    };
  }
}

export const ShelfPage: React.FC<ShelfPageProps> = ({
  files,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
  onAddFiles,
  onRemoveFile,
}) => {
  const [draggingOver, setDraggingOver] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingOver(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length === 0) return;

    const added: ShelfFile[] = dropped.map((f) => {
      const resolvedPath = window.auraFileUtils?.getPathForFile(f) || '';
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: f.name,
        path: resolvedPath,
        size: f.size,
        addedAt: Date.now(),
      };
    });
    onAddFiles(added);
  };

  const handlePick = async () => {
    const picked = await window.auraAPI?.pickShelfFiles();
    if (picked && picked.length > 0) onAddFiles(picked);
  };

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      <NotchHeader
        left={<span className="text-[14px] font-bold text-white">Archivos</span>}
        unreadCount={unreadCount}
        dateLabel={dateLabel}
        timeLabel={timeLabel}
        showDateAndTime={showDateAndTime}
        playing={playing}
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingOver(true);
        }}
        onDragLeave={() => setDraggingOver(false)}
        onDrop={handleDrop}
        onClick={() => {
          if (files.length === 0) handlePick();
        }}
        className={`flex-1 mt-2 rounded-2xl border border-dashed transition flex flex-col justify-center overflow-hidden ${
          draggingOver
            ? 'border-sky-400 bg-sky-500/10'
            : 'border-white/15 bg-white/[0.025] hover:border-white/25'
        } ${files.length === 0 ? 'items-center cursor-pointer' : 'p-2'}`}
      >
        {files.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center px-4">
            <Inbox className="w-7 h-7 text-white/75 mb-1" />
            <div className="text-[13px] font-semibold text-white">Suelta archivos aquí</div>
            <div className="text-[10.5px] text-white/45 mt-0.5">
              Arrastra cuando quieras · clic para abrir o copiar
            </div>
          </div>
        ) : (
          <div className="flex flex-col h-full justify-between gap-1.5">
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
                  className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] max-w-[170px] transition"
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
                      onClick={() => window.auraAPI?.copyPath(item.path)}
                      title="Copiar ruta"
                      className="text-white/40 hover:text-white cursor-pointer"
                    >
                      <Copy className="w-2.5 h-2.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveFile(item.id)}
                    title="Quitar"
                    className="text-white/40 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handlePick}
                className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/18 text-white/80 cursor-pointer"
              >
                + Añadir archivo
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
