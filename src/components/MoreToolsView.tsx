import React, { useEffect, useMemo, useState } from 'react';
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Award,
  Bell,
  BellOff,
  BookMarked,
  Check,
  CheckCheck,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Flame,
  HardDrive,
  History,
  LogOut,
  Mail,
  MailOpen,
  Megaphone,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Sun,
  Target,
  Trash2,
  Trophy,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { NotificationActionResult, useInstitute } from '../contexts/InstituteContext';
import {
  AimAccent,
  AimItem,
  MistakeDoc,
  MoreToolId,
  NotificationPreferences,
  RevisionDoc,
  Subject,
} from '../lib/types';
import { AIM_ACCENT_STYLES, AimsCarousel } from './AimsCarousel';
import { MathContent } from './MathContent';
import { Modal } from './ui/Modal';
import { EXPORT_TAB_OPTIONS, ExportTabKey, generateInstitutePdf } from '../lib/pdfExport';
import {
  downloadFile,
  formatBytes,
  formatDateTime,
  formatShortDate,
  getActiveSyllabusCheckpoints,
  getDateKey,
  getSlotLabel,
  getStudentNameByUid,
  getTaskPointsForStudent,
  isSyllabusCheckpointDone,
} from '../lib/utils';

const TOOL_ITEMS: {
  id: MoreToolId;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'aims', label: 'AIMs Banner', desc: 'Edit shared sliding aims shown above Dashboard', icon: Compass },
  { id: 'leaderboards', label: 'Leaderboards', desc: 'Institute rankings across points & discipline', icon: Trophy },
  { id: 'notices', label: 'Notice Board', desc: 'Pinned announcements & updates', icon: Megaphone },
  { id: 'achievements', label: 'Achievements & Badges', desc: 'Unlocked academic milestones', icon: Award },
  { id: 'streaks', label: 'Study Streaks', desc: 'Daily consistency records', icon: Flame },
  { id: 'revisions', label: 'Revision Tracker', desc: 'Spaced repetition logs with edit & delete', icon: BookMarked },
  { id: 'mistakes', label: 'Mistakes Notebook', desc: 'Wrong & unattempted test questions review', icon: AlertCircle },
  { id: 'targets', label: 'Personal Questions Targets', desc: 'Custom question practice goals', icon: Target },
  { id: 'notifications', label: 'Notifications', desc: 'Inbox & browser device alerts', icon: Bell },
  { id: 'archive', label: 'Performance Archive', desc: 'Historical villains, reports & logs', icon: History },
  { id: 'export', label: 'Data Export', desc: 'Download colorful PDF report, JSON or CSV backup', icon: Download },
  { id: 'settings', label: 'Settings', desc: 'Name, theme, data size, invite code, exit/join & delete all data', icon: Settings },
];

interface MoreToolsViewProps {
  initialTool?: 'settings' | 'notifications' | 'aims' | null;
  onConsumedInitialTool?: () => void;
}

