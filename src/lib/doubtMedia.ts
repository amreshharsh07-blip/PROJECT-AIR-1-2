import type { DoubtAttachmentItem } from './types';

export const MAX_DOUBT_MEDIA_BYTES = 200 * 1024 * 1024; // 200 MB
export const DOUBT_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks to clear proxy request limits cleanly
export const MAX_DOUBT_ATTACHMENTS_PER_MESSAGE = 5;

const EXT_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  ogv: 'video/ogg',
  '3gp': 'video/3gpp',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
  log: 'text/plain',
  py: 'text/plain',
  js: 'text/plain',
  ts: 'text/plain',
  cpp: 'text/plain',
  c: 'text/plain',
  java: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
};

export type AttachmentVisualKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'file';

export function getFileExtension(fileName: string): string {
  const clean = (fileName || '').split('?')[0].trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  if (idx === -1 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1);
}

export function inferMediaMimeType(fileName: string, rawType?: string): string {
  const trimmed = (rawType || '').trim().toLowerCase();
  if (trimmed && trimmed !== 'application/octet-stream') {
    return trimmed.slice(0, 155);
  }
  const ext = getFileExtension(fileName);
  return EXT_MIME_MAP[ext] || trimmed || 'application/octet-stream';
}

export function classifyAttachmentKind(mimeType: string, fileName = ''): AttachmentVisualKind {
  const mime = inferMediaMimeType(fileName, mimeType);
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf' || getFileExtension(fileName) === 'pdf') return 'pdf';
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml'
  ) {
    return 'text';
  }
  return 'file';
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function normalizeAttachmentsList(docLike: {
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentType?: string;
  attachmentSize?: number;
  attachments?: DoubtAttachmentItem[];
}): DoubtAttachmentItem[] {
  if (Array.isArray(docLike.attachments) && docLike.attachments.length > 0) {
    return docLike.attachments
      .filter((a) => Boolean(a && a.url))
      .map((a) => ({
        url: a.url,
        name: a.name || 'Attachment',
        type: inferMediaMimeType(a.name || '', a.type),
        size: typeof a.size === 'number' ? a.size : 0,
      }));
  }
  if (docLike.attachmentUrl) {
    return [
      {
        url: docLike.attachmentUrl,
        name: docLike.attachmentName || 'Attachment',
        type: inferMediaMimeType(docLike.attachmentName || '', docLike.attachmentType),
        size: typeof docLike.attachmentSize === 'number' ? docLike.attachmentSize : 0,
      },
    ];
  }
  return [];
}

function sendChunkWithProgress(
  url: string,
  chunk: Blob,
  idToken: string,
  onChunkProgress: (loadedInChunk: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onChunkProgress(ev.loaded);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onChunkProgress(chunk.size);
        resolve();
      } else {
        let msg = `Chunk upload failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText) as { error?: string };
          if (parsed.error) msg = parsed.error;
        } catch {
          // ignore
        }
        reject(new Error(msg));
      }
    };
    xhr.onerror = () => reject(new Error('Network error while uploading media chunk.'));
    xhr.onabort = () => reject(new Error('Upload cancelled.'));
    xhr.send(chunk);
  });
}

export async function uploadDoubtMediaFile(
  instituteId: string,
  file: File,
  idToken: string,
  onProgress?: (pct: number, loadedBytes: number, totalBytes: number) => void
): Promise<DoubtAttachmentItem> {
  if (!instituteId) throw new Error('Institute is not ready.');
  if (!idToken) throw new Error('Authentication token unavailable. Please sign in again.');
  if (file.size <= 0) {
    throw new Error(`"${file.name}" is empty (0 bytes).`);
  }
  if (file.size > MAX_DOUBT_MEDIA_BYTES) {
    throw new Error(`"${file.name}" exceeds the 200 MB limit (${formatFileSize(file.size)}).`);
  }

  const mimeType = inferMediaMimeType(file.name, file.type);

  const initRes = await fetch('/api/doubt-media/upload-init', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      instituteId,
      fileName: file.name.slice(0, 180),
      mimeType,
      size: file.size,
    }),
  });

  const initBody = (await initRes.json().catch(() => ({}))) as {
    fileId?: string;
    chunkSize?: number;
    error?: string;
  };
  if (!initRes.ok || !initBody.fileId) {
    throw new Error(initBody.error || 'Could not initialize file upload.');
  }

  const fileId = initBody.fileId;
  const chunkSize = initBody.chunkSize || DOUBT_UPLOAD_CHUNK_BYTES;

  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, file.size);
    const slice = file.slice(offset, end);
    await sendChunkWithProgress(
      `/api/doubt-media/upload-chunk/${encodeURIComponent(instituteId)}/${encodeURIComponent(fileId)}?offset=${offset}`,
      slice,
      idToken,
      (loadedInChunk) => {
        if (!onProgress) return;
        const totalLoaded = Math.min(file.size, offset + loadedInChunk);
        const pct = Math.min(99, Math.round((totalLoaded / file.size) * 100));
        onProgress(pct, totalLoaded, file.size);
      }
    );
  }

  const completeRes = await fetch(
    `/api/doubt-media/upload-complete/${encodeURIComponent(instituteId)}/${encodeURIComponent(fileId)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    }
  );

  const completeBody = (await completeRes.json().catch(() => ({}))) as Partial<DoubtAttachmentItem> & {
    error?: string;
  };
  if (!completeRes.ok || !completeBody.url) {
    throw new Error(completeBody.error || 'Failed to finalize uploaded file.');
  }

  onProgress?.(100, file.size, file.size);

  return {
    url: completeBody.url,
    name: (completeBody.name || file.name).slice(0, 180),
    type: inferMediaMimeType(completeBody.name || file.name, completeBody.type || mimeType),
    size: typeof completeBody.size === 'number' ? completeBody.size : file.size,
  };
}

export async function deleteDoubtMediaByUrl(url: string, idToken: string): Promise<void> {
  if (!url || !url.startsWith('/api/doubt-media/') || !idToken) return;
  try {
    await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {
    // Non-fatal media cleanup
  }
}

export async function deleteInstituteDoubtMedia(instituteId: string, idToken: string): Promise<void> {
  if (!instituteId || !idToken) return;
  try {
    await fetch(`/api/doubt-media/${encodeURIComponent(instituteId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {
    // Non-fatal media cleanup
  }
}
