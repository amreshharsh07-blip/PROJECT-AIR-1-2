import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  File as FileIcon,
  FileCode2,
  FileText,
  Film,
  Image as ImageIcon,
  Maximize2,
  Music,
  Paperclip,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import { isFirestorePermissionDenied } from '../lib/admin';
import {
  classifyAttachmentKind,
  deleteDoubtMediaByUrl,
  formatFileSize,
  getFileExtension,
  MAX_DOUBT_ATTACHMENTS_PER_MESSAGE,
  MAX_DOUBT_MEDIA_BYTES,
  normalizeAttachmentsList,
  uploadDoubtMediaFile,
} from '../lib/doubtMedia';
import type { DoubtAttachmentItem, DoubtDoc, DoubtReplyDoc, TaskSubject } from '../lib/types';
import { getStudentNameByUid } from '../lib/utils';
import { Modal } from './ui/Modal';

interface UploadProgressState {
  fileIndex: number;
  totalFiles: number;
  fileName: string;
  pct: number;
  loadedBytes: number;
  totalBytes: number;
}

function AttachmentKindIcon({ item, className = 'w-4 h-4' }: { item: Pick<DoubtAttachmentItem, 'type' | 'name'>; className?: string }) {
  const kind = classifyAttachmentKind(item.type, item.name);
  if (kind === 'image') return <ImageIcon className={className} />;
  if (kind === 'video') return <Film className={className} />;
  if (kind === 'audio') return <Music className={className} />;
  if (kind === 'pdf') return <FileText className={className} />;
  if (kind === 'text') return <FileCode2 className={className} />;
  return <FileIcon className={className} />;
}

function withDownloadFlag(url: string): string {
  if (!url) return '#';
  if (url.startsWith('/api/doubt-media/')) {
    return url.includes('?') ? `${url}&download=1` : `${url}?download=1`;
  }
  return url;
}