export function MoreToolsView({ initialTool, onConsumedInitialTool }: MoreToolsViewProps) {
  const {
    institute,
    members,
    tasks,
    villains,
    penaltyLogs,
    attendance,
    syllabus,
    backlogs,
    tests,
    myAttempts,
    partnerAttempts,
    doubts,
    events,
    mistakes,
    reports,
    notices,
    notifications,
    notifPrefs,
    partner,
    isOnline,
    targets,
    revisions,
    resetRequest,
    membershipRequest,
    totalDataSizeBytes,
    user,
    userDoc,
    theme,
    toggleTheme,
    updateDisplayName,
    logout,
    showToast,
    pushNotification,
    toggleNotificationRead,
    markAllNotificationsRead,
    removeAllNotifications,
    updateNotifPrefs,
    browserNotifPermission,
    browserNotifsEnabled,
    inIframe,
    isSecureContext,
    swStatus,
    fcmStatus,
    fcmMessage,
    serverPushStatus,
    enableBrowserNotifications,
    toggleBrowserNotifsEnabled,
    sendTestInAppNotification,
    sendTestBrowserNotification,
    requestFullReset,
    approveFullReset,
    cancelFullReset,
    requestMembershipChange,
    approveMembershipChange,
    cancelMembershipChange,
    executeApprovedExit,
  } = useInstitute();

  const [activeTool, setActiveTool] = useState<MoreToolId | null>(initialTool || null);
  const [notifTab, setNotifTab] = useState<'inbox' | 'settings'>('inbox');
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread' | 'tasks' | 'tests' | 'notices' | 'attendance' | 'doubts' | 'system'>('all');
  const [notifActionBusy, setNotifActionBusy] = useState<string | null>(null);
  const [confirmRemoveAllNotifs, setConfirmRemoveAllNotifs] = useState(false);
  const [notifFeedback, setNotifFeedback] = useState<NotificationActionResult | null>(null);
  const [confirmResetModal, setConfirmResetModal] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  useEffect(() => {
    if (initialTool) {
      setActiveTool(initialTool);
      onConsumedInitialTool?.();
    }
  }, [initialTool, onConsumedInitialTool]);

  const [showNoticeModal, setShowNoticeModal] = useState(false);
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeBody, setNoticeBody] = useState('');
  const [noticePinned, setNoticePinned] = useState(false);

  const [showRevModal, setShowRevModal] = useState(false);
  const [editingRev, setEditingRev] = useState<RevisionDoc | null>(null);
  const [revSubj, setRevSubj] = useState<Subject>('Physics');
  const [revChapter, setRevChapter] = useState('');
  const [revConf, setRevConf] = useState<'Low' | 'Medium' | 'High'>('Medium');
  const [revNextDate, setRevNextDate] = useState('');

  const [showTargetModal, setShowTargetModal] = useState(false);
  const [targetTitle, setTargetTitle] = useState('');
  const [targetVal, setTargetVal] = useState(100);

  // Mistakes Notebook state
  const [mistakeFilter, setMistakeFilter] = useState<'all' | 'wrong' | 'unattempted'>('all');
  const [editingMistake, setEditingMistake] = useState<MistakeDoc | null>(null);
  const [mistakeLessonDraft, setMistakeLessonDraft] = useState('');
  const [syncingMistakes, setSyncingMistakes] = useState(false);
  const [busyNotice, setBusyNotice] = useState(false);
  const [busyRevision, setBusyRevision] = useState(false);
  const [busyMistake, setBusyMistake] = useState(false);
  const [busyTarget, setBusyTarget] = useState(false);
  const [savingName, setSavingName] = useState(false);

  // PDF Export picker state
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [selectedExportTabs, setSelectedExportTabs] = useState<ExportTabKey[]>(() =>
    EXPORT_TAB_OPTIONS.map((o) => o.key)
  );
  const [exportingPdf, setExportingPdf] = useState(false);

  // Exit / Join Institute modal state
  const [showExitModal, setShowExitModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [exitReasonDraft, setExitReasonDraft] = useState('');
  const [joinCodeDraft, setJoinCodeDraft] = useState('');
  const [membershipBusy, setMembershipBusy] = useState(false);

  // AIMs Banner editor state
  const [editingAimId, setEditingAimId] = useState<string | null>(null);
  const [aimTitle, setAimTitle] = useState('');
  const [aimSubtitle, setAimSubtitle] = useState('');
  const [aimTag, setAimTag] = useState('');
  const [aimTargetDate, setAimTargetDate] = useState('');
  const [aimAccent, setAimAccent] = useState<AimAccent>('indigo');
  const [aimSaving, setAimSaving] = useState(false);

  const currentAims = institute?.aims || [];
  const currentSlideSeconds = institute?.aimSlideSeconds || 5;

  const resetAimForm = () => {
    setEditingAimId(null);
    setAimTitle('');
    setAimSubtitle('');
    setAimTag('');
    setAimTargetDate('');
    setAimAccent('indigo');
  };

  const handleEditAim = (item: AimItem) => {
    setEditingAimId(item.id);
    setAimTitle(item.title);
    setAimSubtitle(item.subtitle || '');
    setAimTag(item.tag || '');
    setAimTargetDate(item.targetDate || '');
    setAimAccent(item.accent || 'indigo');
  };

  const saveAimsList = async (nextAims: AimItem[], message: string) => {
    if (!institute) return;
    setAimSaving(true);
    try {
      await updateDoc(doc(db, 'institutes', institute.id), {
        aims: nextAims,
        updatedAt: new Date().toISOString(),
      });
      showToast(message);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${institute.id}`);
    } finally {
      setAimSaving(false);
    }
  };

  const handleSubmitAim = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = aimTitle.trim().slice(0, 100);
    if (!cleanTitle || !institute) return;

    const payload: AimItem = {
      id: editingAimId || `aim_${Date.now().toString(36)}`,
      title: cleanTitle,
      subtitle: aimSubtitle.trim().slice(0, 220),
      tag: aimTag.trim().slice(0, 30),
      accent: aimAccent,
      targetDate: aimTargetDate || '',
    };

    if (editingAimId) {
      const next = currentAims.map((item) => (item.id === editingAimId ? payload : item));
      await saveAimsList(next, 'AIM updated for both dashboards.');
      resetAimForm();
    } else {
      if (currentAims.length >= 12) {
        showToast('Maximum 12 AIMs allowed.');
        return;
      }
      await saveAimsList([...currentAims, payload], 'New AIM added to the Dashboard carousel.');
      resetAimForm();
    }
  };

  const handleDeleteAim = async (id: string) => {
    const next = currentAims.filter((item) => item.id !== id);
    await saveAimsList(next, 'AIM removed.');
    if (editingAimId === id) resetAimForm();
  };

  const handleMoveAim = async (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= currentAims.length) return;
    const next = [...currentAims];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    await saveAimsList(next, 'AIM order updated.');
  };

  const handleSlideIntervalChange = async (seconds: number) => {
    if (!institute) return;
    const clamped = Math.max(3, Math.min(30, Math.round(seconds)));
    try {
      await updateDoc(doc(db, 'institutes', institute.id), {
        aimSlideSeconds: clamped,
        updatedAt: new Date().toISOString(),
      });
      showToast(`Slide interval set to ${clamped}s.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${institute.id}`);
    }
  };

  const today = getDateKey();
  const [nameDraft, setNameDraft] = useState(userDoc?.displayName || '');

  useEffect(() => {
    setNameDraft(userDoc?.displayName || '');
  }, [userDoc?.displayName]);

  const instituteId = institute?.id || '';
  const uid = user?.uid || '';
  const myName = getStudentNameByUid(uid, institute, members);
  const s1Uid = institute?.student1Uid || '';
  const s2Uid = institute?.student2Uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);
  const hasPartner = Boolean(institute?.student2Uid) && (institute?.memberIds?.length || 1) >= 2;

  const lifetimeFor = (id: string) =>
    tasks.filter((t) => t.completedBy?.[id]).reduce((s, t) => s + getTaskPointsForStudent(t, id), 0);

  const leaderboard = useMemo(() => {
    return [
      {
        uid: s1Uid || 's1',
        name: s1Name,
        points: s1Uid ? lifetimeFor(s1Uid) : 0,
        present: s1Uid ? attendance.filter((a) => a.uid === s1Uid && a.status === 'present').length : 0,
      },
      {
        uid: s2Uid || 's2',
        name: s2Name,
        points: s2Uid ? lifetimeFor(s2Uid) : 0,
        present: s2Uid ? attendance.filter((a) => a.uid === s2Uid && a.status === 'present').length : 0,
      },
    ].sort((a, b) => b.points - a.points);
  }, [s1Uid, s2Uid, s1Name, s2Name, tasks, attendance]);

  const badges = useMemo(() => {
    const myDone = tasks.filter((t) => t.completedBy?.[uid]).length;
    const myPresent = attendance.filter((a) => a.uid === uid && a.status === 'present').length;
    const myCleared = backlogs.filter((b) => b.uid === uid && b.status === 'cleared').length;
    const activeCheckpoints = getActiveSyllabusCheckpoints(institute);
    const mySylDone = syllabus.filter(
      (s) => s.uid === uid && activeCheckpoints.length > 0 && activeCheckpoints.every((cp) => isSyllabusCheckpointDone(s, cp.key))
    ).length;
    return [
      { label: 'First Blood', desc: 'Complete your first task', unlocked: myDone >= 1 },
      { label: 'Century Club', desc: 'Earn 100+ lifetime task points', unlocked: lifetimeFor(uid) >= 100 },
      { label: 'Discipline 7', desc: 'Mark 7 days present', unlocked: myPresent >= 7 },
      { label: 'Backlog Breaker', desc: 'Clear 5 backlog entries', unlocked: myCleared >= 5 },
      {
        label: 'Chapter Master',
        desc: `Complete all ${activeCheckpoints.length} checkpoints on a chapter`,
        unlocked: mySylDone >= 1,
      },
    ];
  }, [tasks, attendance, backlogs, syllabus, uid, institute]);

  const myNotifs = useMemo(
    () =>
      notifications
        .filter((n) => n.targetUid === uid)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [notifications, uid]
  );

  const pendingReset = resetRequest?.status === 'pending';
  const incompleteReset = resetRequest?.status === 'approved' && !(resetRequest.clearedBy || []).includes(uid);
  const iApprovedReset = Boolean(pendingReset && resetRequest?.approvals?.[uid]);
  const s1ApprovedReset = Boolean(pendingReset && s1Uid && resetRequest?.approvals?.[s1Uid]);
  const s2ApprovedReset = Boolean(pendingReset && s2Uid && resetRequest?.approvals?.[s2Uid]);

  const handleConfirmRequestReset = async () => {
    setResetBusy(true);
    setResetError(null);
    try {
      await requestFullReset();
      setConfirmResetModal(false);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Unable to complete Delete All Data. Please retry.');
    } finally {
      setResetBusy(false);
    }
  };

  const handleApproveReset = async (retryUnavailablePartner = false) => {
    setResetBusy(true);
    setResetError(null);
    try {
      await approveFullReset(retryUnavailablePartner);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Unable to complete Delete All Data. Please retry.');
    } finally {
      setResetBusy(false);
    }
  };

  const notifUnreadCount = myNotifs.filter((n) => !n.read).length;
  const filteredNotifs = useMemo(() => {
    if (notifFilter === 'all') return myNotifs;
    if (notifFilter === 'unread') return myNotifs.filter((n) => !n.read);
    return myNotifs.filter((n) => n.category.toLowerCase() === notifFilter);
  }, [myNotifs, notifFilter]);

  const notifStatusLabel = inIframe
    ? 'In-app active (preview blocks browser pop-ups)'
    : browserNotifPermission === 'unsupported'
    ? 'Not supported on this device (in-app active)'
    : browserNotifPermission === 'denied'
    ? 'Blocked in browser settings (in-app active)'
    : browserNotifPermission === 'granted'
    ? browserNotifsEnabled
      ? 'Allowed & active'
      : 'Allowed (browser alerts paused)'
    : 'Permission not requested yet';

  const fcmStatusLabel =
    fcmStatus === 'registered'
      ? 'Registered for device push'
      : fcmStatus === 'vapid_missing'
      ? 'Needs VITE_FIREBASE_VAPID_KEY for background tokens'
      : fcmStatus === 'iframe_blocked'
      ? 'Requires standalone tab (outside preview frame)'
      : fcmStatus === 'permission_denied'
      ? 'Permission denied in browser settings'
      : fcmStatus === 'permission_required'
      ? 'Waiting for explicit Enable click'
      : fcmStatus === 'unsupported'
      ? 'Not supported in this browser/context'
      : fcmStatus === 'error'
      ? 'Initialization issue'
      : 'Ready to initialize';

  const swStatusLabel =
    swStatus === 'ready'
      ? 'Registered (scope /)'
      : swStatus === 'checking'
      ? 'Checking...'
      : swStatus === 'unsupported'
      ? 'Not supported'
      : 'Unavailable (requires HTTPS)';

  const handleNotifAction = async (key: string, fn: () => Promise<NotificationActionResult>) => {
    setNotifActionBusy(key);
    setNotifFeedback(null);
    try {
      const res = await fn();
      setNotifFeedback(res);
    } finally {
      setNotifActionBusy(null);
    }
  };

  const currentTabUrl = typeof window !== 'undefined' ? window.location.href : '/';

  if (!activeTool) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            More Institute Tools
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Secondary academic modules organised neatly to keep primary navigation focused.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {TOOL_ITEMS.map((item) => {
            const Icon = item.icon;
            const showAlert = item.id === 'settings' && pendingReset;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTool(item.id)}
                className="text-left kon-card kon-card-hover p-5 flex flex-col gap-3 cursor-pointer group"
              >
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-xl bg-indigo-600/10 dark:bg-indigo-500/15 flex items-center justify-center text-indigo-600 dark:text-indigo-400 group-hover:scale-105 transition-transform">
                    <Icon className="w-4 h-4" />
                  </div>
                  {showAlert && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Approval pending
                    </span>
                  )}
                </div>
                <div>
                  <div className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    {item.label}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-page-enter">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setActiveTool(null)}
            className="kon-btn-secondary !px-2.5 !py-1.5"
            aria-label="Back to All Tools"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Tools
          </button>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-50 truncate">
            {TOOL_ITEMS.find((t) => t.id === activeTool)?.label}
          </h1>
        </div>
      </div>

      {activeTool === 'aims' && (
        <div className="space-y-5">
          {/* Live Card Preview */}
          <div className="space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Live preview · Shared instantly across both students&apos; dashboards
              </p>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">Slide every</span>
                <div className="kon-seg">
                  {[3, 5, 7, 10, 15].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => handleSlideIntervalChange(sec)}
                      className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md transition-all cursor-pointer tabular-nums ${
                        currentSlideSeconds === sec
                          ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <AimsCarousel
              preview
              aims={[
                {
                  id: 'preview',
                  title: aimTitle.trim() || 'Enter an aim title below to preview how it will appear',
                  subtitle: aimSubtitle.trim() || undefined,
                  tag: aimTag.trim() || 'Shared AIM',
                  accent: aimAccent,
                  targetDate: aimTargetDate || undefined,
                },
              ]}
            />
          </div>

          {/* Add / Edit AIM Form */}
          <form onSubmit={handleSubmitAim} className="kon-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingAimId ? 'Edit AIM' : 'Add New AIM'}
              </h2>
              {editingAimId && (
                <button
                  type="button"
                  onClick={resetAimForm}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  AIM Title (shown prominently on Dashboard)
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={aimTitle}
                  onChange={(e) => setAimTitle(e.target.value)}
                  placeholder="e.g. Secure Top 100 in JEE Advanced together"
                  className="kon-input"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Subtitle / Motivation (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={220}
                  value={aimSubtitle}
                  onChange={(e) => setAimSubtitle(e.target.value)}
                  placeholder="Short supporting line or daily principle..."
                  className="kon-input"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Short Label (optional)
                </label>
                <input
                  type="text"
                  maxLength={30}
                  value={aimTag}
                  onChange={(e) => setAimTag(e.target.value)}
                  placeholder="e.g. JEE Main · Rank Goal"
                  className="kon-input"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Target Date (optional countdown)
                </label>
                <input
                  type="date"
                  value={aimTargetDate}
                  onChange={(e) => setAimTargetDate(e.target.value)}
                  className="kon-input font-mono"
                />
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">Card Theme</div>
              <div className="flex flex-wrap items-center gap-2">
                {(Object.keys(AIM_ACCENT_STYLES) as AimAccent[]).map((key) => {
                  const st = AIM_ACCENT_STYLES[key];
                  const selected = aimAccent === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setAimAccent(key)}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                        selected
                          ? 'border-indigo-500 bg-indigo-500/10 text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span className={`w-2.5 h-2.5 rounded-full ${st.swatch}`} />
                      {st.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80">
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {currentAims.length} / 12 AIMs saved
              </span>
              <button
                type="submit"
                disabled={aimSaving || (!editingAimId && currentAims.length >= 12)}
                className="kon-btn-primary"
              >
                {editingAimId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {aimSaving ? 'Saving...' : editingAimId ? 'Save Changes' : 'Add to Carousel'}
              </button>
            </div>
          </form>

          {/* Saved AIMs List */}
          <div className="kon-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Active Slides ({currentAims.length})
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Auto-slides every {currentSlideSeconds}s on Dashboard
              </span>
            </div>

            {currentAims.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No AIMs added yet. Use the form above to add your first shared goal.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {currentAims.map((item, idx) => {
                  const st = AIM_ACCENT_STYLES[item.accent] || AIM_ACCENT_STYLES.indigo;
                  return (
                    <div
                      key={item.id}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span className={`mt-1.5 w-3 h-3 rounded-full shrink-0 ${st.swatch}`} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono tabular-nums">#{idx + 1}</span>
                            <span>{item.tag || 'Shared AIM'}</span>
                            {item.targetDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{formatShortDate(item.targetDate)}</span>
                              </>
                            )}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-words">
                            {item.title}
                          </div>
                          {item.subtitle && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                              {item.subtitle}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={() => handleMoveAim(idx, -1)}
                          disabled={idx === 0 || aimSaving}
                          aria-label="Move up"
                          className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveAim(idx, 1)}
                          disabled={idx === currentAims.length - 1 || aimSaving}
                          aria-label="Move down"
                          className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditAim(item)}
                          disabled={aimSaving}
                          aria-label="Edit AIM"
                          className="p-2 rounded-lg text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteAim(item.id)}
                          disabled={aimSaving}
                          aria-label="Delete AIM"
                          className="p-2 rounded-lg text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTool === 'leaderboards' && (
        <div className="kon-card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200/70 dark:border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50/70 dark:bg-slate-900/40">
                <th className="text-left py-3 px-5 font-semibold">Rank</th>
                <th className="text-left py-3 px-5 font-semibold">Student</th>
                <th className="text-right py-3 px-5 font-semibold">Present Days</th>
                <th className="text-right py-3 px-5 font-semibold">Lifetime Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {leaderboard.map((row, idx) => (
                <tr key={row.uid} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/25">
                  <td className="py-3.5 px-5 font-mono font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                    #{idx + 1}
                  </td>
                  <td className="py-3.5 px-5 font-semibold text-slate-900 dark:text-slate-100">{row.name}</td>
                  <td className="py-3.5 px-5 text-right font-mono tabular-nums">{row.present}</td>
                  <td className="py-3.5 px-5 text-right font-mono font-semibold tabular-nums">{row.points} pts</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTool === 'notices' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button onClick={() => setShowNoticeModal(true)} className="kon-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              Post Notice
            </button>
          </div>
          <Modal
            open={showNoticeModal}
            onClose={() => setShowNoticeModal(false)}
            title="Post Institute Notice"
            subtitle="Pinned and regular notices notify your partner in real time."
            size="md"
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!instituteId || !noticeTitle.trim() || busyNotice) return;
                setBusyNotice(true);
                const id = `not_${Date.now()}`;
                const cleanTitle = noticeTitle.trim().slice(0, 140);
                const cleanBody = noticeBody.trim().slice(0, 1000);
                try {
                  await setDoc(doc(db, `institutes/${instituteId}/notices`, id), {
                    title: cleanTitle,
                    body: cleanBody,
                    authorUid: uid,
                    authorName: myName,
                    pinned: noticePinned,
                    createdAt: new Date().toISOString(),
                  });
                  if (partner?.uid) {
                    const notified = await pushNotification(
                      partner.uid,
                      `${noticePinned ? 'Pinned Notice' : 'Institute Notice'}: ${cleanTitle}`,
                      cleanBody || `Posted by ${myName}.`,
                      'notices'
                    );
                    showToast(
                      notified
                        ? 'Notice posted and partner notified.'
                        : 'Notice posted (partner alert failed—check connection).'
                    );
                  } else {
                    showToast('Notice posted.');
                  }
                  setNoticeTitle('');
                  setNoticeBody('');
                  setNoticePinned(false);
                  setShowNoticeModal(false);
                } catch (err) {
                  handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/notices/${id}`);
                } finally {
                  setBusyNotice(false);
                }
              }}
              className="space-y-3"
            >
              <input
                required
                maxLength={140}
                value={noticeTitle}
                onChange={(e) => setNoticeTitle(e.target.value)}
                placeholder="Notice title"
                className="kon-input"
              />
              <textarea
                rows={4}
                maxLength={1000}
                value={noticeBody}
                onChange={(e) => setNoticeBody(e.target.value)}
                placeholder="Announcement details..."
                className="kon-input"
              />
              <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800">
                <label className="text-xs inline-flex items-center gap-2 text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={noticePinned}
                    onChange={(e) => setNoticePinned(e.target.checked)}
                    className="rounded accent-indigo-600"
                  />
                  Pin notice
                </label>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setShowNoticeModal(false)} className="kon-btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" disabled={busyNotice} className="kon-btn-primary disabled:opacity-50">
                    {busyNotice ? 'Posting...' : 'Post Notice'}
                  </button>
                </div>
              </div>
            </form>
          </Modal>
          <div className="kon-card divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
            {notices.length === 0 ? (
              <p className="p-8 text-xs text-center text-slate-500">No announcements posted yet.</p>
            ) : (
              notices.map((n) => (
                <div key={n.id} className="p-4 flex justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {n.pinned ? 'Pinned · ' : ''}
                      {n.title}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{n.body}</p>
                    <div className="text-[11px] text-slate-400 mt-1">
                      {n.authorName} · {formatShortDate(n.createdAt)}
                    </div>
                  </div>
                  {n.authorUid === uid && (
                    <button
                      onClick={async () => {
                        try {
                          await deleteDoc(doc(db, `institutes/${instituteId}/notices`, n.id));
                          showToast('Notice deleted.');
                        } catch (err) {
                          handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/notices/${n.id}`);
                        }
                      }}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer self-start p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {activeTool === 'achievements' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {badges.map((b) => (
            <div
              key={b.label}
              className={`kon-card p-5 transition-all ${
                b.unlocked
                  ? 'border-emerald-500/40 bg-emerald-500/[0.04]'
                  : 'opacity-65'
              }`}
            >
              <div className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {b.label}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{b.desc}</p>
              <div
                className={`text-xs font-semibold mt-3 ${
                  b.unlocked ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                }`}
              >
                {b.unlocked ? 'Unlocked' : 'Locked'}
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTool === 'streaks' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="kon-card p-6">
            <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">{s1Name}</div>
            <div className="font-mono text-3xl font-semibold mt-1 tabular-nums">
              {attendance.filter((a) => a.uid === s1Uid && a.status === 'present').length} present days
            </div>
          </div>
          <div className="kon-card p-6">
            <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">{s2Name}</div>
            <div className="font-mono text-3xl font-semibold mt-1 tabular-nums">
              {attendance.filter((a) => a.uid === s2Uid && a.status === 'present').length} present days
            </div>
          </div>
        </div>
      )}

      {activeTool === 'revisions' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Schedule spaced-repetition checks, edit chapters or confidence, or delete old logs.
            </p>
            <button
              onClick={() => {
                setEditingRev(null);
                setRevSubj('Physics');
                setRevChapter('');
                setRevConf('Medium');
                const next = new Date();
                next.setDate(next.getDate() + 7);
                setRevNextDate(getDateKey(next));
                setShowRevModal(true);
              }}
              className="kon-btn-primary shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Log Revision
            </button>
          </div>

          <Modal
            open={showRevModal}
            onClose={() => {
              setShowRevModal(false);
              setEditingRev(null);
            }}
            title={editingRev ? 'Edit Revision Log' : 'Log Revision'}
            subtitle="Track subject, chapter, confidence, and next scheduled revision date."
            size="md"
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!instituteId || !revChapter.trim() || busyRevision) return;
                setBusyRevision(true);
                const defaultNext = new Date();
                defaultNext.setDate(defaultNext.getDate() + 7);
                const nextDateKey = revNextDate || getDateKey(defaultNext);
                try {
                  if (editingRev) {
                    await updateDoc(doc(db, `institutes/${instituteId}/revisions`, editingRev.id), {
                      subject: revSubj,
                      chapter: revChapter.trim().slice(0, 120),
                      confidence: revConf,
                      nextRevisionAt: nextDateKey,
                      updatedAt: new Date().toISOString(),
                    });
                    showToast('Revision updated.');
                  } else {
                    const id = `rev_${Date.now()}`;
                    await setDoc(doc(db, `institutes/${instituteId}/revisions`, id), {
                      ownerUid: uid,
                      subject: revSubj,
                      chapter: revChapter.trim().slice(0, 120),
                      lastRevisedAt: today,
                      nextRevisionAt: nextDateKey,
                      revisionCount: 1,
                      confidence: revConf,
                      updatedAt: new Date().toISOString(),
                    });
                    showToast('Revision item logged.');
                  }
                  setRevChapter('');
                  setEditingRev(null);
                  setShowRevModal(false);
                } catch (err) {
                  handleFirestoreError(
                    err,
                    editingRev ? OperationType.UPDATE : OperationType.CREATE,
                    `institutes/${instituteId}/revisions`
                  );
                } finally {
                  setBusyRevision(false);
                }
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Subject</label>
                  <select
                    value={revSubj}
                    onChange={(e) => setRevSubj(e.target.value as Subject)}
                    className="kon-input"
                  >
                    <option value="Physics">Physics</option>
                    <option value="Chemistry">Chemistry</option>
                    <option value="Mathematics">Mathematics</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Confidence</label>
                  <select
                    value={revConf}
                    onChange={(e) => setRevConf(e.target.value as 'Low' | 'Medium' | 'High')}
                    className="kon-input"
                  >
                    <option value="Low">Low confidence</option>
                    <option value="Medium">Medium confidence</option>
                    <option value="High">High confidence</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Chapter</label>
                <input
                  required
                  maxLength={120}
                  value={revChapter}
                  onChange={(e) => setRevChapter(e.target.value)}
                  placeholder="Chapter revised"
                  className="kon-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Next Revision Date</label>
                <input
                  type="date"
                  value={revNextDate}
                  onChange={(e) => setRevNextDate(e.target.value)}
                  className="kon-input font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowRevModal(false);
                    setEditingRev(null);
                  }}
                  className="kon-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={busyRevision} className="kon-btn-primary disabled:opacity-50">
                  {busyRevision ? 'Saving...' : editingRev ? 'Save Changes' : 'Log Revision'}
                </button>
              </div>
            </form>
          </Modal>

          <div className="kon-card divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
            {revisions.filter((r) => r.ownerUid === uid).length === 0 ? (
              <p className="p-8 text-xs text-center text-slate-500">No revision logs yet.</p>
            ) : (
              revisions
                .filter((r) => r.ownerUid === uid)
                .map((r) => (
                  <div key={r.id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                        {r.chapter} ({r.subject})
                      </div>
                      <div className="text-slate-500 mt-0.5 tabular-nums">
                        Last: {formatShortDate(r.lastRevisedAt)} · Next: {formatShortDate(r.nextRevisionAt)} ·{' '}
                        {r.revisionCount}× · {r.confidence}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        disabled={busyRevision}
                        onClick={async () => {
                          if (busyRevision) return;
                          setBusyRevision(true);
                          const next = new Date();
                          next.setDate(next.getDate() + 7);
                          try {
                            await updateDoc(doc(db, `institutes/${instituteId}/revisions`, r.id), {
                              lastRevisedAt: today,
                              nextRevisionAt: getDateKey(next),
                              revisionCount: r.revisionCount + 1,
                              updatedAt: new Date().toISOString(),
                            });
                            showToast('Revision logged.');
                          } catch (err) {
                            handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/revisions/${r.id}`);
                          } finally {
                            setBusyRevision(false);
                          }
                        }}
                        className="kon-btn-secondary !py-1.5 !px-3 disabled:opacity-50"
                      >
                        Revise Again
                      </button>
                      <button
                        type="button"
                        aria-label="Edit revision"
                        onClick={() => {
                          setEditingRev(r);
                          setRevSubj(r.subject);
                          setRevChapter(r.chapter);
                          setRevConf(r.confidence);
                          setRevNextDate(r.nextRevisionAt || today);
                          setShowRevModal(true);
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete revision"
                        onClick={async () => {
                          try {
                            await deleteDoc(doc(db, `institutes/${instituteId}/revisions`, r.id));
                            showToast('Revision log deleted.');
                          } catch (err) {
                            handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/revisions/${r.id}`);
                          }
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
            )}
          </div>
        </div>
      )}

      {activeTool === 'mistakes' && (() => {
        const myMistakes = mistakes
          .filter((m) => m.ownerUid === uid)
          .filter((m) => {
            if (mistakeFilter === 'wrong') return Boolean(m.yourAnswer && m.yourAnswer.trim());
            if (mistakeFilter === 'unattempted') return !m.yourAnswer || !m.yourAnswer.trim();
            return true;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const totalMine = mistakes.filter((m) => m.ownerUid === uid);
        const wrongCount = totalMine.filter((m) => Boolean(m.yourAnswer && m.yourAnswer.trim())).length;
        const unattemptedCount = totalMine.length - wrongCount;

        const handleSyncFromTests = async () => {
          if (!instituteId || !uid) return;
          setSyncingMistakes(true);
          try {
            let added = 0;
            const existingIds = new Set(totalMine.map((m) => m.id));
            const now = new Date().toISOString();
            for (const test of tests) {
              const attempt = myAttempts[test.id];
              if (!attempt || attempt.status !== 'submitted') continue;
              for (const q of test.questions) {
                const ansIdx = attempt.answers[q.id];
                const isMissed = ansIdx === undefined || ansIdx !== q.correctIndex;
                if (!isMissed) continue;
                const mId = `mist_${test.id}_${q.id}_${uid}`.slice(0, 120);
                if (existingIds.has(mId)) continue;
                const promptText =
                  (q.prompt || '').trim() ||
                  (q.promptDiagrams?.length ? '[Diagram question]' : `Question ${q.originalNumber || q.number}`);
                const yourAnswerText =
                  ansIdx === undefined
                    ? ''
                    : (q.options[ansIdx] || '').trim() ||
                      (q.optionDiagrams?.[ansIdx]?.url ? `Option ${String.fromCharCode(65 + ansIdx)} (diagram)` : '');
                const correctAnswerText =
                  (q.options[q.correctIndex] || '').trim() ||
                  (q.optionDiagrams?.[q.correctIndex]?.url
                    ? `Option ${String.fromCharCode(65 + q.correctIndex)} (diagram)`
                    : '');
                await setDoc(doc(db, `institutes/${instituteId}/mistakes`, mId), {
                  ownerUid: uid,
                  subject: q.subject,
                  chapter: q.chapter || 'General',
                  questionText: promptText.slice(0, 1000),
                  yourAnswer: yourAnswerText.slice(0, 300),
                  correctAnswer: correctAnswerText.slice(0, 300),
                  lesson: (q.explanation || 'Review concept and re-solve without hints.').slice(0, 600),
                  sourceTestId: test.id,
                  createdAt: now,
                });
                added++;
              }
            }
            showToast(
              added > 0
                ? `Synced ${added} wrong & unattempted question(s) from your submitted tests.`
                : 'Mistakes Notebook is already up to date with all submitted tests.'
            );
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/mistakes`);
          } finally {
            setSyncingMistakes(false);
          }
        };

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="kon-seg">
                {([
                  ['all', `All (${totalMine.length})`],
                  ['wrong', `Wrong (${wrongCount})`],
                  ['unattempted', `Unattempted (${unattemptedCount})`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMistakeFilter(key)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                      mistakeFilter === key
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={syncingMistakes}
                onClick={handleSyncFromTests}
                className="kon-btn-primary"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingMistakes ? 'animate-spin' : ''}`} />
                {syncingMistakes ? 'Syncing...' : 'Sync from Tests'}
              </button>
            </div>

            {myMistakes.length === 0 ? (
              <div className="kon-card p-10 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No wrong or unattempted questions saved in this filter yet.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Click &ldquo;Sync from Tests&rdquo; to automatically pull every wrong and unattempted question from your submitted tests.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {myMistakes.map((m) => {
                  const isUnattempted = !m.yourAnswer || !m.yourAnswer.trim();
                  return (
                    <div key={m.id} className="kon-card p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">{m.subject}</span>
                          <span>·</span>
                          <span>{m.chapter}</span>
                          <span>·</span>
                          <span
                            className={`font-semibold ${
                              isUnattempted ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {isUnattempted ? 'Unattempted' : 'Wrong Answer'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="Edit takeaway lesson"
                            onClick={() => {
                              setEditingMistake(m);
                              setMistakeLessonDraft(m.lesson || '');
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Delete mistake"
                            onClick={async () => {
                              try {
                                await deleteDoc(doc(db, `institutes/${instituteId}/mistakes`, m.id));
                                showToast('Removed from Mistakes Notebook.');
                              } catch (err) {
                                handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/mistakes/${m.id}`);
                              }
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="text-sm text-slate-900 dark:text-slate-100">
                        <MathContent text={m.questionText} />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-lg p-2.5 bg-rose-500/[0.06] border border-rose-200/60 dark:border-rose-900/50">
                          <span className="font-semibold text-rose-700 dark:text-rose-400 block mb-0.5">
                            Your Response
                          </span>
                          <span className="text-slate-700 dark:text-slate-300">
                            {isUnattempted ? 'Left unattempted' : <MathContent inline text={m.yourAnswer || ''} />}
                          </span>
                        </div>
                        <div className="rounded-lg p-2.5 bg-emerald-500/[0.06] border border-emerald-200/60 dark:border-emerald-900/50">
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400 block mb-0.5">
                            Correct Answer
                          </span>
                          <span className="text-slate-700 dark:text-slate-300">
                            {m.correctAnswer ? <MathContent inline text={m.correctAnswer} /> : '—'}
                          </span>
                        </div>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50/80 dark:bg-slate-900/50 rounded-lg p-3 border border-slate-200/60 dark:border-slate-800">
                        <strong className="text-slate-800 dark:text-slate-200">Key Takeaway:</strong>{' '}
                        {m.lesson ? <MathContent inline text={m.lesson} /> : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <Modal
              open={Boolean(editingMistake)}
              onClose={() => setEditingMistake(null)}
              title="Edit Mistake Takeaway"
              subtitle={editingMistake ? `${editingMistake.subject} · ${editingMistake.chapter}` : ''}
              size="md"
            >
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!editingMistake || !instituteId || busyMistake) return;
                  setBusyMistake(true);
                  try {
                    await updateDoc(doc(db, `institutes/${instituteId}/mistakes`, editingMistake.id), {
                      lesson: mistakeLessonDraft.trim().slice(0, 600),
                    });
                    setEditingMistake(null);
                    showToast('Takeaway updated.');
                  } catch (err) {
                    handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/mistakes/${editingMistake.id}`);
                  } finally {
                    setBusyMistake(false);
                  }
                }}
                className="space-y-3"
              >
                <textarea
                  rows={4}
                  maxLength={600}
                  value={mistakeLessonDraft}
                  onChange={(e) => setMistakeLessonDraft(e.target.value)}
                  placeholder="Write what concept you missed and how to avoid it next time..."
                  className="kon-input"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditingMistake(null)} className="kon-btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" disabled={busyMistake} className="kon-btn-primary disabled:opacity-50">
                    {busyMistake ? 'Saving...' : 'Save Lesson'}
                  </button>
                </div>
              </form>
            </Modal>
          </div>
        );
      })()}

      {activeTool === 'targets' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button onClick={() => setShowTargetModal(true)} className="kon-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              Add Question Target
            </button>
          </div>
          <Modal
            open={showTargetModal}
            onClose={() => setShowTargetModal(false)}
            title="Add Personal Questions Target"
            subtitle="Set a question count goal and track your progress."
            size="md"
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!instituteId || !targetTitle.trim() || busyTarget) return;
                setBusyTarget(true);
                const id = `tgt_${Date.now()}`;
                const now = new Date().toISOString();
                const safeTarget = Number.isFinite(targetVal) ? Math.max(1, Math.round(targetVal)) : 100;
                try {
                  await setDoc(doc(db, `institutes/${instituteId}/targets`, id), {
                    ownerUid: uid,
                    title: targetTitle.trim().slice(0, 140),
                    currentValue: 0,
                    targetValue: safeTarget,
                    unit: 'questions',
                    status: 'active',
                    createdAt: now,
                    updatedAt: now,
                  });
                  setTargetTitle('');
                  setTargetVal(100);
                  setShowTargetModal(false);
                  showToast('Question target created.');
                } catch (err) {
                  handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/targets/${id}`);
                } finally {
                  setBusyTarget(false);
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Target Name</label>
                <input
                  required
                  value={targetTitle}
                  onChange={(e) => setTargetTitle(e.target.value)}
                  placeholder="e.g. Electrostatics PYQs"
                  className="kon-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Total Questions</label>
                <input
                  type="number"
                  min={1}
                  value={targetVal}
                  onChange={(e) => setTargetVal(Number(e.target.value))}
                  className="kon-input font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                <button type="button" onClick={() => setShowTargetModal(false)} className="kon-btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={busyTarget} className="kon-btn-primary disabled:opacity-50">
                  {busyTarget ? 'Saving...' : 'Save Target'}
                </button>
              </div>
            </form>
          </Modal>
          <div className="space-y-3">
            {targets.filter((t) => t.ownerUid === uid).map((t) => {
              const pct = Math.min(100, Math.round((t.currentValue / Math.max(1, t.targetValue)) * 100));
              return (
                <div key={t.id} className="kon-card p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.title}</div>
                      <div className="text-xs font-mono text-slate-500 mt-0.5 tabular-nums">
                        {t.currentValue} / {t.targetValue} {t.unit} ({pct}%)
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        disabled={busyTarget}
                        onClick={async () => {
                          if (busyTarget) return;
                          setBusyTarget(true);
                          try {
                            await updateDoc(doc(db, `institutes/${instituteId}/targets`, t.id), {
                              currentValue: Math.min(t.targetValue, t.currentValue + 1),
                              status: t.currentValue + 1 >= t.targetValue ? 'achieved' : 'active',
                              updatedAt: new Date().toISOString(),
                            });
                          } catch (err) {
                            handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/targets/${t.id}`);
                          } finally {
                            setBusyTarget(false);
                          }
                        }}
                        className="kon-btn-secondary !py-1 !px-3 disabled:opacity-50"
                      >
                        +1
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            await deleteDoc(doc(db, `institutes/${instituteId}/targets`, t.id));
                            showToast('Question target deleted.');
                          } catch (err) {
                            handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/targets/${t.id}`);
                          }
                        }}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer p-1"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400 progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTool === 'notifications' && (
        <div className="space-y-4">
          {/* Segmented Sub-Navigation */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="kon-seg self-start">
              <button
                type="button"
                onClick={() => setNotifTab('inbox')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  notifTab === 'inbox'
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Inbox &amp; History {notifUnreadCount > 0 ? `(${notifUnreadCount})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setNotifTab('settings')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  notifTab === 'settings'
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Settings &amp; Testing
              </button>
            </div>

            {inIframe && (
              <a
                href={currentTabUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="kon-btn-secondary self-start sm:self-auto"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open in New Tab
              </a>
            )}
          </div>

          {/* Honest Inline Feedback Banner */}
          {notifFeedback && (
            <div
              role="status"
              className={`kon-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                notifFeedback.delivered
                  ? 'border-emerald-500/40 bg-emerald-500/[0.06] text-emerald-900 dark:text-emerald-200'
                  : 'border-amber-500/40 bg-amber-500/[0.07] text-amber-950 dark:text-amber-200'
              }`}
            >
              <span className="leading-relaxed">{notifFeedback.message}</span>
              <div className="flex items-center gap-2 shrink-0">
                {notifFeedback.needsNewTab && (
                  <a
                    href={currentTabUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold underline"
                  >
                    Open in New Tab
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  onClick={() => setNotifFeedback(null)}
                  className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                  aria-label="Dismiss message"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {notifTab === 'inbox' ? (
            <div className="space-y-4">
              {/* Quick Actions & Filter Bar */}
              <div className="kon-card p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {notifUnreadCount}
                    </span>{' '}
                    unread ·{' '}
                    <span className="font-mono tabular-nums">{myNotifs.length}</span> total saved in Firestore
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleNotifAction('test-self-inapp', () => sendTestInAppNotification('self'))}
                      disabled={Boolean(notifActionBusy)}
                      className="kon-btn-secondary !py-1.5 !px-3"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {notifActionBusy === 'test-self-inapp' ? 'Sending...' : 'Test In-App (Me)'}
                    </button>
                    <button
                      onClick={() => handleNotifAction('test-partner-inapp', () => sendTestInAppNotification('partner'))}
                      disabled={Boolean(notifActionBusy) || !partner?.uid}
                      title={!partner?.uid ? 'Share your invite code so your partner can join first' : undefined}
                      className="kon-btn-secondary !py-1.5 !px-3 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {notifActionBusy === 'test-partner-inapp' ? 'Sending...' : 'Ping Partner'}
                    </button>
                    {notifUnreadCount > 0 && (
                      <button onClick={markAllNotificationsRead} className="kon-btn-primary !py-1.5 !px-3">
                        <CheckCheck className="w-3.5 h-3.5" />
                        Mark all read
                      </button>
                    )}
                    {myNotifs.length > 0 &&
                      (confirmRemoveAllNotifs ? (
                        <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl border border-rose-500/40 bg-rose-500/[0.08] text-xs">
                          <span className="text-rose-700 dark:text-rose-300 font-medium">
                            Remove all {myNotifs.length}?
                          </span>
                          <button
                            type="button"
                            disabled={notifActionBusy === 'remove-all'}
                            onClick={async () => {
                              setNotifActionBusy('remove-all');
                              try {
                                await removeAllNotifications();
                                setConfirmRemoveAllNotifs(false);
                              } finally {
                                setNotifActionBusy(null);
                              }
                            }}
                            className="font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer disabled:opacity-50"
                          >
                            {notifActionBusy === 'remove-all' ? 'Removing...' : 'Yes'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveAllNotifs(false)}
                            className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveAllNotifs(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove all notifications
                        </button>
                      ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  {(['all', 'unread', 'tasks', 'tests', 'notices', 'attendance', 'doubts', 'system'] as const).map(
                    (f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setNotifFilter(f)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                          notifFilter === f
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {f}
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* History List */}
              <div className="kon-card divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
                {filteredNotifs.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <Bell className="w-5 h-5 text-slate-300 dark:text-slate-600 mx-auto" />
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {notifFilter === 'all'
                        ? 'No notifications in your inbox yet.'
                        : `No ${notifFilter} notifications found.`}
                    </p>
                  </div>
                ) : (
                  filteredNotifs.map((n) => (
                    <div
                      key={n.id}
                      className={`p-4 flex items-start justify-between gap-3 transition-colors ${
                        n.read
                          ? 'opacity-75 hover:opacity-100'
                          : 'bg-indigo-50/35 dark:bg-indigo-950/20'
                      }`}
                    >
                      <div className="text-xs min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-semibold ${
                              n.read ? 'text-slate-600 dark:text-slate-300' : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {n.title}
                          </span>
                          {!n.read && (
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                              Unread
                            </span>
                          )}
                        </div>
                        <div className="text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{n.body}</div>
                        <div className="text-[11px] text-slate-400 mt-1.5 tabular-nums capitalize">
                          {formatDateTime(n.createdAt)} · {n.category}
                        </div>
                      </div>
                      <button
                        onClick={() => toggleNotificationRead(n.id, !n.read)}
                        className="kon-btn-secondary !py-1.5 !px-2.5 text-[11px] shrink-0"
                        title={n.read ? 'Mark as unread' : 'Mark as read'}
                      >
                        {n.read ? <Mail className="w-3.5 h-3.5" /> : <MailOpen className="w-3.5 h-3.5" />}
                        <span className="hidden sm:inline">{n.read ? 'Mark unread' : 'Mark read'}</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Honest Environment & Delivery Status Grid */}
              <div className="kon-card p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                      Delivery Channels &amp; Status
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                      In-app alerts always work inside the preview frame and after deployment. Browser push notifications are requested only when you click Enable Notifications outside an embedded frame.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">In-App Inbox</div>
                    <div
                      className={`font-semibold mt-1 ${
                        isOnline ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {isOnline ? 'Active (Firestore real-time)' : 'Offline (paused until reconnect)'}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Viewing Context</div>
                    <div
                      className={`font-semibold mt-1 ${
                        inIframe
                          ? 'text-amber-600 dark:text-amber-400'
                          : isSecureContext
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {inIframe
                        ? 'Embedded preview frame'
                        : isSecureContext
                        ? 'Standalone HTTPS tab'
                        : 'Non-HTTPS (push unavailable)'}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Browser Permission</div>
                    <div className="font-semibold mt-1 text-slate-900 dark:text-slate-100 capitalize">
                      {browserNotifPermission === 'default' ? 'Not requested' : browserNotifPermission}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Service Worker</div>
                    <div className="font-semibold mt-1 text-slate-900 dark:text-slate-100">{swStatusLabel}</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">FCM Push Token</div>
                    <div className="font-semibold mt-1 text-slate-900 dark:text-slate-100">{fcmStatusLabel}</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Closed-Tab Push Server</div>
                    <div
                      className={`font-semibold mt-1 ${
                        serverPushStatus.backgroundPushServerConfigured
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {serverPushStatus.backgroundPushServerConfigured
                        ? 'Configured'
                        : 'Not configured (open-tab alerts active)'}
                    </div>
                  </div>
                </div>

                {fcmMessage && (
                  <p className="text-xs text-slate-600 dark:text-slate-400 bg-slate-100/80 dark:bg-slate-800/60 rounded-xl px-3.5 py-2.5 leading-relaxed">
                    {fcmMessage}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    onClick={() => handleNotifAction('enable', enableBrowserNotifications)}
                    disabled={Boolean(notifActionBusy)}
                    className="kon-btn-primary"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    {notifActionBusy === 'enable'
                      ? 'Checking...'
                      : browserNotifPermission === 'granted'
                      ? 'Refresh Push Setup'
                      : 'Enable Notifications'}
                  </button>
                  <button
                    onClick={() => handleNotifAction('test-browser', sendTestBrowserNotification)}
                    disabled={Boolean(notifActionBusy)}
                    className="kon-btn-secondary"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Test Browser Alert
                  </button>
                  <button
                    onClick={() => handleNotifAction('test-self-inapp', () => sendTestInAppNotification('self'))}
                    disabled={Boolean(notifActionBusy)}
                    className="kon-btn-secondary"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    Test In-App Alert
                  </button>
                  <button
                    onClick={() => handleNotifAction('test-partner-inapp', () => sendTestInAppNotification('partner'))}
                    disabled={Boolean(notifActionBusy) || !partner?.uid}
                    className="kon-btn-secondary disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Test Partner Alert
                  </button>
                </div>

                {inIframe && (
                  <div className="rounded-xl border border-amber-400/40 bg-amber-500/[0.08] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <span className="text-amber-950 dark:text-amber-200 leading-relaxed">
                      The embedded preview frame blocks native browser notification prompts. Open this app in its own tab to grant permission and test browser push notifications.
                    </span>
                    <a
                      href={currentTabUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-semibold text-amber-950 dark:text-amber-100 underline whitespace-nowrap shrink-0"
                    >
                      Open in New Tab
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>

              {/* Per-Student Notification Preferences */}
              <div className="kon-card p-5 space-y-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    Your Notification Preferences
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Saved privately to your account in Firestore.
                  </p>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {(
                    [
                      { key: 'inAppToasts', label: 'In-app live banners', desc: 'Slide-in alerts inside the app (works in preview & desktop)' },
                      { key: 'browserAlerts', label: 'Browser pop-up alerts', desc: 'Native OS/browser notifications when permitted outside preview' },
                      { key: 'tasks', label: 'Tasks & shared invitations', desc: 'New shared task invites, accepts, declines, and edit approvals' },
                      { key: 'tests', label: 'Test Centre alerts', desc: 'Published mock tests and partner submissions' },
                      { key: 'notices', label: 'Institute notices', desc: 'New and pinned announcements from the Notice Board' },
                      { key: 'attendance', label: 'Attendance approvals', desc: 'Correction requests and approval updates' },
                      { key: 'doubts', label: 'Doubt Room', desc: 'New questions and partner replies' },
                      { key: 'system', label: 'System & deletion requests', desc: 'Dual-approval Delete All Data requests and test pings' },
                    ] as { key: keyof NotificationPreferences; label: string; desc: string }[]
                  ).map((item) => {
                    const checked = Boolean(notifPrefs[item.key]);
                    return (
                      <label
                        key={item.key}
                        className="py-3 flex items-center justify-between gap-4 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {item.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {item.desc}
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          onClick={() => void updateNotifPrefs({ [item.key]: !checked })}
                          className={`relative w-10 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${
                            checked ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span
                            className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                              checked ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* HTTPS Deployment Note */}
              <div className="kon-card p-5 space-y-2 text-xs text-slate-600 dark:text-slate-400">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Deployed HTTPS &amp; Background Push Notes
                </div>
                <p className="leading-relaxed">
                  The root-scope service worker (<code className="font-mono text-[11px]">/firebase-messaging-sw.js</code>) is served at <code className="font-mono text-[11px]">scope: /</code> so deployed HTTPS builds can receive push payloads even when the tab is closed. To activate FCM registration tokens, add your Firebase Web Push Certificate key as <code className="font-mono text-[11px]">VITE_FIREBASE_VAPID_KEY</code> in environment settings. Sending push messages while a student&apos;s browser is completely closed also requires a server-side Cloud Function or FCM sender credential—until configured, Firestore inbox &amp; live alerts stay 100% real-time whenever the app is open.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTool === 'archive' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="kon-card p-5 space-y-2">
            <h3 className="font-display text-sm font-semibold">
              Archived Villains ({villains.filter((v) => v.status === 'archived').length})
            </h3>
            {villains.filter((v) => v.status === 'archived').length === 0 ? (
              <p className="text-slate-500">No archived villains yet.</p>
            ) : (
              villains
                .filter((v) => v.status === 'archived')
                .map((v) => (
                  <div key={v.id} className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    {v.name} · {formatShortDate(v.endDate)}
                  </div>
                ))
            )}
          </div>
          <div className="kon-card p-5 space-y-2">
            <h3 className="font-display text-sm font-semibold">Weekly Reports ({reports.length})</h3>
            {reports.length === 0 ? (
              <p className="text-slate-500">No reports generated yet.</p>
            ) : (
              reports.map((r) => (
                <div key={r.id} className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  Week {formatShortDate(r.startDate)} — {formatShortDate(r.endDate)}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {activeTool === 'export' && (
        <div className="kon-card p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Export Institute Data
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Download a colorful multi-section PDF report containing both students&apos; real records, or save a raw JSON / CSV backup.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => setShowPdfModal(true)}
              className="kon-btn-primary"
            >
              <FileText className="w-4 h-4" />
              Download Data PDF
            </button>
            <button
              onClick={() => {
                downloadFile(
                  `kon-air-backup-${today}.json`,
                  JSON.stringify(
                    { institute, tasks, villains, penaltyLogs, attendance, syllabus, backlogs, reports, notices, revisions, mistakes, targets, events, doubts },
                    null,
                    2
                  ),
                  'application/json'
                );
                showToast('Downloaded JSON backup.');
              }}
              className="kon-btn-secondary"
            >
              Export Full JSON Backup
            </button>
            <button
              onClick={() => {
                const header = 'Date,Title,Scope,Priority,Points\n';
                const rows = tasks
                  .map(
                    (t) =>
                      `"${t.dateKey}","${t.title.replace(/"/g, '""')}","${t.scope}","${t.priority}",${t.points}`
                  )
                  .join('\n');
                downloadFile(`kon-air-tasks-${today}.csv`, header + rows, 'text/csv');
                showToast('Downloaded Tasks CSV.');
              }}
              className="kon-btn-secondary"
            >
              Export Tasks CSV
            </button>
          </div>

          <Modal
            open={showPdfModal}
            onClose={() => setShowPdfModal(false)}
            title="Download Data PDF"
            subtitle="Choose which sections to include in the colorful PROJECT AIR 1:2 report for both students."
            size="lg"
            footer={
              <>
                <button type="button" onClick={() => setShowPdfModal(false)} className="kon-btn-secondary">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={exportingPdf || selectedExportTabs.length === 0}
                  onClick={() => {
                    setExportingPdf(true);
                    try {
                      const file = generateInstitutePdf({
                        selectedTabs: selectedExportTabs,
                        institute,
                        members,
                        tasks,
                        villains,
                        penaltyLogs,
                        attendance,
                        syllabus,
                        backlogs,
                        tests,
                        myAttempts,
                        partnerAttempts,
                        doubts,
                        events,
                        revisions,
                        mistakes,
                        targets,
                        notices,
                        reports,
                      });
                      setShowPdfModal(false);
                      showToast(`Downloaded ${file}`);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'PDF export failed.');
                    } finally {
                      setExportingPdf(false);
                    }
                  }}
                  className="kon-btn-primary"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {exportingPdf ? 'Generating PDF...' : `Generate PDF (${selectedExportTabs.length})`}
                </button>
              </>
            }
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  {selectedExportTabs.length} of {EXPORT_TAB_OPTIONS.length} sections selected
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedExportTabs(EXPORT_TAB_OPTIONS.map((o) => o.key))}
                    className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline cursor-pointer"
                  >
                    Select All
                  </button>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  <button
                    type="button"
                    onClick={() => setSelectedExportTabs([])}
                    className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-semibold hover:underline cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {EXPORT_TAB_OPTIONS.map((opt) => {
                  const checked = selectedExportTabs.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition-colors ${
                        checked
                          ? 'border-indigo-500/60 bg-indigo-500/[0.06]'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedExportTabs((prev) =>
                            prev.includes(opt.key) ? prev.filter((k) => k !== opt.key) : [...prev, opt.key]
                          )
                        }
                        className="mt-0.5 rounded accent-indigo-600"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{opt.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{opt.desc}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          </Modal>
        </div>
      )}

      {activeTool === 'settings' && (
        <div className="space-y-4">
          {/* Display Name */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (savingName) return;
              setSavingName(true);
              try {
                await updateDisplayName(nameDraft);
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Unable to update name.');
              } finally {
                setSavingName(false);
              }
            }}
            className="kon-card p-5 space-y-3"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Your Display Name
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              You can only edit your own display name. Your partner updates theirs from their own Google account.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={80}
                placeholder="Enter your actual name"
                className="kon-input flex-1"
              />
              <button type="submit" disabled={savingName} className="kon-btn-primary disabled:opacity-50">
                {savingName ? 'Saving...' : 'Save Name'}
              </button>
            </div>
          </form>

          {/* Appearance Theme Toggle (kept here, removed from header) */}
          <div className="kon-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Appearance Theme</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Current: {theme === 'light' ? 'Light Theme' : 'Dark Theme'}
              </div>
            </div>
            <button onClick={toggleTheme} className="kon-btn-secondary self-start sm:self-auto">
              {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
              Switch to {theme === 'light' ? 'Dark' : 'Light'}
            </button>
          </div>

          {/* Browser / Device Notification Permission */}
          <div className="kon-card p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Bell className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  Notification Permissions
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Status: <strong className="text-slate-700 dark:text-slate-200">{notifStatusLabel}</strong>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {inIframe ? (
                  <a
                    href={currentTabUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="kon-btn-secondary"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in New Tab
                  </a>
                ) : browserNotifPermission !== 'granted' ? (
                  <button
                    onClick={async () => {
                      const res = await enableBrowserNotifications();
                      showToast(res.message);
                    }}
                    disabled={browserNotifPermission === 'unsupported'}
                    className="kon-btn-primary"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    Enable Notifications
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => toggleBrowserNotifsEnabled(!browserNotifsEnabled)}
                      className="kon-btn-secondary"
                    >
                      {browserNotifsEnabled ? (
                        <BellOff className="w-3.5 h-3.5" />
                      ) : (
                        <Bell className="w-3.5 h-3.5" />
                      )}
                      {browserNotifsEnabled ? 'Turn Off' : 'Turn On'}
                    </button>
                    <button
                      onClick={async () => {
                        const res = await sendTestBrowserNotification();
                        showToast(res.message);
                      }}
                      className="kon-btn-primary"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send Test
                    </button>
                  </>
                )}
                <button
                  onClick={() => {
                    setActiveTool('notifications');
                    setNotifTab('settings');
                  }}
                  className="kon-btn-secondary"
                >
                  Manage Preferences
                </button>
              </div>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              In-app notifications are always active for shared task invitations, edit requests, attendance approvals, test alerts, notices, doubts, and Delete All Data requests. Native browser push alerts require a standalone HTTPS tab outside the embedded preview frame.
            </p>
          </div>

          {/* Total App Data Size */}
          <div className="kon-card p-5 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-sky-500/12 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                <HardDrive className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Total App Data Size
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Live footprint across tasks, villains, tests, syllabus, doubts, notices, logs &amp; reports.
                </div>
              </div>
            </div>
            <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
              {formatBytes(totalDataSizeBytes)}
            </div>
          </div>

          {/* Invite Code (ONLY shown here in Settings) */}
          {institute && (
            <div className="kon-card p-5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Institute Invitation Code
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Shown exclusively inside Settings for privacy.
                </div>
                <div className="font-mono text-lg font-bold tracking-widest mt-1 text-slate-900 dark:text-slate-100">
                  {institute.inviteCode}
                </div>
              </div>
              <button
                onClick={() => {
                  navigator.clipboard?.writeText(institute.inviteCode);
                  showToast('Invite code copied.');
                }}
                className="kon-btn-secondary"
              >
                <Copy className="w-3.5 h-3.5" /> Copy
              </button>
            </div>
          )}

          {/* Exit / Join Institute (Dual Approval) */}
          <div className="kon-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Institute Membership (Exit / Join)
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-xl">
                  Exit this institute or request to switch/join another institute using an invite code.{' '}
                  {hasPartner
                    ? 'Both students must approve membership changes before they activate.'
                    : 'No partner is currently connected.'}
                </p>
              </div>
              {(!membershipRequest || membershipRequest.status === 'cancelled') && (
                <div className="flex flex-wrap gap-2 self-start shrink-0">
                  <button onClick={() => setShowJoinModal(true)} className="kon-btn-secondary">
                    <UserPlus className="w-3.5 h-3.5" />
                    Join Institute
                  </button>
                  <button
                    onClick={() => setShowExitModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-amber-400/70 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors cursor-pointer"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                    Exit Institute
                  </button>
                </div>
              )}
            </div>

            {membershipRequest && (membershipRequest.status === 'pending' || membershipRequest.status === 'approved') && (
              <div className="rounded-xl border border-amber-400/40 dark:border-amber-700/50 bg-amber-500/[0.08] p-4 space-y-3 text-xs">
                <div className="font-semibold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {membershipRequest.type === 'exit' ? 'Exit Institute' : 'Join / Switch Institute'} —{' '}
                  {membershipRequest.status === 'approved'
                    ? 'Approved — Ready to Finalize'
                    : hasPartner
                    ? 'Waiting for partner approval'
                    : 'Partner unavailable — ready to finish solo'}
                </div>
                <div className="text-amber-900/80 dark:text-amber-300/80">
                  Requested by <strong>{membershipRequest.requestedByName}</strong>
                  {membershipRequest.targetInviteCode ? ` · Code: ${membershipRequest.targetInviteCode}` : ''}
                  {membershipRequest.reason ? ` · Reason: ${membershipRequest.reason}` : ''}
                </div>
                <div className="flex flex-wrap gap-2">
                  {membershipRequest.status === 'pending' && (!membershipRequest.approvals?.[uid] || !hasPartner) && (
                    <button
                      disabled={membershipBusy}
                      onClick={async () => {
                        setMembershipBusy(true);
                        try {
                          await approveMembershipChange(false);
                        } finally {
                          setMembershipBusy(false);
                        }
                      }}
                      className="kon-btn-primary"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {hasPartner ? 'Approve Request' : 'Complete Request (Solo)'}
                    </button>
                  )}
                  {membershipRequest.status === 'pending' &&
                    hasPartner &&
                    membershipRequest.approvals?.[uid] &&
                    membershipRequest.type === 'exit' &&
                    membershipRequest.requestedBy === uid && (
                      <button
                        disabled={membershipBusy}
                        onClick={async () => {
                          setMembershipBusy(true);
                          try {
                            await approveMembershipChange(true);
                          } finally {
                            setMembershipBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        Partner Unavailable — Complete My Exit
                      </button>
                    )}
                  {membershipRequest.status === 'pending' &&
                    hasPartner &&
                    membershipRequest.approvals?.[uid] &&
                    membershipRequest.type === 'join' && (
                      <button
                        disabled={membershipBusy}
                        onClick={async () => {
                          setMembershipBusy(true);
                          try {
                            await approveMembershipChange(true);
                          } finally {
                            setMembershipBusy(false);
                          }
                        }}
                        className="kon-btn-secondary"
                      >
                        Partner Banned / Unavailable? Retry
                      </button>
                    )}
                  {membershipRequest.status === 'approved' &&
                    membershipRequest.type === 'exit' &&
                    membershipRequest.requestedBy === uid && (
                      <button
                        disabled={membershipBusy}
                        onClick={async () => {
                          setMembershipBusy(true);
                          try {
                            await executeApprovedExit();
                          } finally {
                            setMembershipBusy(false);
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Complete Exit Now
                      </button>
                    )}
                  <button
                    disabled={membershipBusy}
                    onClick={cancelMembershipChange}
                    className="kon-btn-secondary"
                  >
                    Cancel Request
                  </button>
                </div>
              </div>
            )}

            <Modal
              open={showExitModal}
              onClose={() => setShowExitModal(false)}
              title="Exit Institute?"
              subtitle={
                hasPartner
                  ? 'Your partner will receive an approval notification before your exit completes.'
                  : 'You will return to the onboarding screen where you can create or join another institute.'
              }
              size="sm"
            >
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setMembershipBusy(true);
                  try {
                    await requestMembershipChange('exit', { reason: exitReasonDraft.trim() });
                    setExitReasonDraft('');
                    setShowExitModal(false);
                  } finally {
                    setMembershipBusy(false);
                  }
                }}
                className="space-y-3"
              >
                <textarea
                  rows={3}
                  value={exitReasonDraft}
                  onChange={(e) => setExitReasonDraft(e.target.value)}
                  placeholder="Optional reason for exiting..."
                  className="kon-input"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowExitModal(false)} className="kon-btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" disabled={membershipBusy} className="kon-btn-primary">
                    {hasPartner ? 'Send Exit Request' : 'Exit Now'}
                  </button>
                </div>
              </form>
            </Modal>

            <Modal
              open={showJoinModal}
              onClose={() => setShowJoinModal(false)}
              title="Join / Switch Institute"
              subtitle="Enter the 6-character invitation code of the institute you want to join."
              size="sm"
            >
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!joinCodeDraft.trim()) return;
                  setMembershipBusy(true);
                  try {
                    await requestMembershipChange('join', {
                      inviteCode: joinCodeDraft.trim().toUpperCase(),
                    });
                    setJoinCodeDraft('');
                    setShowJoinModal(false);
                  } finally {
                    setMembershipBusy(false);
                  }
                }}
                className="space-y-3"
              >
                <input
                  required
                  maxLength={12}
                  value={joinCodeDraft}
                  onChange={(e) => setJoinCodeDraft(e.target.value.toUpperCase())}
                  placeholder="INVITE CODE"
                  className="kon-input font-mono tracking-widest text-center uppercase"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowJoinModal(false)} className="kon-btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" disabled={membershipBusy} className="kon-btn-primary">
                    {hasPartner ? 'Request Approval' : 'Join Institute'}
                  </button>
                </div>
              </form>
            </Modal>
          </div>

          {/* Danger Zone: Delete All Data */}
          <div className="kon-card p-5 border-rose-300/60 dark:border-rose-900/60 bg-rose-500/[0.03] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-rose-700 dark:text-rose-400 flex items-center gap-2">
                  <Trash2 className="w-4 h-4" />
                  Delete All Data
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
                  Permanently deletes all tasks, targets, villains, penalty logs, attendance, syllabus records, backlogs, tests, test results, doubts, notes, mistakes, revisions, calendar events, reports, notices, notifications, custom settings, and local cached data.{' '}
                  {hasPartner
                    ? 'Requires approval from both students before permanent deletion runs.'
                    : 'Only one student is currently in this institute, so confirmation will permanently delete immediately.'}
                </p>
              </div>
              {!pendingReset && !incompleteReset && (
                <button
                  onClick={() => {
                    setResetError(null);
                    setConfirmResetModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl border border-rose-400/70 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white hover:border-rose-600 transition-colors cursor-pointer whitespace-nowrap self-start"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete All Data
                </button>
              )}
            </div>

            {resetError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span>{resetError}</span>
              </div>
            )}

            {incompleteReset && (
              <div className="rounded-xl border border-rose-400/50 bg-rose-500/[0.09] p-4 space-y-3">
                <div className="text-xs text-rose-950 dark:text-rose-200 font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  {(resetRequest?.clearedBy || []).length === 0
                    ? 'Delete All Data Approved — Ready to Permanently Wipe All Data'
                    : 'Previous Delete All Data Did Not Finish — Retry Required'}
                </div>
                <p className="text-xs text-rose-900/80 dark:text-rose-200/80 leading-relaxed">
                  {(resetRequest?.clearedBy || []).length === 0
                    ? 'Approval is in place. Tap below to permanently erase all cloud records, counters, and local caches.'
                    : 'Some cloud records may still remain on the server. Tap Retry to finish verifying and permanently clearing all records.'}
                </p>
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => void handleConfirmRequestReset()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {resetBusy
                    ? 'Deleting...'
                    : (resetRequest?.clearedBy || []).length === 0
                    ? 'Execute Delete All Data Now'
                    : 'Retry Delete All Data'}
                </button>
              </div>
            )}

            {pendingReset && (
              <div className="rounded-xl border border-amber-400/40 dark:border-amber-700/50 bg-amber-500/[0.08] p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs">
                    <div className="font-semibold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Approval Pending — Requested by {resetRequest?.requestedByName}
                    </div>
                    <div className="text-amber-900/80 dark:text-amber-300/80 mt-0.5 tabular-nums">
                      Started {resetRequest ? formatDateTime(resetRequest.createdAt) : ''}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                    <span className="font-medium truncate">{s1Name}</span>
                    <span
                      className={`font-semibold shrink-0 ml-2 ${
                        s1ApprovedReset
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {s1ApprovedReset ? 'Approved' : 'Waiting'}
                    </span>
                  </div>
                  {hasPartner && (
                    <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                      <span className="font-medium truncate">{s2Name}</span>
                      <span
                        className={`font-semibold shrink-0 ml-2 ${
                          s2ApprovedReset
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {s2ApprovedReset ? 'Approved' : 'Waiting'}
                      </span>
                    </div>
                  )}
                </div>

                {!hasPartner && (
                  <p className="text-xs text-amber-900/85 dark:text-amber-200/90">
                    No second student is currently connected to this institute. You can finish Delete All Data directly.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {(!iApprovedReset || !hasPartner) && (
                    <button
                      onClick={() => void handleApproveReset(false)}
                      disabled={resetBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {resetBusy
                        ? 'Deleting...'
                        : !hasPartner
                        ? 'Complete Delete All Data (Solo)'
                        : 'Approve & Delete All Data'}
                    </button>
                  )}
                  {hasPartner && iApprovedReset && (
                    <button
                      type="button"
                      onClick={() => void handleApproveReset(true)}
                      disabled={resetBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {resetBusy ? 'Checking...' : 'Partner Unavailable / Banned? Complete Now'}
                    </button>
                  )}
                  <button
                    onClick={cancelFullReset}
                    disabled={resetBusy}
                    className="kon-btn-secondary"
                  >
                    Cancel Request
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sign Out */}
          <div className="kon-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Signed in as <strong className="text-slate-800 dark:text-slate-200">{userDoc?.email || user?.email}</strong>
            </div>
            <button
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer self-start sm:self-auto"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Delete All Data Confirmation Modal */}
      <Modal
        open={confirmResetModal}
        onClose={() => {
          if (!resetBusy) setConfirmResetModal(false);
        }}
        title="Delete All Data"
        subtitle="Permanent action — this cannot be undone."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmResetModal(false)}
              disabled={resetBusy}
              className="kon-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmRequestReset}
              disabled={resetBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {resetBusy ? 'Deleting...' : 'Delete All Data'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/25">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <p className="text-xs text-rose-900 dark:text-rose-200 leading-relaxed font-medium">
              All application data will be permanently deleted, including tasks, targets, tests and results, questions and answers, notes, mistakes, revisions, points, scores, progress, attendance, villain records, shared and personal records, custom settings, and local cached data.
            </p>
          </div>
          {hasPartner && (
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Because both <strong>{s1Name}</strong> and <strong>{s2Name}</strong> share this institute, clicking <strong>Delete All Data</strong> sends a confirmation request to your partner. Deletion executes once both approve.
            </p>
          )}
          {resetError && (
            <p className="text-xs text-rose-700 dark:text-rose-300 font-medium bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5">
              {resetError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
