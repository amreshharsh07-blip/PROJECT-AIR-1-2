import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Award,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  Compass,
  Flame,
  Layers,
  Mail,
  ShieldAlert,
  Sparkles,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import { useInstitute } from '../contexts/InstituteContext';
import { Subject } from '../lib/types';
import {
  getActiveSyllabusCheckpoints,
  getDateKey,
  getStudentNameByUid,
  getSyllabusCompletion,
  getVillainLevel,
  getVillainPowerForOwner,
  isSyllabusCheckpointDone,
} from '../lib/utils';

interface StudentProfileModalProps {
  open: boolean;
  studentUid: string | null;
  onClose: () => void;
  onCloseToDashboard?: () => void;
}

const SUBJECTS: Subject[] = ['Physics', 'Chemistry', 'Mathematics'];

function getAnimeRank(points: number, streakDays: number): {
  grade: 'S+' | 'S' | 'A' | 'B' | 'C';
  title: string;
  accentGradient: string;
} {
  if (points >= 2500 || streakDays >= 30) {
    return {
      grade: 'S+',
      title: 'Apex Ranker Sovereign',
      accentGradient: 'from-amber-400 via-orange-500 to-rose-500',
    };
  }
  if (points >= 1200 || streakDays >= 14) {
    return {
      grade: 'S',
      title: 'Astral Vanguard',
      accentGradient: 'from-indigo-500 via-violet-500 to-fuchsia-500',
    };
  }
  if (points >= 500 || streakDays >= 7) {
    return {
      grade: 'A',
      title: 'Kota Blitz Striker',
      accentGradient: 'from-sky-500 via-indigo-500 to-violet-500',
    };
  }
  if (points >= 150 || streakDays >= 3) {
    return {
      grade: 'B',
      title: 'Momentum Challenger',
      accentGradient: 'from-teal-500 via-cyan-500 to-sky-500',
    };
  }
  return {
    grade: 'C',
    title: 'Rising Contender',
    accentGradient: 'from-slate-500 via-indigo-500 to-sky-500',
  };
}

