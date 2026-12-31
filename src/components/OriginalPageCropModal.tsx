import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Crop, ExternalLink, Loader2, X } from 'lucide-react';
import type { TestDiagramAsset, TestPageAsset } from '../lib/types';
import type { NormalizedBBox } from '../lib/testVerification';
import { cropBBoxFromImageUrlAndUpload } from '../lib/testMedia';

export type CropTarget =
  | { kind: 'prompt'; position: 'above_prompt' | 'below_prompt' }
  | { kind: 'option'; optionIndex: 0 | 1 | 2 | 3 };

interface OriginalPageCropModalProps {
  open: boolean;
  pages: TestPageAsset[];
  initialPageIndex?: number;
  highlightBBox?: NormalizedBBox;
  originalFileUrl?: string;
  originalFileName?: string;
  questionLabel?: string;
  instituteId: string;
  getIdToken: () => Promise<string>;
  defaultTarget?: CropTarget;
  onAttachDiagram: (target: CropTarget, asset: TestDiagramAsset) => void;
  onClose: () => void;
}

export const OriginalPageCropModal: React.FC<OriginalPageCropModalProps> = ({
  open,
  pages,
  initialPageIndex = 0,
  highlightBBox,
  originalFileUrl,
  originalFileName,
  questionLabel,
  instituteId,
  getIdToken,
  defaultTarget = { kind: 'prompt', position: 'below_prompt' },
  onAttachDiagram,
  onClose,
}) => {
  const [pageIdx, setPageIdx] = useState(initialPageIndex);
  const [target, setTarget] = useState<CropTarget>(defaultTarget);
  const [caption, setCaption] = useState('');
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [cropping, setCropping] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);
  const imgContainerRef = useRef<HTMLDivElement>(null);

  const defaultKind = defaultTarget.kind;
  const defaultPromptPos = defaultTarget.kind === 'prompt' ? defaultTarget.position : 'below_prompt';
  const defaultOptionIdx = defaultTarget.kind === 'option' ? defaultTarget.optionIndex : 0;

  useEffect(() => {
    if (open) {
      setPageIdx(Math.max(0, Math.min(Math.max(0, pages.length - 1), initialPageIndex)));
      setTarget(
        defaultKind === 'option'
          ? { kind: 'option', optionIndex: defaultOptionIdx }
          : { kind: 'prompt', position: defaultPromptPos }
      );
      setCaption('');
      setDragStart(null);
      setDragCurrent(null);
      setCropError(null);
    }
  }, [open, initialPageIndex, pages.length, defaultKind, defaultPromptPos, defaultOptionIdx]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const currentPage = pages[pageIdx] || pages[0];

  const getRelCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = imgContainerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1000, Math.round(((clientX - rect.left) / rect.width) * 1000)));
    const y = Math.max(0, Math.min(1000, Math.round(((clientY - rect.top) / rect.height) * 1000)));
    return { x, y };
  };

  const activeBox: NormalizedBBox | null =
    dragStart && dragCurrent
      ? [
          Math.min(dragStart.y, dragCurrent.y),
          Math.min(dragStart.x, dragCurrent.x),
          Math.max(dragStart.y, dragCurrent.y),
          Math.max(dragStart.x, dragCurrent.x),
        ]
      : null;

  const handleSaveCrop = async () => {
    if (!currentPage || !activeBox) return;
    const [ymin, xmin, ymax, xmax] = activeBox;
    if (ymax - ymin < 12 || xmax - xmin < 12) {
      setCropError('Drag a slightly larger rectangle around the diagram or formula.');
      return;
    }
    setCropError(null);
    setCropping(true);
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('Sign in required to save cropped diagrams.');
      const res = await cropBBoxFromImageUrlAndUpload({
        imageUrl: currentPage.url,
        bbox: activeBox,
        instituteId,
        fileName: `manual_crop_p${currentPage.pageIndex + 1}_${Date.now()}.png`,
        idToken,
      });
      if (!res) throw new Error('Selected area is too small to crop.');

      const asset: TestDiagramAsset = {
        id: `diag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        url: res.url,
        pageIndex: currentPage.pageIndex,
        bbox: res.bbox,
        width: res.width,
        height: res.height,
        position: target.kind === 'prompt' ? target.position : undefined,
        caption: caption.trim() || undefined,
      };
      onAttachDiagram(target, asset);
      setDragStart(null);
      setDragCurrent(null);
      setCaption('');
      onClose();
    } catch (err) {
      setCropError(err instanceof Error ? err.message : 'Failed to crop diagram.');
    } finally {
      setCropping(false);
    }
  };

  const targetValue =
    target.kind === 'prompt'
      ? `prompt:${target.position}`
      : `option:${target.optionIndex}`;

  return createPortal(
    <div
      className="fixed inset-0 z-[140] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl max-w-5xl w-full max-h-[92dvh] flex flex-col overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Crop className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="truncate">
                Original Paper View{questionLabel ? ` — ${questionLabel}` : ''}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Drag directly over any diagram, circuit, graph, or option figure on the page to crop and attach it.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {originalFileUrl && (
              <a
                href={originalFileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="kon-btn-secondary !py-1.5 !px-2.5 !text-xs inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {originalFileName ? 'Open Original' : 'Full File'}
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close original paper modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Crop target & Page navigation bar */}
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pageIdx <= 0}
              onClick={() => {
                setPageIdx((p) => Math.max(0, p - 1));
                setDragStart(null);
                setDragCurrent(null);
              }}
              className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
              Page {pages.length > 0 ? pageIdx + 1 : 0} / {pages.length}
            </span>
            <button
              type="button"
              disabled={pageIdx >= pages.length - 1}
              onClick={() => {
                setPageIdx((p) => Math.min(pages.length - 1, p + 1));
                setDragStart(null);
                setDragCurrent(null);
              }}
              className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
              aria-label="Next page"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Attach Crop To:
            </label>
            <select
              value={targetValue}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'prompt:above_prompt') setTarget({ kind: 'prompt', position: 'above_prompt' });
                else if (val === 'prompt:below_prompt') setTarget({ kind: 'prompt', position: 'below_prompt' });
                else if (val.startsWith('option:')) {
                  const idx = Number(val.split(':')[1]) as 0 | 1 | 2 | 3;
                  setTarget({ kind: 'option', optionIndex: idx });
                }
              }}
              className="kon-input !w-auto !py-1 !px-2 !text-xs"
            >
              <option value="prompt:below_prompt">Question Stem (Below Text)</option>
              <option value="prompt:above_prompt">Question Stem (Above Text)</option>
              <option value="option:0">Option A Diagram</option>
              <option value="option:1">Option B Diagram</option>
              <option value="option:2">Option C Diagram</option>
              <option value="option:3">Option D Diagram</option>
            </select>
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Optional caption"
              maxLength={80}
              className="kon-input !w-36 !py-1 !px-2 !text-xs"
            />
            {activeBox && (
              <button
                type="button"
                disabled={cropping}
                onClick={() => void handleSaveCrop()}
                className="kon-btn-primary !py-1.5 !px-3 !text-xs"
              >
                {cropping ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving Crop...
                  </>
                ) : (
                  <>
                    <Crop className="w-3.5 h-3.5" /> Save Cropped Diagram
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {cropError && (
          <div className="px-4 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 border-b border-rose-200 dark:border-rose-900/50">
            {cropError}
          </div>
        )}

        <div className="flex-1 overflow-auto p-4 bg-slate-100 dark:bg-slate-950 flex justify-center items-start">
          {currentPage ? (
            <div
              ref={imgContainerRef}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const pt = getRelCoords(e.clientX, e.clientY);
                if (!pt) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragStart(pt);
                setDragCurrent(pt);
                setCropError(null);
              }}
              onPointerMove={(e) => {
                if (!dragStart) return;
                const pt = getRelCoords(e.clientX, e.clientY);
                if (pt) setDragCurrent(pt);
              }}
              onPointerUp={(e) => {
                if (!dragStart) return;
                const pt = getRelCoords(e.clientX, e.clientY);
                if (pt) setDragCurrent(pt);
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }}
              className="relative inline-block select-none touch-none cursor-crosshair bg-white shadow-lg rounded-lg overflow-hidden max-w-full"
            >
              <img
                src={currentPage.url}
                alt={`Original page ${currentPage.pageIndex + 1}`}
                draggable={false}
                className="block max-w-full h-auto"
              />

              {/* Highlight extracted question boundary */}
              {highlightBBox && pageIdx === initialPageIndex && (
                <div
                  style={{
                    top: `${highlightBBox[0] / 10}%`,
                    left: `${highlightBBox[1] / 10}%`,
                    height: `${(highlightBBox[2] - highlightBBox[0]) / 10}%`,
                    width: `${(highlightBBox[3] - highlightBBox[1]) / 10}%`,
                  }}
                  className="pointer-events-none absolute border-2 border-indigo-500/80 bg-indigo-500/10 rounded"
                />
              )}

              {/* Active user selection box */}
              {activeBox && (
                <div
                  style={{
                    top: `${activeBox[0] / 10}%`,
                    left: `${activeBox[1] / 10}%`,
                    height: `${(activeBox[2] - activeBox[0]) / 10}%`,
                    width: `${(activeBox[3] - activeBox[1]) / 10}%`,
                  }}
                  className="pointer-events-none absolute border-2 border-emerald-500 bg-emerald-500/15 shadow-sm"
                />
              )}
            </div>
          ) : (
            <div className="py-12 text-xs text-slate-500">No rendered pages attached to this paper yet.</div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
