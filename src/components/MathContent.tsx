import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import katex from 'katex';
import { RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { TestDiagramAsset } from '../lib/types';

type MathToken =
  | { type: 'text'; value: string }
  | { type: 'inline'; value: string }
  | { type: 'display'; value: string };

const MATH_TOKEN_REGEX =
  /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\\begin\{(?:aligned|align\*?|pmatrix|bmatrix|vmatrix|matrix|cases|array)\}[\s\S]+?\\end\{(?:aligned|align\*?|pmatrix|bmatrix|vmatrix|matrix|cases|array)\}|(?<!\\)\$(?!\s)([^$\n]+?)(?<!\\)(?<!\s)\$)/g;

export function tokenizeMathText(input: string): MathToken[] {
  if (!input) return [];
  const tokens: MathToken[] = [];
  let lastIndex = 0;
  MATH_TOKEN_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = MATH_TOKEN_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    const full = match[0];
    if (full.startsWith('$$') && full.endsWith('$$')) {
      tokens.push({ type: 'display', value: full.slice(2, -2).trim() });
    } else if (full.startsWith('\\[') && full.endsWith('\\]')) {
      tokens.push({ type: 'display', value: full.slice(2, -2).trim() });
    } else if (full.startsWith('\\(') && full.endsWith('\\)')) {
      tokens.push({ type: 'inline', value: full.slice(2, -2).trim() });
    } else if (full.startsWith('\\begin{')) {
      tokens.push({ type: 'display', value: full.trim() });
    } else if (full.startsWith('$') && full.endsWith('$')) {
      tokens.push({ type: 'inline', value: full.slice(1, -1).trim() });
    } else {
      tokens.push({ type: 'text', value: full });
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', value: input.slice(lastIndex) });
  }

  return tokens;
}

const KatexNode: React.FC<{ expr: string; displayMode: boolean }> = ({ expr, displayMode }) => {
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    try {
      katex.render(expr, el, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
        output: 'htmlAndMathml',
      });
    } catch {
      el.textContent = expr;
    }
  }, [expr, displayMode]);

  if (displayMode) {
    return (
      <span
        ref={containerRef}
        className="block my-2 py-1 max-w-full overflow-x-auto text-center"
      />
    );
  }

  return <span ref={containerRef} className="inline-block align-baseline max-w-full overflow-x-auto" />;
};

export const MathContent: React.FC<{
  text?: string;
  className?: string;
  inline?: boolean;
}> = ({ text = '', className = '', inline = false }) => {
  const tokens = useMemo(() => tokenizeMathText(text), [text]);

  if (!text) return null;

  const Wrapper = inline ? 'span' : 'div';

  return (
    <Wrapper
      className={`whitespace-pre-wrap break-words leading-relaxed max-w-full ${className}`}
    >
      {tokens.map((tok, idx) => {
        if (tok.type === 'text') {
          return <React.Fragment key={idx}>{tok.value.replace(/\\\$/g, '$')}</React.Fragment>;
        }
        return <KatexNode key={idx} expr={tok.value} displayMode={tok.type === 'display'} />;
      })}
    </Wrapper>
  );
};

export const DiagramImage: React.FC<{
  diagram: TestDiagramAsset;
  compact?: boolean;
  className?: string;
  onZoom?: (diagram: TestDiagramAsset) => void;
}> = ({ diagram, compact = false, className = '', onZoom }) => {
  const [errored, setErrored] = useState(false);

  if (!diagram?.url) return null;

  return (
    <div
      className={`group relative inline-flex flex-col items-center rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white p-2 shadow-sm max-w-full ${className}`}
    >
      {errored ? (
        <div className="px-3 py-4 text-[11px] text-rose-600 bg-rose-50 rounded-lg">
          Unable to load diagram image
        </div>
      ) : (
        <img
          src={diagram.url}
          alt={diagram.caption || 'Question diagram'}
          loading="lazy"
          onError={() => setErrored(true)}
          onClick={(e) => {
            if (!onZoom) return;
            e.stopPropagation();
            onZoom(diagram);
          }}
          className={`object-contain rounded bg-white max-w-full w-auto ${
            compact ? 'max-h-36 sm:max-h-44' : 'max-h-72 sm:max-h-96'
          } ${onZoom ? 'cursor-zoom-in' : ''}`}
        />
      )}
      {onZoom && !errored && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onZoom(diagram);
          }}
          title="Zoom diagram"
          aria-label="Zoom diagram"
          className="absolute top-2 right-2 p-1.5 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shadow cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      )}
      {diagram.caption && (
        <span className="mt-1.5 text-[11px] text-slate-600 font-medium text-center max-w-xs truncate">
          {diagram.caption}
        </span>
      )}
    </div>
  );
};

export const DiagramZoomModal: React.FC<{
  diagram: TestDiagramAsset | null;
  onClose: () => void;
}> = ({ diagram, onClose }) => {
  const [zoomPct, setZoomPct] = useState(100);

  useEffect(() => {
    setZoomPct(100);
  }, [diagram?.url]);

  useEffect(() => {
    if (!diagram) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [diagram, onClose]);

  if (!diagram || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[150] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl max-w-5xl w-full max-h-[90dvh] flex flex-col overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {diagram.caption || 'Question Diagram Viewer'}
            </div>
            <div className="text-[11px] text-slate-500 font-mono">
              Page {diagram.pageIndex + 1} · {zoomPct}%
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setZoomPct((z) => Math.max(50, z - 25))}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoomPct(100)}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-mono hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" /> 100%
            </button>
            <button
              type="button"
              onClick={() => setZoomPct((z) => Math.min(250, z + 25))}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 ml-1 cursor-pointer"
              aria-label="Close zoom modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto p-4 sm:p-6 bg-slate-100 dark:bg-slate-950 flex items-center justify-center">
          <div className="bg-white rounded-xl p-3 shadow-md inline-block">
            <img
              src={diagram.url}
              alt={diagram.caption || 'Zoomed diagram'}
              style={{ width: `${zoomPct}%`, minWidth: 'min(100%, 260px)' }}
              className="max-w-none h-auto object-contain rounded"
            />
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
