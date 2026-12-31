import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'default' | 'liquid-glass';
  footer?: React.ReactNode;
  children: React.ReactNode;
}

const SIZE_MAP: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  variant = 'default',
  footer,
  children,
}: ModalProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const backdropPressedRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const isLiquidGlass = variant === 'liquid-glass';

  return createPortal(
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-fade-in ${
        isLiquidGlass
          ? 'bg-slate-900/38 dark:bg-slate-950/65 backdrop-blur-md'
          : 'bg-slate-950/60 backdrop-blur-[3px]'
      }`}
      onMouseDown={(e) => {
        backdropPressedRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropPressedRef.current && e.target === e.currentTarget) {
          onCloseRef.current();
        }
        backdropPressedRef.current = false;
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={
          isLiquidGlass
            ? `kon-liquid-glass-shell pointer-events-auto relative my-auto w-full ${SIZE_MAP[size]} max-h-[92dvh] flex flex-col overflow-hidden animate-modal-in`
            : `kon-card pointer-events-auto relative my-auto w-full ${SIZE_MAP[size]} max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200/90 dark:border-slate-700/80 animate-modal-in`
        }
      >
        {isLiquidGlass && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
            <div className="kon-liquid-orb-a absolute -top-16 -left-12 w-56 h-56 rounded-full bg-sky-400/25 dark:bg-sky-500/20 blur-2xl" />
            <div className="kon-liquid-orb-b absolute -bottom-20 -right-12 w-64 h-64 rounded-full bg-indigo-400/22 dark:bg-violet-500/20 blur-2xl" />
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/90 to-transparent opacity-80" />
          </div>
        )}

        <div
          className={
            isLiquidGlass
              ? 'relative px-5 py-4 border-b border-white/55 dark:border-white/12 flex items-start justify-between gap-3 shrink-0 bg-white/30 dark:bg-slate-900/30'
              : 'px-5 py-4 border-b border-slate-200/70 dark:border-slate-800/80 flex items-start justify-between gap-3 shrink-0 bg-white dark:bg-[#0e1526]'
          }
        >
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50 truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            aria-label="Close dialog"
            className={
              isLiquidGlass
                ? 'p-1.5 rounded-xl bg-white/55 dark:bg-slate-800/60 border border-white/70 dark:border-white/15 text-slate-600 dark:text-slate-200 hover:bg-white/85 dark:hover:bg-slate-700/70 transition-colors cursor-pointer shrink-0'
                : 'p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0'
            }
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>

        {footer && (
          <div
            className={
              isLiquidGlass
                ? 'relative px-5 py-3.5 border-t border-white/50 dark:border-white/10 bg-white/25 dark:bg-slate-900/25 flex items-center justify-end gap-2 shrink-0'
                : 'px-5 py-3.5 border-t border-slate-200/70 dark:border-slate-800/80 bg-slate-50/90 dark:bg-slate-900/80 flex items-center justify-end gap-2 shrink-0'
            }
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
