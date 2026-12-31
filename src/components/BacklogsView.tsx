import React, { useEffect, useMemo, useRef, useState } from 'react';
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import { ArrowRight, Check, Flame, Minus, Plus, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import { BacklogDoc, Subject } from '../lib/types';
import { formatShortDate, getSlotLabel, getSubjectTheme } from '../lib/utils';
import { Modal } from './ui/Modal';

const SUBJECT_LIST: Subject[] = ['Physics', 'Chemistry', 'Mathematics'];
const INTRO_WORDS = ['Jaldi', 'Backlogs', 'Khatam', 'karo'];

function getBacklogCount(b: BacklogDoc): number {
  return typeof b.count === 'number' && !Number.isNaN(b.count) ? Math.max(0, Math.floor(b.count)) : 1;
}

function formatBacklogLabel(count: number, subject: Subject): string {
  return `${count} ${count === 1 ? 'backlog' : 'backlogs'} in ${subject}`;
}

function BacklogCountInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  React.useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = Number(draft);
    if (Number.isNaN(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(0, Math.min(10000, Math.floor(parsed)));
    setDraft(String(clamped));
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="number"
      min={0}
      max={10000}
      aria-label="Backlog count"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      className="w-12 text-center font-mono text-xs font-semibold bg-transparent text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none py-1"
    />
  );
}

export function BacklogsView() {
  const { institute, members, backlogs, user, showToast } = useInstitute();
  const [ownerFilter, setOwnerFilter] = useState<'mine' | 'partner'>('mine');
  const [showForm, setShowForm] = useState(false);
  const [subject, setSubject] = useState<Subject>('Physics');
  const [chapter, setChapter] = useState('');
  const [type, setType] = useState<'lecture' | 'dpp' | 'module'>('lecture');
  const [title, setTitle] = useState('');
  const [countInput, setCountInput] = useState<number>(1);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const instituteId = institute?.id || '';
  const uid = user?.uid || '';
  const s1Uid = institute?.student1Uid || '';
  const s2Uid = institute?.student2Uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  const myPendingTotal = useMemo(
    () =>
      backlogs
        .filter((b) => b.uid === uid && b.status === 'pending')
        .reduce((sum, b) => sum + getBacklogCount(b), 0),
    [backlogs, uid]
  );

  const [introStage, setIntroStage] = useState<'visible' | 'done'>(() =>
    myPendingTotal >= 1 ? 'visible' : 'done'
  );
  const timerRef = useRef<number | null>(null);

  const dismissIntro = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIntroStage('done');
  };

  useEffect(() => {
    if (introStage !== 'visible') return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setIntroStage('done');
    }, 3920);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        dismissIntro();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [introStage]);

  const countByType = (targetUid: string, t: 'lecture' | 'dpp' | 'module' | 'all') =>
    backlogs
      .filter((b) => b.uid === targetUid && b.status === 'pending' && (t === 'all' || b.type === t))
      .reduce((sum, b) => sum + getBacklogCount(b), 0);

  const countBySubject = (targetUid: string, subj: Subject) =>
    backlogs
      .filter((b) => b.uid === targetUid && b.status === 'pending' && b.subject === subj)
      .reduce((sum, b) => sum + getBacklogCount(b), 0);

  const filtered = backlogs
    .filter((b) => (ownerFilter === 'mine' ? b.uid === uid : b.uid !== uid))
    .sort((a, b) =>
      a.status === b.status ? b.createdAt.localeCompare(a.createdAt) : a.status === 'pending' ? -1 : 1
    );

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instituteId || !uid || !title.trim() || !chapter.trim() || saving) return;
    setSaving(true);
    const id = `bl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const safeCount = Math.max(1, Math.min(1000, Math.floor(Number(countInput) || 1)));
    try {
      await setDoc(doc(db, `institutes/${instituteId}/backlogs`, id), {
        uid,
        subject,
        chapter: chapter.trim().slice(0, 120),
        type,
        title: title.trim().slice(0, 160),
        count: safeCount,
        notes: notes.trim().slice(0, 400),
        status: 'pending',
        history: [{ at: now, action: 'created', note: `Added ${safeCount} ${type} backlog(s).` }],
        createdAt: now,
        updatedAt: now,
      });
      setChapter('');
      setTitle('');
      setCountInput(1);
      setNotes('');
      setShowForm(false);
      showToast(`Added ${formatBacklogLabel(safeCount, subject)}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/backlogs/${id}`);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateCount = async (item: BacklogDoc, nextRaw: number) => {
    if (!instituteId || item.uid !== uid) return;
    const nextCount = Math.max(0, Math.min(10000, Math.floor(nextRaw)));
    const nextStatus = nextCount === 0 ? 'cleared' : 'pending';
    const currentCount = getBacklogCount(item);
    if (nextCount === currentCount && nextStatus === item.status) return;
    const now = new Date().toISOString();
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/backlogs`, item.id), {
        count: nextCount,
        status: nextStatus,
        history: [
          ...(item.history || []).slice(-10),
          {
            at: now,
            action: nextCount === 0 ? 'cleared' : 'updated',
            note: nextCount === 0 ? 'Cleared all pending count.' : `Count updated ${currentCount} → ${nextCount}.`,
          },
        ],
        updatedAt: now,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/backlogs/${item.id}`);
    }
  };

  const handleToggleClear = async (item: BacklogDoc) => {
    if (!instituteId || item.uid !== uid) return;
    const now = new Date().toISOString();
    const nextStatus = item.status === 'pending' ? 'cleared' : 'pending';
    const nextCount = nextStatus === 'cleared' ? 0 : Math.max(1, getBacklogCount(item));
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/backlogs`, item.id), {
        status: nextStatus,
        count: nextCount,
        history: [
          ...(item.history || []).slice(-10),
          {
            at: now,
            action: nextStatus === 'cleared' ? 'cleared' : 'reopened',
            note: nextStatus === 'cleared' ? 'Marked cleared.' : `Reopened backlog (${nextCount}).`,
          },
        ],
        updatedAt: now,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/backlogs/${item.id}`);
    }
  };

  const handleDelete = async (id: string) => {
    if (!instituteId) return;
    try {
      await deleteDoc(doc(db, `institutes/${instituteId}/backlogs`, id));
      showToast('Backlog removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/backlogs/${id}`);
    }
  };

  const renderStudentSummary = (name: string, targetUid: string, accentClass: string) => {
    const total = countByType(targetUid, 'all');
    return (
      <div className="kon-card p-5 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className={`text-xs font-semibold ${accentClass}`}>{name} · Pending Backlogs</div>
            <div className="font-mono text-3xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {total}
            </div>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 text-right tabular-nums">
            <div>{countByType(targetUid, 'lecture')} lectures</div>
            <div>{countByType(targetUid, 'dpp')} DPPs</div>
            <div>{countByType(targetUid, 'module')} modules</div>
          </div>
        </div>
        <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1.5">
          {SUBJECT_LIST.map((subj) => {
            const qty = countBySubject(targetUid, subj);
            const subjTheme = getSubjectTheme(subj);
            return (
              <div
                key={subj}
                className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-xs tabular-nums ${subjTheme.badge}`}
              >
                <span className="inline-flex items-center gap-2 font-semibold">
                  <span className={`w-2 h-2 rounded-full ${subjTheme.dot}`} />
                  {formatBacklogLabel(qty, subj)}
                </span>
                <span className="font-mono font-bold">{qty}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  if (introStage !== 'done') {
    return (
      <div
        onClick={dismissIntro}
        className="min-h-[68vh] flex flex-col items-center justify-center px-4 text-center select-none cursor-pointer"
      >
        <div className="kon-clay-canvas max-w-2xl w-full px-6 py-12 sm:px-10 sm:py-16 relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full bg-orange-500/15 dark:bg-orange-400/15 blur-3xl"
          />

          <div className="relative space-y-6">
            <div className="inline-flex items-center gap-2 text-xs font-mono font-semibold uppercase tracking-[0.18em] text-orange-600 dark:text-orange-400">
              <Flame className="w-4 h-4" />
              <span>{myPendingTotal} pending {myPendingTotal === 1 ? 'backlog' : 'backlogs'}</span>
            </div>

            <h1
              aria-label="Jaldi Backlogs Khatam karo 🔥"
              className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 leading-tight flex flex-wrap items-center justify-center gap-x-3 gap-y-2"
            >
              {INTRO_WORDS.map((word, idx) => (
                <span
                  key={word}
                  className="kon-backlog-word"
                  style={{ animationDelay: `${150 + idx * 470}ms` }}
                >
                  {word}
                </span>
              ))}
              <span className="kon-backlog-flame" aria-hidden="true">
                🔥
              </span>
            </h1>

            <div className="max-w-xs mx-auto h-1 rounded-full bg-slate-200/80 dark:bg-slate-800/80 overflow-hidden">
              <div
                onAnimationEnd={(e) => {
                  if (e.animationName === 'konBacklogSubtleProgress') {
                    dismissIntro();
                  }
                }}
                className="kon-backlog-progress h-full rounded-full bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500"
              />
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  dismissIntro();
                }}
                className="kon-btn-secondary inline-flex items-center gap-2 text-xs"
              >
                <span>Open Tracker</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Backlog Tracker
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Track numeric backlog counts by subject (lectures, DPPs, and modules) and decrement as you clear them.
          </p>
        </div>
        <button onClick={() => setShowForm(true)} className="kon-btn-primary self-start sm:self-auto">
          <Plus className="w-3.5 h-3.5" />
          Add Backlog
        </button>
      </div>

      {/* Side-by-side numeric & subject breakdown comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {renderStudentSummary(s1Name, s1Uid, 'text-indigo-600 dark:text-indigo-400')}
        {renderStudentSummary(s2Name, s2Uid, 'text-teal-700 dark:text-teal-400')}
      </div>

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title="Add Backlog"
        subtitle="Log pending lectures, DPPs, or modules by numeric count."
        size="lg"
      >
        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Subject</label>
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value as Subject)}
              className="kon-input"
            >
              <option value="Physics">Physics</option>
              <option value="Chemistry">Chemistry</option>
              <option value="Mathematics">Mathematics</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as 'lecture' | 'dpp' | 'module')}
              className="kon-input"
            >
              <option value="lecture">Pending Lecture</option>
              <option value="dpp">Pending DPP</option>
              <option value="module">Pending Module</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Number of Backlogs
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                required
                min={1}
                max={1000}
                value={countInput || ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') {
                    setCountInput(0);
                    return;
                  }
                  const parsed = Math.floor(Number(raw));
                  if (!Number.isNaN(parsed)) {
                    setCountInput(Math.min(1000, Math.max(0, parsed)));
                  }
                }}
                onBlur={() => {
                  if (!countInput || countInput < 1) setCountInput(1);
                }}
                className="kon-input font-mono tabular-nums"
              />
            </div>
            <div className="flex items-center gap-1.5 mt-1.5">
              {[1, 5, 10, 20].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCountInput(preset)}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded-md border cursor-pointer ${
                    countInput === preset
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-indigo-400'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Chapter</label>
            <input
              required
              maxLength={120}
              value={chapter}
              onChange={(e) => setChapter(e.target.value)}
              placeholder="e.g. Electrostatics"
              className="kon-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Backlog Title</label>
            <input
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Lecture series — Gauss Law"
              className="kon-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Notes</label>
            <input
              maxLength={400}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional details"
              className="kon-input"
            />
          </div>
          <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Will add: <strong className="text-slate-900 dark:text-slate-100">{formatBacklogLabel(countInput, subject)}</strong>
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setShowForm(false)} className="kon-btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="kon-btn-primary disabled:opacity-50">
                {saving ? 'Saving...' : 'Save Backlog'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <div className="kon-seg">
        <button
          onClick={() => setOwnerFilter('mine')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            ownerFilter === 'mine'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          My Backlogs
        </button>
        <button
          onClick={() => setOwnerFilter('partner')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            ownerFilter === 'partner'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Partner Backlogs
        </button>
      </div>

      <section className="kon-card divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
        {filtered.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No backlog items in this view.
          </p>
        ) : (
          filtered.map((item) => {
            const cleared = item.status === 'cleared';
            const qty = getBacklogCount(item);
            const isMine = item.uid === uid;
            const subjTheme = getSubjectTheme(item.subject);
            return (
              <div
                key={item.id}
                className={`p-4 flex flex-col sm:flex-row sm:items-center gap-3 transition-colors ${subjTheme.leftBar} ${
                  cleared ? 'bg-slate-50/70 dark:bg-slate-900/35 opacity-85' : subjTheme.rowTint
                }`}
              >
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  <button
                    disabled={!isMine}
                    onClick={() => handleToggleClear(item)}
                    aria-label={cleared ? 'Reopen backlog' : 'Mark backlog cleared'}
                    className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center border shrink-0 transition-all ${
                      cleared
                        ? 'bg-emerald-600 border-emerald-600 text-white animate-check-pop'
                        : 'border-slate-300 dark:border-slate-600 hover:border-indigo-500'
                    } ${isMine ? 'cursor-pointer' : 'opacity-50'}`}
                  >
                    {cleared && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold">
                      <span
                        className={`task-strike ${
                          cleared
                            ? 'task-strike-done text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {item.title}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-semibold ${subjTheme.badge}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${subjTheme.dot}`} />
                        {item.subject}
                      </span>
                      <span>{item.chapter}</span>
                      <span>·</span>
                      <span className="capitalize">{item.type}</span>
                      <span>·</span>
                      <span>Added {formatShortDate(item.createdAt)}</span>
                      <span>·</span>
                      <span className={cleared ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'font-semibold text-slate-700 dark:text-slate-300'}>
                        {cleared ? 'Cleared (0 left)' : `${qty} pending`}
                      </span>
                    </div>
                    {item.notes && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{item.notes}</div>
                    )}
                  </div>
                </div>

                {/* Numeric count stepper & delete */}
                <div className="flex items-center justify-end gap-2 pl-8 sm:pl-0 shrink-0">
                  {isMine ? (
                    <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => handleUpdateCount(item, qty - 1)}
                        disabled={qty <= 0}
                        aria-label="Decrease backlog count"
                        className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <BacklogCountInput
                        value={qty}
                        onCommit={(nextVal) => void handleUpdateCount(item, nextVal)}
                      />
                      <button
                        type="button"
                        onClick={() => handleUpdateCount(item, qty + 1)}
                        aria-label="Increase backlog count"
                        className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                      {qty}
                    </span>
                  )}

                  {isMine && (
                    <button
                      onClick={() => handleDelete(item.id)}
                      aria-label="Delete backlog"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