export function StudentProfileModal({
  open,
  studentUid,
  onClose,
  onCloseToDashboard,
}: StudentProfileModalProps) {
  const {
    user,
    userDoc,
    institute,
    members,
    tasks,
    attendance,
    backlogs,
    syllabus,
    tests,
    myAttempts,
    partnerAttempts,
    villains,
    penaltyLogs,
    studyRoom,
  } = useInstitute();

  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [studentUid, open]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const profileData = useMemo(() => {
    if (!studentUid) return null;
    const isSelf = studentUid === user?.uid;
    const member = members.find((m) => m.uid === studentUid) || null;
    const slot: 1 | 2 =
      member?.slot || (institute?.student2Uid === studentUid ? 2 : 1);
    const displayName = getStudentNameByUid(studentUid, institute, members);
    const initials =
      displayName
        .replace(/\(.*?\)/g, '')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('') || `S${slot}`;

    const photoURL =
      member?.photoURL || (isSelf ? userDoc?.photoURL || user?.photoURL || undefined : undefined);

    const emailDisplay = isSelf
      ? userDoc?.email || user?.email || 'Verified Google Account'
      : 'Google Account Linked (Private)';

    const lifetimePoints = member?.lifetimePoints ?? 0;
    const streakDays = member?.streakDays ?? 0;
    const pendingPenaltyPoints = member?.pendingPenaltyPoints ?? 0;

    // Live study room state
    const roomEntry = studyRoom?.statuses?.[studentUid];
    const studyState = roomEntry?.state || member?.studyState || 'idle';
    const studySubject = roomEntry?.subject || member?.studySubject || '';

    // Tasks analytics
    const todayKey = getDateKey();
    const myActiveTasks = tasks.filter(
      (t) =>
        t.status === 'active' &&
        (t.scope === 'shared' ? t.acceptedBy?.includes(studentUid) : t.ownerUid === studentUid)
    );
    const todayTasks = myActiveTasks.filter((t) => t.dateKey === todayKey);
    const todayCompleted = todayTasks.filter((t) => Boolean(t.completedBy?.[studentUid])).length;
    const totalTasksCompleted = myActiveTasks.filter((t) => Boolean(t.completedBy?.[studentUid])).length;
    const todayPointsEarned = todayTasks.reduce((sum, t) => {
      if (!t.completedBy?.[studentUid]) return sum;
      const pts = typeof t.lockedPoints?.[studentUid] === 'number' ? t.lockedPoints[studentUid] : t.points ?? 0;
      return sum + pts;
    }, 0);

    // Backlogs analytics
    const studentBacklogs = backlogs.filter((b) => b.uid === studentUid);
    const pendingBacklogCount = studentBacklogs
      .filter((b) => b.status === 'pending')
      .reduce((sum, b) => sum + (typeof b.count === 'number' && !Number.isNaN(b.count) ? Math.max(0, Math.floor(b.count)) : 1), 0);
    const clearedBacklogItems = studentBacklogs.filter((b) => b.status === 'cleared').length;

    // Attendance analytics
    const studentAttendance = attendance.filter((a) => a.uid === studentUid);
    const presentDays = studentAttendance.filter((a) => a.status === 'present').length;
    const absentDays = studentAttendance.filter((a) => a.status === 'absent').length;
    const attendancePct =
      studentAttendance.length > 0 ? Math.round((presentDays / studentAttendance.length) * 100) : 0;

    // Syllabus analytics
    const checkpoints = getActiveSyllabusCheckpoints(institute);
    const studentSyllabus = syllabus.filter((s) => s.uid === studentUid);
    const syllabusOverall = getSyllabusCompletion(studentSyllabus, checkpoints);
    const chaptersMastered = studentSyllabus.filter(
      (item) => checkpoints.length > 0 && checkpoints.every((cp) => isSyllabusCheckpointDone(item, cp.key))
    ).length;

    // Test Arena analytics
    const attemptsMap = isSelf ? myAttempts : partnerAttempts;
    const submittedAttempts = Object.values(attemptsMap).filter((a) => a.status === 'submitted');
    const testPctList = submittedAttempts.map((a) => {
      const paper = tests.find((t) => t.id === a.testId);
      const max = a.maxScore > 0 ? a.maxScore : (paper?.questions.length || 0) * (paper?.marksCorrect || 4);
      return max > 0 ? Math.max(0, Math.round((a.score / max) * 100)) : 0;
    });
    const avgTestPct =
      testPctList.length > 0
        ? Math.round(testPctList.reduce((s, v) => s + v, 0) / testPctList.length)
        : null;
    const bestTestPct = testPctList.length > 0 ? Math.max(...testPctList) : null;
    const avgAccuracy =
      submittedAttempts.length > 0
        ? Math.round(submittedAttempts.reduce((s, a) => s + (a.accuracy || 0), 0) / submittedAttempts.length)
        : null;

    // Villain & penalty analytics
    const activeStudentVillain =
      villains.find(
        (v) => v.status === 'active' && (v.ownerUid === studentUid || (!v.ownerUid && typeof v.powerByStudent?.[studentUid] === 'number'))
      ) || villains.find((v) => v.status === 'active') || null;
    const villainPower = activeStudentVillain ? getVillainPowerForOwner(activeStudentVillain, studentUid) : 0;
    const villainTier = getVillainLevel(villainPower);
    const studentPenalties = penaltyLogs.filter((p) => p.uid === studentUid);
    const totalPenaltyPoints = studentPenalties.reduce((sum, p) => sum + (p.points || 0), 0);

    // Per-subject breakdown (unique cross-module view)
    const subjectBreakdown = SUBJECTS.map((subj) => {
      const subjSyllabus = studentSyllabus.filter((s) => s.subject === subj);
      const syl = getSyllabusCompletion(subjSyllabus, checkpoints);
      const blPending = studentBacklogs
        .filter((b) => b.status === 'pending' && b.subject === subj)
        .reduce((sum, b) => sum + (typeof b.count === 'number' && !Number.isNaN(b.count) ? Math.max(0, Math.floor(b.count)) : 1), 0);
      const doneTasks = myActiveTasks.filter((t) => t.subject === subj && Boolean(t.completedBy?.[studentUid])).length;
      const focusScore = syl.pct * 2 + doneTasks * 4 - blPending * 8;
      return {
        subject: subj,
        syllabusPct: syl.pct,
        pendingBacklogs: blPending,
        completedTasks: doneTasks,
        focusScore,
      };
    });

    const sortedByStrength = [...subjectBreakdown].sort((a, b) => b.focusScore - a.focusScore);
    const strongestSubject = sortedByStrength[0]?.subject || 'Physics';
    const focusSubject = [...subjectBreakdown].sort(
      (a, b) => b.pendingBacklogs - a.pendingBacklogs || a.syllabusPct - b.syllabusPct
    )[0]?.subject || 'Mathematics';

    const rank = getAnimeRank(lifetimePoints, streakDays);

    return {
      isSelf,
      slot,
      displayName,
      initials,
      photoURL,
      emailDisplay,
      lifetimePoints,
      streakDays,
      pendingPenaltyPoints,
      studyState,
      studySubject,
      todayCompleted,
      todayTotal: todayTasks.length,
      todayPointsEarned,
      totalTasksCompleted,
      pendingBacklogCount,
      clearedBacklogItems,
      presentDays,
      absentDays,
      attendanceTotal: studentAttendance.length,
      attendancePct,
      syllabusPct: syllabusOverall.pct,
      syllabusDone: syllabusOverall.done,
      syllabusTotal: syllabusOverall.total,
      chaptersMastered,
      chaptersTotal: studentSyllabus.length,
      testsSubmitted: submittedAttempts.length,
      avgTestPct,
      bestTestPct,
      avgAccuracy,
      activeVillainName: activeStudentVillain?.name || null,
      villainPower,
      villainTier,
      totalPenaltyPoints,
      penaltyIncidents: studentPenalties.length,
      subjectBreakdown,
      strongestSubject,
      focusSubject,
      rank,
    };
  }, [
    studentUid,
    user?.uid,
    user?.email,
    user?.photoURL,
    userDoc?.email,
    userDoc?.photoURL,
    members,
    institute,
    studyRoom,
    tasks,
    backlogs,
    attendance,
    syllabus,
    tests,
    myAttempts,
    partnerAttempts,
    villains,
    penaltyLogs,
  ]);

  if (!open || !profileData || typeof document === 'undefined') return null;

  const isSeatOne = profileData.slot === 1;
  const seatAccentText = isSeatOne
    ? 'text-indigo-600 dark:text-indigo-300'
    : 'text-teal-700 dark:text-teal-300';

  return createPortal(
    <div
      className="fixed inset-0 z-[105] flex items-center justify-center p-3 sm:p-5 overflow-y-auto bg-slate-900/50 dark:bg-slate-950/75 backdrop-blur-md animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`${profileData.displayName} anime student profile`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="kon-clay-canvas relative my-auto w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden animate-modal-in"
      >
        {/* Subtle anime speed-line & glow header ribbon */}
        <div
          aria-hidden="true"
          className={`pointer-events-none h-2 w-full bg-gradient-to-r ${profileData.rank.accentGradient}`}
        />

        {/* Top Bar inside Profile Card */}
        <div className="px-5 sm:px-7 pt-4 pb-2 flex items-center justify-between gap-3 shrink-0">
          <div className="inline-flex items-center gap-2 text-xs font-display font-bold tracking-wide text-slate-700 dark:text-slate-200">
            <Sparkles className={`w-4 h-4 ${seatAccentText}`} />
            <span>AIR-{profileData.slot} DOSSIER</span>
            {profileData.isSelf && (
              <span className="text-[11px] font-sans font-semibold text-slate-500 dark:text-slate-400">
                · You
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => (onCloseToDashboard ? onCloseToDashboard() : onClose())}
            aria-label="Close student profile and go to dashboard"
            className="kon-clay-tile w-9 h-9 flex items-center justify-center text-slate-600 dark:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-7 pb-6 space-y-5">
          {/* Anime Top-Middle Hero: Large Circled Continuous Orbital Email Logo + Identity */}
          <div className="flex flex-col items-center text-center pt-1 pb-2">
            <div className="relative w-40 h-40 sm:w-44 sm:h-44 flex items-center justify-center">
              {/* Soft breathing anime aura */}
              <div
                aria-hidden="true"
                className={`kon-anime-aura absolute inset-3 rounded-full bg-gradient-to-tr ${profileData.rank.accentGradient} opacity-25 blur-xl`}
              />

              {/* Outer CW orbital anime ring */}
              <svg
                viewBox="0 0 180 180"
                className="kon-anime-orbit-cw absolute inset-0 w-full h-full pointer-events-none"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id={`orbit_outer_${profileData.slot}`} x1="0" y1="0" x2="180" y2="180" gradientUnits="userSpaceOnUse">
                    <stop stopColor={isSeatOne ? '#6366f1' : '#14b8a6'} />
                    <stop offset="0.5" stopColor="#ec4899" />
                    <stop offset="1" stopColor="#38bdf8" />
                  </linearGradient>
                </defs>
                <circle
                  cx="90"
                  cy="90"
                  r="83"
                  fill="none"
                  stroke={`url(#orbit_outer_${profileData.slot})`}
                  strokeWidth="2.5"
                  strokeDasharray="24 12 8 12"
                  strokeLinecap="round"
                  opacity="0.85"
                />
                <circle cx="90" cy="7" r="4.2" fill={isSeatOne ? '#818cf8' : '#2dd4bf'} />
                <circle cx="90" cy="173" r="3" fill="#38bdf8" />
              </svg>

              {/* Inner CCW orbital anime ring */}
              <svg
                viewBox="0 0 160 160"
                className="kon-anime-orbit-ccw absolute inset-3 w-[calc(100%-1.5rem)] h-[calc(100%-1.5rem)] pointer-events-none"
                aria-hidden="true"
              >
                <circle
                  cx="80"
                  cy="80"
                  r="72"
                  fill="none"
                  stroke={isSeatOne ? 'rgba(99, 102, 241, 0.42)' : 'rgba(20, 184, 166, 0.42)'}
                  strokeWidth="1.75"
                  strokeDasharray="10 8"
                  strokeLinecap="round"
                />
                <circle cx="152" cy="80" r="3.2" fill="#f59e0b" />
              </svg>

              {/* Sculpted Claymorphism Circular Email-ID Logo */}
              <div className="kon-clay-medallion relative w-28 h-28 sm:w-32 sm:h-32 p-1.5 flex items-center justify-center">
                {profileData.photoURL && !imgFailed ? (
                  <img
                    src={profileData.photoURL}
                    alt={`${profileData.displayName} account emblem`}
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="w-full h-full rounded-full object-cover shadow-inner"
                  />
                ) : (
                  <div
                    className={`w-full h-full rounded-full bg-gradient-to-br ${profileData.rank.accentGradient} flex items-center justify-center font-display text-3xl sm:text-4xl font-extrabold text-white tracking-tight shadow-inner`}
                  >
                    {profileData.initials}
                  </div>
                )}

                {/* Anime Grade Seal pinned cleanly on medallion rim */}
                <div
                  title={`Rank ${profileData.rank.grade} · ${profileData.rank.title}`}
                  className={`absolute -bottom-1.5 -right-1.5 w-9 h-9 rounded-full bg-gradient-to-br ${profileData.rank.accentGradient} text-white font-display text-xs font-extrabold flex items-center justify-center shadow-lg border-2 border-white dark:border-slate-900`}
                >
                  {profileData.rank.grade}
                </div>
              </div>
            </div>

            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 mt-2">
              {profileData.displayName}
            </h2>

            <div className="flex flex-wrap items-center justify-center gap-2 mt-1.5 text-xs">
              <span className={`font-display font-bold ${seatAccentText}`}>
                {profileData.rank.title}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-medium text-slate-600 dark:text-slate-300">
                {profileData.studyState === 'studying'
                  ? `Studying${profileData.studySubject ? ` ${profileData.studySubject}` : ''}`
                  : profileData.studyState === 'break'
                  ? 'On Break'
                  : 'Standby'}
              </span>
            </div>

            <div className="kon-clay-tile mt-3 px-3.5 py-1.5 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 max-w-full">
              <Mail className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="font-mono truncate">{profileData.emailDisplay}</span>
            </div>
          </div>

          {/* Primary Required Clay Tiles: Total Points, Total Backlogs, Attendance & Streak, Tasks */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="kon-clay-tile animate-clay-tile p-4" style={{ animationDelay: '40ms' }}>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>Total Points</span>
                <Trophy className="w-4 h-4 text-amber-500" />
              </div>
              <div className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50 mt-1.5 tabular-nums">
                {profileData.lifetimePoints.toLocaleString('en-IN')}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                +{profileData.todayPointsEarned} pts today
              </div>
            </div>

            <div className="kon-clay-tile animate-clay-tile p-4" style={{ animationDelay: '85ms' }}>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>Total Backlogs</span>
                <Layers className="w-4 h-4 text-rose-500" />
              </div>
              <div className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50 mt-1.5 tabular-nums">
                {profileData.pendingBacklogCount}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {profileData.clearedBacklogItems} cleared items
              </div>
            </div>

            <div className="kon-clay-tile animate-clay-tile p-4" style={{ animationDelay: '130ms' }}>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>Streak</span>
                <Flame className="w-4 h-4 text-orange-500" />
              </div>
              <div className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50 mt-1.5 tabular-nums">
                {profileData.streakDays}d
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {profileData.attendancePct}% attendance ({profileData.presentDays}P/{profileData.absentDays}A)
              </div>
            </div>

            <div className="kon-clay-tile animate-clay-tile p-4" style={{ animationDelay: '175ms' }}>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>Tasks Cleared</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50 mt-1.5 tabular-nums">
                {profileData.totalTasksCompleted}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                Today: {profileData.todayCompleted}/{profileData.todayTotal}
              </div>
            </div>
          </div>

          {/* Extra Useful Cross-App Insights */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="kon-clay-tile animate-clay-tile p-4 space-y-2" style={{ animationDelay: '215ms' }}>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                <span>Test Arena Combat</span>
                <Award className="w-4 h-4 text-indigo-500" />
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums">
                  {profileData.avgTestPct !== null ? `${profileData.avgTestPct}%` : '—'}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {profileData.testsSubmitted} {profileData.testsSubmitted === 1 ? 'test' : 'tests'}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between tabular-nums">
                <span>Accuracy: {profileData.avgAccuracy !== null ? `${profileData.avgAccuracy}%` : '—'}</span>
                <span>Best: {profileData.bestTestPct !== null ? `${profileData.bestTestPct}%` : '—'}</span>
              </div>
            </div>

            <div className="kon-clay-tile animate-clay-tile p-4 space-y-2" style={{ animationDelay: '255ms' }}>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                <span>Syllabus Mastery</span>
                <BookOpen className="w-4 h-4 text-sky-500" />
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums">
                  {profileData.syllabusPct}%
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {profileData.chaptersMastered}/{profileData.chaptersTotal} mastered
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-200/80 dark:bg-slate-800/80 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-600 transition-transform duration-500 origin-left"
                  style={{ width: `${profileData.syllabusPct}%` }}
                />
              </div>
            </div>

            <div className="kon-clay-tile animate-clay-tile p-4 space-y-2" style={{ animationDelay: '295ms' }}>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                <span>Villain Pressure</span>
                <ShieldAlert className="w-4 h-4 text-violet-500" />
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums">
                  {profileData.villainPower}
                </span>
                <span className="text-[11px] font-semibold text-violet-600 dark:text-violet-300 tabular-nums">
                  Lv.{profileData.villainTier.level} · {profileData.villainTier.name}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between tabular-nums">
                <span>{profileData.totalPenaltyPoints} penalty pts</span>
                <span>{profileData.pendingPenaltyPoints} queued</span>
              </div>
            </div>
          </div>

          {/* Unique Subject Strength & Focus Radar */}
          <div className="kon-clay-tile animate-clay-tile p-4 sm:p-5 space-y-3.5" style={{ animationDelay: '335ms' }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-display font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <Compass className="w-4 h-4 text-indigo-500" />
                <span>Subject Resonance & Focus Radar</span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                  <Target className="w-3.5 h-3.5" />
                  Strongest: {profileData.strongestSubject}
                </span>
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                  <CalendarCheck2 className="w-3.5 h-3.5" />
                  Priority: {profileData.focusSubject}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {profileData.subjectBreakdown.map((item) => {
                const barGradient =
                  item.subject === 'Physics'
                    ? 'from-sky-500 to-blue-600'
                    : item.subject === 'Chemistry'
                    ? 'from-emerald-500 to-teal-600'
                    : 'from-violet-500 to-purple-600';
                return (
                  <div
                    key={item.subject}
                    className="rounded-2xl bg-white/60 dark:bg-slate-900/50 border border-white/80 dark:border-white/10 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        {item.subject}
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-50 tabular-nums">
                        {item.syllabusPct}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r ${barGradient}`}
                        style={{ width: `${item.syllabusPct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{item.completedTasks} tasks done</span>
                      <span>{item.pendingBacklogs} backlogs</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
