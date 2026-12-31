import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Clock,
  Eye,
  Flame,
  Plus,
  Scale,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useInstitute } from '../contexts/InstituteContext';
import { VillainAccent, VillainDoc } from '../lib/types';
import {
  VILLAIN_LEVELS,
  formatDateTime,
  formatDurationCountdown,
  formatShortDate,
  getDateKey,
  getSlotLabel,
  getStudentNameByUid,
  getVillainLevel,
  getVillainPowerForOwner,
} from '../lib/utils';
import { Villain3DCanvas } from './Villain3DCanvas';
import { Modal } from './ui/Modal';

const ACCENT_OPTIONS: { key: VillainAccent; label: string; swatch: string }[] = [
  { key: 'purple', label: 'Void Violet', swatch: 'bg-violet-500' },
  { key: 'indigo', label: 'Astral Indigo', swatch: 'bg-indigo-500' },
  { key: 'cyan', label: 'Plasma Cyan', swatch: 'bg-sky-500' },
  { key: 'teal', label: 'Quantum Teal', swatch: 'bg-teal-500' },
];

function VillainCountdown({ endDate }: { endDate: string }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const msRemaining = new Date(endDate).getTime() - nowMs;
  return <>{formatDurationCountdown(msRemaining)}</>;
}

export function VillainsView() {
  const {
    institute,
    members,
    partner,
    user,
    villains,
    myActiveVillain,
    partnerActiveVillain,
    villainRequests,
    penaltyLogs,
    tasks,
    selfMember,
    requestJointVillainCreate,
    respondJointVillainCreate,
    requestJointVillainEnd,
    respondJointVillainEnd,
    resolveVillainRequestSolo,
    cancelVillainRequest,
    updateVillainAccent,
    showToast,
  } = useInstitute();

  const uid = user?.uid || '';
  const hasPartner = Boolean(partner?.uid);
  const s1Uid = institute?.student1Uid || '';
  const myName = getStudentNameByUid(uid, institute, members);
  const partnerName = partner?.uid ? getStudentNameByUid(partner.uid, institute, members) : getSlotLabel(2, institute, members);

  const [viewMode, setViewMode] = useState<'mine' | 'partner' | 'compare'>('mine');
  const [createOpen, setCreateOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [archiveInspect, setArchiveInspect] = useState<VillainDoc | null>(null);
  const [busy, setBusy] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [durationDays, setDurationDays] = useState(30);
  const [accent, setAccent] = useState<VillainAccent>(uid === s1Uid ? 'purple' : 'cyan');

  // Partner accept accent selection
  const [partnerAcceptAccent, setPartnerAcceptAccent] = useState<VillainAccent>(uid === s1Uid ? 'purple' : 'cyan');

  // End request form state
  const [endReason, setEndReason] = useState('');

  const pendingCreateReq = useMemo(
    () => villainRequests.find((r) => r.type === 'create_joint' && r.status === 'pending') || null,
    [villainRequests]
  );
  const pendingEndReq = useMemo(
    () => villainRequests.find((r) => r.type === 'end_joint' && r.status === 'pending') || null,
    [villainRequests]
  );

  const archivedVillains = useMemo(
    () =>
      villains
        .filter((v) => v.status === 'archived')
        .sort((a, b) => (b.expiredAt || b.updatedAt).localeCompare(a.expiredAt || a.updatedAt)),
    [villains]
  );

  const todayKey = getDateKey();

  const getStatsFor = (v: VillainDoc | null, targetUid: string) => {
    const power = getVillainPowerForOwner(v, targetUid);
    const levelInfo = getVillainLevel(power);
    const logs = penaltyLogs
      .filter((p) => p.uid === targetUid && (!v || p.villainId === v.id || (!v.ownerUid && p.createdAt >= v.startDate)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const missedTaskLogs = logs.filter((l) => l.reason === 'missed_task');
    const absenceLogs = logs.filter((l) => l.reason === 'absence');
    const dailyGrowth = v?.dailyGrowth?.[todayKey] ?? logs.filter((l) => l.dateKey === todayKey).reduce((s, l) => s + l.points, 0);
    const recoveryCount = tasks.filter(
      (t) => t.isRecovery && (t.scope === 'personal' ? t.ownerUid === targetUid : t.acceptedBy.includes(targetUid))
    ).length;
    return { power, levelInfo, logs, missedTaskLogs, absenceLogs, dailyGrowth, recoveryCount };
  };

  const myStats = useMemo(() => getStatsFor(myActiveVillain, uid), [myActiveVillain, uid, penaltyLogs, tasks, todayKey]);
  const partnerStats = useMemo(
    () => (partner?.uid ? getStatsFor(partnerActiveVillain, partner.uid) : null),
    [partnerActiveVillain, partner?.uid, penaltyLogs, tasks, todayKey]
  );

  const focusedVillain = viewMode === 'partner' ? partnerActiveVillain : myActiveVillain;
  const focusedUid = viewMode === 'partner' && partner?.uid ? partner.uid : uid;
  const focusedName = viewMode === 'partner' ? partnerName : myName;
  const focusedStats = viewMode === 'partner' && partnerStats ? partnerStats : myStats;

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('Enter a villain name.');
      return;
    }
    setBusy(true);
    try {
      await requestJointVillainCreate({
        name: name.trim(),
        description: description.trim(),
        durationDays: Math.max(1, Math.min(365, Number(durationDays) || 30)),
        accent,
      });
      setCreateOpen(false);
      setName('');
      setDescription('');
      setDurationDays(30);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitEnd = async (e: React.FormEvent) => {
    e.preventDefault();
    const ids = Array.from(
      new Set([myActiveVillain?.id, partnerActiveVillain?.id].filter((x): x is string => Boolean(x)))
    );
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await requestJointVillainEnd(ids, endReason.trim());
      setEndOpen(false);
      setEndReason('');
    } finally {
      setBusy(false);
    }
  };

  const activeCount = [myActiveVillain, partnerActiveVillain].filter(Boolean).length;

  return (
    <div className="space-y-6 animate-page-enter">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            3D Villain Arena
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Independent evolving 3D antagonists powered strictly by each student&apos;s own missed tasks and absences.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {!myActiveVillain && !pendingCreateReq && (
            <button onClick={() => setCreateOpen(true)} className="kon-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              Create Villain
            </button>
          )}
          {myActiveVillain && !pendingEndReq && (
            <button
              onClick={() => setEndOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-rose-300/70 dark:border-rose-900/70 text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {hasPartner ? 'Request End / Archive' : 'End & Archive'}
            </button>
          )}
        </div>
      </div>

      {/* Pending Queued Penalty Notice */}
      {!myActiveVillain && (selfMember?.pendingPenaltyPoints || 0) > 0 && (
        <div className="kon-card p-4 border-amber-400/50 bg-amber-500/[0.08] flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
            <strong>{selfMember?.pendingPenaltyPoints} queued penalty pts</strong> are waiting on your account and will automatically transfer into your next independent villain upon activation.
          </div>
        </div>
      )}

      {/* Pending Joint Villain Creation Approval Banner */}
      {pendingCreateReq && (
        <div className="kon-card p-5 border-indigo-400/50 bg-indigo-500/[0.06] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300">
                <Sparkles className="w-3.5 h-3.5" />
                Joint Villain Creation — Approval Pending
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {pendingCreateReq.name} ({pendingCreateReq.durationDays} days)
              </div>
              {pendingCreateReq.description && (
                <p className="text-xs text-slate-600 dark:text-slate-400">{pendingCreateReq.description}</p>
              )}
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Proposed by <strong>{pendingCreateReq.requestedByName}</strong> · Approving spawns two separate independent 3D villains.
              </p>
            </div>
          </div>

          {pendingCreateReq.requestedBy !== uid ? (
            <div className="pt-2 border-t border-indigo-200/60 dark:border-indigo-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-600 dark:text-slate-400 font-medium">Your villain glow color:</span>
                {ACCENT_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setPartnerAcceptAccent(opt.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                      partnerAcceptAccent === opt.key
                        ? 'border-indigo-500 bg-indigo-500/15 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${opt.swatch}`} />
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await respondJointVillainCreate(pendingCreateReq.id, true, partnerAcceptAccent);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="kon-btn-primary"
                >
                  <Check className="w-3.5 h-3.5" />
                  Approve & Spawn Both
                </button>
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await respondJointVillainCreate(pendingCreateReq.id, false);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="kon-btn-secondary"
                >
                  <X className="w-3.5 h-3.5" />
                  Reject
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-indigo-200/60 dark:border-indigo-900/50 text-xs">
              <span className="text-slate-600 dark:text-slate-400">
                {hasPartner
                  ? `Waiting for ${partnerName} to approve or reject.`
                  : 'Your partner is no longer in this institute.'}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await resolveVillainRequestSolo(pendingCreateReq.id);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline cursor-pointer disabled:opacity-50"
                >
                  {hasPartner ? 'Partner Unavailable? Activate Solo' : 'Activate Solo Villain'}
                </button>
                <button
                  disabled={busy}
                  onClick={() => cancelVillainRequest(pendingCreateReq.id)}
                  className="text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer disabled:opacity-50"
                >
                  Cancel Request
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Pending End / Archive Approval Banner */}
      {pendingEndReq && (
        <div className="kon-card p-5 border-rose-400/50 bg-rose-500/[0.06] space-y-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 dark:text-rose-400">
              <Archive className="w-3.5 h-3.5" />
              Archive Villain Request — Dual Approval Required
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300">
              <strong>{pendingEndReq.requestedByName}</strong> requested to archive <strong>{pendingEndReq.name}</strong>.
              {pendingEndReq.reason ? ` Reason: "${pendingEndReq.reason}".` : ''} Power and penalty history will remain permanently in the Archive.
            </p>
          </div>
          {pendingEndReq.requestedBy !== uid ? (
            <div className="flex flex-wrap gap-2">
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await respondJointVillainEnd(pendingEndReq.id, true);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Approve & Archive
              </button>
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await respondJointVillainEnd(pendingEndReq.id, false);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="kon-btn-secondary"
              >
                Reject (Keep Active)
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500">
                {hasPartner
                  ? `Waiting for ${partnerName} to approve or reject.`
                  : 'Your partner is no longer in this institute.'}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await resolveVillainRequestSolo(pendingEndReq.id);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline cursor-pointer disabled:opacity-50"
                >
                  {hasPartner ? 'Partner Unavailable? Archive Solo' : 'Archive Solo Now'}
                </button>
                <button
                  disabled={busy}
                  onClick={() => cancelVillainRequest(pendingEndReq.id)}
                  className="text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer disabled:opacity-50"
                >
                  Cancel Request
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* View Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="kon-seg">
          <button
            onClick={() => setViewMode('mine')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              viewMode === 'mine' ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            My Villain ({myName.split(' ')[0]})
          </button>
          {hasPartner && (
            <>
              <button
                onClick={() => setViewMode('partner')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                  viewMode === 'partner' ? 'bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-400 shadow-sm' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {partnerName.split(' ')[0]}&apos;s Villain
              </button>
              <button
                onClick={() => setViewMode('compare')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                  viewMode === 'compare' ? 'bg-white dark:bg-slate-900 text-violet-600 dark:text-violet-400 shadow-sm' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Scale className="w-3.5 h-3.5" />
                Compare
              </button>
            </>
          )}
        </div>

        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          {activeCount} active villain{activeCount === 1 ? '' : 's'} · Drag 3D model to orbit
        </span>
      </div>

      {/* Main Content: Compare View vs Single 3D Centerpiece */}
      {viewMode === 'compare' && hasPartner && partnerStats ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {[
            { label: myName, v: myActiveVillain, st: myStats, defaultAccent: 'purple' as VillainAccent },
            { label: partnerName, v: partnerActiveVillain, st: partnerStats, defaultAccent: 'cyan' as VillainAccent },
          ].map(({ label, v, st, defaultAccent }) => (
            <section key={label} className="kon-card p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    {label}
                  </div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                    {v ? v.name : 'No Active Villain'}
                  </h2>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-mono font-bold text-slate-800 dark:text-slate-100 tabular-nums shrink-0">
                  L{st.levelInfo.level} · {st.levelInfo.name}
                </span>
              </div>

              <Villain3DCanvas
                level={st.levelInfo.level}
                power={st.power}
                accent={v?.accentColor || defaultAccent}
                heightClass="h-[260px]"
                compact
                label={v ? `${st.power} power` : 'Dormant'}
              />

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase">Power</div>
                  <div className="font-mono text-base font-bold tabular-nums">{st.power}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase">Today</div>
                  <div className="font-mono text-base font-bold text-rose-600 dark:text-rose-400 tabular-nums">+{st.dailyGrowth}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase">Remaining</div>
                  <div className="font-mono text-xs font-semibold tabular-nums mt-1">
                    {v ? <VillainCountdown endDate={v.endDate} /> : '—'}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>Evolution Progress</span>
                  <span className="font-mono tabular-nums">
                    {st.levelInfo.nextThreshold ? `${st.power} / ${st.levelInfo.nextThreshold}` : 'MAX FORM'}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-violet-500 to-sky-500 progress-fill"
                    style={{ width: `${st.levelInfo.progressPct}%` }}
                  />
                </div>
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* 3D Centerpiece */}
          <section className="lg:col-span-7 kon-card kon-glow-panel p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  {focusedName} · {focusedVillain ? (focusedVillain.ownerUid ? 'Independent Villain' : 'Shared Legacy') : 'Preview Form'}
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-50 mt-0.5 truncate">
                  {focusedVillain ? focusedVillain.name : 'No Active Villain Yet'}
                </h2>
                {focusedVillain?.description && (
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{focusedVillain.description}</p>
                )}
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-violet-500/12 border border-violet-500/25 text-right shrink-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-700 dark:text-violet-300">
                  Level {focusedStats.levelInfo.level}
                </div>
                <div className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {focusedStats.levelInfo.name}
                </div>
              </div>
            </div>

            <Villain3DCanvas
              level={focusedStats.levelInfo.level}
              power={focusedStats.power}
              accent={focusedVillain?.accentColor || (focusedUid === s1Uid ? 'purple' : 'cyan')}
              heightClass="h-[340px] sm:h-[400px]"
              label={
                focusedVillain
                  ? (
                    <>
                      {focusedStats.power} power · <VillainCountdown endDate={focusedVillain.endDate} />
                    </>
                  )
                  : 'Create a villain to activate tracking'
              }
            />

            {/* Student Accent Personalizer (does not alter rules or power) */}
            {focusedVillain && focusedVillain.ownerUid === uid && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Personal energy glow (visual only)
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {ACCENT_OPTIONS.map((opt) => {
                    const active = (focusedVillain.accentColor || 'purple') === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => updateVillainAccent(focusedVillain.id, opt.key)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-all cursor-pointer ${
                          active
                            ? 'border-indigo-500 bg-indigo-500/12 text-slate-900 dark:text-white'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${opt.swatch}`} />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 5-Level Evolution Strip */}
            <div className="grid grid-cols-5 gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
              {VILLAIN_LEVELS.map((tier) => {
                const reached = focusedStats.levelInfo.level >= tier.level;
                const current = focusedStats.levelInfo.level === tier.level;
                return (
                  <div
                    key={tier.level}
                    className={`rounded-xl p-2 text-center border transition-all ${
                      current
                        ? 'bg-violet-600/15 border-violet-500/50 text-violet-900 dark:text-violet-200'
                        : reached
                        ? 'bg-indigo-500/10 border-indigo-400/30 text-indigo-800 dark:text-indigo-300'
                        : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/60 dark:border-slate-800/70 text-slate-400'
                    }`}
                  >
                    <div className="font-mono text-[11px] font-bold">L{tier.level}</div>
                    <div className="text-[10px] font-semibold truncate">{tier.name}</div>
                    <div className="font-mono text-[9px] opacity-75 tabular-nums">
                      {tier.maxPower ? `${tier.minPower}–${tier.maxPower}` : `${tier.minPower}+`}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Right Telemetry & History Panel */}
          <div className="lg:col-span-5 space-y-4">
            <section className="kon-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Power Meter &amp; Schedule
                </h3>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {focusedVillain ? `${focusedVillain.durationDays}d run` : 'Inactive'}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <div className="font-mono text-3xl sm:text-4xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {focusedStats.power}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Total absorbed power points
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono text-lg font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                    +{focusedStats.dailyGrowth}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Today&apos;s growth</div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{focusedStats.levelInfo.description}</span>
                </div>
                <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-violet-500 to-sky-400 progress-fill"
                    style={{ width: `${focusedStats.levelInfo.progressPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                  <span>Level {focusedStats.levelInfo.level}</span>
                  <span>
                    {focusedStats.levelInfo.nextThreshold
                      ? `${focusedStats.levelInfo.nextThreshold - focusedStats.power} pts to L${focusedStats.levelInfo.level + 1}`
                      : 'Maximum Final Form'}
                  </span>
                </div>
              </div>

              {focusedVillain && (
                <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Created</div>
                    <div className="font-mono text-[11px] font-semibold mt-0.5 tabular-nums">
                      {formatDateTime(focusedVillain.startDate)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Deadline</div>
                    <div className="font-mono text-[11px] font-semibold mt-0.5 tabular-nums">
                      {formatDateTime(focusedVillain.endDate)}
                    </div>
                  </div>
                  <div className="col-span-2 p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-900/60 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                      <Clock className="w-3.5 h-3.5 text-indigo-500" />
                      Live Countdown
                    </span>
                    <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      <VillainCountdown endDate={focusedVillain.endDate} />
                    </span>
                  </div>
                </div>
              )}
            </section>

            {/* Breakdown Counters */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="kon-card p-3.5 text-center">
                <div className="text-[10px] font-medium text-slate-500 uppercase">Missed Tasks</div>
                <div className="font-mono text-lg font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {focusedStats.missedTaskLogs.length}
                </div>
              </div>
              <div className="kon-card p-3.5 text-center">
                <div className="text-[10px] font-medium text-slate-500 uppercase">Absences</div>
                <div className="font-mono text-lg font-bold text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">
                  {focusedStats.absenceLogs.length}
                </div>
              </div>
              <div className="kon-card p-3.5 text-center">
                <div className="text-[10px] font-medium text-slate-500 uppercase">Recovery</div>
                <div className="font-mono text-lg font-bold text-teal-600 dark:text-teal-400 mt-0.5 tabular-nums">
                  {focusedStats.recoveryCount}
                </div>
              </div>
            </div>

            {/* Absorption Log */}
            <section className="kon-card overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-violet-500" />
                  Power Absorption Ledger
                </h3>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">{focusedStats.logs.length}</span>
              </div>
              <div className="max-h-[210px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                {focusedStats.logs.length === 0 ? (
                  <p className="p-6 text-xs text-center text-slate-500">
                    Clean discipline — zero penalty power absorbed yet.
                  </p>
                ) : (
                  focusedStats.logs.slice(0, 20).map((log) => (
                    <div key={log.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {log.reason === 'absence' ? 'Absence Penalty' : 'Missed Task'}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {log.note || log.dateKey}
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-rose-600 dark:text-rose-400 tabular-nums shrink-0">
                        +{log.points}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Permanent Villain Archive */}
      <section className="kon-card overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Archive className="w-4 h-4 text-slate-500" />
              Permanent Villain Archive
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Archived villains keep all historical power, dates, and approval records permanently.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">{archivedVillains.length} archived</span>
        </div>

        {archivedVillains.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No archived villains yet. Completed or mutually ended villains appear here permanently.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
            {archivedVillains.map((v) => {
              const ownerLabel = v.ownerUid ? getStudentNameByUid(v.ownerUid, institute, members) : 'Shared (Legacy)';
              const finalPow = v.ownerUid
                ? getVillainPowerForOwner(v, v.ownerUid)
                : Object.values(v.powerByStudent || {}).reduce((s, n) => s + (n || 0), 0);
              const lvl = getVillainLevel(finalPow);
              return (
                <div
                  key={v.id}
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4 flex flex-col gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        {ownerLabel}
                      </div>
                      <div className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {v.name}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-violet-500/12 text-violet-700 dark:text-violet-300 font-mono text-[10px] font-bold shrink-0">
                      L{lvl.level} · {lvl.name}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                    Final Power: <strong>{finalPow}</strong> · {v.durationDays}d
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    {formatShortDate(v.startDate)} → {formatShortDate(v.expiredAt || v.endDate)}
                  </div>
                  {v.endReason && (
                    <div className="text-[11px] text-slate-500 italic truncate">“{v.endReason}”</div>
                  )}
                  <button
                    onClick={() => setArchiveInspect(v)}
                    className="kon-btn-secondary !py-1.5 mt-auto self-start"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect Record
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Create Joint Villain Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={hasPartner ? 'Create Joint 3D Villain' : 'Create Your 3D Villain'}
        subtitle={
          hasPartner
            ? 'Sends an approval request to your partner. Once approved, two separate independent villains spawn—one for each student.'
            : 'Starts your independent evolving 3D villain challenge immediately.'
        }
        size="md"
      >
        <form onSubmit={handleSubmitCreate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Villain Name
            </label>
            <input
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Chronos Overlord"
              className="kon-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Challenge Note / Description (optional)
            </label>
            <textarea
              rows={2}
              maxLength={400}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Rules or motivation for this cycle..."
              className="kon-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Duration (days)
            </label>
            <div className="flex flex-wrap gap-2 mb-2">
              {[7, 14, 30, 60, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDurationDays(d)}
                  className={`px-3 py-1 rounded-lg text-xs font-mono font-semibold border cursor-pointer ${
                    durationDays === d
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
            <input
              type="number"
              min={1}
              max={365}
              value={durationDays}
              onChange={(e) => setDurationDays(Number(e.target.value))}
              className="kon-input font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Your Villain Energy Color (visual only)
            </label>
            <div className="flex flex-wrap gap-2">
              {ACCENT_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setAccent(opt.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                    accent === opt.key
                      ? 'border-indigo-500 bg-indigo-500/12 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <span className={`w-2.5 h-2.5 rounded-full ${opt.swatch}`} />
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200/70 dark:border-slate-800">
            <button type="button" onClick={() => setCreateOpen(false)} className="kon-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="kon-btn-primary">
              <ShieldAlert className="w-3.5 h-3.5" />
              {busy ? 'Sending...' : hasPartner ? 'Send Approval Request' : 'Activate Villain'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Request End / Archive Modal */}
      <Modal
        open={endOpen}
        onClose={() => setEndOpen(false)}
        title={hasPartner ? 'Request to End & Archive Villain' : 'End & Archive Villain'}
        subtitle="Historical power, level, dates, and penalty logs are permanently preserved in the Archive—never deleted."
        size="sm"
      >
        <form onSubmit={handleSubmitEnd} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Reason (recorded permanently)
            </label>
            <textarea
              rows={3}
              required
              maxLength={300}
              value={endReason}
              onChange={(e) => setEndReason(e.target.value)}
              placeholder="e.g. Starting fresh exam-sprint villain cycle"
              className="kon-input"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEndOpen(false)} className="kon-btn-secondary">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              {busy ? 'Submitting...' : hasPartner ? 'Send End Request' : 'Archive Now'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Archive Inspect Modal */}
      <Modal
        open={Boolean(archiveInspect)}
        onClose={() => setArchiveInspect(null)}
        title={archiveInspect?.name || 'Archived Villain'}
        subtitle={
          archiveInspect
            ? `${archiveInspect.ownerUid ? getStudentNameByUid(archiveInspect.ownerUid, institute, members) : 'Shared (Legacy)'} · Archived permanently`
            : ''
        }
        size="md"
      >
        {archiveInspect && (() => {
          const finalPow = archiveInspect.ownerUid
            ? getVillainPowerForOwner(archiveInspect, archiveInspect.ownerUid)
            : Object.values(archiveInspect.powerByStudent || {}).reduce((s, n) => s + (n || 0), 0);
          const lvl = getVillainLevel(finalPow);
          return (
            <div className="space-y-4">
              <Villain3DCanvas
                level={lvl.level}
                power={finalPow}
                accent={archiveInspect.accentColor || 'purple'}
                heightClass="h-[240px]"
                compact
                label={`Final Form: L${lvl.level} ${lvl.name}`}
              />
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase">Final Power</div>
                  <div className="font-mono text-lg font-bold tabular-nums">{finalPow}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase">Duration</div>
                  <div className="font-mono text-lg font-bold tabular-nums">{archiveInspect.durationDays} days</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase">Started</div>
                  <div className="font-mono text-[11px] font-semibold tabular-nums">{formatDateTime(archiveInspect.startDate)}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase">Ended / Expired</div>
                  <div className="font-mono text-[11px] font-semibold tabular-nums">
                    {formatDateTime(archiveInspect.expiredAt || archiveInspect.endDate)}
                  </div>
                </div>
              </div>
              {archiveInspect.endReason && (
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  <strong>End Reason:</strong> {archiveInspect.endReason}
                </div>
              )}
              {(archiveInspect.requestedByName || archiveInspect.approvedByName) && (
                <div className="text-[11px] text-slate-500">
                  Requested by <strong>{archiveInspect.requestedByName || '—'}</strong> · Approved by{' '}
                  <strong>{archiveInspect.approvedByName || '—'}</strong>
                </div>
              )}
              {(archiveInspect.approvalHistory || []).length > 0 && (
                <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">Approval Audit Log</div>
                  {archiveInspect.approvalHistory!.map((h, i) => (
                    <div key={i} className="text-[11px] text-slate-500 flex justify-between gap-2">
                      <span>
                        <strong className="capitalize">{h.action}</strong> by {h.byName}
                        {h.note ? ` — ${h.note}` : ''}
                      </span>
                      <span className="font-mono shrink-0">{formatShortDate(h.at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
