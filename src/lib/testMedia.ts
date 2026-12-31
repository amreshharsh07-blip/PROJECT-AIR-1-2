import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { TestPageAsset } from './types';
import { clampNormalizedBBox, type NormalizedBBox } from './testVerification';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const MAX_TEST_PAPER_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_TEST_PDF_PAGES = 60;

export interface RenderedPaperPage {
  pageIndex: number; // 0-based
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
  aiBase64: string;
  aiMimeType: 'image/jpeg' | 'image/png';
  previewDataUrl: string;
}

function getSafeMimeType(file: File): string {
  const raw = (file.type || '').toLowerCase().trim();
  if (raw === 'application/pdf' || raw === 'image/png' || raw === 'image/jpeg' || raw === 'image/webp') {
    return raw;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return raw || 'application/octet-stream';
}

export function isSupportedTestPaperFile(file: File): boolean {
  const mime = getSafeMimeType(file);
  return (
    mime === 'application/pdf' ||
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp'
  );
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('Failed to encode rendered image.'));
        else resolve(blob);
      },
      type,
      quality
    );
  });
}

function encodeAiCanvas(canvas: HTMLCanvasElement): {
  aiBase64: string;
  aiMimeType: 'image/jpeg' | 'image/png';
} {
  // High-contrast crisp page for Gemini OCR + bbox grounding (downscale slightly only if huge)
  const maxDim = 2000;
  const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
  let target = canvas;
  if (scale < 0.98) {
    const resized = document.createElement('canvas');
    resized.width = Math.max(1, Math.round(canvas.width * scale));
    resized.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = resized.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, resized.width, resized.height);
      ctx.drawImage(canvas, 0, 0, resized.width, resized.height);
      target = resized;
    }
  }
  const dataUrl = target.toDataURL('image/png');
  // If PNG exceeds ~4.2 MB base64, use high-quality JPEG (94%) so batches stay crisp and fast
  if (dataUrl.length > 4.2 * 1024 * 1024) {
    const jpgUrl = target.toDataURL('image/jpeg', 0.94);
    return {
      aiBase64: jpgUrl.split(',')[1] || '',
      aiMimeType: 'image/jpeg',
    };
  }
  return {
    aiBase64: dataUrl.split(',')[1] || '',
    aiMimeType: 'image/png',
  };
}

