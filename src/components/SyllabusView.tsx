import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import { DEFAULT_SYLLABUS_CHECKPOINTS, SUBJECTS } from '../lib/constants';
import { Subject, SyllabusCheckpoint, SyllabusDoc } from '../lib/types';
import {
  getActiveSyllabusCheckpoints,
  getSlotLabel,
  getSyllabusCompletion,
  isBuiltinSyllabusCheck,
  isSyllabusCheckpointDone,
  slugify,
} from '../lib/utils';

export function SyllabusView() {
  const { institute, members, partner, syllabus, user, seedMySyllabus, showToast } = useInstitute();
  const [activeSubject, setActiveSubject] = useState<Subject>('Physics');
  const [viewMode, setViewMode] = useState<'mine' | 'partner'>('mine');
  const [initializing, setInitializing] = useState(false);

  // Edit mode state
  const [editMode, setEditMode] = useState(false);
  const [busy, setBusy] = useState(false);

  // Add new chapter form
  const [newChapterName, setNewChapterName] = useState('');
  const [newChapterUnit, setNewChapterUnit] = useState('');

  // Inline chapter editing
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [draftChapterName, setDraftChapterName] = useState('');
  const [draftChapterUnit, setDraftChapterUnit] = useState('');
  const [confirmDeleteChapterId, setConfirmDeleteChapterId] = useState<string | null>(null);

  // Units manager (bulk rename / delete unit in active subject)
  const [editingUnitName, setEditingUnitName] = useState<string | null>(null);
  const [draftUnitName, setDraftUnitName] = useState('');
  const [confirmDeleteUnitName, setConfirmDeleteUnitName] = useState<string | null>(null);

  // Checkpoints manager (add / rename / reorder / delete)
  const [newCheckpointLabel, setNewCheckpointLabel] = useState('');
  const [editingCheckpointKey, setEditingCheckpointKey] = useState<string | null>(null);
  const [draftCheckpointLabel, setDraftCheckpointLabel] = useState('');
  const [confirmDeleteCheckpointKey, setConfirmDeleteCheckpointKey] = useState<string | null>(null);

  const instituteId = institute?.id || '';
  const uid = user?.uid || '';
  const targetUid = viewMode === 'partner' && partner ? partner.uid : uid;
  const isOwnerView = targetUid === uid;

  const checkpoints = useMemo(() => getActiveSyllabusCheckpoints(institute), [institute]);

  const mySyllabusCount = syllabus.filter((s) => s.uid === uid).length;
  const s1Uid = institute?.student1Uid || '';
  const s2Uid = institute?.student2Uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  const calcSubjectPct = (studentUid: string, subj: Subject) => {
    const items = syllabus.filter((s) => s.uid === studentUid && s.subject === subj);
    return getSyllabusCompletion(items, checkpoints).pct;
  };

  const chapters = useMemo(
    () =>
      syllabus
        .filter((s) => s.uid === targetUid && s.subject === activeSubject)
        .sort((a, b) => a.order - b.order || a.chapterName.localeCompare(b.chapterName)),
    [syllabus, targetUid, activeSubject]
  );

  const unitsInSubject = useMemo(() => {
    const map = new Map<string, number>();
    chapters.forEach((c) => {
      const name = c.unit.trim() || 'General';
      map.set(name, (map.get(name) || 0) + 1);
    });
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [chapters]);

  const handleToggle = async (docItem: SyllabusDoc, key: string) => {
    if (!isOwnerView || !instituteId) return;
    const now = new Date().toISOString();
    try {
      if (isBuiltinSyllabusCheck(key)) {
        await updateDoc(doc(db, `institutes/${instituteId}/syllabus`, docItem.id), {
          [key]: !Boolean(docItem[key]),
          updatedAt: now,
        });
      } else {
        const nextExtra = { ...(docItem.extraChecks || {}) };
        nextExtra[key] = !Boolean(nextExtra[key]);
        await updateDoc(doc(db, `institutes/${instituteId}/syllabus`, docItem.id), {
          extraChecks: nextExtra,
          updatedAt: now,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/syllabus/${docItem.id}`);
    }
  };

  const handleSeed = async () => {
    setInitializing(true);
    try {
      await seedMySyllabus();
    } finally {
      setInitializing(false);
    }
  };

  // --- Checkpoint CRUD (shared across institute) ---
  const saveCheckpointsList = async (next: SyllabusCheckpoint[], msg: string) => {
    if (!instituteId || !institute) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'institutes', instituteId), {
        syllabusCheckpoints: next,
        updatedAt: new Date().toISOString(),
      });
      showToast(msg);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAddCheckpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newCheckpointLabel.trim().slice(0, 24);
    if (!label) return;
    if (checkpoints.length >= 16) {
      showToast('Maximum 16 checkpoints allowed.');
      return;
    }
    const baseSlug = slugify(label).replace(/-/g, '_').slice(0, 20) || 'check';
    let key = `cp_${baseSlug}`;
    const existingKeys = new Set(checkpoints.map((c) => c.key));
    if (existingKeys.has(key)) {
      key = `cp_${baseSlug}_${Date.now().toString(36).slice(-4)}`;
    }
    await saveCheckpointsList([...checkpoints, { key, label }], `Added checkpoint "${label}".`);
    setNewCheckpointLabel('');
  };

  const handleSaveCheckpointRename = async (key: string) => {
    const label = draftCheckpointLabel.trim().slice(0, 24);
    if (!label) return;
    const next = checkpoints.map((c) => (c.key === key ? { ...c, label } : c));
    await saveCheckpointsList(next, `Renamed checkpoint to "${label}".`);
    setEditingCheckpointKey(null);
    setDraftCheckpointLabel('');
  };

  const handleMoveCheckpoint = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= checkpoints.length) return;
    const next = [...checkpoints];
    [next[index], next[target]] = [next[target], next[index]];
    await saveCheckpointsList(next, 'Checkpoint order updated.');
  };

  const handleDeleteCheckpoint = async (key: string) => {
    if (checkpoints.length <= 1) {
      showToast('Keep at least 1 checkpoint.');
      return;
    }
    const removed = checkpoints.find((c) => c.key === key);
    const next = checkpoints.filter((c) => c.key !== key);
    await saveCheckpointsList(next, `Deleted checkpoint "${removed?.label || key}".`);
    setConfirmDeleteCheckpointKey(null);
  };

  const handleRestoreDefaultCheckpoints = async () => {
    await saveCheckpointsList(DEFAULT_SYLLABUS_CHECKPOINTS, 'Restored default 7 checkpoints.');
  };

  // --- Chapter CRUD (owner only) ---
  const handleAddChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instituteId || !uid || !isOwnerView) return;
    const cleanName = newChapterName.trim().slice(0, 120);
    const cleanUnit = newChapterUnit.trim().slice(0, 80) || 'General';
    if (!cleanName) return;

    const chapterId = `custom_${slugify(cleanName).slice(0, 32) || 'ch'}_${Date.now().toString(36).slice(-5)}`;
    const docId = `${slugify(activeSubject)}_${chapterId}_${uid}`;
    const maxOrder = chapters.reduce((m, c) => Math.max(m, c.order || 0), 0);
    const nextOrder = Math.min(200, maxOrder + 1);
    const now = new Date().toISOString();

    setBusy(true);
    try {
      await setDoc(doc(db, `institutes/${instituteId}/syllabus`, docId), {
        uid,
        subject: activeSubject,
        chapterId,
        chapterName: cleanName,
        unit: cleanUnit,
        order: nextOrder,
        theory: false,
        notes: false,
        dpp: false,
        modules: false,
        revision: false,
        ncert: false,
        pyq: false,
        extraChecks: {},
        updatedAt: now,
      });
      setNewChapterName('');
      showToast(`Added "${cleanName}" to ${activeSubject}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/syllabus/${docId}`);
    } finally {
      setBusy(false);
    }
  };

  const startEditChapter = (ch: SyllabusDoc) => {
    setEditingChapterId(ch.id);
    setDraftChapterName(ch.chapterName);
    setDraftChapterUnit(ch.unit);
    setConfirmDeleteChapterId(null);
  };

  const handleSaveChapterEdit = async (ch: SyllabusDoc) => {
    if (!instituteId || !isOwnerView) return;
    const cleanName = draftChapterName.trim().slice(0, 120);
    const cleanUnit = draftChapterUnit.trim().slice(0, 80) || 'General';
    if (!cleanName) {
      showToast('Chapter name cannot be empty.');
      return;
    }
    setBusy(true);
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/syllabus`, ch.id), {
        chapterName: cleanName,
        unit: cleanUnit,
        updatedAt: new Date().toISOString(),
      });
      setEditingChapterId(null);
      showToast('Chapter updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/syllabus/${ch.id}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteChapter = async (ch: SyllabusDoc) => {
    if (!instituteId || !isOwnerView) return;
    setBusy(true);
    try {
      await deleteDoc(doc(db, `institutes/${instituteId}/syllabus`, ch.id));
      setConfirmDeleteChapterId(null);
      showToast(`Deleted "${ch.chapterName}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/syllabus/${ch.id}`);
    } finally {
      setBusy(false);
    }
  };

  const handleMoveChapter = async (idx: number, dir: -1 | 1) => {
    if (!instituteId || !isOwnerView) return;
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= chapters.length) return;
    const current = chapters[idx];
    const swap = chapters[targetIdx];
    const now = new Date().toISOString();
    setBusy(true);
    try {
      const batch = writeBatch(db);
      const orderA = targetIdx + 1;
      const orderB = idx + 1;
      batch.update(doc(db, `institutes/${instituteId}/syllabus`, current.id), {
        order: orderA,
        updatedAt: now,
      });
      batch.update(doc(db, `institutes/${instituteId}/syllabus`, swap.id), {
        order: orderB,
        updatedAt: now,
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/syllabus`);
    } finally {
      setBusy(false);
    }
  };

  // --- Unit Bulk Rename / Delete (within active subject) ---
  const handleRenameUnit = async (oldName: string) => {
    if (!instituteId || !isOwnerView) return;
    const nextName = draftUnitName.trim().slice(0, 80);
    if (!nextName) return;
    const affected = chapters.filter((c) => (c.unit.trim() || 'General') === oldName);
    if (affected.length === 0) return;
    const now = new Date().toISOString();
    setBusy(true);
    try {
      const batch = writeBatch(db);
      affected.forEach((c) => {
        batch.update(doc(db, `institutes/${instituteId}/syllabus`, c.id), {
          unit: nextName,
          updatedAt: now,
        });
      });
      await batch.commit();
      setEditingUnitName(null);
      setDraftUnitName('');
      showToast(`Renamed unit "${oldName}" to "${nextName}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/syllabus`);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteUnit = async (unitName: string) => {
    if (!instituteId || !isOwnerView) return;
    const affected = chapters.filter((c) => (c.unit.trim() || 'General') === unitName);
    if (affected.length === 0) return;
    setBusy(true);
    try {
      const batch = writeBatch(db);
      affected.forEach((c) => {
        batch.delete(doc(db, `institutes/${instituteId}/syllabus`, c.id));
      });
      await batch.commit();
      setConfirmDeleteUnitName(null);
      showToast(`Deleted unit "${unitName}" (${affected.length} chapters).`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/syllabus`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Syllabus Tracker
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {checkpoints.length} checkpoints: {checkpoints.map((c) => c.label).join(', ')}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {mySyllabusCount === 0 && (
            <button onClick={handleSeed} disabled={initializing} className="kon-btn-primary">
              <BookOpen className="w-4 h-4" />
              {initializing ? 'Loading JEE Syllabus...' : 'Initialize My JEE Syllabus'}
            </button>
          )}
          {isOwnerView && (
            <button
              type="button"
              onClick={() => {
                setEditMode((prev) => !prev);
                setEditingChapterId(null);
                setEditingUnitName(null);
                setEditingCheckpointKey(null);
                setConfirmDeleteChapterId(null);
                setConfirmDeleteUnitName(null);
                setConfirmDeleteCheckpointKey(null);
              }}
              className={editMode ? 'kon-btn-primary' : 'kon-btn-secondary'}
            >
              {editMode ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
              {editMode ? 'Done Editing' : 'Edit Syllabus'}
            </button>
          )}
        </div>
      </div>

      {/* Subject Comparison Cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {SUBJECTS.map((subj) => {
          const p1 = calcSubjectPct(s1Uid, subj);
          const p2 = calcSubjectPct(s2Uid, subj);
          const isSelected = activeSubject === subj;
          return (
            <button
              key={subj}
              type="button"
              onClick={() => {
                setActiveSubject(subj);
                setEditingChapterId(null);
                setEditingUnitName(null);
              }}
              className={`text-left kon-card kon-card-hover p-4 space-y-3 cursor-pointer ${
                isSelected ? 'ring-2 ring-indigo-500/35 border-indigo-500/40' : ''
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {subj}
                </span>
                {isSelected && (
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    Viewing
                  </span>
                )}
              </div>
              <div className="space-y-2 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="truncate text-indigo-600 dark:text-indigo-400 font-medium">{s1Name}</span>
                    <span className="font-mono font-semibold tabular-nums">{p1}%</span>
                  </div>
                  <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div className="h-full bg-indigo-600 dark:bg-indigo-400 rounded-full progress-fill" style={{ width: `${p1}%` }} />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="truncate text-teal-700 dark:text-teal-400 font-medium">{s2Name}</span>
                    <span className="font-mono font-semibold tabular-nums">{p2}%</span>
                  </div>
                  <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div className="h-full bg-teal-600 dark:bg-teal-400 rounded-full progress-fill" style={{ width: `${p2}%` }} />
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </section>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="kon-seg">
          {SUBJECTS.map((subj) => (
            <button
              key={subj}
              onClick={() => {
                setActiveSubject(subj);
                setEditingChapterId(null);
                setEditingUnitName(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeSubject === subj
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {subj}
            </button>
          ))}
        </div>

        <div className="kon-seg">
          <button
            onClick={() => setViewMode('mine')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
              viewMode === 'mine'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            My Tracker (Editable)
          </button>
          <button
            onClick={() => {
              setViewMode('partner');
              setEditMode(false);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
              viewMode === 'partner'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Partner Tracker (View)
          </button>
        </div>
      </div>

      {/* Edit Mode Panels: Checkpoints Manager, Units Manager, Add Chapter */}
      {editMode && isOwnerView && (
        <section className="space-y-4 animate-modal-in">
          {/* 1. Checkpoints Manager (shared columns) */}
          <div className="kon-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Manage Checkpoints ({checkpoints.length} / 16)
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Shared columns across both students. Rename, reorder, add, or delete checkpoints.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleRestoreDefaultCheckpoints}
                className="kon-btn-secondary !py-1.5 !px-3 self-start sm:self-auto"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Defaults
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {checkpoints.map((cp, idx) => {
                const isEditing = editingCheckpointKey === cp.key;
                const isConfirmDelete = confirmDeleteCheckpointKey === cp.key;
                return (
                  <div
                    key={cp.key}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-xs"
                  >
                    {isEditing ? (
                      <>
                        <input
                          value={draftCheckpointLabel}
                          onChange={(e) => setDraftCheckpointLabel(e.target.value)}
                          maxLength={24}
                          className="kon-input !py-0.5 !px-2 !text-xs !w-28"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSaveCheckpointRename(cp.key);
                            if (e.key === 'Escape') setEditingCheckpointKey(null);
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveCheckpointRename(cp.key)}
                          disabled={busy}
                          className="p-1 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded cursor-pointer"
                          aria-label="Save checkpoint name"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCheckpointKey(null)}
                          className="p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 rounded cursor-pointer"
                          aria-label="Cancel rename"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : isConfirmDelete ? (
                      <>
                        <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                          Delete &ldquo;{cp.label}&rdquo;?
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCheckpoint(cp.key)}
                          disabled={busy}
                          className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCheckpointKey(null)}
                          className="text-[11px] text-slate-500 hover:underline cursor-pointer"
                        >
                          No
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">{cp.label}</span>
                        <button
                          type="button"
                          onClick={() => void handleMoveCheckpoint(idx, -1)}
                          disabled={busy || idx === 0}
                          className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 cursor-pointer"
                          title="Move left"
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMoveCheckpoint(idx, 1)}
                          disabled={busy || idx === checkpoints.length - 1}
                          className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 cursor-pointer"
                          title="Move right"
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCheckpointKey(cp.key);
                            setDraftCheckpointLabel(cp.label);
                            setConfirmDeleteCheckpointKey(null);
                          }}
                          className="p-0.5 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                          title="Rename checkpoint"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCheckpointKey(cp.key)}
                          disabled={checkpoints.length <= 1}
                          className="p-0.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-25 cursor-pointer"
                          title="Delete checkpoint"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <form onSubmit={handleAddCheckpoint} className="flex flex-col sm:flex-row gap-2 max-w-md">
              <input
                value={newCheckpointLabel}
                onChange={(e) => setNewCheckpointLabel(e.target.value)}
                maxLength={24}
                placeholder="New checkpoint (e.g. Short Notes, Mock Qs)"
                className="kon-input flex-1 !py-1.5 !text-xs"
              />
              <button
                type="submit"
                disabled={busy || !newCheckpointLabel.trim() || checkpoints.length >= 16}
                className="kon-btn-primary !py-1.5 !px-3"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Checkpoint
              </button>
            </form>
          </div>

          {/* 2. Units & Add Chapter Manager */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Add New Chapter */}
            <form onSubmit={handleAddChapter} className="kon-card p-5 space-y-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Add New Chapter ({activeSubject})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Pick an existing unit or type a new unit name to create it automatically.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  required
                  maxLength={120}
                  value={newChapterName}
                  onChange={(e) => setNewChapterName(e.target.value)}
                  placeholder="Chapter name"
                  className="kon-input !py-1.5 !text-xs"
                />
                <input
                  list={`unit-suggestions-${activeSubject}`}
                  maxLength={80}
                  value={newChapterUnit}
                  onChange={(e) => setNewChapterUnit(e.target.value)}
                  placeholder="Unit (e.g. Mechanics)"
                  className="kon-input !py-1.5 !text-xs"
                />
                <datalist id={`unit-suggestions-${activeSubject}`}>
                  {unitsInSubject.map((u) => (
                    <option key={u.name} value={u.name} />
                  ))}
                </datalist>
              </div>
              <button type="submit" disabled={busy || !newChapterName.trim()} className="kon-btn-primary !py-1.5 !px-3">
                <Plus className="w-3.5 h-3.5" />
                Add Chapter
              </button>
            </form>

            {/* Manage Units in Active Subject */}
            <div className="kon-card p-5 space-y-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Units in {activeSubject} ({unitsInSubject.length})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Rename a unit across all its chapters or delete an entire unit.
                </p>
              </div>
              {unitsInSubject.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No units yet.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {unitsInSubject.map((u) => {
                    const isEditing = editingUnitName === u.name;
                    const isConfirmDelete = confirmDeleteUnitName === u.name;
                    return (
                      <div
                        key={u.name}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-xs"
                      >
                        {isEditing ? (
                          <>
                            <input
                              value={draftUnitName}
                              onChange={(e) => setDraftUnitName(e.target.value)}
                              maxLength={80}
                              className="kon-input !py-0.5 !px-2 !text-xs !w-32"
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleRenameUnit(u.name);
                                if (e.key === 'Escape') setEditingUnitName(null);
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => void handleRenameUnit(u.name)}
                              disabled={busy}
                              className="p-1 text-emerald-600 rounded cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUnitName(null)}
                              className="p-1 text-slate-400 rounded cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : isConfirmDelete ? (
                          <>
                            <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                              Delete {u.count} ch?
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDeleteUnit(u.name)}
                              disabled={busy}
                              className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUnitName(null)}
                              className="text-[11px] text-slate-500 hover:underline cursor-pointer"
                            >
                              No
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="font-medium text-slate-800 dark:text-slate-100">{u.name}</span>
                            <span className="font-mono text-[10px] text-slate-400 tabular-nums">({u.count})</span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUnitName(u.name);
                                setDraftUnitName(u.name);
                                setConfirmDeleteUnitName(null);
                              }}
                              className="p-0.5 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                              title="Rename unit"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUnitName(u.name)}
                              className="p-0.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                              title="Delete unit and its chapters"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Chapter Table with Dynamic Checkpoints */}
      <section className="kon-card overflow-hidden">
        {chapters.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            {isOwnerView ? (
              <>
                <p className="mb-4">
                  Your {activeSubject} chapters are not initialized yet. Load the standard syllabus or click Edit Syllabus to add your own chapters.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button onClick={handleSeed} disabled={initializing} className="kon-btn-primary">
                    Load Standard 45-Chapter JEE Syllabus
                  </button>
                  {!editMode && (
                    <button onClick={() => setEditMode(true)} className="kon-btn-secondary">
                      <Plus className="w-3.5 h-3.5" />
                      Add Custom Chapters
                    </button>
                  )}
                </div>
              </>
            ) : (
              'Your partner has not initialized their syllabus tracker yet.'
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-slate-200/70 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="text-left py-3 px-4 font-semibold">Chapter</th>
                  <th className="text-left py-3 px-3 font-semibold">Unit</th>
                  {checkpoints.map((cp) => (
                    <th
                      key={cp.key}
                      className={`text-center py-3 px-2 font-semibold whitespace-nowrap ${
                        cp.key === 'pyq' ? 'text-indigo-600 dark:text-indigo-400' : ''
                      }`}
                    >
                      {cp.label}
                    </th>
                  ))}
                  <th className="text-right py-3 px-4 font-semibold">
                    {editMode && isOwnerView ? 'Actions' : 'Progress'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {chapters.map((ch, idx) => {
                  const done = checkpoints.reduce(
                    (s, cp) => s + Number(isSyllabusCheckpointDone(ch, cp.key)),
                    0
                  );
                  const pct = checkpoints.length > 0 ? Math.round((done / checkpoints.length) * 100) : 0;
                  const allDone = checkpoints.length > 0 && done === checkpoints.length;
                  const isEditingRow = editMode && editingChapterId === ch.id;
                  const isConfirmDeleteRow = editMode && confirmDeleteChapterId === ch.id;

                  return (
                    <tr
                      key={ch.id}
                      className={`transition-colors ${
                        allDone
                          ? 'bg-emerald-500/[0.04]'
                          : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/25'
                      }`}
                    >
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {isEditingRow ? (
                          <input
                            value={draftChapterName}
                            onChange={(e) => setDraftChapterName(e.target.value)}
                            maxLength={120}
                            className="kon-input !py-1 !px-2 !text-xs !min-w-[160px]"
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleSaveChapterEdit(ch);
                              if (e.key === 'Escape') setEditingChapterId(null);
                            }}
                          />
                        ) : (
                          <span className={allDone ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                            {ch.chapterName}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-500 dark:text-slate-400">
                        {isEditingRow ? (
                          <input
                            list={`unit-suggestions-${activeSubject}`}
                            value={draftChapterUnit}
                            onChange={(e) => setDraftChapterUnit(e.target.value)}
                            maxLength={80}
                            className="kon-input !py-1 !px-2 !text-xs !w-36"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleSaveChapterEdit(ch);
                              if (e.key === 'Escape') setEditingChapterId(null);
                            }}
                          />
                        ) : (
                          ch.unit
                        )}
                      </td>
                      {checkpoints.map((cp) => {
                        const checked = isSyllabusCheckpointDone(ch, cp.key);
                        return (
                          <td key={cp.key} className="py-3 px-2 text-center">
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              disabled={!isOwnerView}
                              onClick={() => void handleToggle(ch, cp.key)}
                              aria-label={`${ch.chapterName} ${cp.label}`}
                              className={`w-5 h-5 rounded-md border inline-flex items-center justify-center transition-all mx-auto ${
                                checked
                                  ? cp.key === 'pyq'
                                    ? 'bg-teal-600 border-teal-600 text-white animate-check-pop'
                                    : 'bg-indigo-600 border-indigo-600 text-white animate-check-pop'
                                  : 'border-slate-300 dark:border-slate-600 hover:border-indigo-500'
                              } ${isOwnerView ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}`}
                            >
                              {checked && <Check className="w-3 h-3 stroke-[2.5]" />}
                            </button>
                          </td>
                        );
                      })}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {editMode && isOwnerView ? (
                          isEditingRow ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleSaveChapterEdit(ch)}
                                disabled={busy}
                                className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                                title="Save changes"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingChapterId(null)}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                                title="Cancel"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : isConfirmDeleteRow ? (
                            <div className="inline-flex items-center gap-2 text-[11px]">
                              <span className="text-rose-600 dark:text-rose-400 font-medium">Delete?</span>
                              <button
                                type="button"
                                onClick={() => void handleDeleteChapter(ch)}
                                disabled={busy}
                                className="font-semibold text-rose-600 hover:underline cursor-pointer"
                              >
                                Yes
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteChapterId(null)}
                                className="text-slate-500 hover:underline cursor-pointer"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => void handleMoveChapter(idx, -1)}
                                disabled={busy || idx === 0}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 cursor-pointer"
                                title="Move up"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleMoveChapter(idx, 1)}
                                disabled={busy || idx === chapters.length - 1}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 cursor-pointer"
                                title="Move down"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditChapter(ch)}
                                disabled={busy}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                                title="Edit chapter & unit"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteChapterId(ch.id)}
                                disabled={busy}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                title="Delete chapter"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            <div className="hidden sm:block w-12 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full progress-fill ${
                                  allDone ? 'bg-emerald-500' : 'bg-indigo-600 dark:bg-indigo-400'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums w-9 text-right">
                              {pct}%
                            </span>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