export function DoubtRoomView() {
  const { institute, members, partner, doubts, user, pushNotification, showToast } = useInstitute();

  const [selectedDoubtId, setSelectedDoubtId] = useState<string | null>(null);
  const [replies, setReplies] = useState<DoubtReplyDoc[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'open' | 'solved' | 'mine'>('all');

  const [showNew, setShowNew] = useState(false);
  const [subject, setSubject] = useState<TaskSubject>('Physics');
  const [chapter, setChapter] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [newFormError, setNewFormError] = useState('');

  const [replyText, setReplyText] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [replyDragActive, setReplyDragActive] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingSolvedId, setTogglingSolvedId] = useState<string | null>(null);

  const [viewerItem, setViewerItem] = useState<DoubtAttachmentItem | null>(null);
  const [textPreview, setTextPreview] = useState<{ loading: boolean; content: string; error: string }>({
    loading: false,
    content: '',
    error: '',
  });

  const instituteId = institute?.id || '';
  const uid = user?.uid || '';
  const myName = getStudentNameByUid(uid, institute, members);

  const selectedDoubt = useMemo(
    () => (selectedDoubtId ? doubts.find((d) => d.id === selectedDoubtId) || null : null),
    [doubts, selectedDoubtId]
  );

  // Subscribe to replies for the selected doubt thread
  useEffect(() => {
    if (!instituteId || !uid || !selectedDoubtId || !institute?.memberIds?.includes(uid)) {
      setReplies([]);
      return;
    }
    const q = query(
      collection(db, `institutes/${instituteId}/doubts/${selectedDoubtId}/replies`),
      orderBy('createdAt', 'asc'),
      limit(100)
    );
    const unsub = onSnapshot(
      q,
      (snap) => setReplies(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DoubtReplyDoc, 'id'>) }))),
      (err) => {
        if (isFirestorePermissionDenied(err)) {
          setReplies([]);
          return;
        }
        console.warn('Doubt replies listener warning:', err);
      }
    );
    return unsub;
  }, [instituteId, uid, institute?.memberIds, selectedDoubtId]);

  // Load text/code preview when viewing a text-type file inside Viewer Modal
  useEffect(() => {
    if (!viewerItem) {
      setTextPreview({ loading: false, content: '', error: '' });
      return;
    }
    const kind = classifyAttachmentKind(viewerItem.type, viewerItem.name);
    if (kind !== 'text') {
      setTextPreview({ loading: false, content: '', error: '' });
      return;
    }

    let cancelled = false;
    setTextPreview({ loading: true, content: '', error: '' });
    fetch(viewerItem.url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.text();
        if (cancelled) return;
        const truncated =
          raw.length > 250_000
            ? `${raw.slice(0, 250_000)}\n\n--- Preview truncated at 250 KB. Download the file to view the rest. ---`
            : raw;
        setTextPreview({ loading: false, content: truncated, error: '' });
      })
      .catch((err) => {
        if (cancelled) return;
        setTextPreview({
          loading: false,
          content: '',
          error: err instanceof Error ? err.message : 'Unable to preview file content.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [viewerItem]);

  const appendSelectedFiles = (
    incoming: FileList | File[],
    existing: File[],
    setter: React.Dispatch<React.SetStateAction<File[]>>
  ) => {
    const picked = Array.from(incoming);
    if (picked.length === 0) return;

    const valid: File[] = [];
    for (const file of picked) {
      if (file.size <= 0) {
        showToast(`"${file.name}" is empty (0 bytes).`);
        continue;
      }
      if (file.size > MAX_DOUBT_MEDIA_BYTES) {
        showToast(`"${file.name}" exceeds the 200 MB limit (${formatFileSize(file.size)}).`);
        continue;
      }
      valid.push(file);
    }

    if (valid.length === 0) return;

    const combined = [...existing];
    for (const f of valid) {
      if (combined.length >= MAX_DOUBT_ATTACHMENTS_PER_MESSAGE) {
        showToast(`Up to ${MAX_DOUBT_ATTACHMENTS_PER_MESSAGE} files can be sent in one message.`);
        break;
      }
      const duplicate = combined.some(
        (cur) => cur.name === f.name && cur.size === f.size && cur.lastModified === f.lastModified
      );
      if (!duplicate) combined.push(f);
    }
    setter(combined);
  };

  const uploadBatch = async (files: File[]): Promise<DoubtAttachmentItem[]> => {
    if (files.length === 0) return [];
    if (!user) throw new Error('Please sign in again before uploading files.');
    const idToken = await user.getIdToken();
    const uploaded: DoubtAttachmentItem[] = [];

    for (let i = 0; i < files.length; i += 1) {
      const f = files[i];
      setUploadProgress({
        fileIndex: i + 1,
        totalFiles: files.length,
        fileName: f.name,
        pct: 0,
        loadedBytes: 0,
        totalBytes: f.size,
      });
      const item = await uploadDoubtMediaFile(instituteId, f, idToken, (pct, loadedBytes, totalBytes) => {
        setUploadProgress({
          fileIndex: i + 1,
          totalFiles: files.length,
          fileName: f.name,
          pct,
          loadedBytes,
          totalBytes,
        });
      });
      uploaded.push(item);
    }

    return uploaded;
  };

  const handleCreateDoubt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instituteId || !uid) return;
    const cleanTitle = title.trim();
    if (cleanTitle.length < 2) {
      setNewFormError('Please enter a doubt heading (at least 2 characters).');
      return;
    }
    const safeAuthorName = (myName || 'Student').trim().slice(0, 80) || 'Student';
    setNewFormError('');
    setUploading(true);
    try {
      const uploaded = await uploadBatch(newFiles);
      const first = uploaded[0];
      const id = `dbt_${Date.now()}`;
      const now = new Date().toISOString();
      const docData: Omit<DoubtDoc, 'id'> = {
        authorUid: uid,
        authorName: safeAuthorName,
        subject,
        chapter: chapter.trim().slice(0, 120),
        title: cleanTitle.slice(0, 160),
        body: body.trim().slice(0, 2000),
        attachmentUrl: first?.url || '',
        attachmentName: first?.name || '',
        attachmentType: first?.type || '',
        attachmentSize: first?.size || 0,
        attachments: uploaded,
        status: 'open',
        replyCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(doc(db, `institutes/${instituteId}/doubts`, id), docData);
      if (partner?.uid) {
        void pushNotification(
          partner.uid,
          `New Doubt (${subject}): ${docData.title}`,
          `${myName} posted a doubt${docData.chapter ? ` in ${docData.chapter}` : ''}${
            uploaded.length > 0 ? ` with ${uploaded.length} file(s)` : ''
          }.`,
          'doubts'
        );
      }
      setTitle('');
      setChapter('');
      setBody('');
      setNewFiles([]);
      setShowNew(false);
      setSelectedDoubtId(id);
      showToast('Doubt thread posted.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to post doubt.';
      setNewFormError(msg);
      showToast(msg);
      if (!(err instanceof Error && msg.includes('upload'))) {
        handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/doubts`);
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instituteId || !selectedDoubt || (!replyText.trim() && replyFiles.length === 0)) return;
    setUploading(true);
    try {
      const uploaded = await uploadBatch(replyFiles);
      const first = uploaded[0];
      const replyId = `rep_${Date.now()}`;
      const now = new Date().toISOString();
      const safeAuthorName = (myName || 'Student').trim().slice(0, 80) || 'Student';
      await setDoc(doc(db, `institutes/${instituteId}/doubts/${selectedDoubt.id}/replies`, replyId), {
        doubtId: selectedDoubt.id,
        authorUid: uid,
        authorName: safeAuthorName,
        body: replyText.trim().slice(0, 1500),
        attachmentUrl: first?.url || '',
        attachmentName: first?.name || '',
        attachmentType: first?.type || '',
        attachmentSize: first?.size || 0,
        attachments: uploaded,
        createdAt: now,
      });
      await updateDoc(doc(db, `institutes/${instituteId}/doubts`, selectedDoubt.id), {
        replyCount: increment(1),
        updatedAt: now,
      });
      if (partner?.uid) {
        const preview =
          replyText.trim().slice(0, 100) ||
          (uploaded.length === 1
            ? `Sent file: ${uploaded[0].name}`
            : `Sent ${uploaded.length} media files`);
        void pushNotification(
          partner.uid,
          `Reply in "${selectedDoubt.title}"`,
          `${myName}: ${preview}`,
          'doubts'
        );
      }
      setReplyText('');
      setReplyFiles([]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send reply.';
      showToast(msg);
      if (!(err instanceof Error && msg.includes('upload'))) {
        handleFirestoreError(
          err,
          OperationType.CREATE,
          `institutes/${instituteId}/doubts/${selectedDoubt.id}/replies`
        );
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleToggleSolved = async (d: DoubtDoc) => {
    if (!instituteId || togglingSolvedId === d.id) return;
    setTogglingSolvedId(d.id);
    const next = d.status === 'solved' ? 'open' : 'solved';
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/doubts`, d.id), {
        status: next,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/doubts/${d.id}`);
    } finally {
      setTogglingSolvedId(null);
    }
  };

  const handleDeleteDoubt = async (d: DoubtDoc) => {
    if (!instituteId || d.authorUid !== uid) return;
    setDeletingId(d.id);
    try {
      const idToken = user ? await user.getIdToken().catch(() => '') : '';
      const mediaUrlsToDelete = new Set<string>(
        normalizeAttachmentsList(d).map((item) => item.url)
      );

      const repSnap = await getDocs(collection(db, `institutes/${instituteId}/doubts/${d.id}/replies`));
      repSnap.docs.forEach((repDoc) => {
        const data = repDoc.data() as DoubtReplyDoc;
        normalizeAttachmentsList(data).forEach((item) => mediaUrlsToDelete.add(item.url));
      });

      await Promise.all(
        repSnap.docs.map((rep) => deleteDoc(doc(db, `institutes/${instituteId}/doubts/${d.id}/replies`, rep.id)))
      );
      await deleteDoc(doc(db, `institutes/${instituteId}/doubts`, d.id));

      if (idToken && mediaUrlsToDelete.size > 0) {
        await Promise.all(Array.from(mediaUrlsToDelete).map((url) => deleteDoubtMediaByUrl(url, idToken)));
      }

      if (selectedDoubtId === d.id) {
        setSelectedDoubtId(null);
      }
      setConfirmDeleteId(null);
      showToast('Doubt and attachments deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/doubts/${d.id}`);
    } finally {
      setDeletingId(null);
    }
  };

  const filtered = doubts
    .filter((d) => {
      if (filterMode === 'open') return d.status === 'open';
      if (filterMode === 'solved') return d.status === 'solved';
      if (filterMode === 'mine') return d.authorUid === uid;
      return true;
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const renderAttachments = (items: DoubtAttachmentItem[]) => {
    if (items.length === 0) return null;
    return (
      <div className="mt-3 space-y-2.5">
        {items.map((att, idx) => {
          const kind = classifyAttachmentKind(att.type, att.name);
          const extLabel = getFileExtension(att.name).toUpperCase() || 'FILE';
          const sizeLabel = att.size ? formatFileSize(att.size) : '';

          if (kind === 'image') {
            return (
              <div
                key={`${att.url}_${idx}`}
                className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-950/60 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setViewerItem(att)}
                  className="block w-full bg-slate-100 dark:bg-slate-900 cursor-zoom-in group relative"
                >
                  <img
                    src={att.url}
                    alt={att.name}
                    loading="lazy"
                    className="w-full max-h-72 object-contain mx-auto transition-transform duration-200 group-hover:scale-[1.01]"
                  />
                </button>
                <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs border-t border-slate-200/70 dark:border-slate-800">
                  <div className="flex items-center gap-2 min-w-0 text-slate-700 dark:text-slate-300">
                    <ImageIcon className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span className="truncate font-medium">{att.name}</span>
                    {sizeLabel && (
                      <span className="text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                        · {sizeLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewerItem(att)}
                      className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View
                    </button>
                    <a
                      href={withDownloadFlag(att.url)}
                      download={att.name}
                      className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Save
                    </a>
                  </div>
                </div>
              </div>
            );
          }

          if (kind === 'video') {
            return (
              <div
                key={`${att.url}_${idx}`}
                className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-950/60 overflow-hidden"
              >
                <video
                  controls
                  preload="metadata"
                  playsInline
                  src={att.url}
                  className="w-full max-h-80 bg-black"
                />
                <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs border-t border-slate-200/70 dark:border-slate-800">
                  <div className="flex items-center gap-2 min-w-0 text-slate-700 dark:text-slate-300">
                    <Film className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span className="truncate font-medium">{att.name}</span>
                    {sizeLabel && (
                      <span className="text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                        · {sizeLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewerItem(att)}
                      className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      Theater
                    </button>
                    <a
                      href={withDownloadFlag(att.url)}
                      download={att.name}
                      className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Save
                    </a>
                  </div>
                </div>
              </div>
            );
          }

          if (kind === 'audio') {
            return (
              <div
                key={`${att.url}_${idx}`}
                className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-950/60 p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0 text-slate-800 dark:text-slate-200">
                    <Music className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span className="truncate font-medium">{att.name}</span>
                    {sizeLabel && (
                      <span className="text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                        · {sizeLabel}
                      </span>
                    )}
                  </div>
                  <a
                    href={withDownloadFlag(att.url)}
                    download={att.name}
                    className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 font-medium shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Save
                  </a>
                </div>
                <audio controls preload="metadata" src={att.url} className="w-full h-9" />
              </div>
            );
          }

          return (
            <div
              key={`${att.url}_${idx}`}
              className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-950/60 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-9 h-9 rounded-lg bg-indigo-600/10 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <AttachmentKindIcon item={att} className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {att.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {kind === 'pdf' ? 'PDF Document' : `${extLabel} File`}
                    {sizeLabel ? ` · ${sizeLabel}` : ''}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(kind === 'pdf' || kind === 'text') && (
                  <button
                    type="button"
                    onClick={() => setViewerItem(att)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {kind === 'pdf' ? 'Open PDF' : 'Preview'}
                  </button>
                )}
                <a
                  href={withDownloadFlag(att.url)}
                  download={att.name}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </a>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Doubt Room
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Peer-to-peer live doubt threads with subject/chapter tags and photos, videos, PDFs &amp; files up to 200 MB.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setNewFormError('');
            setShowNew(true);
          }}
          className="kon-btn-primary self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Ask Doubt
        </button>
      </div>

      {/* Ask Doubt Modal */}
      <Modal
        open={showNew}
        onClose={() => {
          if (!uploading) setShowNew(false);
        }}
        title="Ask a Doubt"
        subtitle="Attach photos, videos, audio notes, PDFs, or study files up to 200 MB each."
        size="lg"
      >
        <form onSubmit={handleCreateDoubt} className="space-y-3.5">
          {newFormError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              {newFormError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Subject
              </label>
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value as TaskSubject)}
                className="kon-input"
              >
                <option value="Physics">Physics</option>
                <option value="Chemistry">Chemistry</option>
                <option value="Mathematics">Mathematics</option>
                <option value="General">General</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Chapter Tag
              </label>
              <input
                value={chapter}
                onChange={(e) => setChapter(e.target.value)}
                maxLength={120}
                placeholder="e.g. Electrostatics"
                className="kon-input"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Doubt Heading
            </label>
            <input
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Summarize your question concisely"
              className="kon-input"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Details &amp; Attempt
            </label>
            <textarea
              rows={4}
              maxLength={2000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Describe your steps and where you got stuck..."
              className="kon-input"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="kon-btn-secondary cursor-pointer whitespace-nowrap">
                <Paperclip className="w-3.5 h-3.5 shrink-0" />
                Attach Media / PDF / Files (up to 200 MB)
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      appendSelectedFiles(e.target.files, newFiles, setNewFiles);
                      e.target.value = '';
                    }
                  }}
                />
              </label>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {newFiles.length}/{MAX_DOUBT_ATTACHMENTS_PER_MESSAGE} files
              </span>
            </div>

            {newFiles.length > 0 && (
              <div className="space-y-1.5">
                {newFiles.map((f, idx) => (
                  <div
                    key={`${f.name}_${f.size}_${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800/70 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <AttachmentKindIcon item={{ type: f.type, name: f.name }} className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">{f.name}</span>
                      <span className="text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                        · {formatFileSize(f.size)}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => setNewFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer disabled:opacity-40"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {uploadProgress && showNew && (
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                  <span className="truncate">
                    Uploading {uploadProgress.fileIndex}/{uploadProgress.totalFiles}: {uploadProgress.fileName}
                  </span>
                  <span className="shrink-0">{uploadProgress.pct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 transition-all duration-150"
                    style={{ width: `${uploadProgress.pct}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatFileSize(uploadProgress.loadedBytes)} / {formatFileSize(uploadProgress.totalBytes)}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
            <button
              type="button"
              disabled={uploading}
              onClick={() => setShowNew(false)}
              className="kon-btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={uploading} className="kon-btn-primary">
              {uploading ? 'Uploading & Posting...' : 'Post Doubt'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Viewer Modal for Photos, PDFs, Videos & Text/Code Files */}
      <Modal
        open={Boolean(viewerItem)}
        onClose={() => setViewerItem(null)}
        title={viewerItem?.name || 'File Viewer'}
        subtitle={
          viewerItem
            ? `${classifyAttachmentKind(viewerItem.type, viewerItem.name).toUpperCase()}${
                viewerItem.size ? ` · ${formatFileSize(viewerItem.size)}` : ''
              }`
            : undefined
        }
        size="xl"
        footer={
          viewerItem ? (
            <div className="flex flex-wrap items-center justify-end gap-2 w-full">
              <a
                href={viewerItem.url}
                target="_blank"
                rel="noreferrer"
                className="kon-btn-secondary"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open in Tab
              </a>
              <a
                href={withDownloadFlag(viewerItem.url)}
                download={viewerItem.name}
                className="kon-btn-primary"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </a>
            </div>
          ) : undefined
        }
      >
        {viewerItem && (() => {
          const kind = classifyAttachmentKind(viewerItem.type, viewerItem.name);
          if (kind === 'image') {
            return (
              <div className="flex items-center justify-center bg-slate-100 dark:bg-slate-950 rounded-xl p-2">
                <img
                  src={viewerItem.url}
                  alt={viewerItem.name}
                  className="max-w-full max-h-[70vh] object-contain rounded-lg"
                />
              </div>
            );
          }
          if (kind === 'video') {
            return (
              <video
                controls
                autoPlay
                playsInline
                src={viewerItem.url}
                className="w-full max-h-[70vh] rounded-xl bg-black"
              />
            );
          }
          if (kind === 'audio') {
            return (
              <div className="py-10 px-4 flex flex-col items-center gap-4">
                <div className="w-14 h-14 rounded-2xl bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <Music className="w-7 h-7" />
                </div>
                <audio controls autoPlay src={viewerItem.url} className="w-full max-w-md" />
              </div>
            );
          }
          if (kind === 'pdf') {
            return (
              <iframe
                src={viewerItem.url}
                title={viewerItem.name}
                className="w-full h-[70vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
              />
            );
          }
          if (kind === 'text') {
            if (textPreview.loading) {
              return <p className="py-12 text-center text-xs text-slate-500">Loading file contents...</p>;
            }
            if (textPreview.error) {
              return <p className="py-12 text-center text-xs text-rose-600">{textPreview.error}</p>;
            }
            return (
              <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto max-h-[65vh] leading-relaxed">
                {textPreview.content || '(Empty file)'}
              </pre>
            );
          }
          return (
            <div className="py-12 text-center space-y-2">
              <FileIcon className="w-10 h-10 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Use Download or Open in Tab below to access this file.
              </p>
            </div>
          );
        })()}
      </Modal>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Thread List */}
        <div className="kon-card overflow-hidden flex flex-col max-h-[640px]">
          <div className="p-2.5 border-b border-slate-200/70 dark:border-slate-800/80 flex gap-1">
            {(['all', 'open', 'solved', 'mine'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilterMode(f)}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors cursor-pointer ${
                  filterMode === f
                    ? 'bg-indigo-600/10 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70 overflow-y-auto flex-1">
            {filtered.length === 0 ? (
              <p className="p-8 text-xs text-slate-500 text-center">No doubt threads found.</p>
            ) : (
              filtered.map((d) => {
                const attCount = normalizeAttachmentsList(d).length;
                return (
                  <button
                    key={d.id}
                    onClick={() => setSelectedDoubtId(d.id)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer ${
                      selectedDoubt?.id === d.id
                        ? 'bg-indigo-500/10'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/35'
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {d.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      {d.subject} · {d.chapter || 'General'} · {d.replyCount} replies
                      {attCount > 0 ? ` · ${attCount} file${attCount === 1 ? '' : 's'}` : ''} ·{' '}
                      <span className={d.status === 'solved' ? 'text-emerald-600 dark:text-emerald-400 font-medium' : ''}>
                        {d.status === 'solved' ? 'Solved' : 'Open'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Live Discussion Thread */}
        <div
          className={`lg:col-span-2 kon-card flex flex-col min-h-[460px] max-h-[640px] overflow-hidden transition-colors ${
            replyDragActive ? 'ring-2 ring-indigo-500 bg-indigo-50/20 dark:bg-indigo-950/20' : ''
          }`}
          onDragOver={(e) => {
            if (!selectedDoubt) return;
            e.preventDefault();
            setReplyDragActive(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setReplyDragActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setReplyDragActive(false);
            if (!selectedDoubt || !e.dataTransfer?.files) return;
            appendSelectedFiles(e.dataTransfer.files, replyFiles, setReplyFiles);
          }}
        >
          {!selectedDoubt ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Select a doubt thread to view messages, stream files, and reply live.
              </p>
            </div>
          ) : (
            <>
              <div className="p-4 border-b border-slate-200/70 dark:border-slate-800/80 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    {selectedDoubt.title}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {selectedDoubt.authorName} · {selectedDoubt.subject} · {selectedDoubt.chapter || 'General'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleToggleSolved(selectedDoubt)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-xl border shrink-0 whitespace-nowrap transition-colors cursor-pointer ${
                      selectedDoubt.status === 'solved'
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                        : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {selectedDoubt.status === 'solved' ? 'Solved' : 'Mark Solved'}
                  </button>
                  {selectedDoubt.authorUid === uid &&
                    (confirmDeleteId === selectedDoubt.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={deletingId === selectedDoubt.id}
                          onClick={() => handleDeleteDoubt(selectedDoubt)}
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 text-white whitespace-nowrap cursor-pointer"
                        >
                          {deletingId === selectedDoubt.id ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="kon-btn-secondary !py-1.5 !px-2.5"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedDoubt.id)}
                        aria-label="Delete doubt"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-rose-300/70 dark:border-rose-900/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    ))}
                </div>
              </div>

              <div className="flex-1 p-4 space-y-3 overflow-y-auto">
                <div className="p-4 rounded-xl bg-slate-100/80 dark:bg-slate-900/70 text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {selectedDoubt.body || <span className="text-slate-400 italic">No description added.</span>}
                  {renderAttachments(normalizeAttachmentsList(selectedDoubt))}
                </div>

                {replies.map((r) => (
                  <div
                    key={r.id}
                    className={`p-3.5 rounded-xl text-sm border ${
                      r.authorUid === uid
                        ? 'border-indigo-300/60 dark:border-indigo-800/60 bg-indigo-500/[0.06] ml-4 sm:ml-8'
                        : 'border-slate-200/80 dark:border-slate-800 mr-4 sm:mr-8'
                    }`}
                  >
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1 tabular-nums">
                      {r.authorName} ·{' '}
                      {new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                    {r.body && <p className="text-slate-900 dark:text-slate-100 whitespace-pre-wrap">{r.body}</p>}
                    {renderAttachments(normalizeAttachmentsList(r))}
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleSendReply}
                className="p-3 border-t border-slate-200/70 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/50 space-y-2"
              >
                {replyFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {replyFiles.map((f, idx) => (
                      <div
                        key={`${f.name}_${f.size}_${idx}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs max-w-[260px]"
                      >
                        <AttachmentKindIcon item={{ type: f.type, name: f.name }} className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">{f.name}</span>
                        <span className="text-slate-400 shrink-0 tabular-nums">{formatFileSize(f.size)}</span>
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => setReplyFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {uploadProgress && !showNew && (
                  <div className="rounded-lg bg-indigo-500/5 border border-indigo-500/25 px-3 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                      <span className="truncate">
                        Uploading {uploadProgress.fileIndex}/{uploadProgress.totalFiles}: {uploadProgress.fileName}
                      </span>
                      <span className="shrink-0">{uploadProgress.pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-indigo-600 transition-all duration-150"
                        style={{ width: `${uploadProgress.pct}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <label
                    className="kon-btn-secondary !p-2.5 cursor-pointer shrink-0"
                    title="Attach photos, videos, PDFs, or files up to 200 MB"
                  >
                    <Paperclip className="w-4 h-4 text-slate-500" />
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) {
                          appendSelectedFiles(e.target.files, replyFiles, setReplyFiles);
                          e.target.value = '';
                        }
                      }}
                    />
                  </label>
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    maxLength={1500}
                    placeholder={
                      replyFiles.length > 0
                        ? `Add a message with ${replyFiles.length} file(s)...`
                        : 'Write a reply, or drop/attach photos, videos, PDFs up to 200 MB...'
                    }
                    className="kon-input flex-1 !py-2"
                  />
                  <button
                    type="submit"
                    disabled={uploading || (!replyText.trim() && replyFiles.length === 0)}
                    className="kon-btn-primary !py-2.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {uploading ? 'Sending...' : 'Send'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
