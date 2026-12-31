import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { Check, Edit3, History, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import { Priority, TaskDoc, TaskScope, TaskSubject } from '../lib/types';
import {
  allocateExact100Points,
  formatShortDate,
  getDateKey,
  getSlotLabel,
  getStudentNameByUid,
  getSubjectTheme,
  getTaskPointsForStudent,
} from '../lib/utils';
import { Modal } from './ui/Modal';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function TasksView() {
  const { institute, members, partner, tasks, user, pushNotification, showToast } = useInstitute();

  const [selectedDate, setSelectedDate] = useState(getDateKey());
  const [ownerFilter, setOwnerFilter] = useState<'mine' | 'partner' | 'shared'>('mine');

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subject, setSubject] = useState<TaskSubject>('Physics');
  const [scope, setScope] = useState<TaskScope>('personal');
  const [priority, setPriority] = useState<Priority>('High');
  const [recurring, setRecurring] = useState(false);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [saving, setSaving] = useState(false);
  const [rebalancing, setRebalancing] = useState(false);

  const [editingTask, setEditingTask] = useState<TaskDoc | null>(null);
  const [historyTask, setHistoryTask] = useState<TaskDoc | null>(null);

  const uid = user?.uid || '';
  const instituteId = institute?.id || '';
  const myName = getStudentNameByUid(uid, institute, members);
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  const rebalanceDailyTasksFor = async (targetUid: string, dateKey: string, extraDrafts?: TaskDoc[]) => {
    if (!instituteId || !targetUid) return;
    const pool = (extraDrafts ?? tasks).filter(
      (t) =>
        t.status === 'active' &&
        t.frequency === 'daily' &&
        t.dateKey === dateKey &&
        !t.isRecovery &&
        ((t.scope === 'personal' && t.ownerUid === targetUid) ||
          (t.scope === 'shared' && t.acceptedBy.includes(targetUid)))
    );
    if (pool.length === 0) return;

    const alloc = allocateExact100Points(pool);
    const now = new Date().toISOString();
    const batch = writeBatch(db);
    let writes = 0;

    pool.forEach((t) => {
      const nextPts = alloc[t.id] ?? 0;
      if (t.points !== nextPts && (t.ownerUid === uid || t.scope === 'shared')) {
        batch.update(doc(db, `institutes/${instituteId}/tasks`, t.id), {
          points: nextPts,
          updatedAt: now,
        });
        writes++;
      }
    });

    if (writes > 0) {
      await batch.commit();
    }
  };

  const pendingInvites = useMemo(() => tasks.filter((t) => t.status === 'pending_invite'), [tasks]);

  const pendingEdits = useMemo(
    () => tasks.filter((t) => t.status === 'active' && t.pendingEdit && t.pendingEdit.proposedBy !== uid),
    [tasks, uid]
  );

  const visibleTasks = useMemo(() => {
    const viewUid = ownerFilter === 'partner' && partner ? partner.uid : uid;
    return tasks
      .filter((t) => {
        if (t.status !== 'active') return false;
        if (t.frequency && t.frequency !== 'daily') return false;
        if (t.dateKey !== selectedDate) {
          const d = new Date(selectedDate + 'T00:00:00').getDay();
          if (!(t.recurring && t.weekdays.includes(d) && t.dateKey <= selectedDate)) {
            return false;
          }
        }
        if (ownerFilter === 'shared') return t.scope === 'shared';
        return t.scope === 'personal' ? t.ownerUid === viewUid : t.acceptedBy.includes(viewUid);
      })
      .sort(
        (a, b) =>
          Number(Boolean(a.completedBy?.[viewUid])) - Number(Boolean(b.completedBy?.[viewUid])) ||
          b.points - a.points
      );
  }, [tasks, ownerFilter, selectedDate, partner, uid]);

  const dailyTotals = useMemo(() => {
    const compute = (targetUid: string) => {
      const list = tasks.filter(
        (t) =>
          t.status === 'active' &&
          t.frequency === 'daily' &&
          t.dateKey === selectedDate &&
          !t.isRecovery &&
          ((t.scope === 'personal' && t.ownerUid === targetUid) ||
            (t.scope === 'shared' && t.acceptedBy.includes(targetUid)))
      );
      const allocated = list.reduce((s, t) => s + (t.points || 0), 0);
      const earned = list.reduce(
        (s, t) => s + (t.completedBy?.[targetUid] ? getTaskPointsForStudent(t, targetUid) : 0),
        0
      );
      return { count: list.length, allocated, earned };
    };
    const s1Uid = institute?.student1Uid || '';
    const s2Uid = institute?.student2Uid || '';
    return { s1: compute(s1Uid), s2: compute(s2Uid) };
  }, [tasks, selectedDate, institute]);

  const resetForm = () => {
    setTitle('');
    setDescription('');
    setSubject('Physics');
    setScope('personal');
    setPriority('High');
    setRecurring(false);
    setWeekdays([1, 2, 3, 4, 5]);
    setEditingTask(null);
  };

  const handleCreateOrSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instituteId || !uid || !title.trim()) return;
    setSaving(true);
    const now = new Date().toISOString();

    try {
      if (editingTask) {
        if (editingTask.scope === 'shared') {
          const pendingEdit = {
            proposedBy: uid,
            proposedByName: myName,
            title: title.trim().slice(0, 140),
            description: description.trim().slice(0, 600),
            priority,
            difficulty: editingTask.difficulty || 'Medium',
            frequency: 'daily' as const,
            subject,
            createdAt: now,
          };
          await updateDoc(doc(db, `institutes/${instituteId}/tasks`, editingTask.id), {
            pendingEdit,
            editHistory: [
              ...(editingTask.editHistory || []).slice(-20),
              { at: now, byUid: uid, byName: myName, note: `Proposed edit: "${title.trim()}"` },
            ],
            updatedAt: now,
          });
          if (partner?.uid) {
            await pushNotification(
              partner.uid,
              'Approval Needed: Shared Task Edit',
              `${myName} proposed changes to "${editingTask.title}". Open Tasks to approve or decline.`,
              'tasks'
            );
          }
          showToast('Edit proposal sent to your partner for approval.');
        } else {
          const nextPriority = Boolean(editingTask.completedBy?.[uid]) ? editingTask.priority : priority;
          await updateDoc(doc(db, `institutes/${instituteId}/tasks`, editingTask.id), {
            title: title.trim().slice(0, 140),
            description: description.trim().slice(0, 600),
            subject,
            priority: nextPriority,
            difficulty: editingTask.difficulty || 'Medium',
            frequency: 'daily',
            recurring,
            weekdays: recurring ? weekdays : [],
            editHistory: [
              ...(editingTask.editHistory || []).slice(-20),
              {
                at: now,
                byUid: uid,
                byName: myName,
                note: `Updated daily task (${nextPriority} priority).`,
              },
            ],
            updatedAt: now,
          });
          await rebalanceDailyTasksFor(
            uid,
            editingTask.dateKey,
            tasks.map((t) => (t.id === editingTask.id ? { ...t, priority: nextPriority, frequency: 'daily' } : t))
          );
          showToast('Daily task updated and 100 points rebalanced.');
        }
      } else {
        const taskId = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const isShared = scope === 'shared';
        const newDoc: Omit<TaskDoc, 'id'> = {
          title: title.trim().slice(0, 140),
          description: description.trim().slice(0, 600),
          ownerUid: uid,
          createdBy: uid,
          scope,
          frequency: 'daily',
          dateKey: selectedDate,
          subject,
          priority,
          difficulty: 'Medium',
          points: 0,
          recurring,
          weekdays: recurring ? weekdays : [],
          isRecovery: false,
          status: isShared ? 'pending_invite' : 'active',
          acceptedBy: [uid],
          completedBy: {},
          completedAt: {},
          lockedPoints: {},
          penaltyAppliedFor: {},
          pendingEdit: null,
          editHistory: [
            {
              at: now,
              byUid: uid,
              byName: myName,
              note: isShared ? 'Created shared daily task invitation.' : 'Created personal daily task.',
            },
          ],
          createdAt: now,
          updatedAt: now,
        };

        await setDoc(doc(db, `institutes/${instituteId}/tasks`, taskId), newDoc);

        if (isShared) {
          if (partner?.uid) {
            await pushNotification(
              partner.uid,
              'Approval Needed: Shared Task Invite',
              `${myName} invited you to "${title.trim()}". Open Tasks to accept or decline.`,
              'tasks'
            );
          }
          showToast('Shared task invite sent. Waiting for partner acceptance.');
        } else {
          await rebalanceDailyTasksFor(uid, selectedDate, [...tasks, { id: taskId, ...newDoc }]);
          showToast('Daily task added and 100 points auto-balanced.');
        }
      }
      resetForm();
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/tasks`);
    } finally {
      setSaving(false);
    }
  };

  const handleAcceptInvite = async (task: TaskDoc) => {
    if (!instituteId || !uid) return;
    const now = new Date().toISOString();
    const accepted = Array.from(new Set([...task.acceptedBy, uid]));
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/tasks`, task.id), {
        status: 'active',
        acceptedBy: accepted,
        editHistory: [
          ...(task.editHistory || []).slice(-20),
          { at: now, byUid: uid, byName: myName, note: 'Accepted shared task.' },
        ],
        updatedAt: now,
      });
      if (task.frequency === 'daily') {
        const updatedTask = { ...task, status: 'active' as const, acceptedBy: accepted };
        await rebalanceDailyTasksFor(
          uid,
          task.dateKey,
          tasks.map((t) => (t.id === task.id ? updatedTask : t))
        );
      }
      if (partner?.uid) {
        void pushNotification(
          partner.uid,
          'Shared Task Accepted',
          `${myName} accepted "${task.title}".`,
          'tasks'
        );
      }
      showToast('Shared task accepted and added to active lists.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/tasks/${task.id}`);
    }
  };

  const handleRejectInvite = async (task: TaskDoc) => {
    if (!instituteId || !uid) return;
    const now = new Date().toISOString();
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/tasks`, task.id), {
        status: 'rejected',
        editHistory: [
          ...(task.editHistory || []).slice(-20),
          { at: now, byUid: uid, byName: myName, note: 'Declined shared task invitation.' },
        ],
        updatedAt: now,
      });
      if (partner?.uid) {
        void pushNotification(
          partner.uid,
          'Shared Task Declined',
          `${myName} declined "${task.title}".`,
          'tasks'
        );
      }
      showToast('Shared task invitation rejected.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/tasks/${task.id}`);
    }
  };

  const handleResolvePendingEdit = async (task: TaskDoc, approve: boolean) => {
    if (!instituteId || !task.pendingEdit) return;
    const now = new Date().toISOString();
    const pe = task.pendingEdit;
    try {
      if (approve) {
        await updateDoc(doc(db, `institutes/${instituteId}/tasks`, task.id), {
          title: pe.title,
          description: pe.description,
          priority: pe.priority,
          difficulty: pe.difficulty,
          frequency: pe.frequency,
          subject: pe.subject,
          pendingEdit: null,
          editHistory: [
            ...(task.editHistory || []).slice(-20),
            { at: now, byUid: uid, byName: myName, note: 'Approved partner edit.' },
          ],
          updatedAt: now,
        });
        if (pe.proposedBy && pe.proposedBy !== uid) {
          void pushNotification(
            pe.proposedBy,
            'Shared Task Edit Approved',
            `${myName} approved your edit to "${pe.title}".`,
            'tasks'
          );
        }
        showToast('Shared task edit approved.');
      } else {
        await updateDoc(doc(db, `institutes/${instituteId}/tasks`, task.id), {
          pendingEdit: null,
          editHistory: [
            ...(task.editHistory || []).slice(-20),
            { at: now, byUid: uid, byName: myName, note: 'Rejected partner edit.' },
          ],
          updatedAt: now,
        });
        if (pe.proposedBy && pe.proposedBy !== uid) {
          void pushNotification(
            pe.proposedBy,
            'Shared Task Edit Rejected',
            `${myName} declined your proposed edit to "${task.title}".`,
            'tasks'
          );
        }
        showToast('Shared task edit rejected.');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/tasks/${task.id}`);
    }
  };

  const handleToggleComplete = async (task: TaskDoc) => {
    if (!instituteId || !uid) return;
    if (task.scope === 'personal' && task.ownerUid !== uid) {
      showToast('Only the task owner can mark personal tasks.');
      return;
    }
    const now = new Date().toISOString();
    const currentlyDone = Boolean(task.completedBy?.[uid]);
    const nextCompletedBy = { ...(task.completedBy || {}), [uid]: !currentlyDone };
    const nextCompletedAt = { ...(task.completedAt || {}) };
    const nextLocked = { ...(task.lockedPoints || {}) };

    if (!currentlyDone) {
      nextCompletedAt[uid] = now;
      nextLocked[uid] = task.lockedPoints?.[uid] ?? task.points;
    } else {
      delete nextCompletedAt[uid];
    }

    try {
      await updateDoc(doc(db, `institutes/${instituteId}/tasks`, task.id), {
        completedBy: nextCompletedBy,
        completedAt: nextCompletedAt,
        lockedPoints: nextLocked,
        editHistory: [
          ...(task.editHistory || []).slice(-20),
          {
            at: now,
            byUid: uid,
            byName: myName,
            note: !currentlyDone
              ? `Marked completed (+${nextLocked[uid]} pts locked).`
              : 'Reopened task.',
          },
        ],
        updatedAt: now,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/tasks/${task.id}`);
    }
  };

  const handleDeleteTask = async (task: TaskDoc) => {
    if (!instituteId) return;
    try {
      await deleteDoc(doc(db, `institutes/${instituteId}/tasks`, task.id));
      if (task.frequency === 'daily' && task.scope === 'personal') {
        await rebalanceDailyTasksFor(uid, task.dateKey, tasks.filter((t) => t.id !== task.id));
      }
      showToast('Task deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/tasks/${task.id}`);
    }
  };

  const openEdit = (task: TaskDoc) => {
    setEditingTask(task);
    setTitle(task.title);
    setDescription(task.description);
    setSubject(task.subject || 'Physics');
    setScope(task.scope);
    setPriority(task.priority);
    setRecurring(task.recurring);
    setWeekdays(task.weekdays || []);
    setShowForm(true);
  };

  const viewUid = ownerFilter === 'partner' && partner ? partner.uid : uid;
  const s1Pct = dailyTotals.s1.allocated > 0 ? Math.min(100, Math.round((dailyTotals.s1.earned / dailyTotals.s1.allocated) * 100)) : 0;
  const s2Pct = dailyTotals.s2.allocated > 0 ? Math.min(100, Math.round((dailyTotals.s2.earned / dailyTotals.s2.allocated) * 100)) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Daily Tasks &amp; 100-Point Engine
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            All daily tasks automatically balance to strictly 100 points based on Priority (High 3×, Medium 2×, Low 1×).
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            disabled={rebalancing}
            onClick={async () => {
              if (rebalancing) return;
              setRebalancing(true);
              try {
                await rebalanceDailyTasksFor(uid, selectedDate);
                showToast('Rebalanced today to exactly 100 points.');
              } catch (err) {
                handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/tasks`);
              } finally {
                setRebalancing(false);
              }
            }}
            className="kon-btn-secondary disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${rebalancing ? 'animate-spin' : ''}`} />
            {rebalancing ? 'Rebalancing...' : 'Rebalance 100'}
          </button>
          <button
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
            className="kon-btn-primary"
          >
            <Plus className="w-3.5 h-3.5" />
            New Task
          </button>
        </div>
      </div>

      {/* Daily Allocation Progress Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="kon-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">{s1Name}</p>
              <p className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-50 mt-0.5 tabular-nums">
                {dailyTotals.s1.earned} / {dailyTotals.s1.allocated} pts
              </p>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {dailyTotals.s1.count} tasks · {s1Pct}%
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400 progress-fill" style={{ width: `${s1Pct}%` }} />
          </div>
        </div>

        <div className="kon-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-teal-700 dark:text-teal-400">{s2Name}</p>
              <p className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-50 mt-0.5 tabular-nums">
                {dailyTotals.s2.earned} / {dailyTotals.s2.allocated} pts
              </p>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {dailyTotals.s2.count} tasks · {s2Pct}%
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div className="h-full rounded-full bg-teal-600 dark:bg-teal-400 progress-fill" style={{ width: `${s2Pct}%` }} />
          </div>
        </div>
      </div>

      {/* Pending Shared Task Invitations */}
      {pendingInvites.length > 0 && (
        <section className="kon-card p-5 border-amber-400/50 dark:border-amber-600/40 bg-amber-500/[0.04] space-y-3">
          <h2 className="font-display text-sm font-semibold text-amber-800 dark:text-amber-300">
            Pending Shared-Task Invitations ({pendingInvites.length})
          </h2>
          {pendingInvites.map((task) => {
            const isCreator = task.createdBy === uid;
            return (
              <div
                key={task.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-amber-200/50 dark:border-amber-900/40"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-semibold ${getSubjectTheme(task.subject).badge}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${getSubjectTheme(task.subject).dot}`} />
                      {task.subject || 'General'}
                    </span>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{task.title}</div>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {task.priority} priority · {formatShortDate(task.dateKey)} · by{' '}
                    {getStudentNameByUid(task.createdBy, institute, members)}
                  </div>
                </div>
                {!isCreator ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => handleAcceptInvite(task)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                    >
                      Accept
                    </button>
                    <button onClick={() => handleRejectInvite(task)} className="kon-btn-secondary !py-1.5 !px-3">
                      Reject
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">Awaiting partner approval</span>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* Pending Shared Task Edit Proposals */}
      {pendingEdits.length > 0 && (
        <section className="kon-card p-5 border-indigo-400/50 dark:border-indigo-500/40 bg-indigo-500/[0.04] space-y-3">
          <h2 className="font-display text-sm font-semibold text-indigo-700 dark:text-indigo-300">
            Shared-Task Edit Approvals ({pendingEdits.length})
          </h2>
          {pendingEdits.map((task) => (
            <div
              key={task.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-indigo-200/40 dark:border-indigo-900/40"
            >
              <div className="text-xs space-y-1">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {task.title} → {task.pendingEdit?.title}
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Proposed by {task.pendingEdit?.proposedByName} · {task.pendingEdit?.priority} priority
                </div>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  onClick={() => handleResolvePendingEdit(task, true)}
                  className="kon-btn-primary !py-1.5 !px-3"
                >
                  Approve Edit
                </button>
                <button
                  onClick={() => handleResolvePendingEdit(task, false)}
                  className="kon-btn-secondary !py-1.5 !px-3"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Filters Toolbar */}
      <div className="kon-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="kon-seg self-start">
          {(['mine', 'partner', 'shared'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setOwnerFilter(tab)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                ownerFilter === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab === 'mine' ? 'My Tasks' : tab === 'partner' ? 'Partner' : 'Shared'}
            </button>
          ))}
        </div>

        <input
          type="date"
          value={selectedDate}
          onChange={(e) => {
            if (e.target.value) setSelectedDate(e.target.value);
          }}
          className="kon-input !w-auto font-mono !text-xs !py-1.5"
        />
      </div>

      {/* Create / Edit Task Modal */}
      <Modal
        open={showForm}
        onClose={() => {
          setShowForm(false);
          resetForm();
        }}
        title={
          editingTask
            ? editingTask.scope === 'shared'
              ? 'Propose Shared Task Edit'
              : 'Edit Daily Task'
            : 'Create Daily Task'
        }
        subtitle="Daily points auto-balance to strictly 100 pts across all active tasks by Priority."
        size="lg"
      >
        <form onSubmit={handleCreateOrSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Task Title</label>
              <input
                type="text"
                required
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Solve 30 Rotational Dynamics PYQs"
                className="kon-input"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Description</label>
              <textarea
                rows={2}
                maxLength={600}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Specific modules, question numbers, or target accuracy..."
                className="kon-input"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Subject</label>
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

            {!editingTask && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Scope</label>
                <select
                  value={scope}
                  onChange={(e) => setScope(e.target.value as TaskScope)}
                  className="kon-input"
                >
                  <option value="personal">Personal (No approval needed)</option>
                  <option value="shared">Shared (Partner must accept)</option>
                </select>
              </div>
            )}

            <div className={editingTask ? 'md:col-span-1' : 'md:col-span-2'}>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className="kon-input"
              >
                <option value="High">High (3× weight)</option>
                <option value="Medium">Medium (2× weight)</option>
                <option value="Low">Low (1× weight)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={recurring}
                onChange={(e) => setRecurring(e.target.checked)}
                className="rounded accent-indigo-600"
              />
              Recurring on selected weekdays
            </label>
            {recurring && (
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_LABELS.map((day, idx) => {
                  const selected = weekdays.includes(idx);
                  return (
                    <button
                      type="button"
                      key={day}
                      onClick={() =>
                        setWeekdays((prev) =>
                          prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
                        )
                      }
                      className={`px-2.5 py-1 text-xs rounded-lg border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                resetForm();
              }}
              className="kon-btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="kon-btn-primary">
              {saving
                ? 'Saving...'
                : editingTask
                ? editingTask.scope === 'shared'
                  ? 'Send Edit Proposal'
                  : 'Save Changes'
                : 'Create Daily Task'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Task List with Animated Checkbox & Smooth Strike-through */}
      <section className="kon-card divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
        {visibleTasks.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
              No daily tasks scheduled for {formatShortDate(selectedDate)}.
            </p>
            {ownerFilter === 'mine' && (
              <button
                onClick={() => {
                  resetForm();
                  setShowForm(true);
                }}
                className="kon-btn-primary"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First Task
              </button>
            )}
          </div>
        ) : (
          visibleTasks.map((task) => {
            const isCompleted = Boolean(task.completedBy?.[viewUid]);
            const canToggle =
              task.scope === 'shared' ? viewUid === uid : task.ownerUid === uid && viewUid === uid;
            const canEdit = task.scope === 'shared' || task.ownerUid === uid;
            const pts = getTaskPointsForStudent(task, viewUid);
            const partnerDone = partner ? Boolean(task.completedBy?.[partner.uid]) : false;

            const subjTheme = getSubjectTheme(task.subject);

            return (
              <div
                key={task.id}
                className={`p-4 flex items-start gap-3.5 transition-colors duration-200 ${subjTheme.leftBar} ${
                  isCompleted
                    ? 'bg-slate-50/70 dark:bg-slate-900/35 opacity-85'
                    : subjTheme.rowTint
                }`}
              >
                <button
                  type="button"
                  disabled={!canToggle}
                  onClick={() => handleToggleComplete(task)}
                  aria-label={isCompleted ? 'Mark task incomplete' : 'Mark task complete'}
                  className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center border shrink-0 transition-all duration-150 ${
                    isCompleted
                      ? 'bg-emerald-600 border-emerald-600 text-white animate-check-pop'
                      : 'border-slate-300 dark:border-slate-600 hover:border-indigo-500'
                  } ${canToggle ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}
                >
                  {isCompleted && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                </button>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h3 className="text-sm font-semibold">
                      <span
                        className={`task-strike ${
                          isCompleted
                            ? 'task-strike-done text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {task.title}
                      </span>
                    </h3>
                    {task.isRecovery && (
                      <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                        Recovery
                      </span>
                    )}
                    {task.pendingEdit && (
                      <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                        Edit pending
                      </span>
                    )}
                  </div>

                  {task.description && (
                    <p className="text-xs mt-1 leading-relaxed">
                      <span
                        className={`task-strike ${
                          isCompleted
                            ? 'task-strike-done text-slate-400 dark:text-slate-500'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {task.description}
                      </span>
                    </p>
                  )}

                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-semibold ${subjTheme.badge}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${subjTheme.dot}`} />
                      {task.subject || 'General'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{task.priority} priority</span>
                    {task.scope === 'shared' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3 h-3" /> Shared (
                          {partnerDone ? 'Partner done' : 'Partner pending'})
                        </span>
                      </>
                    )}
                    {isCompleted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Completed</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2 shrink-0">
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums ${
                      isCompleted
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {pts} pts
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      onClick={() => setHistoryTask(task)}
                      aria-label="View task edit history"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                    {canEdit && (
                      <button
                        onClick={() => openEdit(task)}
                        aria-label="Edit task"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {task.createdBy === uid && (
                      <button
                        onClick={() => handleDeleteTask(task)}
                        aria-label="Delete task"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Edit History Modal */}
      <Modal
        open={Boolean(historyTask)}
        onClose={() => setHistoryTask(null)}
        title="Task Edit History"
        subtitle={historyTask?.title || ''}
        size="sm"
      >
        <ul className="space-y-2.5 max-h-72 overflow-y-auto">
          {(historyTask?.editHistory || []).map((h, i) => (
            <li
              key={i}
              className="text-xs border-b border-slate-100 dark:border-slate-800 pb-2.5 last:border-0"
            >
              <div className="text-slate-800 dark:text-slate-200">{h.note}</div>
              <div className="text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {h.byName} · {new Date(h.at).toLocaleString()}
              </div>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}