export async function renderTestPaperFileToPages(
  file: File,
  onPageProgress?: (rendered: number, total: number) => void
): Promise<{ mimeType: string; pages: RenderedPaperPage[] }> {
  const mimeType = getSafeMimeType(file);
  if (!isSupportedTestPaperFile(file)) {
    throw new Error('Unsupported file format. Please upload a PDF, PNG, JPG, or WEBP question paper.');
  }
  if (file.size <= 0 || file.size > MAX_TEST_PAPER_BYTES) {
    throw new Error('Question paper file must be under 25 MB.');
  }

  if (mimeType === 'application/pdf') {
    const buffer = await file.arrayBuffer();
    const loadingTask = getDocument({ data: new Uint8Array(buffer) });
    const pdfDoc = await loadingTask.promise;
    const totalPages = Math.min(pdfDoc.numPages, MAX_TEST_PDF_PAGES);
    const pages: RenderedPaperPage[] = [];

    for (let p = 1; p <= totalPages; p++) {
      const page = await pdfDoc.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      // Target ~1850-2200px width for crisp diagrams, subscripts, and superscripts
      const targetScale = Math.min(2.6, Math.max(1.8, 1950 / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      await page.render({
        canvas,
        viewport,
        background: 'rgb(255, 255, 255)',
      }).promise;

      const { aiBase64, aiMimeType } = encodeAiCanvas(canvas);
      pages.push({
        pageIndex: p - 1,
        width: canvas.width,
        height: canvas.height,
        canvas,
        aiBase64,
        aiMimeType,
        previewDataUrl: canvas.toDataURL('image/webp', 0.88),
      });
      onPageProgress?.(p, totalPages);
    }

    await loadingTask.destroy();
    return { mimeType, pages };
  }

  // Image file (PNG / JPG / WEBP)
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the uploaded question paper image.'));
      el.src = objectUrl;
    });

    const canvas = document.createElement('canvas');
    // Preserve native sharpness up to 2400px max dimension
    const scale = Math.min(1, 2400 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 1200) * scale));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 1600) * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const { aiBase64, aiMimeType } = encodeAiCanvas(canvas);
    onPageProgress?.(1, 1);

    return {
      mimeType,
      pages: [
        {
          pageIndex: 0,
          width: canvas.width,
          height: canvas.height,
          canvas,
          aiBase64,
          aiMimeType,
          previewDataUrl: canvas.toDataURL('image/png'),
        },
      ],
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadTestMediaBlob(params: {
  instituteId: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  kind: 'original' | 'page' | 'diagram';
  idToken: string;
}): Promise<{ url: string; fileId: string; name: string; type: string; size: number }> {
  const { instituteId, blob, fileName, mimeType, kind, idToken } = params;
  const url = `/api/test-media/upload?instituteId=${encodeURIComponent(instituteId)}&kind=${encodeURIComponent(kind)}&fileName=${encodeURIComponent(fileName.slice(0, 160))}&mimeType=${encodeURIComponent(mimeType)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': mimeType || 'application/octet-stream',
    },
    body: blob,
  });
  const body = (await resp.json().catch(() => ({}))) as {
    url?: string;
    fileId?: string;
    name?: string;
    type?: string;
    size?: number;
    error?: string;
  };
  if (!resp.ok || !body.url) {
    throw new Error(body.error || 'Failed to upload test media asset.');
  }
  return {
    url: body.url,
    fileId: body.fileId || '',
    name: body.name || fileName,
    type: body.type || mimeType,
    size: body.size ?? blob.size,
  };
}

export async function uploadRenderedPagesToServer(
  instituteId: string,
  pages: RenderedPaperPage[],
  baseFileName: string,
  idToken: string,
  onProgress?: (uploaded: number, total: number) => void
): Promise<TestPageAsset[]> {
  const uploadedPages: TestPageAsset[] = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const blob = await canvasToBlob(p.canvas, 'image/png');
    const uploaded = await uploadTestMediaBlob({
      instituteId,
      blob,
      fileName: `${baseFileName}_page_${p.pageIndex + 1}.png`,
      mimeType: 'image/png',
      kind: 'page',
      idToken,
    });
    uploadedPages.push({
      pageIndex: p.pageIndex,
      url: uploaded.url,
      width: p.width,
      height: p.height,
    });
    onProgress?.(i + 1, pages.length);
  }
  return uploadedPages;
}

export async function cropBBoxFromCanvasAndUpload(params: {
  canvas: HTMLCanvasElement;
  bbox: NormalizedBBox;
  instituteId: string;
  fileName: string;
  idToken: string;
  paddingPx?: number;
}): Promise<{ url: string; width: number; height: number; bbox: NormalizedBBox } | null> {
  const clamped = clampNormalizedBBox(params.bbox);
  if (!clamped) return null;

  const [ymin, xmin, ymax, xmax] = clamped;
  const srcW = params.canvas.width;
  const srcH = params.canvas.height;
  const pad = params.paddingPx ?? 10;

  const x0 = Math.max(0, Math.floor((xmin / 1000) * srcW) - pad);
  const y0 = Math.max(0, Math.floor((ymin / 1000) * srcH) - pad);
  const x1 = Math.min(srcW, Math.ceil((xmax / 1000) * srcW) + pad);
  const y1 = Math.min(srcH, Math.ceil((ymax / 1000) * srcH) + pad);
  const cropW = Math.max(12, x1 - x0);
  const cropH = Math.max(12, y1 - y0);

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropW;
  cropCanvas.height = cropH;
  const ctx = cropCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cropW, cropH);
  ctx.drawImage(params.canvas, x0, y0, cropW, cropH, 0, 0, cropW, cropH);

  const blob = await canvasToBlob(cropCanvas, 'image/png');
  const uploaded = await uploadTestMediaBlob({
    instituteId: params.instituteId,
    blob,
    fileName: params.fileName,
    mimeType: 'image/png',
    kind: 'diagram',
    idToken: params.idToken,
  });

  return {
    url: uploaded.url,
    width: cropW,
    height: cropH,
    bbox: clamped,
  };
}

export async function cropBBoxFromImageUrlAndUpload(params: {
  imageUrl: string;
  bbox: NormalizedBBox;
  instituteId: string;
  fileName: string;
  idToken: string;
}): Promise<{ url: string; width: number; height: number; bbox: NormalizedBBox } | null> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not load original page image for cropping.'));
    el.src = params.imageUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || 1200;
  canvas.height = img.naturalHeight || 1600;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  return cropBBoxFromCanvasAndUpload({
    canvas,
    bbox: params.bbox,
    instituteId: params.instituteId,
    fileName: params.fileName,
    idToken: params.idToken,
    paddingPx: 4,
  });
}

export async function deleteInstituteTestMedia(instituteId: string, idToken: string): Promise<void> {
  if (!instituteId || !idToken) return;
  try {
    await fetch(`/api/test-media/${encodeURIComponent(instituteId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {
    // Non-fatal cleanup
  }
}
