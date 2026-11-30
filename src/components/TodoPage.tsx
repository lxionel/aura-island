import React, { useState } from 'react';
import { Check, ListChecks, Pencil, Plus, Trash2 } from 'lucide-react';
import type { TaskItem } from '../shared/types';
import { NotchHeader } from './NotchAtoms';

interface TodoPageProps {
  tasks: TaskItem[];
  unreadCount: number;
  dateLabel: string;
  timeLabel: string;
  showDateAndTime: boolean;
  playing: boolean;
  onAddTask: (text: string) => void;
  onToggleTask: (id: string) => void;
  onDeleteTask: (id: string) => void;
  onTypingChange: (typing: boolean) => void;
}

export const TodoPage: React.FC<TodoPageProps> = ({
  tasks,
  unreadCount,
  dateLabel,
  timeLabel,
  showDateAndTime,
  playing,
  onAddTask,
  onToggleTask,
  onDeleteTask,
  onTypingChange,
}) => {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const doneCount = tasks.filter((t) => t.done).length;
  const pct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (cleaned) onAddTask(cleaned);
    setDraft('');
    setAdding(false);
    onTypingChange(false);
  };

  return (
    <div className="nusa-fade flex flex-col justify-between h-full">
      <NotchHeader
        left={<span className="text-[14px] font-bold text-white">Tareas</span>}
        unreadCount={unreadCount}
        dateLabel={dateLabel}
        timeLabel={timeLabel}
        showDateAndTime={showDateAndTime}
        playing={playing}
      />

      <div className="flex items-stretch gap-3 flex-1 mt-2 min-h-0">
        {/* Left: Spatial Monochrome Counter + Progress Bar + Pills */}
        <div className="w-[34%] flex flex-col justify-between py-0.5 shrink-0">
          <div>
            <div className="text-[30px] font-bold text-white leading-none tracking-tight tabular-nums">
              {doneCount}
              <span className="text-white/30">/{tasks.length}</span>
            </div>
            <div className="text-[10.5px] text-white/45 mt-1">Completadas</div>
            <div className="w-full h-[3.5px] rounded-full bg-white/10 overflow-hidden mt-2">
              <div
                className="h-full rounded-full bg-white transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setAdding((v) => {
                  const next = !v;
                  onTypingChange(next);
                  return next;
                });
                setEditing(false);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold cursor-pointer transition outline-none ${
                adding
                  ? 'bg-white text-black'
                  : 'bg-[#18181b] hover:bg-white/[0.15] text-white/90'
              }`}
            >
              <Plus className="w-2.5 h-2.5" />
              Añadir
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing((v) => !v);
                setAdding(false);
                onTypingChange(false);
              }}
              title="Eliminar tareas"
              className={`w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition outline-none ${
                editing
                  ? 'bg-white text-black'
                  : 'bg-[#18181b] hover:bg-white/[0.15] text-white/60 hover:text-white'
              }`}
            >
              <Pencil className="w-2.5 h-2.5" />
            </button>
          </div>
        </div>

        {/* Right: Titanium Monochrome Floating Rows (no nested boxes!) */}
        <div className="flex-1 min-w-0 flex flex-col justify-center overflow-hidden">
          {adding ? (
            <form
              onSubmit={submit}
              className="rounded-2xl bg-[#141416] p-2.5 flex flex-col gap-2"
            >
              <input
                type="text"
                autoFocus
                value={draft}
                onFocus={() => onTypingChange(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setDraft('');
                    setAdding(false);
                    onTypingChange(false);
                  }
                }}
                onBlur={() => {
                  if (!draft.trim()) {
                    setAdding(false);
                    onTypingChange(false);
                  }
                }}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Nueva tarea…"
                className="w-full rounded-xl bg-white/[0.08] px-2.5 py-1.5 text-[11.5px] text-white outline-none border border-white/10 focus:border-white/40"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setDraft('');
                    setAdding(false);
                    onTypingChange(false);
                  }}
                  className="text-[10px] px-2 py-0.5 rounded-full text-white/50 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="text-[10px] px-3 py-0.5 rounded-full bg-white text-black font-semibold cursor-pointer hover:brightness-95 transition"
                >
                  Guardar
                </button>
              </div>
            </form>
          ) : tasks.length === 0 ? (
            <div className="h-full rounded-2xl bg-[#141416] flex flex-col items-center justify-center gap-1 text-white/35">
              <ListChecks className="w-4 h-4 text-white/30" />
              <span className="text-[11px]">Sin tareas</span>
            </div>
          ) : (
            <div className="h-full overflow-y-auto nusa-scroll space-y-1.5 pr-0.5">
              {tasks.map((t, idx) => (
                <div
                  key={t.id}
                  className="anim-row flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl bg-[#141416] hover:bg-[#1c1c20] transition"
                  style={{ animationDelay: `${Math.min(idx, 5) * 35}ms` }}
                >
                  <button
                    type="button"
                    onClick={() => onToggleTask(t.id)}
                    className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition outline-none ${
                      t.done
                        ? 'bg-white text-black'
                        : 'border border-white/30 hover:border-white/65'
                    }`}
                  >
                    {t.done && <Check className="w-2.5 h-2.5 stroke-[3.2]" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleTask(t.id)}
                    className={`flex-1 text-left text-[11px] truncate cursor-pointer outline-none transition ${
                      t.done ? 'line-through text-white/35' : 'text-white/90'
                    }`}
                  >
                    {t.text}
                  </button>
                  {editing && (
                    <button
                      type="button"
                      onClick={() => onDeleteTask(t.id)}
                      title="Eliminar"
                      className="text-white/45 hover:text-rose-400 cursor-pointer shrink-0 transition outline-none"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
