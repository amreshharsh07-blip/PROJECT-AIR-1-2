import React, { useMemo, useState } from 'react';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { CalendarDays, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import { AttendanceDoc } from '../lib/types';
import { formatShortDate, getDateKey, getSlotLabel, getStudentNameByUid } from '../lib/utils';
import { ProgressRing } from './ui/Primitives';
import { Modal } from './ui/Modal';
import { MiniCalendarModal } from './ui/MiniCalendarModal';

export function AttendanceView({ embedded = false }: { embedded?: boolean }) {
  const { institute, members, partner, attendance, user, applyPenalty, pushNotification, showToast } =
    useInstitute();
  const [selectedDate, setSelectedDate] = useState(getDateKey());
  const [correctionReason, setCorrectionReason] = useState('');
  const [requestTarget, setRequestTarget] = useState<AttendanceDoc | null>(null);
  const [showMiniCal, setShowMiniCal] = useState(false);
  const [calStudentUid, setCalStudentUid] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const instituteId = institute?.id || '';
  const uid = user?.uid || '';
  const todayKey = getDateKey();
  const s1Uid = institute?.student1Uid || '';
  const s2Uid = institute?.student2Uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  const myTodayRecord = attendance.find((a) => a.uid === uid && a.dateKey === todayKey) || null;
  const pendingCorrections = useMemo(
    () => attendance.filter((a) => a.correctionRequest?.status === 'pending' && a.uid !== uid),
    [attendance, uid]
  );

  const calcPercent = (targetUid: string) => {
    const recs = attendance.filter((a) => a.uid === targetUid);
    if (recs.length === 0) return { pct: 0, present: 0, absent: 0 };
    const present = recs.filter((a) => a.status === 'present').length;
    const absent = recs.filter((a) => a.status === 'absent').length;
    return { pct: Math.round((present / recs.length) * 100), present, absent };
  };

  const s1Stats = calcPercent(s1Uid);
  const s2Stats = calcPercent(s2Uid);

  const handleMarkAttendance = async (status: 'present' | 'absent') => {
    if (!instituteId || !uid || busy) return;
    if (myTodayRecord && myTodayRecord.status === status) return;
    setBusy(true);
    const id = `${todayKey}_${uid}`;
    const now = new Date().toISOString();

    try {
      if (myTodayRecord) {
        if (myTodayRecord.status === status) return;
        await updateDoc(doc(db, `institutes/${instituteId}/attendance`, id), {
          status,
          penaltyApplied: status === 'absent' ? true : myTodayRecord.penaltyApplied,
          history: [
            ...(myTodayRecord.history || []).slice(-10),
            {
              at: now,
              byUid: uid,
              fromStatus: myTodayRecord.status,
              toStatus: status,
              note: 'Updated before midnight deadline.',
            },
          ],
          updatedAt: now,
        });
      } else {
        await setDoc(doc(db, `institutes/${instituteId}/attendance`, id), {
          uid,
          dateKey: todayKey,
          status,
          autoMarked: false,
          penaltyApplied: status === 'absent',
          correctionRequest: null,
          history: [
            {
              at: now,
              byUid: uid,
              fromStatus: 'unmarked',
              toStatus: status,
              note: 'Manually marked before midnight.',
            },
          ],
          createdAt: now,
          updatedAt: now,
        });
      }

      if (status === 'absent') {
        const applied = await applyPenalty({
          uid,
          dateKey: todayKey,
          reason: 'absence',
          points: 100,
          sourceId: id,
          note: `Marked absent on ${todayKey}`,
        });
        showToast(
          applied
            ? 'Marked absent (+100 villain points applied once).'
            : 'Marked absent (duplicate penalty prevented).'
        );
      } else {
        showToast('Today marked Present.');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/attendance/${id}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instituteId || !requestTarget || !correctionReason.trim() || busy) return;
    setBusy(true);
    const now = new Date().toISOString();
    const desired = requestTarget.status === 'absent' ? 'present' : 'absent';

    try {
      await updateDoc(doc(db, `institutes/${instituteId}/attendance`, requestTarget.id), {
        correctionRequest: {
          reason: correctionReason.trim().slice(0, 300),
          requestedStatus: desired,
          requestedBy: uid,
          status: 'pending',
          createdAt: now,
        },
        history: [
          ...(requestTarget.history || []).slice(-10),
          {
            at: now,
            byUid: uid,
            fromStatus: requestTarget.status,
            toStatus: desired,
            note: `Correction requested: ${correctionReason.trim()}`,
          },
        ],
        updatedAt: now,
      });
      if (partner?.uid) {
        await pushNotification(
          partner.uid,
          'Approval Needed: Attendance Correction',
          `${getStudentNameByUid(uid, institute, members)} requested a correction for ${formatShortDate(requestTarget.dateKey)}.`,
          'attendance'
        );
      }
      setCorrectionReason('');
      setRequestTarget(null);
      showToast('Correction request submitted for partner approval.');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `institutes/${instituteId}/attendance/${requestTarget.id}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResolveCorrection = async (rec: AttendanceDoc, approve: boolean) => {
    if (!instituteId || !rec.correctionRequest || resolvingId === rec.id) return;
    setResolvingId(rec.id);
    const now = new Date().toISOString();
    const nextStatus = approve ? rec.correctionRequest.requestedStatus : rec.status;
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/attendance`, rec.id), {
        status: nextStatus,
        correctionRequest: {
          ...rec.correctionRequest,
          status: approve ? 'approved' : 'rejected',
          resolvedBy: uid,
          resolvedAt: now,
        },
        history: [
          ...(rec.history || []).slice(-10),
          {
            at: now,
            byUid: uid,
            fromStatus: rec.status,
            toStatus: nextStatus,
            note: approve ? 'Partner approved late correction.' : 'Partner rejected late correction.',
          },
        ],
        updatedAt: now,
      });
      if (rec.uid && rec.uid !== uid) {
        const resolverName = getStudentNameByUid(uid, institute, members);
        void pushNotification(
          rec.uid,
          approve ? 'Attendance Correction Approved' : 'Attendance Correction Declined',
          `${resolverName} ${approve ? 'approved' : 'declined'} your request for ${formatShortDate(rec.dateKey)}.`,
          'attendance'
        );
      }
      showToast(approve ? 'Attendance correction approved.' : 'Attendance correction rejected.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/attendance/${rec.id}`);
    } finally {
      setResolvingId(null);
    }
  };

  const allDates = useMemo(() => {
    const set = new Set<string>([todayKey, selectedDate]);
    attendance.forEach((a) => set.add(a.dateKey));
    return Array.from(set).sort((a, b) => b.localeCompare(a)).slice(0, 30);
  }, [attendance, todayKey, selectedDate]);

  const activeCalUid = calStudentUid || uid || s1Uid;
  const attendanceCalMarkers = useMemo(() => {
    const map: Record<string, { dotClass: string; cellClass?: string; title?: string }> = {};
    attendance
      .filter((a) => a.uid === activeCalUid)
      .forEach((a) => {
        if (a.status === 'present') {
          map[a.dateKey] = {
            dotClass: 'bg-emerald-500',
            cellClass: 'border-emerald-300/70 dark:border-emerald-800/70 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200',
            title: 'Present',
          };
        } else {
          map[a.dateKey] = {
            dotClass: 'bg-rose-500',
            cellClass: 'border-rose-300/70 dark:border-rose-800/70 bg-rose-500/10 text-rose-800 dark:text-rose-200',
            title: a.autoMarked ? 'Absent (auto)' : 'Absent',
          };
        }
      });
    return map;
  }, [attendance, activeCalUid]);

  return (
    <div className="space-y-5">
      {embedded ? (
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Attendance Tracker
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Midnight deadline. Unmarked dates auto-mark absent with a single 100-point penalty.
          </p>
        </div>
      ) : (
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Attendance Tracker
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Manual marking deadline: midnight. Unmarked dates auto-mark absent with a single 100-point penalty.
          </p>
        </div>
      )}

      {/* Mark Today Card */}
      <section className="kon-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Today · {formatShortDate(todayKey)}
          </div>
          <div className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
            {myTodayRecord
              ? `Marked ${myTodayRecord.status.charAt(0).toUpperCase() + myTodayRecord.status.slice(1)}`
              : 'Not marked yet — deadline 12:00 AM'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            disabled={busy}
            onClick={() => handleMarkAttendance('present')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            Mark Present
          </button>
          <button
            disabled={busy}
            onClick={() => handleMarkAttendance('absent')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer disabled:opacity-50"
          >
            <XCircle className="w-4 h-4" />
            Mark Absent
          </button>
        </div>
      </section>

      {/* Summary Stats with Progress Rings */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="kon-card p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">{s1Name}</div>
            <div className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {s1Stats.pct}%
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {s1Stats.present} present · {s1Stats.absent} absent
            </div>
          </div>
          <ProgressRing
            value={s1Stats.pct}
            max={100}
            size={68}
            strokeWidth={6}
            colorClass="text-indigo-600 dark:text-indigo-400"
            label={`${s1Stats.pct}%`}
          />
        </div>

        <div className="kon-card p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">{s2Name}</div>
            <div className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {s2Stats.pct}%
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {s2Stats.present} present · {s2Stats.absent} absent
            </div>
          </div>
          <ProgressRing
            value={s2Stats.pct}
            max={100}
            size={68}
            strokeWidth={6}
            colorClass="text-teal-600 dark:text-teal-400"
            label={`${s2Stats.pct}%`}
          />
        </div>
      </div>

      {/* Pending Corrections Approval */}
      {pendingCorrections.length > 0 && (
        <section className="kon-card p-5 border-amber-400/50 dark:border-amber-600/40 bg-amber-500/[0.04] space-y-3">
          <h2 className="font-display text-sm font-semibold text-amber-800 dark:text-amber-300">
            Late Correction Requests Awaiting Your Approval
          </h2>
          {pendingCorrections.map((rec) => (
            <div
              key={rec.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-amber-200/40 dark:border-amber-900/40"
            >
              <div className="text-xs">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {getStudentNameByUid(rec.uid, institute, members)} · {formatShortDate(rec.dateKey)} (
                  {rec.status} → {rec.correctionRequest?.requestedStatus})
                </div>
                <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                  Reason: {rec.correctionRequest?.reason}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  disabled={resolvingId === rec.id}
                  onClick={() => handleResolveCorrection(rec, true)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                >
                  Approve
                </button>
                <button
                  disabled={resolvingId === rec.id}
                  onClick={() => handleResolveCorrection(rec, false)}
                  className="kon-btn-secondary !py-1.5 !px-3 disabled:opacity-50"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Attendance Comparison Table */}
      <section className="kon-card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Daily Attendance Log
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {s1Uid && (
              <button
                type="button"
                onClick={() => {
                  setCalStudentUid(s1Uid);
                  setShowMiniCal(true);
                }}
                className="kon-btn-secondary !py-1.5 !px-3"
              >
                <CalendarDays className="w-3.5 h-3.5" />
                {s1Name} Calendar
              </button>
            )}
            {s2Uid && (
              <button
                type="button"
                onClick={() => {
                  setCalStudentUid(s2Uid);
                  setShowMiniCal(true);
                }}
                className="kon-btn-secondary !py-1.5 !px-3"
              >
                <CalendarDays className="w-3.5 h-3.5" />
                {s2Name} Calendar
              </button>
            )}
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              className="kon-input !w-auto font-mono !text-xs !py-1.5"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[540px]">
            <thead>
              <tr className="border-b border-slate-200/70 dark:border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                <th className="text-left py-3 px-5 font-semibold">Date</th>
                <th className="text-left py-3 px-5 font-semibold text-indigo-700 dark:text-indigo-400">{s1Name}</th>
                <th className="text-left py-3 px-5 font-semibold text-teal-700 dark:text-teal-400">{s2Name}</th>
                <th className="text-right py-3 px-5 font-semibold">Late Correction</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {allDates.map((dateKey) => {
                const r1 = attendance.find((a) => a.uid === s1Uid && a.dateKey === dateKey);
                const r2 = attendance.find((a) => a.uid === s2Uid && a.dateKey === dateKey);
                const mine = uid === s1Uid ? r1 : r2;

                const statusCls = (status?: string) =>
                  status === 'present'
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : status === 'absent'
                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                    : 'text-slate-400 dark:text-slate-500';

                return (
                  <tr key={dateKey} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/25">
                    <td className="py-3 px-5 font-mono tabular-nums">{formatShortDate(dateKey)}</td>
                    <td className={`py-3 px-5 capitalize ${statusCls(r1?.status)}`}>
                      {r1 ? `${r1.status}${r1.autoMarked ? ' (auto)' : ''}` : 'Unmarked'}
                    </td>
                    <td className={`py-3 px-5 capitalize ${statusCls(r2?.status)}`}>
                      {r2 ? `${r2.status}${r2.autoMarked ? ' (auto)' : ''}` : 'Unmarked'}
                    </td>
                    <td className="py-3 px-5 text-right">
                      {mine &&
                        dateKey < todayKey &&
                        (mine.correctionRequest?.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                            <Clock className="w-3 h-3" /> Pending approval
                          </span>
                        ) : (
                          <button
                            onClick={() => setRequestTarget(mine)}
                            className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium cursor-pointer"
                          >
                            Request Correction
                          </button>
                        ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Request Correction Modal */}
      <Modal
        open={Boolean(requestTarget)}
        onClose={() => setRequestTarget(null)}
        title={requestTarget ? `Late Correction · ${formatShortDate(requestTarget.dateKey)}` : 'Late Correction'}
        subtitle={
          requestTarget
            ? `Provide a clear reason to change ${requestTarget.status} → ${
                requestTarget.status === 'absent' ? 'present' : 'absent'
              }. Your partner must approve this change.`
            : ''
        }
        size="sm"
      >
        <form onSubmit={handleRequestCorrection} className="space-y-4">
          <textarea
            required
            rows={3}
            maxLength={300}
            value={correctionReason}
            onChange={(e) => setCorrectionReason(e.target.value)}
            placeholder="Explain why attendance was missed or marked incorrectly..."
            className="kon-input"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRequestTarget(null)} className="kon-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="kon-btn-primary disabled:opacity-50">
              {busy ? 'Submitting...' : 'Submit Request'}
            </button>
          </div>
        </form>
      </Modal>

      <MiniCalendarModal
        open={showMiniCal}
        onClose={() => setShowMiniCal(false)}
        selectedDate={selectedDate}
        onSelectDate={(d) => setSelectedDate(d)}
        title={`Attendance · ${activeCalUid === s1Uid ? s1Name : s2Name}`}
        subtitle="Click any day to jump to it in the attendance log."
        markers={attendanceCalMarkers}
        legend={[
          { dotClass: 'bg-emerald-500', label: 'Present' },
          { dotClass: 'bg-rose-500', label: 'Absent' },
        ]}
      />
    </div>
  );
}
