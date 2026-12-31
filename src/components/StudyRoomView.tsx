import { useEffect, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import { STUDY_ROOM_IMAGE } from '../lib/constants';
import { formatTimeRemaining, getSlotLabel } from '../lib/utils';

export function StudyRoomView() {
  const { institute, members, studyRoom, user } = useInstitute();
  const [displaySeconds, setDisplaySeconds] = useState(50 * 60);
  const [subjectInput, setSubjectInput] = useState('Physics');

  const instituteId = institute?.id || '';
  const uid = user?.uid || '';
  const s1Uid = institute?.student1Uid || '';
  const s2Uid = institute?.student2Uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  const mode = studyRoom?.mode || 'focus';
  const focusMinutes = studyRoom?.focusMinutes || 50;
  const breakMinutes = studyRoom?.breakMinutes || 10;
  const isRunning = Boolean(studyRoom?.isRunning);
  const [focusMinsDraft, setFocusMinsDraft] = useState(String(focusMinutes));

  useEffect(() => {
    setFocusMinsDraft(String(focusMinutes));
  }, [focusMinutes]);

  useEffect(() => {
    const compute = () => {
      if (!studyRoom) return 50 * 60;
      if (studyRoom.isRunning && studyRoom.endsAtMs > 0) {
        return Math.max(0, Math.round((studyRoom.endsAtMs - Date.now()) / 1000));
      }
      return studyRoom.remainingSeconds;
    };
    setDisplaySeconds(compute());
    if (!isRunning) return;
    const id = window.setInterval(() => setDisplaySeconds(compute()), 1000);
    return () => window.clearInterval(id);
  }, [studyRoom, isRunning]);

  const updateRoom = async (patch: Partial<NonNullable<typeof studyRoom>>) => {
    if (!instituteId) return;
    const now = new Date().toISOString();
    const base = studyRoom || {
      mode: 'focus' as const,
      focusMinutes: 50,
      breakMinutes: 10,
      isRunning: false,
      endsAtMs: 0,
      remainingSeconds: 50 * 60,
      statuses: {},
      updatedAt: now,
    };
    try {
      await setDoc(doc(db, `institutes/${instituteId}/studyRoom`, 'state'), {
        ...base,
        ...patch,
        updatedBy: uid,
        updatedAt: now,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/studyRoom/state`);
    }
  };

  const handleStartPause = () => {
    const nextStatuses = { ...(studyRoom?.statuses || {}) };
    if (isRunning) {
      const rem = Math.max(0, Math.round(((studyRoom?.endsAtMs || 0) - Date.now()) / 1000));
      nextStatuses[uid] = { state: 'idle', subject: subjectInput, updatedAt: Date.now() };
      updateRoom({ isRunning: false, endsAtMs: 0, remainingSeconds: rem, statuses: nextStatuses });
    } else {
      const rem = displaySeconds > 0 ? displaySeconds : (mode === 'focus' ? focusMinutes : breakMinutes) * 60;
      nextStatuses[uid] = {
        state: mode === 'focus' ? 'studying' : 'break',
        subject: subjectInput,
        updatedAt: Date.now(),
      };
      updateRoom({ isRunning: true, endsAtMs: Date.now() + rem * 1000, remainingSeconds: rem, statuses: nextStatuses });
    }
  };

  const handleReset = () => {
    updateRoom({
      isRunning: false,
      endsAtMs: 0,
      remainingSeconds: (mode === 'focus' ? focusMinutes : breakMinutes) * 60,
    });
  };

  const handleSwitchMode = (nextMode: 'focus' | 'break') => {
    updateRoom({
      mode: nextMode,
      isRunning: false,
      endsAtMs: 0,
      remainingSeconds: (nextMode === 'focus' ? focusMinutes : breakMinutes) * 60,
    });
  };

  const handleSetMyStatus = (state: 'studying' | 'break' | 'idle') => {
    const nextStatuses = {
      ...(studyRoom?.statuses || {}),
      [uid]: { state, subject: subjectInput.slice(0, 60), updatedAt: Date.now() },
    };
    updateRoom({ statuses: nextStatuses });
  };

  const s1Status = studyRoom?.statuses?.[s1Uid];
  const s2Status = studyRoom?.statuses?.[s2Uid];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50">
          Shared Study Room
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Synchronised Pomodoro timer and live study presence across both students&apos; devices.
        </p>
      </div>

      {/* Timer Hero Card */}
      <section className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 text-white min-h-[340px] flex flex-col justify-between p-6 sm:p-10">
        <img
          src={STUDY_ROOM_IMAGE}
          alt="Focused study room desk"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-45"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-slate-950/70" />

        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-white/10 backdrop-blur rounded-lg">
            <button
              onClick={() => handleSwitchMode('focus')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${mode === 'focus' ? 'bg-white text-slate-900' : 'text-slate-200'}`}
            >
              Focus ({focusMinutes}m)
            </button>
            <button
              onClick={() => handleSwitchMode('break')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${mode === 'break' ? 'bg-white text-slate-900' : 'text-slate-200'}`}
            >
              Break ({breakMinutes}m)
            </button>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label className="text-slate-300">Focus mins</label>
            <input
              type="number"
              min={5}
              max={180}
              value={focusMinsDraft}
              onChange={(e) => setFocusMinsDraft(e.target.value)}
              onBlur={() => {
                const parsed = Math.floor(Number(focusMinsDraft));
                if (!Number.isFinite(parsed)) {
                  setFocusMinsDraft(String(focusMinutes));
                  return;
                }
                const clamped = Math.max(5, Math.min(180, parsed));
                setFocusMinsDraft(String(clamped));
                if (clamped !== focusMinutes) {
                  updateRoom({
                    focusMinutes: clamped,
                    isRunning: false,
                    endsAtMs: 0,
                    remainingSeconds: (mode === 'focus' ? clamped : breakMinutes) * 60,
                  });
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  (e.currentTarget as HTMLInputElement).blur();
                }
              }}
              className="w-16 px-2 py-1 rounded bg-white/10 border border-white/20 text-white font-mono text-center"
            />
          </div>
        </div>

        <div className="relative text-center py-8">
          <div className="text-xs uppercase tracking-widest text-slate-300 mb-2">
            {mode === 'focus' ? 'Deep Focus Session' : 'Scheduled Break'}
          </div>
          <div className="font-mono text-6xl sm:text-7xl font-semibold tracking-tight tabular-nums">
            {formatTimeRemaining(displaySeconds)}
          </div>
        </div>

        <div className="relative flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={handleStartPause}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
          >
            {isRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {isRunning ? 'Pause Synchronised Timer' : 'Start Synchronised Timer'}
          </button>
          <button
            onClick={handleReset}
            className="inline-flex items-center gap-2 px-4 py-3 rounded-lg bg-white/10 hover:bg-white/20 text-white text-sm font-medium cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Reset
          </button>
        </div>
      </section>

      {/* Live Student Presence */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-blue-700 dark:text-blue-400">{s1Name} · AIR-1</div>
          <div className="font-display text-xl font-semibold mt-1 capitalize">
            {s1Status?.state === 'studying' ? `Studying ${s1Status.subject || ''}` : s1Status?.state === 'break' ? 'Taking a Break' : 'Idle'}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-teal-700 dark:text-teal-400">{s2Name} · AIR-2</div>
          <div className="font-display text-xl font-semibold mt-1 capitalize">
            {s2Status?.state === 'studying' ? `Studying ${s2Status.subject || ''}` : s2Status?.state === 'break' ? 'Taking a Break' : 'Idle'}
          </div>
        </div>
      </section>

      {/* Update My Status */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-slate-600 dark:text-slate-400">My Subject:</label>
          <input
            value={subjectInput}
            onChange={(e) => setSubjectInput(e.target.value)}
            maxLength={60}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
        <div className="flex gap-2">
          <button onClick={() => handleSetMyStatus('studying')} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 text-white cursor-pointer">Studying</button>
          <button onClick={() => handleSetMyStatus('break')} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white cursor-pointer">On Break</button>
          <button onClick={() => handleSetMyStatus('idle')} className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer">Idle</button>
        </div>
      </section>
    </div>
  );
}
