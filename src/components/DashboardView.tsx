import React, { useMemo, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  CalendarPlus,
  CheckSquare,
  Flame,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import { ExamCountdown, NavSection } from '../lib/types';
import {
  formatShortDate,
  getActiveSyllabusCheckpoints,
  getDateKey,
  getDaysRemaining,
  getMonthKey,
  getSlotLabel,
  getStudentNameByUid,
  getSyllabusCompletion,
  getTaskPointsForStudent,
  getWeekKey,
} from '../lib/utils';
import { ProgressRing, StudentInitialAvatar } from './ui/Primitives';
import { AimsCarousel } from './AimsCarousel';

interface DashboardViewProps {
  onNavigate: (section: NavSection) => void;
  onOpenSettings?: () => void;
  onOpenAims?: () => void;
}

export function DashboardView({ onNavigate, onOpenSettings, onOpenAims }: DashboardViewProps) {
  const {
    institute,
    members,
    tasks,
    activeVillain,
    attendance,
    syllabus,
    backlogs,
    tests,
    myAttempts,
    partnerAttempts,
    events,
    notices,
    user,
    resetRequest,
    showToast,
  } = useInstitute();

  const [showCountdownForm, setShowCountdownForm] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newDate, setNewDate] = useState('');
  const [submittingCountdown, setSubmittingCountdown] = useState(false);

  const todayKey = getDateKey();
  const weekKey = getWeekKey();
  const monthKey = getMonthKey();

  const todayLongLabel = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date());
    } catch {
      return formatShortDate(todayKey);
    }
  }, [todayKey]);

  const s1Member = members.find((m) => m.slot === 1) || null;
  const s2Member = members.find((m) => m.slot === 2) || null;
  const s1Uid = institute?.student1Uid || s1Member?.uid || '';
  const s2Uid = institute?.student2Uid || s2Member?.uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  const computeStudentStats = (uid: string) => {
    if (!uid) {
      return {
        daily: 0,
        weekly: 0,
        monthly: 0,
        lifetime: 0,
        villainPower: 0,
        pendingQueue: 0,
        attendancePct: 0,
        avgTestPct: 0,
        testCount: 0,
        backlogCount: 0,
        syllabusPct: 0,
        streak: 0,
      };
    }

    const activeTasks = tasks.filter(
      (t) =>
        t.status === 'active' &&
        (t.scope === 'personal' ? t.ownerUid === uid : t.acceptedBy.includes(uid))
    );

    const daily = activeTasks
      .filter((t) => t.dateKey === todayKey && t.completedBy?.[uid])
      .reduce((s, t) => s + getTaskPointsForStudent(t, uid), 0);
    const weekly = activeTasks
      .filter((t) => t.dateKey >= weekKey && t.completedBy?.[uid])
      .reduce((s, t) => s + getTaskPointsForStudent(t, uid), 0);
    const monthly = activeTasks
      .filter((t) => t.dateKey.slice(0, 7) === monthKey && t.completedBy?.[uid])
      .reduce((s, t) => s + getTaskPointsForStudent(t, uid), 0);
    const lifetime = activeTasks
      .filter((t) => t.completedBy?.[uid])
      .reduce((s, t) => s + getTaskPointsForStudent(t, uid), 0);

    const member = members.find((m) => m.uid === uid);
    const villainPower = activeVillain?.powerByStudent?.[uid] || 0;
    const pendingQueue = member?.pendingPenaltyPoints || 0;

    const myAtt = attendance.filter((a) => a.uid === uid);
    const present = myAtt.filter((a) => a.status === 'present').length;
    const attendancePct = myAtt.length > 0 ? Math.round((present / myAtt.length) * 100) : 0;

    const attemptPool =
      uid === user?.uid
        ? Object.values(myAttempts)
        : Object.values(partnerAttempts);
    const submitted = attemptPool.filter((a) => a.status === 'submitted');
    const avgTestPct =
      submitted.length > 0
        ? Math.round(
            submitted.reduce((s, a) => s + (a.maxScore > 0 ? (a.score / a.maxScore) * 100 : 0), 0) /
              submitted.length
          )
        : 0;

    const backlogCount = backlogs
      .filter((b) => b.uid === uid && b.status === 'pending')
      .reduce((sum, b) => sum + (typeof b.count === 'number' && !Number.isNaN(b.count) ? Math.max(0, b.count) : 1), 0);

    const mySyl = syllabus.filter((s) => s.uid === uid);
    const activeCheckpoints = getActiveSyllabusCheckpoints(institute);
    const syllabusPct = getSyllabusCompletion(mySyl, activeCheckpoints).pct;

    return {
      daily,
      weekly,
      monthly,
      lifetime,
      villainPower,
      pendingQueue,
      attendancePct,
      avgTestPct,
      testCount: submitted.length,
      backlogCount,
      syllabusPct,
      streak: member?.streakDays || 0,
    };
  };

  const s1Stats = useMemo(
    () => computeStudentStats(s1Uid),
    [s1Uid, institute, tasks, activeVillain, attendance, myAttempts, partnerAttempts, backlogs, syllabus, members, todayKey, weekKey, monthKey, user?.uid]
  );
  const s2Stats = useMemo(
    () => computeStudentStats(s2Uid),
    [s2Uid, institute, tasks, activeVillain, attendance, myAttempts, partnerAttempts, backlogs, syllabus, members, todayKey, weekKey, monthKey, user?.uid]
  );

  const s1Rank = s1Stats.lifetime >= s2Stats.lifetime ? 1 : 2;
  const s2Rank = s2Stats.lifetime > s1Stats.lifetime ? 1 : 2;

  const pendingInvites = tasks.filter((t) => t.status === 'pending_invite');
  const upcomingTests = tests
    .filter((t) => t.status === 'published' && !t.submittedByUids?.includes(user?.uid || ''))
    .slice(0, 4);
  const upcomingEvents = [...events]
    .filter((e) => e.dateKey >= todayKey)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .slice(0, 4);
  const latestNotices = [...notices]
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 3);

  const customCountdowns = (institute?.examCountdowns || []).filter((c) => c.kind === 'custom');

  const handleAddCountdown = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingCountdown || !institute || !newLabel.trim() || !newDate) return;
    const current = institute.examCountdowns || [];
    if (current.length >= 8) {
      showToast('Maximum 8 countdowns allowed.');
      return;
    }
    const next: ExamCountdown[] = [
      ...current,
      { id: `custom_${Date.now()}`, label: newLabel.trim().slice(0, 60), targetDate: newDate, kind: 'custom' },
    ];
    setSubmittingCountdown(true);
    try {
      await updateDoc(doc(db, 'institutes', institute.id), {
        examCountdowns: next,
        updatedAt: new Date().toISOString(),
      });
      setNewLabel('');
      setNewDate('');
      setShowCountdownForm(false);
      showToast('Custom countdown added.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${institute.id}`);
    } finally {
      setSubmittingCountdown(false);
    }
  };

  const handleDeleteCountdown = async (id: string) => {
    if (!institute) return;
    const next = (institute.examCountdowns || []).filter((c) => c.id !== id);
    try {
      await updateDoc(doc(db, 'institutes', institute.id), {
        examCountdowns: next,
        updatedAt: new Date().toISOString(),
      });
      showToast('Countdown removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${institute.id}`);
    }
  };

  const metricRows = [
    {
      label: 'Daily Points',
      a: `${s1Stats.daily} / 100`,
      b: `${s2Stats.daily} / 100`,
      aVal: s1Stats.daily,
      bVal: s2Stats.daily,
      max: 100,
      winner: s1Stats.daily === s2Stats.daily ? 0 : s1Stats.daily > s2Stats.daily ? 1 : 2,
    },
    {
      label: 'Weekly Points',
      a: `${s1Stats.weekly} pts`,
      b: `${s2Stats.weekly} pts`,
      aVal: s1Stats.weekly,
      bVal: s2Stats.weekly,
      max: Math.max(100, s1Stats.weekly, s2Stats.weekly),
      winner: s1Stats.weekly === s2Stats.weekly ? 0 : s1Stats.weekly > s2Stats.weekly ? 1 : 2,
    },
    {
      label: 'Monthly Points',
      a: `${s1Stats.monthly} pts`,
      b: `${s2Stats.monthly} pts`,
      aVal: s1Stats.monthly,
      bVal: s2Stats.monthly,
      max: Math.max(100, s1Stats.monthly, s2Stats.monthly),
      winner: s1Stats.monthly === s2Stats.monthly ? 0 : s1Stats.monthly > s2Stats.monthly ? 1 : 2,
    },
    {
      label: 'Lifetime Points',
      a: `${s1Stats.lifetime} pts`,
      b: `${s2Stats.lifetime} pts`,
      aVal: s1Stats.lifetime,
      bVal: s2Stats.lifetime,
      max: Math.max(100, s1Stats.lifetime, s2Stats.lifetime),
      winner: s1Stats.lifetime === s2Stats.lifetime ? 0 : s1Stats.lifetime > s2Stats.lifetime ? 1 : 2,
    },
    {
      label: 'Villain Power (lower is better)',
      a: `${s1Stats.villainPower} pts${s1Stats.pendingQueue ? ` (+${s1Stats.pendingQueue}q)` : ''}`,
      b: `${s2Stats.villainPower} pts${s2Stats.pendingQueue ? ` (+${s2Stats.pendingQueue}q)` : ''}`,
      aVal: s1Stats.villainPower,
      bVal: s2Stats.villainPower,
      max: Math.max(100, s1Stats.villainPower, s2Stats.villainPower),
      winner: s1Stats.villainPower === s2Stats.villainPower ? 0 : s1Stats.villainPower < s2Stats.villainPower ? 1 : 2,
      dangerBar: true,
    },
    {
      label: 'Attendance',
      a: `${s1Stats.attendancePct}%`,
      b: `${s2Stats.attendancePct}%`,
      aVal: s1Stats.attendancePct,
      bVal: s2Stats.attendancePct,
      max: 100,
      winner: s1Stats.attendancePct === s2Stats.attendancePct ? 0 : s1Stats.attendancePct > s2Stats.attendancePct ? 1 : 2,
    },
    {
      label: 'Test Performance (Avg)',
      a: s1Stats.testCount ? `${s1Stats.avgTestPct}% (${s1Stats.testCount})` : '—',
      b: s2Stats.testCount ? `${s2Stats.avgTestPct}% (${s2Stats.testCount})` : '—',
      aVal: s1Stats.avgTestPct,
      bVal: s2Stats.avgTestPct,
      max: 100,
      winner: 0,
    },
    {
      label: 'Pending Backlogs (lower is better)',
      a: `${s1Stats.backlogCount}`,
      b: `${s2Stats.backlogCount}`,
      aVal: s1Stats.backlogCount,
      bVal: s2Stats.backlogCount,
      max: Math.max(1, s1Stats.backlogCount, s2Stats.backlogCount),
      winner: s1Stats.backlogCount === s2Stats.backlogCount ? 0 : s1Stats.backlogCount < s2Stats.backlogCount ? 1 : 2,
    },
    {
      label: 'Syllabus Completion',
      a: `${s1Stats.syllabusPct}%`,
      b: `${s2Stats.syllabusPct}%`,
      aVal: s1Stats.syllabusPct,
      bVal: s2Stats.syllabusPct,
      max: 100,
      winner: s1Stats.syllabusPct === s2Stats.syllabusPct ? 0 : s1Stats.syllabusPct > s2Stats.syllabusPct ? 1 : 2,
    },
    {
      label: 'Study Streak',
      a: `${s1Stats.streak} days`,
      b: `${s2Stats.streak} days`,
      aVal: s1Stats.streak,
      bVal: s2Stats.streak,
      max: Math.max(7, s1Stats.streak, s2Stats.streak),
      winner: s1Stats.streak === s2Stats.streak ? 0 : s1Stats.streak > s2Stats.streak ? 1 : 2,
    },
  ];

  const renderProfileCard = (
    name: string,
    slot: 1 | 2,
    photoURL: string | undefined,
    stats: ReturnType<typeof computeStudentStats>,
    rank: number
  ) => {
    const accentText = slot === 1 ? 'text-indigo-600 dark:text-indigo-400' : 'text-teal-700 dark:text-teal-400';
    const ringColor = slot === 1 ? 'text-indigo-600 dark:text-indigo-400' : 'text-teal-600 dark:text-teal-400';
    const barBg = slot === 1 ? 'bg-indigo-600 dark:bg-indigo-400' : 'bg-teal-600 dark:bg-teal-400';
    const villainMax = Math.max(100, s1Stats.villainPower, s2Stats.villainPower);

    return (
      <div className="kon-card kon-card-hover p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <StudentInitialAvatar name={name} slot={slot} photoURL={photoURL} size="lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50 truncate">
                  {name}
                </h2>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                <span className={`font-semibold ${accentText} tabular-nums`}>Rank #{rank}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Flame className="w-3 h-3 text-amber-500" />
                  {stats.streak}d streak
                </span>
              </div>
            </div>
          </div>

          <ProgressRing
            value={stats.daily}
            max={100}
            size={76}
            strokeWidth={6.5}
            colorClass={ringColor}
            label={`${stats.daily}`}
            sublabel="/ 100 pts"
          />
        </div>

        <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Weekly</div>
            <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
              {stats.weekly}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Monthly</div>
            <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
              {stats.monthly}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Lifetime</div>
            <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
              {stats.lifetime}
            </div>
          </div>
        </div>

        <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <div>
            <div className="flex justify-between text-[11px] mb-1">
              <span className="text-slate-600 dark:text-slate-400">Syllabus Progress (7 stages)</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {stats.syllabusPct}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div className={`h-full rounded-full progress-fill ${barBg}`} style={{ width: `${stats.syllabusPct}%` }} />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 text-[11px] text-slate-600 dark:text-slate-400">
            <span className="tabular-nums">
              Attendance <strong className="font-mono text-slate-900 dark:text-slate-100">{stats.attendancePct}%</strong>
            </span>
            <span className="tabular-nums">
              Backlogs <strong className="font-mono text-slate-900 dark:text-slate-100">{stats.backlogCount}</strong>
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <ShieldAlert className="w-3 h-3 text-rose-500" />
              <strong className="font-mono text-slate-900 dark:text-slate-100">{stats.villainPower}</strong>
              {stats.pendingQueue > 0 && <span className="text-amber-600 dark:text-amber-400">(+{stats.pendingQueue}q)</span>}
            </span>
          </div>

          {activeVillain && (
            <div className="h-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-rose-500/85 progress-fill"
                style={{ width: `${Math.min(100, (stats.villainPower / villainMax) * 100)}%` }}
              />
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Pending Reset Warning Banner */}
      {resetRequest?.status === 'pending' && (
        <div className="kon-card p-4 bg-amber-500/10 border-amber-400/40 dark:border-amber-600/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs">
              <div className="font-semibold text-amber-950 dark:text-amber-200">
                Dual-Approval Delete All Data Requested
              </div>
              <div className="text-amber-900/80 dark:text-amber-300/90 mt-0.5">
                Initiated by {resetRequest.requestedByName}. Both students must approve inside Settings before all data is permanently deleted.
              </div>
            </div>
          </div>
          {onOpenSettings && (
            <button onClick={onOpenSettings} className="kon-btn-secondary !text-xs self-start sm:self-auto">
              Review in Settings
            </button>
          )}
        </div>
      )}

      {/* Shared Sliding AIMs Section — Above Institute Dashboard */}
      <AimsCarousel
        aims={institute?.aims || []}
        slideSeconds={institute?.aimSlideSeconds || 5}
        onManageAims={onOpenAims}
      />

      {/* Welcome Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400 mb-1">{todayLongLabel}</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Institute Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {activeVillain ? `Active Villain: ${activeVillain.name}` : 'No active villain — penalty queues are isolated per student'}
            {!institute?.student2Uid && (
              <>
                {' · '}Share invite code <strong className="font-mono text-slate-800 dark:text-slate-200">{institute?.inviteCode}</strong>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button onClick={() => setShowCountdownForm((v) => !v)} className="kon-btn-secondary">
            <CalendarPlus className="w-3.5 h-3.5" />
            Add Countdown
          </button>
          <button onClick={() => onNavigate('tasks')} className="kon-btn-primary">
            <CheckSquare className="w-3.5 h-3.5" />
            Open Tasks
          </button>
        </div>
      </div>

      {/* Add Custom Countdown Form */}
      {showCountdownForm && (
        <form
          onSubmit={handleAddCountdown}
          className="kon-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end animate-modal-in"
        >
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Exam / Milestone Name
            </label>
            <input
              type="text"
              required
              maxLength={60}
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="e.g. Mock Series Final"
              className="kon-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Target Date
            </label>
            <input
              type="date"
              required
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="kon-input font-mono"
            />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={submittingCountdown} className="kon-btn-primary flex-1 !py-2.5 disabled:opacity-60">
              <Plus className="w-3.5 h-3.5" />
              {submittingCountdown ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => setShowCountdownForm(false)}
              className="kon-btn-secondary !py-2.5"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Custom Exam Countdowns Strip */}
      {customCountdowns.length > 0 && (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {customCountdowns.map((c) => {
            const days = getDaysRemaining(c.targetDate);
            return (
              <div key={c.id} className="kon-card kon-card-hover p-4 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{c.label}</p>
                  <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-50 mt-1 tabular-nums">
                    {days >= 0 ? `${days}d` : 'Done'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{formatShortDate(c.targetDate)}</p>
                </div>
                <button
                  onClick={() => handleDeleteCountdown(c.id)}
                  aria-label={`Remove ${c.label}`}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </section>
      )}

      {/* Side-by-Side Student Profile Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {renderProfileCard(s1Name, 1, s1Member?.photoURL, s1Stats, s1Rank)}
        {renderProfileCard(s2Name, 2, s2Member?.photoURL, s2Stats, s2Rank)}
      </section>

      {/* Primary Side-by-Side Comparison Matrix */}
      <section className="kon-card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-50">
              Performance Comparison
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Real-time metrics across both aspirants
            </p>
          </div>
          <div className="hidden sm:flex items-center gap-4 text-[11px] font-medium">
            <span className="text-indigo-600 dark:text-indigo-400">{s1Name}</span>
            <span className="text-teal-700 dark:text-teal-400">{s2Name}</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm border-collapse min-w-[560px]">
            <thead>
              <tr className="border-b border-slate-200/70 dark:border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                <th className="text-left font-semibold py-3 px-5 w-[34%]">Metric</th>
                <th className="text-right font-semibold py-3 px-4 text-indigo-700 dark:text-indigo-400 w-[23%]">
                  {s1Name}
                </th>
                <th className="text-center font-semibold py-3 px-3 w-[20%]">Balance</th>
                <th className="text-left font-semibold py-3 px-4 text-teal-700 dark:text-teal-400 w-[23%]">
                  {s2Name}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {metricRows.map((row) => {
                const aPct = Math.min(100, row.max > 0 ? (row.aVal / row.max) * 100 : 0);
                const bPct = Math.min(100, row.max > 0 ? (row.bVal / row.max) * 100 : 0);
                return (
                  <tr key={row.label} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-5 text-slate-700 dark:text-slate-300 font-medium">{row.label}</td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums ${
                        row.winner === 1
                          ? 'font-semibold text-indigo-700 dark:text-indigo-400'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {row.a}
                    </td>
                    <td className="py-3 px-3">
                      <div className="grid grid-cols-2 gap-1 items-center">
                        <div className="h-1.5 rounded-l-full bg-slate-100 dark:bg-slate-800 flex justify-end overflow-hidden">
                          <div
                            className={`h-full rounded-l-full progress-fill ${
                              row.dangerBar ? 'bg-rose-500' : 'bg-indigo-600 dark:bg-indigo-400'
                            }`}
                            style={{ width: `${aPct}%` }}
                          />
                        </div>
                        <div className="h-1.5 rounded-r-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-r-full progress-fill ${
                              row.dangerBar ? 'bg-rose-500' : 'bg-teal-600 dark:bg-teal-400'
                            }`}
                            style={{ width: `${bPct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td
                      className={`py-3 px-4 text-left font-mono tabular-nums ${
                        row.winner === 2
                          ? 'font-semibold text-teal-700 dark:text-teal-400'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {row.b}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Secondary Actionable Panels */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="kon-card kon-card-hover p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              Shared Task Invites
            </h3>
            <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              {pendingInvites.length}
            </span>
          </div>
          {pendingInvites.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 flex-1 leading-relaxed">
              No pending shared-task invitations right now.
            </p>
          ) : (
            <ul className="space-y-2.5 flex-1">
              {pendingInvites.slice(0, 4).map((t) => (
                <li key={t.id} className="text-xs pb-2.5 border-b border-slate-100 dark:border-slate-800/80 last:border-0 last:pb-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{t.title}</div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    Proposed by {getStudentNameByUid(t.createdBy, institute, members)} · {t.priority} / {t.difficulty}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <button
            onClick={() => onNavigate('tasks')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline self-start cursor-pointer"
          >
            Open Tasks <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="kon-card kon-card-hover p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              Upcoming Tests &amp; Deadlines
            </h3>
            <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              {upcomingTests.length + upcomingEvents.length}
            </span>
          </div>
          {upcomingTests.length === 0 && upcomingEvents.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 flex-1 leading-relaxed">
              No pending tests or upcoming deadlines scheduled yet.
            </p>
          ) : (
            <ul className="space-y-2.5 flex-1">
              {upcomingTests.map((test) => (
                <li key={test.id} className="text-xs pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{test.title}</div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    Test · {test.subject} · {test.durationMinutes} min
                  </div>
                </li>
              ))}
              {upcomingEvents.map((ev) => (
                <li key={ev.id} className="text-xs pb-2.5 border-b border-slate-100 dark:border-slate-800/80 last:border-0 last:pb-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{ev.title}</div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    {ev.category} · {formatShortDate(ev.dateKey)}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex items-center gap-4">
            <button
              onClick={() => onNavigate('tests')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              Test Centre <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onNavigate('calendar')}
              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              Calendar
            </button>
          </div>
        </div>

        <div className="kon-card kon-card-hover p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              Institute Notices
            </h3>
            <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              {latestNotices.length}
            </span>
          </div>
          {latestNotices.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 flex-1 leading-relaxed">
              No announcements posted on the notice board yet.
            </p>
          ) : (
            <ul className="space-y-2.5 flex-1">
              {latestNotices.map((n) => (
                <li key={n.id} className="text-xs pb-2.5 border-b border-slate-100 dark:border-slate-800/80 last:border-0 last:pb-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {n.pinned ? 'Pinned · ' : ''}
                    {n.title}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">{n.body}</div>
                </li>
              ))}
            </ul>
          )}
          <button
            onClick={() => onNavigate('more')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline self-start cursor-pointer"
          >
            Notice Board &amp; Tools <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>
    </div>
  );
}
