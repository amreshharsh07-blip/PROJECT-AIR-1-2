import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getDateKey, pad2 } from '../../lib/utils';
import { Modal } from './Modal';

export interface MiniCalendarMarker {
  dotClass: string;
  cellClass?: string;
  title?: string;
  badge?: string;
}

interface MiniCalendarModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  selectedDate: string;
  onSelectDate: (dateKey: string) => void;
  markers?: Record<string, MiniCalendarMarker>;
  legend?: { label: string; dotClass: string }[];
  footerNote?: string;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function MiniCalendarModal({
  open,
  onClose,
  title,
  subtitle,
  selectedDate,
  onSelectDate,
  markers = {},
  legend = [],
  footerNote,
}: MiniCalendarModalProps) {
  const initialDate = useMemo(() => {
    const parts = (selectedDate || getDateKey()).split('-').map(Number);
    if (parts.length === 3 && !parts.some(Number.isNaN)) {
      return new Date(parts[0], parts[1] - 1, 1);
    }
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }, [selectedDate]);

  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());

  useEffect(() => {
    if (open) {
      setViewYear(initialDate.getFullYear());
      setViewMonth(initialDate.getMonth());
    }
  }, [open, initialDate]);

  const todayKey = getDateKey();

  const monthLabel = useMemo(
    () =>
      new Date(viewYear, viewMonth, 1).toLocaleDateString('en-IN', {
        month: 'long',
        year: 'numeric',
      }),
    [viewYear, viewMonth]
  );

  const cells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const out: ({ key: string; day: number } | null)[] = [];
    for (let i = 0; i < startOffset; i++) out.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      out.push({
        key: `${viewYear}-${pad2(viewMonth + 1)}-${pad2(d)}`,
        day: d,
      });
    }
    while (out.length % 7 !== 0) out.push(null);
    return out;
  }, [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const jumpToday = () => {
    const now = new Date();
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    onSelectDate(todayKey);
  };

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={subtitle} size="md" variant="liquid-glass">
      <div className="space-y-4">
        <div className="kon-glass-panel px-3 py-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            aria-label="Previous month"
            className="kon-glass-cell w-9 h-9 flex items-center justify-center text-slate-700 dark:text-slate-100 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2.5">
            <span className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-50">
              {monthLabel}
            </span>
            <button
              type="button"
              onClick={jumpToday}
              className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-indigo-600/15 dark:bg-indigo-400/20 border border-indigo-400/35 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-600/25 transition-colors cursor-pointer"
            >
              Today
            </button>
          </div>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            aria-label="Next month"
            className="kon-glass-cell w-9 h-9 flex items-center justify-center text-slate-700 dark:text-slate-100 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="kon-glass-panel p-3">
          <div className="grid grid-cols-7 gap-1.5 text-center mb-1.5">
            {WEEKDAYS.map((wd) => (
              <div
                key={wd}
                className="py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
              >
                {wd}
              </div>
            ))}
          </div>

          <div key={`${viewYear}-${viewMonth}`} className="grid grid-cols-7 gap-1.5 text-center animate-glass-month">
            {cells.map((cell, idx) => {
              if (!cell) return <div key={`empty_${idx}`} className="h-11 rounded-xl bg-white/10 dark:bg-white/[0.02]" />;
              const marker = markers[cell.key];
              const isSelected = cell.key === selectedDate;
              const isToday = cell.key === todayKey;
              return (
                <button
                  key={cell.key}
                  type="button"
                  title={marker?.title || cell.key}
                  onClick={() => {
                    onSelectDate(cell.key);
                    onClose();
                  }}
                  className={`relative h-11 text-xs font-mono font-semibold tabular-nums flex flex-col items-center justify-center cursor-pointer ${
                    isSelected
                      ? 'rounded-[0.9rem] bg-gradient-to-br from-indigo-600 via-indigo-600 to-sky-600 text-white border border-white/60 shadow-[0_8px_20px_-6px_rgba(79,70,229,0.65),inset_0_1px_0_rgba(255,255,255,0.45)] transition-transform duration-150 hover:scale-[1.03]'
                      : marker?.cellClass
                      ? `kon-glass-cell ${marker.cellClass}`
                      : isToday
                      ? 'kon-glass-cell !border-indigo-400/80 dark:!border-indigo-400/65 text-indigo-700 dark:text-indigo-200 ring-1 ring-indigo-500/30'
                      : 'kon-glass-cell text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <span>{cell.day}</span>
                  {marker && (
                    <span
                      className={`mt-0.5 w-1.5 h-1.5 rounded-full ${
                        isSelected ? 'bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]' : marker.dotClass
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {legend.length > 0 && (
          <div className="kon-glass-panel px-3.5 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-700 dark:text-slate-200">
            {legend.map((item) => (
              <div key={item.label} className="inline-flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${item.dotClass}`} />
                {item.label}
              </div>
            ))}
          </div>
        )}
        {footerNote && <p className="text-[11px] text-slate-600 dark:text-slate-300">{footerNote}</p>}
      </div>
    </Modal>
  );
}
