import React, { useEffect, useMemo, useRef, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  CalendarOff,
  Clock,
  Coffee,
  Edit3,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Timer,
  Trash2,
  UserCheck,
  Utensils,
  BookOpen,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_SCHOOL_SCHEDULE } from '../lib/constants';
import { SchoolPeriod, SchoolPeriodType, SchoolSchedule } from '../lib/types';
import { useInstitute } from '../contexts/InstituteContext';
import { formatShortDate, formatTimeRemaining, getDateKey, pad2 } from '../lib/utils';
import { showLocalBrowserNotification } from '../lib/notifications';
import { ProgressRing } from './ui/Primitives';
import { AttendanceView } from './AttendanceView';

export type KotaSchoolTab = 'schedule' | 'pomodoro' | 'attendance' | 'edit';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '00:00').split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

function format12Hour(hhmm: string): string {
  const total = parseMinutes(hhmm);
  const h24 = Math.floor(total / 60) % 24;
  const m = total % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad2(m)} ${suffix}`;
}

function formatDurationMinutes(startTime: string, endTime: string): string {
  const diff = parseMinutes(endTime) - parseMinutes(startTime);
  if (diff <= 0) return '0m';
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

function sortPeriods(periods: SchoolPeriod[]): SchoolPeriod[] {
  return [...periods].sort((a, b) => parseMinutes(a.startTime) - parseMinutes(b.startTime));
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
  return `${pad2(mins)}:${pad2(secs)}`;
}

function getPeriodIcon(type: SchoolPeriodType) {
  if (type === 'lunch') return Utensils;
  if (type === 'break') return Coffee;
  return BookOpen;
}

function getPeriodTypeLabel(type: SchoolPeriodType) {
  if (type === 'lunch') return 'Lunch';
  if (type === 'break') return 'Break';
  return 'Period';
}

function getScheduleSnapshot(liveSchedule: SchoolSchedule, nowDate: Date) {
  const todayKey = getDateKey(nowDate);
  const todayWeekday = nowDate.getDay();
  const isTodayHoliday =
    liveSchedule.holidayWeekdays.includes(todayWeekday) ||
    Boolean(liveSchedule.holidayDates?.includes(todayKey));
  const orderedPeriods = sortPeriods(liveSchedule.periods);
  const currentSecondsOfDay = nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();

  if (isTodayHoliday) {
    return {
      todayKey,
      isTodayHoliday,
      orderedPeriods,
      currentSecondsOfDay,
      sessionState: { kind: 'holiday' as const, active: null, next: null, remainingSec: 0, progressPct: 0 },
    };
  }
  for (let i = 0; i < orderedPeriods.length; i++) {
    const p = orderedPeriods[i];
    const startSec = parseMinutes(p.startTime) * 60;
    const endSec = parseMinutes(p.endTime) * 60;
    if (currentSecondsOfDay >= startSec && currentSecondsOfDay < endSec) {
      const total = Math.max(1, endSec - startSec);
      const elapsed = currentSecondsOfDay - startSec;
      return {
        todayKey,
        isTodayHoliday,
        orderedPeriods,
        currentSecondsOfDay,
        sessionState: {
          kind: 'active' as const,
          active: p,
          next: orderedPeriods[i + 1] || null,
          remainingSec: endSec - currentSecondsOfDay,
          progressPct: Math.min(100, Math.round((elapsed / total) * 100)),
        },
      };
    }
    if (currentSecondsOfDay < startSec) {
      return {
        todayKey,
        isTodayHoliday,
        orderedPeriods,
        currentSecondsOfDay,
        sessionState: {
          kind: 'upcoming' as const,
          active: null,
          next: p,
          remainingSec: startSec - currentSecondsOfDay,
          progressPct: 0,
        },
      };
    }
  }
  return {
    todayKey,
    isTodayHoliday,
    orderedPeriods,
    currentSecondsOfDay,
    sessionState: { kind: 'done' as const, active: null, next: null, remainingSec: 0, progressPct: 100 },
  };
}

function KotaHeaderLiveMeta({ liveSchedule }: { liveSchedule: SchoolSchedule }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const { todayKey, isTodayHoliday, sessionState } = getScheduleSnapshot(liveSchedule, now);

  return (
    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
      {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
      <span aria-hidden="true" className="mx-1.5">·</span>
      {formatShortDate(todayKey)}
      <span aria-hidden="true" className="mx-1.5">·</span>
      {isTodayHoliday
        ? 'Holiday today'
        : sessionState.active
        ? `Now: ${sessionState.active.label}${sessionState.active.subject ? ` (${sessionState.active.subject})` : ''}`
        : sessionState.next
        ? `Next: ${sessionState.next.label} at ${format12Hour(sessionState.next.startTime)}`
        : 'School day finished'}
    </p>
  );
}

function KotaScheduleTab({
  liveSchedule,
  onSwitchTab,
}: {
  liveSchedule: SchoolSchedule;
  onSwitchTab: (tab: KotaSchoolTab) => void;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const { isTodayHoliday, orderedPeriods, currentSecondsOfDay, sessionState } = useMemo(
    () => getScheduleSnapshot(liveSchedule, now),
    [liveSchedule, now]
  );

  return (
    <div className="space-y-5">
      {/* Live Session Focal Card */}
      <section className="kon-card p-5 sm:p-6">
        {sessionState.kind === 'holiday' && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-amber-700 dark:text-amber-400">
                School Status · Holiday
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                No Regular Classes Today
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                Period bell notifications are paused for today. Use the Pomodoro timer or Attendance tab anytime.
              </p>
            </div>
            <button
              onClick={() => onSwitchTab('pomodoro')}
              className="kon-btn-secondary self-start sm:self-auto whitespace-nowrap shrink-0"
            >
              <Timer className="w-3.5 h-3.5" />
              Open Pomodoro
            </button>
          </div>
        )}

        {sessionState.kind === 'active' && sessionState.active && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                  Current Session · {getPeriodTypeLabel(sessionState.active.type)} ·{' '}
                  {format12Hour(sessionState.active.startTime)} – {format12Hour(sessionState.active.endTime)}
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50 mt-1">
                  {sessionState.active.label}
                  {sessionState.active.subject ? ` — ${sessionState.active.subject}` : ''}
                </h2>
                {sessionState.next && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                    Up next: {sessionState.next.label}
                    {sessionState.next.subject ? ` (${sessionState.next.subject})` : ''} at{' '}
                    {format12Hour(sessionState.next.startTime)}
                  </p>
                )}
              </div>
              <div className="text-left sm:text-right shrink-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Time remaining
                </div>
                <div className="font-mono text-3xl font-semibold text-slate-900 dark:text-slate-50 tabular-nums mt-0.5">
                  {formatCountdown(sessionState.remainingSec)}
                </div>
              </div>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  sessionState.active.type === 'lunch'
                    ? 'bg-amber-500'
                    : sessionState.active.type === 'break'
                    ? 'bg-teal-500'
                    : 'bg-indigo-600 dark:bg-indigo-500'
                }`}
                style={{ width: `${sessionState.progressPct}%` }}
              />
            </div>
          </div>
        )}

        {sessionState.kind === 'upcoming' && sessionState.next && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Before School Starts · Next Bell at {format12Hour(sessionState.next.startTime)}
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                {sessionState.next.label}
                {sessionState.next.subject ? ` — ${sessionState.next.subject}` : ''}
              </h2>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Starts in</div>
              <div className="font-mono text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatCountdown(sessionState.remainingSec)}
              </div>
            </div>
          </div>
        )}

        {sessionState.kind === 'done' && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                School Day Complete
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                All Scheduled Periods Finished
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                Wrap up revisions or log today&apos;s attendance in the mini Attendance tab.
              </p>
            </div>
            <button
              onClick={() => onSwitchTab('attendance')}
              className="kon-btn-secondary self-start sm:self-auto whitespace-nowrap shrink-0"
            >
              <UserCheck className="w-3.5 h-3.5" />
              Mark Attendance
            </button>
          </div>
        )}
      </section>

      {/* Daily Timetable */}
      <section className="kon-card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Daily Timetable
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Shared schedule · Bell alerts{' '}
              {liveSchedule.notificationsEnabled ? 'enabled' : 'paused'} · Weekly off:{' '}
              {liveSchedule.holidayWeekdays.length > 0
                ? liveSchedule.holidayWeekdays.map((d) => WEEKDAY_LABELS[d]).join(', ')
                : 'None'}
            </p>
          </div>
          <button
            onClick={() => onSwitchTab('edit')}
            className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline whitespace-nowrap cursor-pointer"
          >
            Edit Timetable
          </button>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {orderedPeriods.map((p) => {
            const startSec = parseMinutes(p.startTime) * 60;
            const endSec = parseMinutes(p.endTime) * 60;
            const isNow =
              !isTodayHoliday && currentSecondsOfDay >= startSec && currentSecondsOfDay < endSec;
            const isDone = !isTodayHoliday && currentSecondsOfDay >= endSec;
            const Icon = getPeriodIcon(p.type);

            return (
              <div
                key={p.id}
                className={`px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
                  isNow
                    ? 'bg-indigo-50/60 dark:bg-indigo-950/25'
                    : isDone
                    ? 'opacity-65'
                    : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/20'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      p.type === 'lunch'
                        ? 'bg-amber-500/12 text-amber-700 dark:text-amber-400'
                        : p.type === 'break'
                        ? 'bg-teal-500/12 text-teal-700 dark:text-teal-400'
                        : 'bg-indigo-600/10 text-indigo-700 dark:text-indigo-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {p.label}
                      {p.subject ? ` — ${p.subject}` : ''}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {format12Hour(p.startTime)} – {format12Hour(p.endTime)}
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      {formatDurationMinutes(p.startTime, p.endTime)}
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      {getPeriodTypeLabel(p.type)}
                    </div>
                  </div>
                </div>

                <div className="text-xs font-semibold sm:text-right pl-12 sm:pl-0 shrink-0">
                  {isTodayHoliday ? (
                    <span className="text-slate-400 dark:text-slate-500">Holiday</span>
                  ) : isNow ? (
                    <span className="text-indigo-700 dark:text-indigo-300">In session</span>
                  ) : isDone ? (
                    <span className="text-emerald-600 dark:text-emerald-400">Completed</span>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400">Upcoming</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function KotaSchoolView({ initialTab = 'schedule' }: { initialTab?: KotaSchoolTab }) {
  const { institute, user, pushNotification, showToast } = useInstitute();
  const [activeTab, setActiveTab] = useState<KotaSchoolTab>(initialTab);

  // Pomodoro mini-tool state (persisted locally for crisp 1s ticking without DB write spam)
  const [pomoMode, setPomoMode] = useState<'focus' | 'short' | 'long'>('focus');
  const [focusMins, setFocusMins] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('kon_air_pomo_focus'));
      return saved >= 1 && saved <= 180 ? saved : 25;
    } catch {
      return 25;
    }
  });
  const [shortMins, setShortMins] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('kon_air_pomo_short'));
      return saved >= 1 && saved <= 60 ? saved : 5;
    } catch {
      return 5;
    }
  });
  const [longMins, setLongMins] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('kon_air_pomo_long'));
      return saved >= 1 && saved <= 60 ? saved : 15;
    } catch {
      return 15;
    }
  });
  const [focusDraft, setFocusDraft] = useState(() => String(focusMins));
  const [shortDraft, setShortDraft] = useState(() => String(shortMins));
  const [longDraft, setLongDraft] = useState(() => String(longMins));
  const [pomoRunning, setPomoRunning] = useState(false);
  const [pomoSecondsLeft, setPomoSecondsLeft] = useState(() => focusMins * 60);
  const [pomoSessions, setPomoSessions] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(`kon_air_pomo_sessions_${getDateKey()}`)) || 0;
    } catch {
      return 0;
    }
  });
  const pomoEndMsRef = useRef<number | null>(null);

  // Schedule editor draft state
  const liveSchedule: SchoolSchedule = useMemo(() => {
    const raw = institute?.schoolSchedule;
    if (!raw || !Array.isArray(raw.periods) || raw.periods.length === 0) {
      return DEFAULT_SCHOOL_SCHEDULE;
    }
    return {
      holidayDates: Array.isArray(raw.holidayDates) ? raw.holidayDates : [],
      holidayWeekdays: Array.isArray(raw.holidayWeekdays) ? raw.holidayWeekdays : [0],
      notificationsEnabled: raw.notificationsEnabled !== false,
      periods: raw.periods,
    };
  }, [institute?.schoolSchedule]);

  const [draftPeriods, setDraftPeriods] = useState<SchoolPeriod[]>(liveSchedule.periods);
  const [draftWeekdays, setDraftWeekdays] = useState<number[]>(liveSchedule.holidayWeekdays);
  const [draftHolidays, setDraftHolidays] = useState<string[]>(liveSchedule.holidayDates || []);
  const [draftBellEnabled, setDraftBellEnabled] = useState<boolean>(liveSchedule.notificationsEnabled);
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Add new period draft
  const [newLabel, setNewLabel] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newType, setNewType] = useState<SchoolPeriodType>('period');
  const [newStart, setNewStart] = useState('17:30');
  const [newEnd, setNewEnd] = useState('19:00');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Sync editor draft when opening Edit tab or when Firestore schedule updates
  useEffect(() => {
    setDraftPeriods(liveSchedule.periods);
    setDraftWeekdays(liveSchedule.holidayWeekdays);
    setDraftHolidays(liveSchedule.holidayDates || []);
    setDraftBellEnabled(liveSchedule.notificationsEnabled);
  }, [liveSchedule]);

  // Pomodoro length change helper
  const getModeDurationSeconds = (mode: 'focus' | 'short' | 'long') => {
    const mins = mode === 'focus' ? focusMins : mode === 'short' ? shortMins : longMins;
    return Math.max(1, mins) * 60;
  };

  useEffect(() => {
    if (!pomoRunning) {
      setPomoSecondsLeft(getModeDurationSeconds(pomoMode));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pomoMode, focusMins, shortMins, longMins]);

  // Pomodoro tick effect
  useEffect(() => {
    if (!pomoRunning) return;
    if (!pomoEndMsRef.current) {
      pomoEndMsRef.current = Date.now() + pomoSecondsLeft * 1000;
    }

    const timer = window.setInterval(() => {
      const endMs = pomoEndMsRef.current ?? Date.now();
      const remaining = Math.max(0, Math.round((endMs - Date.now()) / 1000));
      setPomoSecondsLeft(remaining);

      if (remaining <= 0) {
        window.clearInterval(timer);
        pomoEndMsRef.current = null;
        setPomoRunning(false);

        const title =
          pomoMode === 'focus'
            ? 'Pomodoro Focus Complete'
            : pomoMode === 'short'
            ? 'Short Break Over'
            : 'Long Break Over';
        const body =
          pomoMode === 'focus'
            ? 'Great focus session! Take a quick break before the next round.'
            : 'Break finished. Time to resume your Kota School study block.';

        if (pomoMode === 'focus') {
          setPomoSessions((prev) => {
            const next = prev + 1;
            try {
              localStorage.setItem(`kon_air_pomo_sessions_${getDateKey()}`, String(next));
            } catch {
              // ignore
            }
            return next;
          });
        }

        showToast(title);
        if (user?.uid) {
          void pushNotification(user.uid, title, body, 'system');
        }
        void showLocalBrowserNotification(title, body, {
          category: 'system',
          tag: `kon-air-pomo-${Date.now()}`,
        });
      }
    }, 500);

    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pomoRunning, pomoMode, user?.uid, pushNotification, showToast]);

  const handleTogglePomo = () => {
    if (pomoRunning) {
      pomoEndMsRef.current = null;
      setPomoRunning(false);
    } else {
      const baseSeconds = pomoSecondsLeft > 0 ? pomoSecondsLeft : getModeDurationSeconds(pomoMode);
      setPomoSecondsLeft(baseSeconds);
      pomoEndMsRef.current = Date.now() + baseSeconds * 1000;
      setPomoRunning(true);
    }
  };

  const handleResetPomo = () => {
    pomoEndMsRef.current = null;
    setPomoRunning(false);
    setPomoSecondsLeft(getModeDurationSeconds(pomoMode));
  };

  const handleSavePomoDuration = (mode: 'focus' | 'short' | 'long', val: number) => {
    const clean = Math.max(1, Math.min(mode === 'focus' ? 180 : 60, Number.isNaN(val) ? 1 : Math.round(val)));
    if (mode === 'focus') {
      setFocusMins(clean);
      setFocusDraft(String(clean));
      try {
        localStorage.setItem('kon_air_pomo_focus', String(clean));
      } catch {
        // ignore
      }
    } else if (mode === 'short') {
      setShortMins(clean);
      setShortDraft(String(clean));
      try {
        localStorage.setItem('kon_air_pomo_short', String(clean));
      } catch {
        // ignore
      }
    } else {
      setLongMins(clean);
      setLongDraft(String(clean));
      try {
        localStorage.setItem('kon_air_pomo_long', String(clean));
      } catch {
        // ignore
      }
    }
  };

  const handlePomoDraftChange = (mode: 'focus' | 'short' | 'long', raw: string) => {
    if (mode === 'focus') setFocusDraft(raw);
    else if (mode === 'short') setShortDraft(raw);
    else setLongDraft(raw);
    const num = Number(raw);
    const max = mode === 'focus' ? 180 : 60;
    if (raw.trim() !== '' && Number.isFinite(num) && num >= 1 && num <= max) {
      const clean = Math.round(num);
      if (mode === 'focus') setFocusMins(clean);
      else if (mode === 'short') setShortMins(clean);
      else setLongMins(clean);
    }
  };

  const todayKey = getDateKey();
  const isTodayHoliday =
    liveSchedule.holidayWeekdays.includes(new Date().getDay()) ||
    Boolean(liveSchedule.holidayDates?.includes(todayKey));

  const saveScheduleToFirestore = async (next: SchoolSchedule, successMessage: string) => {
    if (!institute?.id) return;
    const sanitizedPeriods = sortPeriods(
      next.periods
        .filter((p) => p.label.trim() && p.startTime && p.endTime && parseMinutes(p.endTime) > parseMinutes(p.startTime))
        .slice(0, 24)
        .map((p) => ({
          id: p.id,
          label: p.label.trim().slice(0, 60),
          subject: (p.subject || '').trim().slice(0, 60),
          type: p.type,
          startTime: p.startTime,
          endTime: p.endTime,
        }))
    );

    if (sanitizedPeriods.length === 0) {
      showToast('Add at least one valid period where end time is after start time.');
      return;
    }

    setSavingSchedule(true);
    try {
      await updateDoc(doc(db, 'institutes', institute.id), {
        schoolSchedule: {
          holidayDates: Array.from(new Set(next.holidayDates || [])).slice(-30),
          holidayWeekdays: Array.from(new Set(next.holidayWeekdays)).filter((d) => d >= 0 && d <= 6),
          notificationsEnabled: Boolean(next.notificationsEnabled),
          periods: sanitizedPeriods,
        },
        updatedAt: new Date().toISOString(),
      });
      showToast(successMessage);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${institute.id}`);
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleToggleTodayHoliday = async () => {
    const currentKey = getDateKey();
    const currentDates = liveSchedule.holidayDates || [];
    const removing = currentDates.includes(currentKey);
    const nextDates = removing ? currentDates.filter((d) => d !== currentKey) : [...currentDates, currentKey];
    await saveScheduleToFirestore(
      { ...liveSchedule, holidayDates: nextDates },
      removing ? 'Today resumed as a regular school day.' : 'Today marked as a Kota School Holiday.'
    );
  };

  const handleSendTestBell = async () => {
    if (!user?.uid) return;
    const { sessionState } = getScheduleSnapshot(liveSchedule, new Date());
    const title = sessionState.active
      ? `School Bell: ${sessionState.active.label}${sessionState.active.subject ? ` (${sessionState.active.subject})` : ''}`
      : 'Kota School Bell Check';
    const body = sessionState.active
      ? `Live session ${format12Hour(sessionState.active.startTime)} – ${format12Hour(sessionState.active.endTime)}.`
      : 'School bell alerts are active and ready for periods, breaks, and lunch.';
    const ok = await pushNotification(user.uid, title, body, 'system');
    showToast(ok ? 'Test bell sent to notifications inbox & tray.' : 'Could not send bell (check connection).');
  };

  const handleAddDraftPeriod = () => {
    if (!newLabel.trim()) {
      showToast('Enter a period or break name.');
      return;
    }
    if (parseMinutes(newEnd) <= parseMinutes(newStart)) {
      showToast('End time must be after start time.');
      return;
    }
    const nextItem: SchoolPeriod = {
      id: `sp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: newLabel.trim().slice(0, 60),
      subject: newType === 'period' ? newSubject.trim().slice(0, 60) : '',
      type: newType,
      startTime: newStart,
      endTime: newEnd,
    };
    setDraftPeriods((prev) => sortPeriods([...prev, nextItem]));
    setNewLabel('');
    setNewSubject('');
  };

  const handleUpdateDraftPeriod = (id: string, patch: Partial<SchoolPeriod>) => {
    setDraftPeriods((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const handleMoveDraftPeriod = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= draftPeriods.length) return;
    const copy = [...draftPeriods];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    setDraftPeriods(copy);
  };

  const handleDeleteDraftPeriod = (id: string) => {
    setDraftPeriods((prev) => prev.filter((p) => p.id !== id));
  };

  const handleToggleWeekday = (day: number) => {
    setDraftWeekdays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  };

  const handleSaveEditor = async () => {
    await saveScheduleToFirestore(
      {
        holidayDates: draftHolidays,
        holidayWeekdays: draftWeekdays,
        notificationsEnabled: draftBellEnabled,
        periods: draftPeriods,
      },
      'Kota School schedule saved and synced for both students.'
    );
  };

  const handleRestoreDefaults = async () => {
    setDraftPeriods(DEFAULT_SCHOOL_SCHEDULE.periods);
    setDraftWeekdays(DEFAULT_SCHOOL_SCHEDULE.holidayWeekdays);
    setDraftHolidays([]);
    setDraftBellEnabled(true);
    await saveScheduleToFirestore(
      DEFAULT_SCHOOL_SCHEDULE,
      'Restored default Kota School timetable.'
    );
  };

  const pomoTotalSeconds = getModeDurationSeconds(pomoMode);
  const pomoProgress = Math.round(((pomoTotalSeconds - pomoSecondsLeft) / Math.max(1, pomoTotalSeconds)) * 100);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            KOTA SCHOOL
          </h1>
          <KotaHeaderLiveMeta liveSchedule={liveSchedule} />
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            onClick={handleToggleTodayHoliday}
            disabled={savingSchedule}
            className="kon-btn-secondary whitespace-nowrap shrink-0"
          >
            <CalendarOff className="w-3.5 h-3.5" />
            {isTodayHoliday ? 'Resume School Day' : 'Mark Holiday Today'}
          </button>
          <button
            onClick={handleSendTestBell}
            className="kon-btn-primary whitespace-nowrap shrink-0"
          >
            <Bell className="w-3.5 h-3.5" />
            Test Bell
          </button>
        </div>
      </div>

      {/* Mini Options Bar inside Kota School */}
      <div className="kon-seg w-full sm:w-auto overflow-x-auto">
        {(
          [
            { id: 'schedule', label: 'Schedule', icon: Clock },
            { id: 'pomodoro', label: 'Pomodoro', icon: Timer },
            { id: 'attendance', label: 'Attendance', icon: UserCheck },
            { id: 'edit', label: 'Edit', icon: Edit3 },
          ] as { id: KotaSchoolTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer flex-1 sm:flex-initial ${
                active
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Schedule */}
      {activeTab === 'schedule' && (
        <KotaScheduleTab liveSchedule={liveSchedule} onSwitchTab={setActiveTab} />
      )}

      {/* Tab 2: Mini Pomodoro Timer */}
      {activeTab === 'pomodoro' && (
        <section className="kon-card p-6 sm:p-8 flex flex-col items-center text-center space-y-6">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              Mini Pomodoro Timer
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Completed focus sessions today: <strong className="text-slate-900 dark:text-slate-100">{pomoSessions}</strong>
            </p>
          </div>

          <div className="kon-seg">
            {(
              [
                { id: 'focus', label: 'Focus' },
                { id: 'short', label: 'Short Break' },
                { id: 'long', label: 'Long Break' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                onClick={() => {
                  pomoEndMsRef.current = null;
                  setPomoRunning(false);
                  setPomoMode(m.id);
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                  pomoMode === m.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="py-2">
            <ProgressRing
              value={pomoProgress}
              max={100}
              size={188}
              strokeWidth={10}
              colorClass={
                pomoMode === 'focus'
                  ? 'text-indigo-600 dark:text-indigo-400'
                  : 'text-teal-600 dark:text-teal-400'
              }
              label={formatTimeRemaining(pomoSecondsLeft)}
            />
          </div>

          <div className="flex items-center gap-3">
            <button onClick={handleTogglePomo} className="kon-btn-primary !px-6 !py-2.5">
              {pomoRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {pomoRunning ? 'Pause' : 'Start'}
            </button>
            <button onClick={handleResetPomo} className="kon-btn-secondary !px-4 !py-2.5">
              <RotateCcw className="w-4 h-4" />
              Reset
            </button>
          </div>

          <div className="w-full max-w-md pt-5 border-t border-slate-200/70 dark:border-slate-800/80 grid grid-cols-3 gap-3 text-left">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Focus (min)
              </label>
              <input
                type="number"
                min={1}
                max={180}
                value={focusDraft}
                disabled={pomoRunning}
                onChange={(e) => handlePomoDraftChange('focus', e.target.value)}
                onBlur={() => handleSavePomoDuration('focus', focusDraft.trim() === '' ? focusMins : Number(focusDraft))}
                className="kon-input font-mono !py-1.5 !text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Short (min)
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={shortDraft}
                disabled={pomoRunning}
                onChange={(e) => handlePomoDraftChange('short', e.target.value)}
                onBlur={() => handleSavePomoDuration('short', shortDraft.trim() === '' ? shortMins : Number(shortDraft))}
                className="kon-input font-mono !py-1.5 !text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Long (min)
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={longDraft}
                disabled={pomoRunning}
                onChange={(e) => handlePomoDraftChange('long', e.target.value)}
                onBlur={() => handleSavePomoDuration('long', longDraft.trim() === '' ? longMins : Number(longDraft))}
                className="kon-input font-mono !py-1.5 !text-xs tabular-nums"
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Sends an in-app alert and browser/device tray notification when a session completes.
          </p>
        </section>
      )}

      {/* Tab 3: Embedded Attendance */}
      {activeTab === 'attendance' && <AttendanceView embedded />}

      {/* Tab 4: Mini Schedule Editor */}
      {activeTab === 'edit' && (
        <div className="space-y-5">
          {/* Bell & Holiday Controls */}
          <section className="kon-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Bell Alerts &amp; Holidays
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Changes sync across both student accounts when saved.
                </p>
              </div>
              <button
                onClick={() => setDraftBellEnabled((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  draftBellEnabled
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {draftBellEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                {draftBellEnabled ? 'Period Bells On' : 'Period Bells Off'}
              </button>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                Weekly Holiday Days
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_LABELS.map((label, idx) => {
                  const selected = draftWeekdays.includes(idx);
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => handleToggleWeekday(idx)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-amber-500/15 border-amber-400/60 text-amber-800 dark:text-amber-300'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Existing Periods Editor */}
          <section className="kon-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Edit Periods, Breaks &amp; Lunch
              </h2>
              <button
                type="button"
                onClick={handleRestoreDefaults}
                disabled={savingSchedule}
                className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-300 cursor-pointer"
              >
                Restore Default Schedule
              </button>
            </div>

            <div className="space-y-3">
              {draftPeriods.map((p, idx) => (
                <div
                  key={p.id}
                  className="p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                >
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Label</label>
                    <input
                      value={p.label}
                      maxLength={60}
                      onChange={(e) => handleUpdateDraftPeriod(p.id, { label: e.target.value })}
                      className="kon-input !py-1.5 !text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Type</label>
                    <select
                      value={p.type}
                      onChange={(e) =>
                        handleUpdateDraftPeriod(p.id, { type: e.target.value as SchoolPeriodType })
                      }
                      className="kon-input !py-1.5 !text-xs"
                    >
                      <option value="period">Period</option>
                      <option value="break">Break</option>
                      <option value="lunch">Lunch</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Subject (optional)
                    </label>
                    <input
                      value={p.subject || ''}
                      maxLength={60}
                      disabled={p.type !== 'period'}
                      placeholder={p.type === 'period' ? 'e.g. Physics' : '—'}
                      onChange={(e) => handleUpdateDraftPeriod(p.id, { subject: e.target.value })}
                      className="kon-input !py-1.5 !text-xs disabled:opacity-50"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:col-span-3">
                    <div>
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Start</label>
                      <input
                        type="time"
                        value={p.startTime}
                        onChange={(e) => handleUpdateDraftPeriod(p.id, { startTime: e.target.value })}
                        className="kon-input font-mono !py-1.5 !text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">End</label>
                      <input
                        type="time"
                        value={p.endTime}
                        onChange={(e) => handleUpdateDraftPeriod(p.id, { endTime: e.target.value })}
                        className="kon-input font-mono !py-1.5 !text-xs"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-1 flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => handleMoveDraftPeriod(idx, -1)}
                      disabled={idx === 0}
                      aria-label="Move up"
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveDraftPeriod(idx, 1)}
                      disabled={idx === draftPeriods.length - 1}
                      aria-label="Move down"
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteDraftPeriod(p.id)}
                      aria-label="Delete period"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Add New Period */}
            <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800/80 space-y-3">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Add New Period / Break / Lunch
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-3">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Label</label>
                  <input
                    value={newLabel}
                    maxLength={60}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="e.g. 5th Period"
                    className="kon-input !py-1.5 !text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Type</label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as SchoolPeriodType)}
                    className="kon-input !py-1.5 !text-xs"
                  >
                    <option value="period">Period</option>
                    <option value="break">Break</option>
                    <option value="lunch">Lunch</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Subject</label>
                  <input
                    value={newSubject}
                    maxLength={60}
                    disabled={newType !== 'period'}
                    onChange={(e) => setNewSubject(e.target.value)}
                    placeholder={newType === 'period' ? 'e.g. Revision' : '—'}
                    className="kon-input !py-1.5 !text-xs disabled:opacity-50"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 sm:col-span-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Start</label>
                    <input
                      type="time"
                      value={newStart}
                      onChange={(e) => setNewStart(e.target.value)}
                      className="kon-input font-mono !py-1.5 !text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">End</label>
                    <input
                      type="time"
                      value={newEnd}
                      onChange={(e) => setNewEnd(e.target.value)}
                      className="kon-input font-mono !py-1.5 !text-xs"
                    />
                  </div>
                </div>
                <div className="sm:col-span-1">
                  <button
                    type="button"
                    onClick={handleAddDraftPeriod}
                    className="kon-btn-secondary w-full !py-1.5 !px-2.5"
                    aria-label="Add period"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={handleSaveEditor}
                disabled={savingSchedule}
                className="kon-btn-primary"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSchedule ? 'Saving...' : 'Save Schedule'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
