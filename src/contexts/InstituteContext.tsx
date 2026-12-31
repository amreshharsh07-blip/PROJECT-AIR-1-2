import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from '../lib/firebase';
import {
  AttendanceDoc,
  BacklogDoc,
  CalendarEventDoc,
  DoubtDoc,
  InstituteDoc,
  JournalDoc,
  MemberDoc,
  MembershipRequestDoc,
  MistakeDoc,
  NoticeDoc,
  NotificationDoc,
  NotificationPreferences,
  PenaltyLogDoc,
  ResetRequestDoc,
  RevisionDoc,
  StudyRoomStateDoc,
  SyllabusDoc,
  TargetDoc,
  TaskDoc,
  TestAttemptDoc,
  TestPaperDoc,
  UserDoc,
  VillainAccent,
  VillainDoc,
  VillainRequestDoc,
  WeeklyReportDoc,
} from '../lib/types';
import {
  DEFAULT_COUNTDOWNS,
  DEFAULT_SCHOOL_SCHEDULE,
  DEFAULT_SYLLABUS_CHECKPOINTS,
  JEE_SYLLABUS_TEMPLATE,
} from '../lib/constants';
import {
  DEFAULT_NOTIF_PREFS,
  FcmSetupStatus,
  SwStatus,
  detectNotificationEnvironment,
  initializeFcmMessaging,
  isCategoryEnabled,
  normalizeNotifPrefs,
  registerMessagingServiceWorker,
  showLocalBrowserNotification,
} from '../lib/notifications';
import { clearBrowserAppStorage } from '../lib/storageCleanup';
import { deleteInstituteDoubtMedia } from '../lib/doubtMedia';
import { deleteInstituteTestMedia } from '../lib/testMedia';
import {
  isDeletionInProgressStatus,
  shouldAutoGenerateWeeklyReport,
  shouldAutoMarkYesterdayAbsent,
  summarizeDeletionFailures,
} from '../lib/deletionGuard';
import {
  canCompletePendingRequestSolo,
  computeInstituteRemovalPatch,
  hasVerifiedInstituteMembership,
  isAccountRestricted,
  isFirestorePermissionDenied,
  isOwnerAdminAccount,
  shouldMarkResetCompleted,
  shouldReopenInviteForInstitute,
} from '../lib/admin';
import {
  generateInviteCode,
  getActiveSyllabusCheckpoints,
  getDateKey,
  getStudentNameByUid,
  getSyllabusCompletion,
  getVillainLevel,
  getVillainPowerForOwner,
  getWeekKey,
  getWeekStartDate,
  getYesterdayDateKey,
  slugify,
} from '../lib/utils';

export type SyncState = 'synced' | 'syncing' | 'offline' | 'error';

export interface InAppAlert {
  id: string;
  notifId?: string;
  title: string;
  body: string;
  category: string;
  createdAt: string;
}

export interface ServerPushStatus {
  vapidConfigured: boolean;
  backgroundPushServerConfigured: boolean;
}

export interface NotificationActionResult {
  delivered: boolean;
  message: string;
  needsNewTab?: boolean;
  status?: NotificationPermission | 'unsupported' | 'iframe_blocked';
  fcmStatus?: FcmSetupStatus;
}

interface InstituteContextValue {
  authReady: boolean;
  user: User | null;
  userDoc: UserDoc | null;
  institute: InstituteDoc | null;
  members: MemberDoc[];
  partner: MemberDoc | null;
  selfMember: MemberDoc | null;
  tasks: TaskDoc[];
  villains: VillainDoc[];
  activeVillain: VillainDoc | null;
  myActiveVillain: VillainDoc | null;
  partnerActiveVillain: VillainDoc | null;
  villainRequests: VillainRequestDoc[];
  membershipRequest: MembershipRequestDoc | null;
  penaltyLogs: PenaltyLogDoc[];
  attendance: AttendanceDoc[];
  syllabus: SyllabusDoc[];
  backlogs: BacklogDoc[];
  tests: TestPaperDoc[];
  myAttempts: Record<string, TestAttemptDoc>;
  partnerAttempts: Record<string, TestAttemptDoc>;
  doubts: DoubtDoc[];
  studyRoom: StudyRoomStateDoc | null;
  events: CalendarEventDoc[];
  reports: WeeklyReportDoc[];
  notices: NoticeDoc[];
  notifications: NotificationDoc[];
  inAppAlerts: InAppAlert[];
  notifPrefs: NotificationPreferences;
  journals: JournalDoc[];
  targets: TargetDoc[];
  revisions: RevisionDoc[];
  mistakes: MistakeDoc[];
  resetRequest: ResetRequestDoc | null;
  totalDataSizeBytes: number;
  theme: 'light' | 'dark';
  syncState: SyncState;
  isOnline: boolean;
  isAdmin: boolean;
  isRestricted: boolean;
  dataLoading: boolean;
  authError: string | null;
  browserNotifPermission: NotificationPermission | 'unsupported';
  browserNotifsEnabled: boolean;
  inIframe: boolean;
  isSecureContext: boolean;
  swStatus: SwStatus;
  fcmStatus: FcmSetupStatus;
  fcmMessage: string;
  serverPushStatus: ServerPushStatus;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  toggleTheme: () => Promise<void>;
  createInstitute: (displayName: string) => Promise<void>;
  joinInstitute: (inviteCode: string, displayName: string) => Promise<void>;
  updateDisplayName: (newName: string) => Promise<void>;
  applyPenalty: (opts: {
    uid: string;
    dateKey: string;
    reason: 'absence' | 'missed_task';
    points: number;
    sourceId: string;
    note?: string;
  }) => Promise<boolean>;
  requestJointVillainCreate: (opts: {
    name: string;
    description: string;
    durationDays: number;
    accent: VillainAccent;
    imageUrl?: string;
  }) => Promise<void>;
  respondJointVillainCreate: (reqId: string, approve: boolean, partnerAccent?: VillainAccent) => Promise<void>;
  requestJointVillainEnd: (villainIds: string[], reason: string) => Promise<void>;
  respondJointVillainEnd: (reqId: string, approve: boolean) => Promise<void>;
  resolveVillainRequestSolo: (reqId: string) => Promise<void>;
  cancelVillainRequest: (reqId: string) => Promise<void>;
  updateVillainAccent: (villainId: string, accent: VillainAccent) => Promise<void>;
  requestMembershipChange: (type: 'exit' | 'join', opts?: { inviteCode?: string; reason?: string }) => Promise<void>;
  approveMembershipChange: (forceSoloExit?: boolean) => Promise<void>;
  cancelMembershipChange: () => Promise<void>;
  executeApprovedExit: () => Promise<void>;
  seedMySyllabus: () => Promise<void>;
  generateWeeklyReport: (weekStartDate?: Date) => Promise<void>;
  pushNotification: (targetUid: string, title: string, body: string, category: string) => Promise<boolean>;
  markNotificationRead: (notifId: string) => Promise<void>;
  toggleNotificationRead: (notifId: string, read: boolean) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  removeAllNotifications: () => Promise<void>;
  dismissInAppAlert: (id: string) => void;
  updateNotifPrefs: (patch: Partial<NotificationPreferences>) => Promise<void>;
  enableBrowserNotifications: () => Promise<NotificationActionResult>;
  toggleBrowserNotifsEnabled: (enabled: boolean) => void;
  sendTestInAppNotification: (target: 'self' | 'partner') => Promise<NotificationActionResult>;
  sendTestBrowserNotification: () => Promise<NotificationActionResult>;
  requestFullReset: () => Promise<void>;
  approveFullReset: (retryUnavailablePartner?: boolean) => Promise<void>;
  cancelFullReset: () => Promise<void>;
  refreshPartnerAttempt: (testId: string) => Promise<void>;
  toast: string | null;
  showToast: (msg: string) => void;
}

const InstituteContext = createContext<InstituteContextValue | null>(null);

function byteLen(val: unknown): number {
  try {
    const json = JSON.stringify(val);
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length * 2;
  } catch {
    return 0;
  }
}

const MAINTENANCE_CORE_COLLECTIONS = [
  'members',
  'tasks',
  'villains',
  'attendance',
  'backlogs',
  'syllabus',
  'penaltyLogs',
] as const;

export function useInstitute(): InstituteContextValue {
  const ctx = useContext(InstituteContext);
  if (!ctx) throw new Error('useInstitute must be used within InstituteProvider');
  return ctx;
}

export function InstituteProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userDoc, setUserDoc] = useState<UserDoc | null>(null);
  const [institute, setInstitute] = useState<InstituteDoc | null>(null);
  const [members, setMembers] = useState<MemberDoc[]>([]);
  const [tasks, setTasks] = useState<TaskDoc[]>([]);
  const [villains, setVillains] = useState<VillainDoc[]>([]);
  const [villainRequests, setVillainRequests] = useState<VillainRequestDoc[]>([]);
  const [membershipRequest, setMembershipRequest] = useState<MembershipRequestDoc | null>(null);
  const [penaltyLogs, setPenaltyLogs] = useState<PenaltyLogDoc[]>([]);
  const [attendance, setAttendance] = useState<AttendanceDoc[]>([]);
  const [syllabus, setSyllabus] = useState<SyllabusDoc[]>([]);
  const [backlogs, setBacklogs] = useState<BacklogDoc[]>([]);
  const [tests, setTests] = useState<TestPaperDoc[]>([]);
  const [myAttempts, setMyAttempts] = useState<Record<string, TestAttemptDoc>>({});
  const [partnerAttempts, setPartnerAttempts] = useState<Record<string, TestAttemptDoc>>({});
  const [doubts, setDoubts] = useState<DoubtDoc[]>([]);
  const [studyRoom, setStudyRoom] = useState<StudyRoomStateDoc | null>(null);
  const [events, setEvents] = useState<CalendarEventDoc[]>([]);
  const [reports, setReports] = useState<WeeklyReportDoc[]>([]);
  const [notices, setNotices] = useState<NoticeDoc[]>([]);
  const [notifications, setNotifications] = useState<NotificationDoc[]>([]);
  const [journals, setJournals] = useState<JournalDoc[]>([]);
  const [targets, setTargets] = useState<TargetDoc[]>([]);
  const [revisions, setRevisions] = useState<RevisionDoc[]>([]);
  const [mistakes, setMistakes] = useState<MistakeDoc[]>([]);
  const [resetRequest, setResetRequest] = useState<ResetRequestDoc | null>(null);
  const [resetRequestLoaded, setResetRequestLoaded] = useState<boolean>(false);
  const [coreSnapshotsReady, setCoreSnapshotsReady] = useState<boolean>(false);
  const villainActionGuardRef = useRef<Set<string>>(new Set());

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('kon_air_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });
  const initialNotifEnv = useMemo(() => detectNotificationEnvironment(), []);
  const [browserNotifPermission, setBrowserNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    initialNotifEnv.permission
  );
  const [inIframe] = useState<boolean>(initialNotifEnv.inIframe);
  const [isSecureContext] = useState<boolean>(initialNotifEnv.isSecureContext);
  const [swStatus, setSwStatus] = useState<SwStatus>(
    initialNotifEnv.serviceWorkerSupported ? 'checking' : 'unsupported'
  );
  const [fcmStatus, setFcmStatus] = useState<FcmSetupStatus>(
    initialNotifEnv.inIframe
      ? 'iframe_blocked'
      : !initialNotifEnv.notificationApiSupported || !initialNotifEnv.pushManagerSupported
      ? 'unsupported'
      : initialNotifEnv.permission === 'denied'
      ? 'permission_denied'
      : initialNotifEnv.permission === 'granted'
      ? initialNotifEnv.vapidConfigured
        ? 'idle'
        : 'vapid_missing'
      : 'permission_required'
  );
  const [fcmMessage, setFcmMessage] = useState<string>(
    initialNotifEnv.inIframe
      ? 'Embedded preview frame detected. In-app alerts are active; open in a new tab to enable browser push notifications.'
      : initialNotifEnv.permission === 'denied'
      ? 'Notification permission is denied in browser site settings.'
      : initialNotifEnv.permission === 'granted' && !initialNotifEnv.vapidConfigured
      ? 'Browser alerts are active while open. Add VITE_FIREBASE_VAPID_KEY to enable FCM background push tokens.'
      : ''
  );
  const [serverPushStatus, setServerPushStatus] = useState<ServerPushStatus>({
    vapidConfigured: initialNotifEnv.vapidConfigured,
    backgroundPushServerConfigured: false,
  });
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(() => {
    try {
      const saved = localStorage.getItem('kon_air_notif_prefs');
      if (saved) {
        return normalizeNotifPrefs(JSON.parse(saved) as Partial<NotificationPreferences>);
      }
      if (localStorage.getItem('kon_air_browser_notifs') === 'off') {
        return { ...DEFAULT_NOTIF_PREFS, browserAlerts: false };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_NOTIF_PREFS;
  });
  const [inAppAlerts, setInAppAlerts] = useState<InAppAlert[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [syncState, setSyncState] = useState<SyncState>('synced');
  const [dataLoading, setDataLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const maintenanceRanRef = useRef<string>('');
  const seenNotifIdsRef = useRef<Set<string> | null>(null);
  const resetClearingRef = useRef<boolean>(false);
  const membershipChangingRef = useRef<boolean>(false);
  const recoveringInstituteRef = useRef<string>('');
  const inviteHealRef = useRef<string>('');
  const notifPrefsRef = useRef<NotificationPreferences>(notifPrefs);
  const fcmUnsubRef = useRef<(() => void) | null>(null);
  const fcmTokenRef = useRef<string | undefined>(undefined);
  const toastTimerRef = useRef<number | null>(null);
  const fetchedPartnerAttemptKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    notifPrefsRef.current = notifPrefs;
  }, [notifPrefs]);

  useEffect(() => {
    fcmTokenRef.current = userDoc?.fcmToken;
  }, [userDoc?.fcmToken]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  }, []);

  const dismissInAppAlert = useCallback((id: string) => {
    setInAppAlerts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushInAppAlert = useCallback((alert: Omit<InAppAlert, 'id'>) => {
    const id = `alert_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setInAppAlerts((prev) => [{ id, ...alert }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setInAppAlerts((prev) => prev.filter((item) => item.id !== id));
    }, 6500);
  }, []);

  // Apply .dark class to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('kon_air_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Monitor browser online/offline status
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setSyncState('synced');
    };
    const onOffline = () => {
      setIsOnline(false);
      setSyncState('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Startup connection validation
  useEffect(() => {
    testConnection().then((ok) => {
      if (!ok) setSyncState('error');
    });
  }, []);

  // Fetch honest server-side notification configuration status (no secrets exposed)
  useEffect(() => {
    let active = true;
    fetch('/api/notifications/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerPushStatus | null) => {
        if (!active || !data) return;
        setServerPushStatus({
          vapidConfigured: Boolean(data.vapidConfigured || initialNotifEnv.vapidConfigured),
          backgroundPushServerConfigured: Boolean(data.backgroundPushServerConfigured),
        });
      })
      .catch(() => {
        // Offline or unreachable — keep initial client-detected values
      });
    return () => {
      active = false;
    };
  }, [initialNotifEnv.vapidConfigured]);

  // Silently register root-scope service worker on mount (NEVER prompts for permission)
  useEffect(() => {
    let cancelled = false;
    registerMessagingServiceWorker().then((res) => {
      if (!cancelled) {
        setSwStatus(res.status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // If browser notification permission was ALREADY granted previously, silently initialize FCM client
  useEffect(() => {
    if (!user?.uid) return;
    if (inIframe) {
      setFcmStatus('iframe_blocked');
      return;
    }
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

    let cancelled = false;
    initializeFcmMessaging((payload) => {
      const title = payload.notification?.title || payload.data?.title || 'Institute Update';
      const body = payload.notification?.body || payload.data?.body || '';
      const category = String(payload.data?.category || 'system');
      const prefs = notifPrefsRef.current;
      if (prefs.inAppToasts && isCategoryEnabled(prefs, category)) {
        pushInAppAlert({
          notifId: payload.data?.notifId,
          title,
          body,
          category,
          createdAt: new Date().toISOString(),
        });
      }
    }).then(async (result) => {
      if (cancelled) {
        result.unsubscribe?.();
        return;
      }
      fcmUnsubRef.current?.();
      fcmUnsubRef.current = result.unsubscribe || null;
      setSwStatus(result.swStatus);
      setFcmStatus(result.status);
      setFcmMessage(result.message);
      if (result.token && result.token !== fcmTokenRef.current) {
        try {
          await updateDoc(doc(db, 'users', user.uid), {
            fcmToken: result.token,
            updatedAt: new Date().toISOString(),
          });
          fcmTokenRef.current = result.token;
          setUserDoc((prev) => (prev ? { ...prev, fcmToken: result.token! } : prev));
        } catch {
          // Non-fatal: token stays active for current session
        }
      }
    });

    return () => {
      cancelled = true;
      fcmUnsubRef.current?.();
      fcmUnsubRef.current = null;
    };
  }, [user?.uid, inIframe, pushInAppAlert]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthError(null);
      if (!firebaseUser) {
        setUserDoc(null);
        setInstitute(null);
        setMembers([]);
        setTasks([]);
        setVillains([]);
        setVillainRequests([]);
        setMembershipRequest(null);
        setPenaltyLogs([]);
        setAttendance([]);
        setSyllabus([]);
        setBacklogs([]);
        setTests([]);
        setMyAttempts({});
        setPartnerAttempts({});
        setDoubts([]);
        setStudyRoom(null);
        setEvents([]);
        setReports([]);
        setNotices([]);
        setNotifications([]);
        setJournals([]);
        setTargets([]);
        setRevisions([]);
        setMistakes([]);
        setResetRequest(null);
        setResetRequestLoaded(false);
        setCoreSnapshotsReady(false);
        fetchedPartnerAttemptKeysRef.current.clear();
        setInAppAlerts([]);
        seenNotifIdsRef.current = null;
        setAuthReady(true);
        return;
      }

      try {
        setSyncState('syncing');
        const userRef = doc(db, 'users', firebaseUser.uid);
        let snap;
        try {
          snap = await getDocFromServer(userRef);
        } catch {
          snap = await getDoc(userRef);
        }
        const now = new Date().toISOString();
        if (snap.exists()) {
          const data = snap.data() as UserDoc;
          setUserDoc(data);
          if (data.theme === 'dark' || data.theme === 'light') {
            setTheme(data.theme);
          }
          if (data.notifPrefs) {
            const normalized = normalizeNotifPrefs(data.notifPrefs);
            setNotifPrefs(normalized);
            try {
              localStorage.setItem('kon_air_notif_prefs', JSON.stringify(normalized));
            } catch {
              // ignore
            }
          }
        } else {
          // Initialize empty user record without inventing a fake display name
          const initialUser: UserDoc = {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: '',
            photoURL: firebaseUser.photoURL || '',
            instituteId: '',
            slot: 0,
            theme,
            createdAt: now,
            updatedAt: now,
          };
          await setDoc(userRef, initialUser);
          setUserDoc(initialUser);
        }
        setSyncState('synced');
      } catch (err) {
        setSyncState('error');
        console.warn('User profile bootstrap warning:', err);
      } finally {
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  const instituteId = userDoc?.instituteId || '';
  const uid = user?.uid || '';
  const isAdmin = useMemo(() => isOwnerAdminAccount(user), [user]);
  const isRestricted = useMemo(() => isAccountRestricted(userDoc), [userDoc]);
  const instituteVerified = useMemo(
    () => hasVerifiedInstituteMembership(institute, uid, instituteId),
    [institute, uid, instituteId]
  );

  const clearInMemoryInstituteRecords = useCallback(() => {
    setMembers([]);
    setTasks([]);
    setVillains([]);
    setVillainRequests([]);
    setMembershipRequest(null);
    setPenaltyLogs([]);
    setAttendance([]);
    setSyllabus([]);
    setBacklogs([]);
    setTests([]);
    setMyAttempts({});
    setPartnerAttempts({});
    setDoubts([]);
    setStudyRoom(null);
    setEvents([]);
    setReports([]);
    setNotices([]);
    setNotifications([]);
    setJournals([]);
    setTargets([]);
    setRevisions([]);
    setMistakes([]);
    setResetRequest(null);
    setResetRequestLoaded(false);
    setCoreSnapshotsReady(false);
    fetchedPartnerAttemptKeysRef.current.clear();
    seenNotifIdsRef.current = null;
  }, []);

  const recoverOrDetachStaleInstitute = useCallback(
    async (staleId: string, silent = false) => {
      if (!uid || !staleId) return;
      const recoveryKey = `${uid}_${staleId}`;
      if (recoveringInstituteRef.current === recoveryKey) return;
      recoveringInstituteRef.current = recoveryKey;

      try {
        const userRef = doc(db, 'users', uid);
        let freshSnap;
        try {
          freshSnap = await getDocFromServer(userRef);
        } catch {
          freshSnap = await getDoc(userRef);
        }

        if (freshSnap.exists()) {
          const freshUser = freshSnap.data() as UserDoc;
          setUserDoc(freshUser);
          if (isAccountRestricted(freshUser) || !freshUser.instituteId || freshUser.instituteId !== staleId) {
            setInstitute(null);
            clearInMemoryInstituteRecords();
            setDataLoading(false);
            return;
          }
        }

        const nowIso = new Date().toISOString();
        try {
          await updateDoc(userRef, {
            instituteId: '',
            slot: 0,
            updatedAt: nowIso,
          });
        } catch (updateErr) {
          console.warn('Stale institute pointer cleanup warning:', updateErr);
        }

        setUserDoc((prev) =>
          prev && prev.instituteId === staleId
            ? { ...prev, instituteId: '', slot: 0, updatedAt: nowIso }
            : prev
        );
        setInstitute(null);
        clearInMemoryInstituteRecords();
        setDataLoading(false);
        setSyncState(navigator.onLine ? 'synced' : 'offline');
        if (!silent) {
          showToast('Your previous institute seat is no longer active. Create or join an institute to continue.');
        }
      } finally {
        if (recoveringInstituteRef.current === recoveryKey) {
          recoveringInstituteRef.current = '';
        }
      }
    },
    [uid, clearInMemoryInstituteRecords, showToast]
  );

  // Real-time listener on own user doc so bans/removals take effect immediately without refresh
  useEffect(() => {
    if (!authReady || !uid) return;
    const unsubUser = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          setUserDoc(snap.data() as UserDoc);
        }
      },
      (err) => {
        console.warn('User profile listener warning:', err);
      }
    );
    return unsubUser;
  }, [authReady, uid]);

  // Phase 1: Verify active membership on the institute doc BEFORE opening any subcollection listeners
  useEffect(() => {
    if (!authReady || !uid || !instituteId || isRestricted) {
      setInstitute(null);
      clearInMemoryInstituteRecords();
      setDataLoading(false);
      return;
    }

    let cancelled = false;
    setDataLoading(true);
    setResetRequestLoaded(false);

    const unsubInst = onSnapshot(
      doc(db, 'institutes', instituteId),
      (snap) => {
        if (cancelled) return;
        if (!snap.exists()) {
          void recoverOrDetachStaleInstitute(instituteId, membershipChangingRef.current);
          return;
        }
        const nextInst = { id: snap.id, ...(snap.data() as Omit<InstituteDoc, 'id'>) };
        if (!Array.isArray(nextInst.memberIds) || !nextInst.memberIds.includes(uid)) {
          void recoverOrDetachStaleInstitute(instituteId, membershipChangingRef.current);
          return;
        }
        setInstitute(nextInst);
        setDataLoading(false);
        setSyncState(navigator.onLine ? 'synced' : 'offline');
      },
      (err) => {
        if (cancelled) return;
        if (isFirestorePermissionDenied(err)) {
          void recoverOrDetachStaleInstitute(instituteId, membershipChangingRef.current);
          return;
        }
        setDataLoading(false);
        setSyncState('error');
        console.warn('Institute doc listener warning:', err);
      }
    );

    return () => {
      cancelled = true;
      unsubInst();
    };
  }, [authReady, uid, instituteId, isRestricted, clearInMemoryInstituteRecords, recoverOrDetachStaleInstitute]);

  // Phase 2: Subscribe to bounded subcollections ONLY after institute membership is verified
  useEffect(() => {
    if (!authReady || !uid || !instituteId || isRestricted || !instituteVerified) {
      return;
    }

    setResetRequestLoaded(false);
    setCoreSnapshotsReady(false);
    const readyCoreKeys = new Set<string>();
    const markCoreReady = (key: string) => {
      if (readyCoreKeys.has(key)) return;
      readyCoreKeys.add(key);
      if (MAINTENANCE_CORE_COLLECTIONS.every((k) => readyCoreKeys.has(k))) {
        setCoreSnapshotsReady(true);
      }
    };
    const unsubs: (() => void)[] = [];
    const base = `institutes/${instituteId}`;
    let permissionRecoveryTriggered = false;

    const handleListenerError = (path: string, err: unknown) => {
      if (isFirestorePermissionDenied(err)) {
        if (!permissionRecoveryTriggered) {
          permissionRecoveryTriggered = true;
          console.warn(`Institute access revoked (${path}); synchronising membership state.`);
          void recoverOrDetachStaleInstitute(instituteId, membershipChangingRef.current);
        }
        return;
      }
      console.warn(`Firestore listener warning (${path}):`, err);
    };

    // Members (max 2)
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/members`), limit(4)),
        (snap) => {
          setMembers(snap.docs.map((d) => d.data() as MemberDoc));
          markCoreReady('members');
        },
        (err) => {
          handleListenerError(`${base}/members`, err);
          markCoreReady('members');
        }
      )
    );

    // Tasks
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/tasks`), limit(200)),
        (snap) => {
          setTasks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaskDoc, 'id'>) })));
          markCoreReady('tasks');
        },
        (err) => {
          handleListenerError(`${base}/tasks`, err);
          markCoreReady('tasks');
        }
      )
    );

    // Villains
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/villains`), limit(80)),
        (snap) => {
          setVillains(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VillainDoc, 'id'>) })));
          markCoreReady('villains');
        },
        (err) => {
          handleListenerError(`${base}/villains`, err);
          markCoreReady('villains');
        }
      )
    );

    // Villain Joint Creation / Ending Approval Requests
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/villainRequests`), limit(60)),
        (snap) => setVillainRequests(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VillainRequestDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/villainRequests`, err)
      )
    );

    // Dual-Approval Exit / Join Membership Request
    unsubs.push(
      onSnapshot(
        doc(db, `${base}/membershipRequests`, 'current'),
        (snap) =>
          setMembershipRequest(
            snap.exists() ? ({ id: snap.id, ...(snap.data() as Omit<MembershipRequestDoc, 'id'>) }) : null
          ),
        (err) => handleListenerError(`${base}/membershipRequests/current`, err)
      )
    );

    // Penalty Logs
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/penaltyLogs`), limit(200)),
        (snap) => {
          setPenaltyLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PenaltyLogDoc, 'id'>) })));
          markCoreReady('penaltyLogs');
        },
        (err) => {
          handleListenerError(`${base}/penaltyLogs`, err);
          markCoreReady('penaltyLogs');
        }
      )
    );

    // Attendance
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/attendance`), limit(200)),
        (snap) => {
          setAttendance(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceDoc, 'id'>) })));
          markCoreReady('attendance');
        },
        (err) => {
          handleListenerError(`${base}/attendance`, err);
          markCoreReady('attendance');
        }
      )
    );

    // Syllabus
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/syllabus`), limit(150)),
        (snap) => {
          setSyllabus(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SyllabusDoc, 'id'>) })));
          markCoreReady('syllabus');
        },
        (err) => {
          handleListenerError(`${base}/syllabus`, err);
          markCoreReady('syllabus');
        }
      )
    );

    // Backlogs
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/backlogs`), limit(150)),
        (snap) => {
          setBacklogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BacklogDoc, 'id'>) })));
          markCoreReady('backlogs');
        },
        (err) => {
          handleListenerError(`${base}/backlogs`, err);
          markCoreReady('backlogs');
        }
      )
    );

    // Tests
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/tests`), limit(80)),
        (snap) => setTests(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TestPaperDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/tests`, err)
      )
    );

    // Own test attempts only (rule-level blind isolation!)
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/testAttempts`), where('uid', '==', uid), limit(80)),
        (snap) => {
          const map: Record<string, TestAttemptDoc> = {};
          snap.docs.forEach((d) => {
            const data = { id: d.id, ...(d.data() as Omit<TestAttemptDoc, 'id'>) };
            map[data.testId] = data;
          });
          setMyAttempts(map);
        },
        (err) => handleListenerError(`${base}/testAttempts`, err)
      )
    );

    // Doubts
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/doubts`), limit(100)),
        (snap) => setDoubts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DoubtDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/doubts`, err)
      )
    );

    // Shared Study Room state
    unsubs.push(
      onSnapshot(
        doc(db, `${base}/studyRoom`, 'state'),
        (snap) => setStudyRoom(snap.exists() ? (snap.data() as StudyRoomStateDoc) : null),
        (err) => handleListenerError(`${base}/studyRoom/state`, err)
      )
    );

    // Shared Events + Own Personal Events (2 rule-compliant queries)
    const eventMap = new Map<string, CalendarEventDoc>();
    const syncEventMap = () => setEvents(Array.from(eventMap.values()));

    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/events`), where('scope', '==', 'shared'), limit(120)),
        (snap) => {
          for (const [k, v] of Array.from(eventMap.entries())) {
            if (v.scope === 'shared') eventMap.delete(k);
          }
          snap.docs.forEach((d) => eventMap.set(d.id, { id: d.id, ...(d.data() as Omit<CalendarEventDoc, 'id'>) }));
          syncEventMap();
        },
        (err) => handleListenerError(`${base}/events(shared)`, err)
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/events`), where('ownerUid', '==', uid), limit(120)),
        (snap) => {
          for (const [k, v] of Array.from(eventMap.entries())) {
            if (v.scope === 'personal' && v.ownerUid === uid) eventMap.delete(k);
          }
          snap.docs.forEach((d) => eventMap.set(d.id, { id: d.id, ...(d.data() as Omit<CalendarEventDoc, 'id'>) }));
          syncEventMap();
        },
        (err) => handleListenerError(`${base}/events(personal)`, err)
      )
    );

    // Reports
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/reports`), limit(60)),
        (snap) => setReports(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyReportDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/reports`, err)
      )
    );

    // Notices
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/notices`), limit(60)),
        (snap) => setNotices(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NoticeDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/notices`, err)
      )
    );

    // Notifications for current user (always triggers live in-app alert; native browser push only outside iframes when permitted)
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/notifications`), where('targetUid', '==', uid), limit(60)),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationDoc, 'id'>) }));
          setNotifications(items);
          if (seenNotifIdsRef.current === null) {
            seenNotifIdsRef.current = new Set(items.map((x) => x.id));
          } else {
            items.forEach((item) => {
              if (!seenNotifIdsRef.current!.has(item.id)) {
                seenNotifIdsRef.current!.add(item.id);
                if (item.read) return;
                const prefs = notifPrefsRef.current;
                const catAllowed = isCategoryEnabled(prefs, item.category);
                if (!catAllowed) return;

                if (prefs.inAppToasts) {
                  pushInAppAlert({
                    notifId: item.id,
                    title: item.title,
                    body: item.body,
                    category: item.category,
                    createdAt: item.createdAt,
                  });
                }

                if (prefs.browserAlerts && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                  void showLocalBrowserNotification(item.title, item.body, {
                    tag: item.id,
                    category: item.category,
                    url: '/',
                    requireInteraction: /approval/i.test(item.title),
                  });
                }
              }
            });
          }
        },
        (err) => handleListenerError(`${base}/notifications`, err)
      )
    );

    // Journals (strictly owner-only)
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/journals`), where('ownerUid', '==', uid), limit(90)),
        (snap) => setJournals(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<JournalDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/journals`, err)
      )
    );

    // Targets
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/targets`), limit(60)),
        (snap) => setTargets(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TargetDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/targets`, err)
      )
    );

    // Revisions
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/revisions`), limit(100)),
        (snap) => setRevisions(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RevisionDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/revisions`, err)
      )
    );

    // Mistakes
    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/mistakes`), limit(150)),
        (snap) => setMistakes(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MistakeDoc, 'id'>) }))),
        (err) => handleListenerError(`${base}/mistakes`, err)
      )
    );

    // Dual-Approval Delete All Data Request & Tombstone
    unsubs.push(
      onSnapshot(
        doc(db, `${base}/resetRequests`, 'current'),
        (snap) => {
          setResetRequest(
            snap.exists() ? ({ id: snap.id, ...(snap.data() as Omit<ResetRequestDoc, 'id'>) }) : null
          );
          setResetRequestLoaded(true);
        },
        (err) => {
          handleListenerError(`${base}/resetRequests/current`, err);
          setResetRequestLoaded(true);
        }
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
      setCoreSnapshotsReady(false);
    };
  }, [authReady, uid, instituteId, isRestricted, instituteVerified, recoverOrDetachStaleInstitute, pushInAppAlert]);

  const selfMember = useMemo(() => members.find((m) => m.uid === uid) || null, [members, uid]);
  const partner = useMemo(() => members.find((m) => m.uid !== uid) || null, [members, uid]);

  // Independent active villain per student (with backwards-compatible fallback for legacy shared villain docs)
  const myActiveVillain = useMemo(() => {
    const owned = villains.find((v) => v.status === 'active' && v.ownerUid === uid);
    if (owned) return owned;
    return villains.find((v) => v.status === 'active' && !v.ownerUid) || null;
  }, [villains, uid]);

  const partnerActiveVillain = useMemo(() => {
    if (!partner?.uid) return null;
    const owned = villains.find((v) => v.status === 'active' && v.ownerUid === partner.uid);
    if (owned) return owned;
    return villains.find((v) => v.status === 'active' && !v.ownerUid) || null;
  }, [villains, partner?.uid]);

  const activeVillain = myActiveVillain || villains.find((v) => v.status === 'active') || null;

  const instBytes = useMemo(() => byteLen(institute), [institute]);
  const membersBytes = useMemo(() => byteLen(members), [members]);
  const tasksBytes = useMemo(() => byteLen(tasks), [tasks]);
  const villainsBytes = useMemo(() => byteLen(villains), [villains]);
  const vReqBytes = useMemo(() => byteLen(villainRequests), [villainRequests]);
  const penaltyBytes = useMemo(() => byteLen(penaltyLogs), [penaltyLogs]);
  const attendanceBytes = useMemo(() => byteLen(attendance), [attendance]);
  const syllabusBytes = useMemo(() => byteLen(syllabus), [syllabus]);
  const backlogsBytes = useMemo(() => byteLen(backlogs), [backlogs]);
  const testsBytes = useMemo(() => byteLen(tests), [tests]);
  const myAttemptsBytes = useMemo(() => byteLen(myAttempts), [myAttempts]);
  const partnerAttemptsBytes = useMemo(() => byteLen(partnerAttempts), [partnerAttempts]);
  const doubtsBytes = useMemo(() => byteLen(doubts), [doubts]);
  const studyRoomBytes = useMemo(() => byteLen(studyRoom), [studyRoom]);
  const eventsBytes = useMemo(() => byteLen(events), [events]);
  const reportsBytes = useMemo(() => byteLen(reports), [reports]);
  const noticesBytes = useMemo(() => byteLen(notices), [notices]);
  const notifBytes = useMemo(() => byteLen(notifications), [notifications]);
  const journalsBytes = useMemo(() => byteLen(journals), [journals]);
  const targetsBytes = useMemo(() => byteLen(targets), [targets]);
  const revisionsBytes = useMemo(() => byteLen(revisions), [revisions]);
  const mistakesBytes = useMemo(() => byteLen(mistakes), [mistakes]);

  const totalDataSizeBytes = useMemo(
    () =>
      250 +
      instBytes +
      membersBytes +
      tasksBytes +
      villainsBytes +
      vReqBytes +
      penaltyBytes +
      attendanceBytes +
      syllabusBytes +
      backlogsBytes +
      testsBytes +
      myAttemptsBytes +
      partnerAttemptsBytes +
      doubtsBytes +
      studyRoomBytes +
      eventsBytes +
      reportsBytes +
      noticesBytes +
      notifBytes +
      journalsBytes +
      targetsBytes +
      revisionsBytes +
      mistakesBytes,
    [
      instBytes,
      membersBytes,
      tasksBytes,
      villainsBytes,
      vReqBytes,
      penaltyBytes,
      attendanceBytes,
      syllabusBytes,
      backlogsBytes,
      testsBytes,
      myAttemptsBytes,
      partnerAttemptsBytes,
      doubtsBytes,
      studyRoomBytes,
      eventsBytes,
      reportsBytes,
      noticesBytes,
      notifBytes,
      journalsBytes,
      targetsBytes,
      revisionsBytes,
      mistakesBytes,
    ]
  );

  // Fetch partner's submitted attempts strictly for tests where BOTH students submitted
  const refreshPartnerAttempt = useCallback(
    async (testId: string) => {
      if (!instituteId || !partner?.uid) return;
      const test = tests.find((t) => t.id === testId);
      if (!test || (test.submittedByUids?.length ?? 0) < 2) return;
      const attemptId = `${testId}_${partner.uid}`;
      try {
        const snap = await getDoc(doc(db, `institutes/${instituteId}/testAttempts`, attemptId));
        if (snap.exists()) {
          setPartnerAttempts((prev) => ({
            ...prev,
            [testId]: { id: snap.id, ...(snap.data() as Omit<TestAttemptDoc, 'id'>) },
          }));
        }
      } catch (err) {
        console.warn('Partner attempt locked until both submit:', err);
      }
    },
    [instituteId, partner?.uid, tests]
  );

  useEffect(() => {
    if (!instituteVerified || !partner?.uid || !instituteId) return;
    tests.forEach((t) => {
      const fetchKey = `${instituteId}_${t.id}_${partner.uid}`;
      if (
        (t.submittedByUids?.length ?? 0) === 2 &&
        !partnerAttempts[t.id] &&
        !fetchedPartnerAttemptKeysRef.current.has(fetchKey)
      ) {
        fetchedPartnerAttemptKeysRef.current.add(fetchKey);
        void refreshPartnerAttempt(t.id);
      }
    });
  }, [instituteVerified, tests, partner?.uid, instituteId, partnerAttempts, refreshPartnerAttempt]);

  const pushNotification = useCallback(
    async (targetUid: string, title: string, body: string, category: string): Promise<boolean> => {
      if (!instituteId || !targetUid) return false;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return false;
      }
      const id = `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      try {
        await setDoc(doc(db, `institutes/${instituteId}/notifications`, id), {
          targetUid,
          title: title.slice(0, 140),
          body: body.slice(0, 400),
          category: category.slice(0, 40),
          read: false,
          createdAt: new Date().toISOString(),
        });
        return true;
      } catch (err) {
        console.warn('Notification write failed:', err);
        return false;
      }
    },
    [instituteId]
  );

  const toggleNotificationRead = useCallback(
    async (notifId: string, read: boolean) => {
      if (!instituteId || !notifId) return;
      try {
        await updateDoc(doc(db, `institutes/${instituteId}/notifications`, notifId), { read });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/notifications/${notifId}`);
      }
    },
    [instituteId]
  );

  const markNotificationRead = useCallback(
    async (notifId: string) => {
      await toggleNotificationRead(notifId, true);
    },
    [toggleNotificationRead]
  );

  const markAllNotificationsRead = useCallback(async () => {
    if (!instituteId) return;
    const unread = notifications.filter((n) => !n.read && n.targetUid === uid);
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      unread.forEach((n) => {
        batch.update(doc(db, `institutes/${instituteId}/notifications`, n.id), { read: true });
      });
      await batch.commit();
      showToast('All notifications marked read.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/notifications`);
    }
  }, [instituteId, notifications, uid, showToast]);

  const removeAllNotifications = useCallback(async () => {
    if (!instituteId || !uid) return;
    const mine = notifications.filter((n) => n.targetUid === uid);
    if (mine.length === 0) {
      showToast('No notifications to remove.');
      return;
    }
    try {
      for (let i = 0; i < mine.length; i += 400) {
        const batch = writeBatch(db);
        mine.slice(i, i + 400).forEach((n) => {
          batch.delete(doc(db, `institutes/${instituteId}/notifications`, n.id));
        });
        await batch.commit();
      }
      setInAppAlerts([]);
      showToast(`Removed ${mine.length} notification${mine.length === 1 ? '' : 's'}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/notifications`);
    }
  }, [instituteId, notifications, uid, showToast]);

  const updateNotifPrefs = useCallback(
    async (patch: Partial<NotificationPreferences>) => {
      const next = normalizeNotifPrefs({ ...notifPrefsRef.current, ...patch });
      setNotifPrefs(next);
      try {
        localStorage.setItem('kon_air_notif_prefs', JSON.stringify(next));
        localStorage.setItem('kon_air_browser_notifs', next.browserAlerts ? 'on' : 'off');
      } catch {
        // ignore storage errors
      }
      if (user?.uid) {
        try {
          await updateDoc(doc(db, 'users', user.uid), {
            notifPrefs: next,
            updatedAt: new Date().toISOString(),
          });
          setUserDoc((prev) => (prev ? { ...prev, notifPrefs: next } : prev));
        } catch (err) {
          console.warn('Could not sync notification preferences:', err);
          showToast('Saved locally. Cloud sync will retry when online.');
        }
      }
    },
    [user?.uid, showToast]
  );

  const toggleBrowserNotifsEnabled = useCallback(
    (enabled: boolean) => {
      void updateNotifPrefs({ browserAlerts: enabled });
      showToast(enabled ? 'Browser alerts preference enabled.' : 'Browser alerts paused.');
    },
    [updateNotifPrefs, showToast]
  );

  const enableBrowserNotifications = useCallback(async (): Promise<NotificationActionResult> => {
    const env = detectNotificationEnvironment();

    if (!env.notificationApiSupported) {
      setBrowserNotifPermission('unsupported');
      setFcmStatus('unsupported');
      const message = 'This browser does not support native notifications. In-app notifications remain active.';
      setFcmMessage(message);
      return { delivered: false, status: 'unsupported', fcmStatus: 'unsupported', message };
    }

    if (env.inIframe) {
      setFcmStatus('iframe_blocked');
      const message =
        'Browser notification permission cannot be requested inside an embedded preview frame. In-app notifications are already active—open the app in a new tab to enable browser push notifications.';
      setFcmMessage(message);
      return {
        delivered: false,
        status: 'iframe_blocked',
        fcmStatus: 'iframe_blocked',
        needsNewTab: true,
        message,
      };
    }

    if (env.permission === 'denied') {
      setBrowserNotifPermission('denied');
      setFcmStatus('permission_denied');
      const message =
        'Notifications are blocked in your browser site settings. Open site permissions in your browser address bar to allow notifications, then reload.';
      setFcmMessage(message);
      return { delivered: false, status: 'denied', fcmStatus: 'permission_denied', message };
    }

    try {
      const perm = env.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      setBrowserNotifPermission(perm);

      if (perm !== 'granted') {
        const isDenied = perm === 'denied';
        setFcmStatus(isDenied ? 'permission_denied' : 'permission_required');
        const message = isDenied
          ? 'Notifications were denied. You can re-enable them anytime in your browser site settings. In-app alerts remain active.'
          : 'Notification permission prompt was dismissed. Click Enable Notifications whenever you are ready.';
        setFcmMessage(message);
        return {
          delivered: false,
          status: perm,
          fcmStatus: isDenied ? 'permission_denied' : 'permission_required',
          message,
        };
      }

      await updateNotifPrefs({ browserAlerts: true });

      const fcmResult = await initializeFcmMessaging((payload) => {
        const title = payload.notification?.title || payload.data?.title || 'Institute Update';
        const body = payload.notification?.body || payload.data?.body || '';
        const category = String(payload.data?.category || 'system');
        const prefs = notifPrefsRef.current;
        if (prefs.inAppToasts && isCategoryEnabled(prefs, category)) {
          pushInAppAlert({
            notifId: payload.data?.notifId,
            title,
            body,
            category,
            createdAt: new Date().toISOString(),
          });
        }
      });

      fcmUnsubRef.current?.();
      fcmUnsubRef.current = fcmResult.unsubscribe || null;
      setSwStatus(fcmResult.swStatus);
      setFcmStatus(fcmResult.status);
      setFcmMessage(fcmResult.message);

      if (fcmResult.token && user?.uid && fcmResult.token !== userDoc?.fcmToken) {
        try {
          await updateDoc(doc(db, 'users', user.uid), {
            fcmToken: fcmResult.token,
            updatedAt: new Date().toISOString(),
          });
          setUserDoc((prev) => (prev ? { ...prev, fcmToken: fcmResult.token! } : prev));
        } catch {
          // ignore
        }
      }

      const showRes = await showLocalBrowserNotification(
        'Notifications Enabled',
        'You will receive real-time alerts for tasks, tests, notices, doubts, and approvals.',
        { category: 'system', tag: 'kon-air-enabled' }
      );

      if (!showRes.delivered) {
        return {
          delivered: false,
          status: 'granted',
          fcmStatus: fcmResult.status,
          message: `Permission granted, but browser pop-up could not be shown: ${showRes.message}`,
        };
      }

      return {
        delivered: true,
        status: 'granted',
        fcmStatus: fcmResult.status,
        message:
          fcmResult.status === 'registered'
            ? 'Browser notifications and FCM push token enabled.'
            : `Browser notifications enabled. ${fcmResult.message}`,
      };
    } catch {
      const message = 'Could not request notification permission in this browser context. In-app alerts remain active.';
      setFcmMessage(message);
      return {
        delivered: false,
        status: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
        fcmStatus: 'error',
        message,
      };
    }
  }, [updateNotifPrefs, pushInAppAlert, user?.uid, userDoc?.fcmToken]);

  const sendTestInAppNotification = useCallback(
    async (target: 'self' | 'partner'): Promise<NotificationActionResult> => {
      if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        return {
          delivered: false,
          message: 'You are currently offline. Reconnect to send a Firestore notification.',
        };
      }
      const targetUid = target === 'partner' ? partner?.uid : uid;
      if (!targetUid) {
        return {
          delivered: false,
          message:
            target === 'partner'
              ? 'No partner has joined this institute yet. Share your invite code first.'
              : 'Sign in first to send a test notification.',
        };
      }
      const senderName = selfMember?.displayName || user?.displayName || 'Your study partner';
      const title =
        target === 'partner' ? `Test ping from ${senderName}` : 'Test In-App Notification';
      const body =
        target === 'partner'
          ? 'Cross-account notification delivery check via Firestore.'
          : 'In-app inbox and live banner delivery are working.';
      const ok = await pushNotification(targetUid, title, body, 'system');
      if (!ok) {
        return {
          delivered: false,
          message: 'Failed to save notification to Firestore. Check your connection and permissions.',
        };
      }
      return {
        delivered: true,
        message:
          target === 'partner'
            ? `Saved in Firestore for ${partner?.displayName || 'partner'}. They will see it instantly in their inbox.`
            : 'Saved in Firestore. Watch for the live in-app banner and inbox entry.',
      };
    },
    [isOnline, partner?.uid, partner?.displayName, uid, selfMember?.displayName, user?.displayName, pushNotification]
  );

  const sendTestBrowserNotification = useCallback(async (): Promise<NotificationActionResult> => {
    const res = await showLocalBrowserNotification(
      'Test Browser Alert',
      'Browser notifications are active and connected for PROJECT AIR 1:2.',
      { category: 'system', tag: `kon-air-test-${Date.now()}` }
    );
    return {
      delivered: res.delivered,
      needsNewTab: res.reason === 'embedded_preview',
      status: res.reason === 'embedded_preview' ? 'iframe_blocked' : browserNotifPermission,
      message: res.message,
    };
  }, [browserNotifPermission]);

  const applyPenalty = useCallback(
    async ({
      uid: targetUid,
      dateKey,
      reason,
      points,
      sourceId,
      note,
    }: {
      uid: string;
      dateKey: string;
      reason: 'absence' | 'missed_task';
      points: number;
      sourceId: string;
      note?: string;
    }): Promise<boolean> => {
      if (!instituteId || points <= 0 || targetUid !== uid) return false;
      const safeSource = sourceId.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 80);
      const penaltyId =
        reason === 'absence' ? `absent_${dateKey}_${targetUid}` : `task_${safeSource}_${targetUid}`;
      const logRef = doc(db, `institutes/${instituteId}/penaltyLogs`, penaltyId);

      try {
        const existingLog = await getDoc(logRef);
        if (existingLog.exists()) return false; // Prevent duplicate penalty!

        const now = new Date().toISOString();
        const active =
          villains.find((v) => v.status === 'active' && v.ownerUid === targetUid) ||
          villains.find((v) => v.status === 'active' && !v.ownerUid) ||
          null;
        const batch = writeBatch(db);

        batch.set(logRef, {
          uid: targetUid,
          dateKey,
          reason,
          points,
          villainId: active ? active.id : '',
          queued: !active,
          sourceId: safeSource,
          note: (note || '').slice(0, 240),
          createdAt: now,
        });

        let leveledUpTo: { name: string; level: number; villainName: string } | null = null;
        let milestoneHit: number | null = null;

        if (active) {
          const prevPower = getVillainPowerForOwner(active, targetUid);
          const nextPowerVal = prevPower + points;
          const nextPowerMap = { ...(active.powerByStudent || {}) };
          nextPowerMap[targetUid] = nextPowerVal;
          const prevLevel = getVillainLevel(prevPower);
          const nextLevel = getVillainLevel(nextPowerVal);
          const nextGrowth = { ...(active.dailyGrowth || {}) };
          nextGrowth[dateKey] = (nextGrowth[dateKey] || 0) + points;
          const totalAbsorbed = active.ownerUid
            ? nextPowerVal
            : Object.values(nextPowerMap).reduce((s, n) => s + (n || 0), 0);

          batch.update(doc(db, `institutes/${instituteId}/villains`, active.id), {
            powerByStudent: nextPowerMap,
            level: nextLevel.level,
            totalAbsorbed,
            dailyGrowth: nextGrowth,
            updatedAt: now,
          });

          if (nextLevel.level > prevLevel.level) {
            leveledUpTo = { level: nextLevel.level, name: nextLevel.name, villainName: active.name };
          }
          const milestones = [200, 500, 1000, 1500, 2000, 3000];
          for (const m of milestones) {
            if (prevPower < m && nextPowerVal >= m) {
              milestoneHit = m;
            }
          }
        } else {
          const m = members.find((x) => x.uid === targetUid);
          batch.update(doc(db, `institutes/${instituteId}/members`, targetUid), {
            pendingPenaltyPoints: (m?.pendingPenaltyPoints || 0) + points,
            updatedAt: now,
          });
        }

        await batch.commit();

        if (leveledUpTo) {
          void pushNotification(
            targetUid,
            `Villain Evolved: Level ${leveledUpTo.level} (${leveledUpTo.name})`,
            `${leveledUpTo.villainName} absorbed +${points} power and transformed into ${leveledUpTo.name} form!`,
            'system'
          );
        } else if (milestoneHit) {
          void pushNotification(
            targetUid,
            `Villain Power Milestone: ${milestoneHit}`,
            `Your villain crossed ${milestoneHit} power points after a penalty of +${points}.`,
            'system'
          );
        }
        return true;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/penaltyLogs/${penaltyId}`);
        return false;
      }
    },
    [instituteId, uid, villains, members, pushNotification]
  );

  // ---- Joint Villain Creation, Ending & Personalization ----
  const spawnIndependentVillains = useCallback(
    async (opts: {
      pairGroupId: string;
      name: string;
      description: string;
      durationDays: number;
      requestedBy: string;
      requestedByName: string;
      approvedBy: string;
      approvedByName: string;
      accentByUid: Record<string, VillainAccent>;
      memberUids: string[];
    }): Promise<string[]> => {
      if (!instituteId) return [];
      const now = new Date();
      const nowIso = now.toISOString();
      const endDate = new Date(now.getTime() + opts.durationDays * 86400000).toISOString();
      const spawnedIds: string[] = [];
      const batch = writeBatch(db);

      for (const ownerUid of opts.memberUids) {
        const vId = `vil_${opts.pairGroupId}_${ownerUid.slice(0, 8)}`.slice(0, 120);
        const memberDoc = members.find((m) => m.uid === ownerUid);
        const pendingCarry = Math.max(0, memberDoc?.pendingPenaltyPoints || 0);
        const lvl = getVillainLevel(pendingCarry);
        const accent: VillainAccent =
          opts.accentByUid[ownerUid] || (ownerUid === institute?.student1Uid ? 'purple' : 'cyan');

        spawnedIds.push(vId);
        batch.set(doc(db, `institutes/${instituteId}/villains`, vId), {
          name: opts.name.trim().slice(0, 80),
          description: opts.description.trim().slice(0, 400),
          imageUrl: '',
          durationDays: opts.durationDays,
          startDate: nowIso,
          endDate,
          status: 'active',
          powerByStudent: { [ownerUid]: pendingCarry },
          createdBy: uid,
          createdAt: nowIso,
          updatedAt: nowIso,
          ownerUid,
          pairGroupId: opts.pairGroupId,
          accentColor: accent,
          level: lvl.level,
          totalAbsorbed: pendingCarry,
          dailyGrowth: pendingCarry > 0 ? { [getDateKey(now)]: pendingCarry } : {},
          requestedBy: opts.requestedBy,
          requestedByName: opts.requestedByName,
          approvedBy: opts.approvedBy,
          approvedByName: opts.approvedByName,
          approvalHistory: [
            {
              at: nowIso,
              action: 'activated',
              byUid: opts.approvedBy,
              byName: opts.approvedByName,
              note:
                pendingCarry > 0
                  ? `Jointly activated. Carried over ${pendingCarry} queued penalty pts.`
                  : 'Jointly activated.',
            },
          ],
        });

        // Clear owner's own pending queue once transferred to their new villain
        if (ownerUid === uid && pendingCarry > 0) {
          batch.update(doc(db, `institutes/${instituteId}/members`, ownerUid), {
            pendingPenaltyPoints: 0,
            updatedAt: nowIso,
          });
        }
      }

      await batch.commit();
      return spawnedIds;
    },
    [instituteId, members, institute?.student1Uid, uid]
  );

  const requestJointVillainCreate = useCallback(
    async (opts: {
      name: string;
      description: string;
      durationDays: number;
      accent: VillainAccent;
    }) => {
      if (!instituteId || !uid || !institute) return;
      const cleanName = opts.name.trim().slice(0, 80);
      if (cleanName.length < 2) {
        showToast('Enter a villain name (at least 2 characters).');
        return;
      }
      if (myActiveVillain) {
        showToast('You already have an active villain. End it before creating a new one.');
        return;
      }
      const existingPending = villainRequests.find((r) => r.type === 'create_joint' && r.status === 'pending');
      if (existingPending) {
        showToast('A joint villain creation request is already pending approval.');
        return;
      }

      const hasPartner = Boolean(partner?.uid);
      const myName = getStudentNameByUid(uid, institute, members);
      const nowIso = new Date().toISOString();
      const pairGroupId = `grp_${Date.now().toString(36)}`;
      const dur = Math.max(1, Math.min(365, Math.round(opts.durationDays)));

      if (!hasPartner) {
        await spawnIndependentVillains({
          pairGroupId,
          name: cleanName,
          description: opts.description,
          durationDays: dur,
          requestedBy: uid,
          requestedByName: myName,
          approvedBy: uid,
          approvedByName: myName,
          accentByUid: { [uid]: opts.accent },
          memberUids: [uid],
        });
        showToast('Your independent 3D villain is now active.');
        return;
      }

      const reqId = `vreq_create_${pairGroupId}`;
      try {
        await setDoc(doc(db, `institutes/${instituteId}/villainRequests`, reqId), {
          type: 'create_joint',
          status: 'pending',
          requestedBy: uid,
          requestedByName: myName,
          targetPartnerUid: partner!.uid,
          name: cleanName,
          description: opts.description.trim().slice(0, 400),
          durationDays: dur,
          accentByUid: { [uid]: opts.accent },
          pairGroupId,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        await pushNotification(
          partner!.uid,
          `Villain Approval Request: ${cleanName}`,
          `${myName} proposed a ${dur}-day joint villain challenge. Approve to spawn independent 3D villains for both of you.`,
          'system'
        );
        showToast('Joint villain request sent for partner approval.');
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/villainRequests/${reqId}`);
      }
    },
    [instituteId, uid, institute, myActiveVillain, villainRequests, partner, members, spawnIndependentVillains, pushNotification, showToast]
  );

  const respondJointVillainCreate = useCallback(
    async (reqId: string, approve: boolean, partnerAccent?: VillainAccent) => {
      if (!instituteId || !uid || !institute) return;
      if (villainActionGuardRef.current.has(reqId)) return;
      villainActionGuardRef.current.add(reqId);

      try {
        const reqRef = doc(db, `institutes/${instituteId}/villainRequests`, reqId);
        const snap = await getDoc(reqRef);
        if (!snap.exists()) {
          showToast('Request no longer exists.');
          return;
        }
        const req = { id: snap.id, ...(snap.data() as Omit<VillainRequestDoc, 'id'>) };
        if (req.status !== 'pending') {
          showToast('This request has already been resolved.');
          return;
        }
        const myName = getStudentNameByUid(uid, institute, members);
        const nowIso = new Date().toISOString();

        if (!approve) {
          await updateDoc(reqRef, {
            status: 'rejected',
            resolvedBy: uid,
            resolvedByName: myName,
            resolvedAt: nowIso,
            updatedAt: nowIso,
          });
          await pushNotification(
            req.requestedBy,
            `Villain Request Rejected: ${req.name || 'Villain'}`,
            `${myName} declined the joint villain proposal. No villains were activated.`,
            'system'
          );
          showToast('Joint villain request rejected.');
          return;
        }

        const pairGroupId = req.pairGroupId || `grp_${Date.now().toString(36)}`;
        const memberUids = Array.from(new Set([req.requestedBy, uid]));
        const alreadyActive = villains.some((v) => v.status === 'active' && v.pairGroupId === pairGroupId);
        if (alreadyActive) {
          showToast('Villains for this request are already active.');
          return;
        }

        const accentByUid: Record<string, VillainAccent> = {
          ...(req.accentByUid || {}),
          [uid]: partnerAccent || 'cyan',
        };
        const spawnedIds = await spawnIndependentVillains({
          pairGroupId,
          name: req.name || 'Shadow Sovereign',
          description: req.description || '',
          durationDays: req.durationDays || 30,
          requestedBy: req.requestedBy,
          requestedByName: req.requestedByName,
          approvedBy: uid,
          approvedByName: myName,
          accentByUid,
          memberUids,
        });

        await updateDoc(reqRef, {
          status: 'approved',
          resolvedBy: uid,
          resolvedByName: myName,
          resolvedAt: nowIso,
          accentByUid,
          spawnedVillainIds: spawnedIds,
          updatedAt: nowIso,
        });

        await pushNotification(
          req.requestedBy,
          `Villain Activated: ${req.name || 'Villain'}`,
          `${myName} approved! Both independent 3D villains are now live.`,
          'system'
        );
        await pushNotification(
          uid,
          `Villain Activated: ${req.name || 'Villain'}`,
          `Your independent ${req.durationDays || 30}-day 3D villain is now active.`,
          'system'
        );
        showToast('Approved! Independent 3D villains activated for both students.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/villainRequests/${reqId}`);
      } finally {
        villainActionGuardRef.current.delete(reqId);
      }
    },
    [instituteId, uid, institute, members, villains, spawnIndependentVillains, pushNotification, showToast]
  );

  const requestJointVillainEnd = useCallback(
    async (villainIds: string[], reason: string) => {
      if (!instituteId || !uid || !institute) return;
      const targets = villains.filter((v) => villainIds.includes(v.id) && v.status === 'active');
      if (targets.length === 0) return;

      const myName = getStudentNameByUid(uid, institute, members);
      const nowIso = new Date().toISOString();
      const cleanReason = (reason.trim() || 'Ended by mutual request').slice(0, 300);

      // Solo institute or personal non-paired villain owned solely by user
      const isJoint = targets.some((v) => Boolean(v.pairGroupId) || !v.ownerUid) && Boolean(partner?.uid);
      if (!isJoint) {
        const batch = writeBatch(db);
        targets.forEach((v) => {
          batch.update(doc(db, `institutes/${instituteId}/villains`, v.id), {
            status: 'archived',
            expiredAt: nowIso,
            endReason: cleanReason,
            requestedBy: uid,
            requestedByName: myName,
            approvedBy: uid,
            approvedByName: myName,
            approvalHistory: [
              ...(v.approvalHistory || []).slice(-29),
              { at: nowIso, action: 'archived', byUid: uid, byName: myName, note: cleanReason },
            ],
            updatedAt: nowIso,
          });
        });
        await batch.commit();
        showToast('Villain archived permanently. Historical stats preserved.');
        return;
      }

      const existingPending = villainRequests.find((r) => r.type === 'end_joint' && r.status === 'pending');
      if (existingPending) {
        showToast('An end/archive approval request is already pending.');
        return;
      }

      const reqId = `vreq_end_${Date.now().toString(36)}`;
      try {
        await setDoc(doc(db, `institutes/${instituteId}/villainRequests`, reqId), {
          type: 'end_joint',
          status: 'pending',
          requestedBy: uid,
          requestedByName: myName,
          targetPartnerUid: partner!.uid,
          targetVillainIds: targets.map((t) => t.id),
          name: targets[0].name,
          reason: cleanReason,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        await pushNotification(
          partner!.uid,
          `Villain End Approval Needed`,
          `${myName} requested to archive "${targets[0].name}" (${cleanReason}). Historical records will be preserved.`,
          'system'
        );
        showToast('End/archive request sent for partner approval.');
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/villainRequests/${reqId}`);
      }
    },
    [instituteId, uid, institute, villains, partner, members, villainRequests, pushNotification, showToast]
  );

  const respondJointVillainEnd = useCallback(
    async (reqId: string, approve: boolean) => {
      if (!instituteId || !uid || !institute) return;
      if (villainActionGuardRef.current.has(reqId)) return;
      villainActionGuardRef.current.add(reqId);

      try {
        const reqRef = doc(db, `institutes/${instituteId}/villainRequests`, reqId);
        const snap = await getDoc(reqRef);
        if (!snap.exists()) return;
        const req = { id: snap.id, ...(snap.data() as Omit<VillainRequestDoc, 'id'>) };
        if (req.status !== 'pending') {
          showToast('This request has already been resolved.');
          return;
        }
        const myName = getStudentNameByUid(uid, institute, members);
        const nowIso = new Date().toISOString();

        if (!approve) {
          await updateDoc(reqRef, {
            status: 'rejected',
            resolvedBy: uid,
            resolvedByName: myName,
            resolvedAt: nowIso,
            updatedAt: nowIso,
          });
          await pushNotification(
            req.requestedBy,
            `Villain Archive Declined`,
            `${myName} rejected ending "${req.name || 'Villain'}". Both villains remain active.`,
            'system'
          );
          showToast('End request rejected. Villains continue normally.');
          return;
        }

        const batch = writeBatch(db);
        const targetIds = req.targetVillainIds || [];
        targetIds.forEach((vId) => {
          const v = villains.find((x) => x.id === vId);
          if (!v || v.status !== 'active') return;
          batch.update(doc(db, `institutes/${instituteId}/villains`, vId), {
            status: 'archived',
            expiredAt: nowIso,
            endReason: req.reason || 'Jointly archived',
            requestedBy: req.requestedBy,
            requestedByName: req.requestedByName,
            approvedBy: uid,
            approvedByName: myName,
            approvalHistory: [
              ...(v.approvalHistory || []).slice(-29),
              {
                at: nowIso,
                action: 'archived',
                byUid: uid,
                byName: myName,
                note: `Requested by ${req.requestedByName}. Reason: ${req.reason || 'Jointly ended'}`,
              },
            ],
            updatedAt: nowIso,
          });
        });

        batch.update(reqRef, {
          status: 'approved',
          resolvedBy: uid,
          resolvedByName: myName,
          resolvedAt: nowIso,
          updatedAt: nowIso,
        });
        await batch.commit();

        await pushNotification(
          req.requestedBy,
          `Villain Archived: ${req.name || 'Villain'}`,
          `${myName} approved archiving. All power and penalty records are preserved permanently in the Archive.`,
          'system'
        );
        showToast('Villains archived. Full history preserved.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/villainRequests/${reqId}`);
      } finally {
        villainActionGuardRef.current.delete(reqId);
      }
    },
    [instituteId, uid, institute, members, villains, pushNotification, showToast]
  );

  const cancelVillainRequest = useCallback(
    async (reqId: string) => {
      if (!instituteId) return;
      try {
        await updateDoc(doc(db, `institutes/${instituteId}/villainRequests`, reqId), {
          status: 'cancelled',
          updatedAt: new Date().toISOString(),
        });
        showToast('Villain request cancelled.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
          showToast('Only the creator can cancel this request while the partner is still active.');
          return;
        }
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/villainRequests/${reqId}`);
      }
    },
    [instituteId, showToast]
  );

  const resolveVillainRequestSolo = useCallback(
    async (reqId: string) => {
      if (!instituteId || !uid || !institute) return;
      if (villainActionGuardRef.current.has(reqId)) return;
      villainActionGuardRef.current.add(reqId);
      try {
        const reqRef = doc(db, `institutes/${instituteId}/villainRequests`, reqId);
        const snap = await getDoc(reqRef);
        if (!snap.exists()) {
          showToast('Request no longer exists.');
          return;
        }
        const req = { id: snap.id, ...(snap.data() as Omit<VillainRequestDoc, 'id'>) };
        if (req.status !== 'pending') {
          showToast('This request has already been resolved.');
          return;
        }

        const nowIso = new Date().toISOString();
        const myName = getStudentNameByUid(uid, institute, members);

        try {
          await updateDoc(reqRef, {
            status: 'approved',
            resolvedBy: uid,
            resolvedByName: myName,
            resolvedAt: nowIso,
            updatedAt: nowIso,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
            showToast(
              'Partner account is still active. Ask them to approve, or ask the Owner Admin to remove them if unavailable.'
            );
            return;
          }
          throw err;
        }

        if (req.type === 'create_joint') {
          if (!myActiveVillain) {
            const pairGroupId = req.pairGroupId || `grp_${Date.now().toString(36)}`;
            const spawnedIds = await spawnIndependentVillains({
              pairGroupId,
              name: req.name || 'Shadow Sovereign',
              description: req.description || '',
              durationDays: req.durationDays || 30,
              requestedBy: req.requestedBy,
              requestedByName: req.requestedByName,
              approvedBy: uid,
              approvedByName: myName,
              accentByUid: {
                ...(req.accentByUid || {}),
                [uid]: req.accentByUid?.[uid] || (uid === institute.student1Uid ? 'purple' : 'cyan'),
              },
              memberUids: [uid],
            });
            showToast(
              spawnedIds.length > 0
                ? 'Villain activated solo (partner unavailable).'
                : 'Request marked approved.'
            );
          } else {
            showToast('Cleared pending villain request.');
          }
        } else {
          const batch = writeBatch(db);
          let archivedCount = 0;
          (req.targetVillainIds || []).forEach((vId) => {
            const v = villains.find((x) => x.id === vId);
            if (!v || v.status !== 'active') return;
            archivedCount += 1;
            batch.update(doc(db, `institutes/${instituteId}/villains`, vId), {
              status: 'archived',
              expiredAt: nowIso,
              endReason: req.reason || 'Archived solo (partner unavailable)',
              requestedBy: req.requestedBy,
              requestedByName: req.requestedByName,
              approvedBy: uid,
              approvedByName: myName,
              approvalHistory: [
                ...(v.approvalHistory || []).slice(-29),
                {
                  at: nowIso,
                  action: 'archived',
                  byUid: uid,
                  byName: myName,
                  note: `Archived solo (partner unavailable). Reason: ${req.reason || 'Ended'}`,
                },
              ],
              updatedAt: nowIso,
            });
          });
          if (archivedCount > 0) {
            await batch.commit();
          }
          showToast('Villain archived solo with historical records preserved.');
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/villainRequests/${reqId}`);
      } finally {
        villainActionGuardRef.current.delete(reqId);
      }
    },
    [instituteId, uid, institute, members, myActiveVillain, villains, spawnIndependentVillains, showToast]
  );

  const updateVillainAccent = useCallback(
    async (villainId: string, accent: VillainAccent) => {
      if (!instituteId) return;
      try {
        await updateDoc(doc(db, `institutes/${instituteId}/villains`, villainId), {
          accentColor: accent,
          updatedAt: new Date().toISOString(),
        });
        showToast('Villain energy color updated.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/villains/${villainId}`);
      }
    },
    [instituteId, showToast]
  );

  // ---- Dual-Approval Institute Exit / Join ----
  const executeApprovedExit = useCallback(async () => {
    if (!instituteId || !uid || !institute) return;
    const nowIso = new Date().toISOString();
    membershipChangingRef.current = true;
    try {
      const patch = computeInstituteRemovalPatch(institute, uid, nowIso);
      const batch = writeBatch(db);
      batch.update(doc(db, 'institutes', instituteId), {
        memberIds: patch.memberIds,
        student1Uid: patch.student1Uid,
        student2Uid: patch.student2Uid,
        student1Name: patch.student1Name,
        student2Name: patch.student2Name,
        updatedAt: patch.updatedAt,
      });
      batch.delete(doc(db, `institutes/${instituteId}/members`, uid));
      batch.update(doc(db, 'users', uid), {
        instituteId: '',
        slot: 0,
        updatedAt: nowIso,
      });

      let reopenedInvite = false;
      if (
        institute.inviteCode &&
        shouldReopenInviteForInstitute({ memberIds: patch.memberIds, student2Uid: patch.student2Uid })
      ) {
        const inviteRef = doc(db, 'invites', institute.inviteCode);
        const inviteSnap = await getDoc(inviteRef);
        if (inviteSnap.exists() && inviteSnap.data()?.status === 'claimed') {
          batch.update(inviteRef, {
            status: 'open',
            claimedBy: '',
            updatedAt: nowIso,
          });
          reopenedInvite = true;
        }
      }

      await batch.commit();
      setUserDoc((prev) => (prev ? { ...prev, instituteId: '', slot: 0, updatedAt: nowIso } : prev));
      setInstitute(null);
      clearInMemoryInstituteRecords();
      showToast(
        reopenedInvite
          ? 'You have exited the institute. Its invite code is now open again.'
          : 'Exited institute. You can join or create another workspace.'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}`);
    } finally {
      window.setTimeout(() => {
        membershipChangingRef.current = false;
      }, 500);
    }
  }, [instituteId, uid, institute, clearInMemoryInstituteRecords, showToast]);

  const requestMembershipChange = useCallback(
    async (type: 'exit' | 'join', opts?: { inviteCode?: string; reason?: string }) => {
      if (!instituteId || !uid || !institute) return;
      const nowIso = new Date().toISOString();
      const myName = getStudentNameByUid(uid, institute, members);
      const hasPartner = (institute.memberIds?.length || 1) >= 2 && Boolean(institute.student2Uid);
      const reqRef = doc(db, `institutes/${instituteId}/membershipRequests`, 'current');

      try {
        await setDoc(reqRef, {
          type,
          status: hasPartner ? 'pending' : 'approved',
          requestedBy: uid,
          requestedByName: myName,
          approvals: { [uid]: true },
          targetInviteCode: (opts?.inviteCode || '').trim().toUpperCase().slice(0, 16),
          reason: (opts?.reason || '').trim().slice(0, 300),
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        if (hasPartner) {
          const partnerUid = institute.memberIds.find((id) => id !== uid);
          if (partnerUid) {
            await pushNotification(
              partnerUid,
              type === 'exit' ? 'Approval Needed: Exit Institute' : 'Approval Needed: Switch/Join Institute',
              `${myName} requested to ${type === 'exit' ? 'exit the institute' : `join institute (${opts?.inviteCode || ''})`}. Review in Settings.`,
              'system'
            );
          }
          showToast('Request sent. Partner approval requested (you can also complete exit anytime in Settings if partner is unavailable).');
        } else if (type === 'exit') {
          await executeApprovedExit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/membershipRequests/current`);
      }
    },
    [instituteId, uid, institute, members, pushNotification, executeApprovedExit, showToast]
  );

  const approveMembershipChange = useCallback(
    async (forceSoloExit = false) => {
      if (!instituteId || !uid || !institute || !membershipRequest) return;
      const nowIso = new Date().toISOString();
      const nextApprovals = { ...(membershipRequest.approvals || {}), [uid]: true };
      const isSolo = (institute.memberIds?.length || 1) <= 1 || !institute.student2Uid;
      const bothApproved =
        Boolean(institute.student1Uid && nextApprovals[institute.student1Uid]) &&
        (!institute.student2Uid || Boolean(nextApprovals[institute.student2Uid]));
      const canSelfExit =
        forceSoloExit &&
        membershipRequest.type === 'exit' &&
        membershipRequest.requestedBy === uid;
      const attemptApprove = bothApproved || isSolo || forceSoloExit;

      try {
        await updateDoc(doc(db, `institutes/${instituteId}/membershipRequests`, 'current'), {
          approvals: nextApprovals,
          status: attemptApprove ? 'approved' : 'pending',
          updatedAt: nowIso,
        });
        if (attemptApprove) {
          if (membershipRequest.type === 'exit' && membershipRequest.requestedBy === uid) {
            await executeApprovedExit();
          } else if (membershipRequest.type === 'exit') {
            await pushNotification(
              membershipRequest.requestedBy,
              'Exit Approved',
              'Approval complete for your exit request. Click "Complete Exit Now" in Settings.',
              'system'
            );
            showToast('Approved! Your partner can now finalize their exit in Settings.');
          } else {
            showToast('Approval complete for institute switch.');
          }
        } else {
          showToast('Approval recorded.');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (
          (forceSoloExit && !canSelfExit) &&
          (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions'))
        ) {
          showToast(
            'Your partner is still active and has not approved yet. Ask the Owner Admin if they are unavailable.'
          );
          return;
        }
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/membershipRequests/current`);
      }
    },
    [instituteId, uid, institute, membershipRequest, executeApprovedExit, pushNotification, showToast]
  );

  const cancelMembershipChange = useCallback(async () => {
    if (!instituteId || !membershipRequest) return;
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/membershipRequests`, 'current'), {
        status: 'cancelled',
        updatedAt: new Date().toISOString(),
      });
      showToast('Membership request cancelled.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/membershipRequests/current`);
    }
  }, [instituteId, membershipRequest, showToast]);

  // Auto-heal promoted Seat 1 slot and reopen claimed invite if Seat 2 is vacant
  useEffect(() => {
    if (!instituteVerified || !instituteId || !uid || !institute) return;
    const nowIso = new Date().toISOString();

    if (institute.student1Uid === uid) {
      if (userDoc && userDoc.slot !== 1) {
        void updateDoc(doc(db, 'users', uid), { slot: 1, updatedAt: nowIso }).catch(() => {});
      }
      if (selfMember && selfMember.slot === 2) {
        void updateDoc(doc(db, `institutes/${instituteId}/members`, uid), { slot: 1, updatedAt: nowIso }).catch(() => {});
      }
    }

    if (shouldReopenInviteForInstitute(institute) && institute.inviteCode) {
      const healKey = `${institute.id}_${institute.inviteCode}_${institute.memberIds.join(',')}`;
      if (inviteHealRef.current === healKey) return;
      inviteHealRef.current = healKey;
      const inviteRef = doc(db, 'invites', institute.inviteCode);
      void getDoc(inviteRef)
        .then((snap) => {
          if (snap.exists() && snap.data()?.status === 'claimed') {
            return updateDoc(inviteRef, { status: 'open', claimedBy: '', updatedAt: new Date().toISOString() });
          }
          return undefined;
        })
        .catch(() => {});
    }
  }, [instituteId, uid, institute, userDoc, selfMember]);

  const generateWeeklyReport = useCallback(
    async (weekStartDate?: Date) => {
      if (!instituteId || !institute || !uid) return;
      const start = weekStartDate || getWeekStartDate(new Date());
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      const startKey = getDateKey(start);
      const endKey = getDateKey(end);
      const reportId = `week_${startKey}`;

      const ref = doc(db, `institutes/${instituteId}/reports`, reportId);
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) return;

      const summary: WeeklyReportDoc['summary'] = {};
      members.forEach((m) => {
        const weeklyTasks = tasks.filter(
          (t) =>
            t.status === 'active' &&
            t.dateKey >= startKey &&
            t.dateKey <= endKey &&
            (t.scope === 'shared' ? t.acceptedBy.includes(m.uid) : t.ownerUid === m.uid)
        );
        const weeklyPoints = weeklyTasks.reduce(
          (sum, t) => sum + (t.completedBy?.[m.uid] ? (t.lockedPoints?.[m.uid] ?? t.points) : 0),
          0
        );
        const att = attendance.filter((a) => a.uid === m.uid && a.dateKey >= startKey && a.dateKey <= endKey);
        const presentDays = att.filter((a) => a.status === 'present').length;
        const absentDays = att.filter((a) => a.status === 'absent').length;
        const attendancePercent = att.length > 0 ? Math.round((presentDays / att.length) * 100) : 0;

        const mBacklogs = backlogs.filter((b) => b.uid === m.uid);
        const backlogsAdded = mBacklogs
          .filter((b) => b.createdAt.slice(0, 10) >= startKey && b.createdAt.slice(0, 10) <= endKey)
          .reduce((sum, b) => sum + (typeof b.count === 'number' ? Math.max(0, b.count) : 1), 0);
        const backlogsCleared = mBacklogs
          .filter((b) => b.status === 'cleared' && b.updatedAt.slice(0, 10) >= startKey && b.updatedAt.slice(0, 10) <= endKey)
          .length;

        const mSyllabus = syllabus.filter((s) => s.uid === m.uid);
        const syllabusPercent = getSyllabusCompletion(mSyllabus, getActiveSyllabusCheckpoints(institute)).pct;

        const villainPower = activeVillain?.powerByStudent?.[m.uid] || 0;

        summary[m.uid] = {
          uid: m.uid,
          name: getStudentNameByUid(m.uid, institute, members),
          weeklyPoints,
          attendancePercent,
          presentDays,
          absentDays,
          villainPower,
          backlogsAdded,
          backlogsCleared,
          syllabusPercent,
          avgTestScorePercent: 0,
          avgAccuracy: 0,
          streakDays: m.streakDays || 0,
        };
      });

      try {
        await setDoc(ref, {
          weekKey: startKey,
          startDate: startKey,
          endDate: endKey,
          summary,
          createdBy: uid,
          createdAt: new Date().toISOString(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/reports/${reportId}`);
      }
    },
    [instituteId, institute, uid, members, tasks, attendance, backlogs, syllabus, activeVillain]
  );

  // Automatic maintenance checks (run once per session ONLY after resetRequest status & core collections are loaded)
  useEffect(() => {
    if (!instituteVerified || !instituteId || !uid || !institute || dataLoading || !resetRequestLoaded || !coreSnapshotsReady) {
      return;
    }
    if (resetClearingRef.current || isDeletionInProgressStatus(resetRequest?.status)) return;
    if (maintenanceRanRef.current === `${instituteId}_${uid}`) return;
    maintenanceRanRef.current = `${instituteId}_${uid}`;

    const clearedAt = resetRequest?.status === 'completed' ? resetRequest.updatedAt : null;

    const runMaintenance = async () => {
      const nowMs = Date.now();
      const nowIso = new Date().toISOString();

      // 1. Auto-expire ALL active villains past their endDate & warn within 24h
      const activeVillains = villains.filter((v) => v.status === 'active');
      for (const active of activeVillains) {
        const endMs = new Date(active.endDate).getTime();
        if (Number.isNaN(endMs)) continue;
        if (nowMs >= endMs) {
          try {
            await updateDoc(doc(db, `institutes/${instituteId}/villains`, active.id), {
              status: 'archived',
              expiredAt: nowIso,
              endReason: 'Deadline expired automatically',
              updatedAt: nowIso,
            });
            if (!active.ownerUid || active.ownerUid === uid) {
              void pushNotification(
                uid,
                `Villain Deadline Reached: ${active.name}`,
                'This villain has been archived permanently with all power and penalty records intact.',
                'system'
              );
            }
          } catch (err) {
            console.warn('Villain expiry check skipped:', err);
          }
        } else if (endMs - nowMs <= 86400000 && (!active.ownerUid || active.ownerUid === uid)) {
          const warnKey = `kon_air_vwarn_${active.id}_${getDateKey()}`;
          try {
            if (!localStorage.getItem(warnKey)) {
              localStorage.setItem(warnKey, '1');
              void pushNotification(
                uid,
                `Villain Deadline Soon: ${active.name}`,
                'Less than 24 hours left before this villain archives permanently.',
                'system'
              );
            }
          } catch {
            // ignore storage errors
          }
        }
      }

      // 2. Check yesterday's attendance deadline (midnight) — strictly respect Delete All Data epoch!
      const yesterday = getYesterdayDateKey();
      if (
        shouldAutoMarkYesterdayAbsent({
          instituteCreatedAt: institute.createdAt,
          clearedAt,
          yesterdayKey: yesterday,
        })
      ) {
        const attId = `${yesterday}_${uid}`;
        const attRef = doc(db, `institutes/${instituteId}/attendance`, attId);
        try {
          const attSnap = await getDoc(attRef);
          if (!attSnap.exists()) {
            await setDoc(attRef, {
              uid,
              dateKey: yesterday,
              status: 'absent',
              autoMarked: true,
              penaltyApplied: true,
              correctionRequest: null,
              history: [
                {
                  at: nowIso,
                  byUid: uid,
                  fromStatus: 'unmarked',
                  toStatus: 'absent',
                  note: 'Automatically marked absent after midnight deadline.',
                },
              ],
              createdAt: nowIso,
              updatedAt: nowIso,
            });
            await applyPenalty({
              uid,
              dateKey: yesterday,
              reason: 'absence',
              points: 100,
              sourceId: attId,
              note: `Unmarked attendance on ${yesterday}`,
            });
          }
        } catch (err) {
          console.warn('Midnight attendance check skipped:', err);
        }
      }

      // 3. Missed yesterday tasks -> transfer incomplete points to villain/queue once
      const yTasks = tasks.filter(
        (t) =>
          t.status === 'active' &&
          t.dateKey === yesterday &&
          !t.isRecovery &&
          (t.scope === 'personal' ? t.ownerUid === uid : t.acceptedBy.includes(uid)) &&
          !t.completedBy?.[uid] &&
          !t.penaltyAppliedFor?.[uid]
      );
      for (const task of yTasks.slice(0, 10)) {
        const applied = await applyPenalty({
          uid,
          dateKey: yesterday,
          reason: 'missed_task',
          points: task.points,
          sourceId: task.id,
          note: `Missed task: ${task.title}`,
        });
        if (applied) {
          try {
            await updateDoc(doc(db, `institutes/${instituteId}/tasks`, task.id), {
              penaltyAppliedFor: { ...(task.penaltyAppliedFor || {}), [uid]: true },
              updatedAt: nowIso,
            });
          } catch (err) {
            console.warn('Penalty flag update failed:', err);
          }
        }
      }

      // 4. Sunday-night auto weekly report — NEVER create an empty report after Delete All Data
      const today = new Date();
      if (
        today.getDay() === 0 &&
        today.getHours() >= 20 &&
        shouldAutoGenerateWeeklyReport({
          taskCount: tasks.length,
          attendanceCount: attendance.length,
          backlogCount: backlogs.length,
          syllabusCount: syllabus.length,
          penaltyCount: penaltyLogs.length,
        })
      ) {
        await generateWeeklyReport(getWeekStartDate(today));
      }
    };

    void runMaintenance();
  }, [
    instituteVerified,
    instituteId,
    uid,
    institute,
    dataLoading,
    resetRequestLoaded,
    coreSnapshotsReady,
    resetRequest,
    villains,
    tasks,
    attendance.length,
    backlogs.length,
    syllabus.length,
    penaltyLogs.length,
    applyPenalty,
    generateWeeklyReport,
    pushNotification,
  ]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setAuthError(msg);
      throw err;
    }
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
  }, []);

  const toggleTheme = useCallback(async () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (uid) {
      try {
        await updateDoc(doc(db, 'users', uid), {
          theme: next,
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
    }
  }, [theme, uid]);

  const seedMySyllabus = useCallback(async () => {
    if (!instituteId || !uid) return;
    const base = `institutes/${instituteId}/syllabus`;
    const now = new Date().toISOString();
    const existingIds = new Set(syllabus.filter((s) => s.uid === uid).map((s) => s.chapterId));
    const missing = JEE_SYLLABUS_TEMPLATE.filter((c) => !existingIds.has(c.chapterId));
    if (missing.length === 0) return;

    try {
      const batch = writeBatch(db);
      missing.forEach((c) => {
        const docId = `${slugify(c.subject)}_${c.chapterId}_${uid}`;
        batch.set(doc(db, base, docId), {
          uid,
          subject: c.subject,
          chapterId: c.chapterId,
          chapterName: c.chapterName,
          unit: c.unit,
          order: c.order,
          theory: false,
          notes: false,
          dpp: false,
          modules: false,
          revision: false,
          ncert: false,
          pyq: false,
          updatedAt: now,
        });
      });
      await batch.commit();
      showToast('JEE syllabus initialized for your account.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, base);
    }
  }, [instituteId, uid, syllabus, showToast]);

  const deleteByQueryBatched = useCallback(async (qRef: ReturnType<typeof query>) => {
    let safety = 0;
    let deletedCount = 0;
    let remainingCount = 0;
    let firstError: unknown = null;

    while (safety < 50) {
      safety += 1;
      const snap = await getDocsFromServer(qRef);
      if (snap.empty) {
        remainingCount = 0;
        break;
      }

      // Delete in chunks of 100 for reliable server commits
      const docs = snap.docs;
      let chunkFailedCount = 0;
      for (let i = 0; i < docs.length; i += 100) {
        const slice = docs.slice(i, i + 100);
        try {
          const batch = writeBatch(db);
          slice.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          deletedCount += slice.length;
        } catch {
          // If a batch rolls back (e.g. a single doc blocked by rule/state), retry each doc individually
          for (const d of slice) {
            try {
              await deleteDoc(d.ref);
              deletedCount += 1;
            } catch (docErr) {
              chunkFailedCount += 1;
              if (!firstError) firstError = docErr;
            }
          }
        }
      }

      if (chunkFailedCount > 0) {
        remainingCount = chunkFailedCount;
        break;
      }
    }

    if (remainingCount === 0) {
      const verifySnap = await getDocsFromServer(qRef);
      remainingCount = verifySnap.size;
    }

    return { deletedCount, remainingCount, error: firstError };
  }, []);

  const clearOwnPrivateCollections = useCallback(
    async (base: string, targetUid: string): Promise<string[]> => {
      const privateTargets: { label: string; q: ReturnType<typeof query> }[] = [
        {
          label: 'notifications',
          q: query(collection(db, `${base}/notifications`), where('targetUid', '==', targetUid), limit(300)),
        },
        {
          label: 'journals',
          q: query(collection(db, `${base}/journals`), where('ownerUid', '==', targetUid), limit(300)),
        },
        {
          label: 'personal events',
          q: query(collection(db, `${base}/events`), where('ownerUid', '==', targetUid), limit(300)),
        },
        {
          label: 'testAttempts',
          q: query(collection(db, `${base}/testAttempts`), where('uid', '==', targetUid), limit(300)),
        },
      ];
      const failed: string[] = [];
      for (const target of privateTargets) {
        try {
          const res = await deleteByQueryBatched(target.q);
          if (res.remainingCount > 0) {
            console.error(`Private deletion incomplete on ${target.label}:`, res.error);
            failed.push(target.label);
          }
        } catch (err) {
          console.error(`Private deletion failed on ${target.label}:`, err);
          failed.push(target.label);
        }
      }
      return failed;
    },
    [deleteByQueryBatched]
  );

  const clearLocalInstituteState = useCallback(() => {
    setTasks([]);
    setVillains([]);
    setVillainRequests([]);
    setMembershipRequest(null);
    setPenaltyLogs([]);
    setAttendance([]);
    setSyllabus([]);
    setBacklogs([]);
    setTests([]);
    setMyAttempts({});
    setPartnerAttempts({});
    setDoubts([]);
    setEvents([]);
    setReports([]);
    setNotices([]);
    setNotifications([]);
    setInAppAlerts([]);
    setJournals([]);
    setTargets([]);
    setRevisions([]);
    setMistakes([]);
    seenNotifIdsRef.current = new Set();
    if (instituteId && uid) {
      maintenanceRanRef.current = `${instituteId}_${uid}`;
    }
  }, [instituteId, uid]);

  const executeApprovedReset = useCallback(async () => {
    if (!instituteId || !uid || !institute) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const msg = 'You are offline. Connect to the internet to permanently delete all cloud data.';
      showToast(msg);
      throw new Error(msg);
    }
    if (resetClearingRef.current) return;
    resetClearingRef.current = true;
    const base = `institutes/${instituteId}`;
    const now = new Date().toISOString();
    const reqRef = doc(db, `${base}/resetRequests`, 'current');

    const sharedCollectionsToWipe = [
      'tasks',
      'villains',
      'villainRequests',
      'membershipRequests',
      'penaltyLogs',
      'attendance',
      'syllabus',
      'backlogs',
      'tests',
      'reports',
      'notices',
      'targets',
      'revisions',
      'mistakes',
    ];

    const failedCollections: string[] = [];

    try {
      // 0. Confirm the approval flag is persisted on the Firestore server before deleting subcollections
      const reqSnap = await getDocFromServer(reqRef);
      if (!reqSnap.exists() || reqSnap.data()?.status !== 'approved') {
        throw new Error('Deletion approval is not synced on the cloud server yet. Please retry.');
      }
      const existingClearedBy: string[] = Array.isArray(reqSnap.data()?.clearedBy)
        ? (reqSnap.data()?.clearedBy as string[])
        : [];

      // 1. Wipe doubt replies then doubts using server-authoritative queries
      try {
        let doubtSafety = 0;
        while (doubtSafety < 30) {
          doubtSafety += 1;
          const doubtsSnap = await getDocsFromServer(query(collection(db, `${base}/doubts`), limit(100)));
          if (doubtsSnap.empty) break;
          for (const doubtDoc of doubtsSnap.docs) {
            const replyRes = await deleteByQueryBatched(
              query(collection(db, `${base}/doubts/${doubtDoc.id}/replies`), limit(300))
            );
            if (replyRes.remainingCount > 0) {
              throw replyRes.error || new Error(`Could not delete replies for doubt ${doubtDoc.id}`);
            }
            await deleteDoc(doubtDoc.ref);
          }
        }
        const verifyDoubts = await getDocsFromServer(query(collection(db, `${base}/doubts`), limit(1)));
        if (!verifyDoubts.empty) {
          failedCollections.push('doubts');
        }
      } catch (err) {
        console.error('Delete All Data failed on doubts:', err);
        failedCollections.push('doubts');
      }

      // 1b. Wipe server-stored Doubt Room & Test Centre media files
      try {
        const token = await user?.getIdToken().catch(() => '');
        if (token) {
          await Promise.all([
            deleteInstituteDoubtMedia(instituteId, token),
            deleteInstituteTestMedia(instituteId, token),
          ]);
        }
      } catch (err) {
        console.warn('Media cleanup warning:', err);
      }

      // 2. Wipe own private docs (notifications, journals, personal events, testAttempts) BEFORE wiping tests
      const privateFailed = await clearOwnPrivateCollections(base, uid);
      failedCollections.push(...privateFailed);

      // 3. Wipe all institute-wide subcollections with server verification
      for (const colName of sharedCollectionsToWipe) {
        try {
          const res = await deleteByQueryBatched(query(collection(db, `${base}/${colName}`), limit(300)));
          if (res.remainingCount > 0) {
            console.error(`Delete All Data incomplete on ${colName}:`, res.error);
            failedCollections.push(colName);
          }
        } catch (err) {
          console.error(`Delete All Data failed on ${colName}:`, err);
          failedCollections.push(colName);
        }
      }

      // 4. Wipe shared calendar events using rule-compliant scope filter
      try {
        const res = await deleteByQueryBatched(
          query(collection(db, `${base}/events`), where('scope', '==', 'shared'), limit(300))
        );
        if (res.remainingCount > 0) {
          console.error('Delete All Data incomplete on shared events:', res.error);
          failedCollections.push('shared events');
        }
      } catch (err) {
        console.error('Delete All Data failed on shared events:', err);
        failedCollections.push('shared events');
      }

      // 5. Never mark completed or claim success if ANY collection still has records on Firestore
      if (failedCollections.length > 0) {
        const summary = summarizeDeletionFailures(failedCollections);
        showToast(summary);
        throw new Error(summary);
      }

      // 6. Reset studyRoom state
      const allMemberIds = Array.from(new Set([...(institute.memberIds || []), uid]));
      const idleStatuses: StudyRoomStateDoc['statuses'] = {};
      allMemberIds.forEach((mId) => {
        idleStatuses[mId] = { state: 'idle', subject: '', updatedAt: Date.now() };
      });
      await setDoc(doc(db, `${base}/studyRoom`, 'state'), {
        mode: 'focus',
        focusMinutes: 50,
        breakMinutes: 10,
        isRunning: false,
        endsAtMs: 0,
        remainingSeconds: 50 * 60,
        updatedBy: uid,
        statuses: idleStatuses,
        updatedAt: now,
      });

      // 7. Zero out points, streaks, pending penalties, and study status for ALL institute members
      const failedMembers: string[] = [];
      for (const mId of allMemberIds) {
        try {
          await updateDoc(doc(db, `${base}/members`, mId), {
            streakDays: 0,
            lifetimePoints: 0,
            pendingPenaltyPoints: 0,
            studyState: 'idle',
            studySubject: '',
            updatedAt: now,
          });
        } catch (err) {
          console.error(`Member counter reset failed for ${mId}:`, err);
          failedMembers.push(mId);
        }
      }
      if (failedMembers.includes(uid)) {
        const msg = 'Could not reset your score/streak counters on the server. Please retry Delete All Data.';
        showToast(msg);
        throw new Error(msg);
      }

      // 8. Clear custom countdowns, shared AIMs, custom checkpoints, and disable school bell auto-notifications
      await updateDoc(doc(db, 'institutes', instituteId), {
        examCountdowns: DEFAULT_COUNTDOWNS,
        aims: [],
        aimSlideSeconds: 5,
        syllabusCheckpoints: DEFAULT_SYLLABUS_CHECKPOINTS,
        schoolSchedule: {
          ...DEFAULT_SCHOOL_SCHEDULE,
          notificationsEnabled: false,
        },
        updatedAt: now,
      });

      const nextCleared = Array.from(new Set([...existingClearedBy, uid]));
      const latestResetSnap = await getDocFromServer(reqRef);
      const latestApprovals = (
        latestResetSnap.exists() ? latestResetSnap.data()?.approvals : resetRequest?.approvals
      ) as Record<string, boolean> | undefined;
      const isFullyDone = shouldMarkResetCompleted({
        allMemberIds,
        nextCleared,
        approvals: latestApprovals,
        actorUid: uid,
      });

      await updateDoc(reqRef, {
        clearedBy: nextCleared,
        status: isFullyDone ? 'completed' : 'approved',
        updatedAt: now,
      });

      clearLocalInstituteState();
      await clearBrowserAppStorage();
      showToast('All saved cloud and local data has been permanently deleted.');
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Cloud deletion incomplete')) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Unable to complete cloud deletion.';
      showToast(msg);
      throw err instanceof Error ? err : new Error(msg);
    } finally {
      resetClearingRef.current = false;
    }
  }, [instituteId, uid, institute, deleteByQueryBatched, clearOwnPrivateCollections, clearLocalInstituteState, showToast]);

  // If approved reset is incomplete for this user, finish clearing cleanly & verify on server
  useEffect(() => {
    if (!instituteId || !uid || !resetRequestLoaded || !resetRequest || resetRequest.status !== 'approved') return;
    if ((resetRequest.clearedBy || []).includes(uid)) return;
    if (resetClearingRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const hasPartner = (institute?.memberIds?.length || 1) >= 2 && Boolean(institute?.student2Uid);
    // Only auto-run private cleanup for the second student after shared wipe has already succeeded (clearedBy.length > 0).
    // If clearedBy is empty, require Retry Delete All Data so executeApprovedReset finishes the full server-verified wipe.
    if (!hasPartner || (resetRequest.clearedBy || []).length === 0) {
      return;
    }

    const finishOwnReset = async () => {
      resetClearingRef.current = true;
      const now = new Date().toISOString();
      const base = `institutes/${instituteId}`;
      try {
        const failed = await clearOwnPrivateCollections(base, uid);
        if (failed.length > 0) {
          showToast(summarizeDeletionFailures(failed));
          return;
        }
        await updateDoc(doc(db, `${base}/members`, uid), {
          streakDays: 0,
          lifetimePoints: 0,
          pendingPenaltyPoints: 0,
          studyState: 'idle',
          studySubject: '',
          updatedAt: now,
        });
        const nextCleared = Array.from(new Set([...(resetRequest.clearedBy || []), uid]));
        const allIds = institute?.memberIds || [uid];
        await updateDoc(doc(db, `${base}/resetRequests`, 'current'), {
          clearedBy: nextCleared,
          status: allIds.every((id) => nextCleared.includes(id)) ? 'completed' : 'approved',
          updatedAt: now,
        });
        clearLocalInstituteState();
        await clearBrowserAppStorage();
        showToast('Delete All Data complete. Your private records, local caches, and counters were permanently erased.');
      } catch (err) {
        console.error('Finish own Delete All Data failed:', err);
        showToast('Could not finish deleting your private records. Check your connection and retry.');
      } finally {
        resetClearingRef.current = false;
      }
    };
    void finishOwnReset();
  }, [
    instituteId,
    uid,
    institute?.memberIds,
    institute?.student2Uid,
    resetRequestLoaded,
    resetRequest,
    clearOwnPrivateCollections,
    clearLocalInstituteState,
    showToast,
  ]);

  const requestFullReset = useCallback(async () => {
    if (!instituteId || !uid || !institute) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const msg = 'You are offline. Connect to the internet to permanently delete all cloud data.';
      showToast(msg);
      throw new Error(msg);
    }
    const now = new Date().toISOString();
    const myName = getStudentNameByUid(uid, institute, members);
    const hasPartner = (institute.memberIds?.length || 1) >= 2 && Boolean(institute.student2Uid);
    const reqRef = doc(db, `institutes/${instituteId}/resetRequests`, 'current');

    // If an approved (interrupted) deletion request already exists, re-run full server-verified execution directly
    if (resetRequest?.status === 'approved') {
      await executeApprovedReset();
      return;
    }

    try {
      await setDoc(reqRef, {
        requestedBy: uid,
        requestedByName: myName,
        approvals: { [uid]: true },
        clearedBy: [],
        status: hasPartner ? 'pending' : 'approved',
        createdAt: now,
        updatedAt: now,
      });

      if (hasPartner) {
        const partnerUid = institute.memberIds.find((id) => id !== uid);
        if (partnerUid) {
          await pushNotification(
            partnerUid,
            'Delete All Data Approval Needed',
            `${myName} requested to permanently delete all saved institute data. Open Settings to approve or cancel.`,
            'system'
          );
        }
        showToast('Delete All Data request sent. Both students must approve before permanent deletion runs.');
      } else {
        await executeApprovedReset();
      }
    } catch (err) {
      if (err instanceof Error && (err.message.startsWith('Cloud deletion incomplete') || err.message.startsWith('You are offline'))) {
        throw err;
      }
      handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/resetRequests/current`);
    }
  }, [instituteId, uid, institute, members, resetRequest?.status, pushNotification, executeApprovedReset, showToast]);

  const approveFullReset = useCallback(
    async (retryUnavailablePartner = false) => {
      if (!instituteId || !uid || !institute || !resetRequest) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const msg = 'You are offline. Connect to the internet to permanently delete all cloud data.';
        showToast(msg);
        throw new Error(msg);
      }
      const now = new Date().toISOString();
      const nextApprovals = { ...(resetRequest.approvals || {}), [uid]: true };
      const soloPending = canCompletePendingRequestSolo(institute, resetRequest.status);
      const bothApproved =
        Boolean(institute.student1Uid && nextApprovals[institute.student1Uid]) &&
        (!institute.student2Uid || Boolean(nextApprovals[institute.student2Uid]));
      const shouldApprove = bothApproved || soloPending || retryUnavailablePartner;

      try {
        await updateDoc(doc(db, `institutes/${instituteId}/resetRequests`, 'current'), {
          approvals: nextApprovals,
          status: shouldApprove ? 'approved' : 'pending',
          updatedAt: now,
        });

        if (shouldApprove) {
          await executeApprovedReset();
        } else {
          const partnerUid = institute.memberIds?.find((id) => id !== uid);
          if (partnerUid) {
            const myName = getStudentNameByUid(uid, institute, members);
            void pushNotification(
              partnerUid,
              'Approval Needed: Delete All Data',
              `${myName} approved Delete All Data. Waiting for your approval in Settings.`,
              'system'
            );
          }
          showToast('Your approval is recorded. Waiting for partner approval.');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (
          retryUnavailablePartner &&
          (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions'))
        ) {
          const friendly =
            'Your partner account is still active and has not approved yet. Ask them to approve, or ask the Owner Admin (amresh.harsh07@gmail.com) to remove them or approve in the Admin Panel.';
          showToast(friendly);
          throw new Error(friendly);
        }
        if (
          err instanceof Error &&
          (err.message.startsWith('Cloud deletion incomplete') || err.message.startsWith('You are offline'))
        ) {
          throw err;
        }
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/resetRequests/current`);
      }
    },
    [instituteId, uid, institute, members, resetRequest, pushNotification, executeApprovedReset, showToast]
  );

  const cancelFullReset = useCallback(async () => {
    if (!instituteId || !resetRequest) return;
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/resetRequests`, 'current'), {
        status: 'cancelled',
        updatedAt: new Date().toISOString(),
      });
      const partnerUid = institute?.memberIds?.find((id) => id !== uid);
      if (partnerUid) {
        const myName = getStudentNameByUid(uid, institute, members);
        void pushNotification(
          partnerUid,
          'Delete All Data Cancelled',
          `${myName} cancelled the pending Delete All Data request.`,
          'system'
        );
      }
      showToast('Delete All Data request cancelled.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/resetRequests/current`);
    }
  }, [instituteId, institute, members, uid, resetRequest, pushNotification, showToast]);

  // Kota School bell watcher — fires once per period/break/lunch start across the whole app
  useEffect(() => {
    if (!instituteVerified || !instituteId || !uid || !institute) return;
    if (resetClearingRef.current || isDeletionInProgressStatus(resetRequest?.status)) return;
    const schedule =
      institute.schoolSchedule &&
      Array.isArray(institute.schoolSchedule.periods) &&
      institute.schoolSchedule.periods.length > 0
        ? institute.schoolSchedule
        : DEFAULT_SCHOOL_SCHEDULE;

    if (schedule.notificationsEnabled === false) return;

    const checkBell = () => {
      const nowDate = new Date();
      const dateKey = getDateKey(nowDate);
      const weekday = nowDate.getDay();
      if (schedule.holidayWeekdays?.includes(weekday)) return;
      if (schedule.holidayDates?.includes(dateKey)) return;

      const storageKey = `kon_air_school_notified_${dateKey}`;
      let firedIds: string[] = [];
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) firedIds = JSON.parse(raw) as string[];
      } catch {
        firedIds = [];
      }

      const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

      for (const period of schedule.periods) {
        const [sh, sm] = (period.startTime || '').split(':').map(Number);
        if (Number.isNaN(sh) || Number.isNaN(sm)) continue;
        const startMinutes = sh * 60 + sm;
        const diff = nowMinutes - startMinutes;

        // Notify within the first 2 minutes after start, strictly once per period per day
        if (diff >= 0 && diff <= 2 && !firedIds.includes(period.id)) {
          firedIds.push(period.id);
          try {
            localStorage.setItem(storageKey, JSON.stringify(firedIds));
          } catch {
            // ignore storage errors
          }

          const title =
            period.type === 'lunch'
              ? `Lunch Break Started (${period.startTime}–${period.endTime})`
              : period.type === 'break'
              ? `${period.label} Started (${period.startTime}–${period.endTime})`
              : `${period.label} Started${period.subject ? `: ${period.subject}` : ''}`;

          const body =
            period.type === 'lunch'
              ? 'Step away from your desk and recharge for the next session.'
              : period.type === 'break'
              ? `Take a quick break until ${period.endTime}.`
              : `Scheduled ${period.startTime} – ${period.endTime} in KOTA SCHOOL.`;

          void pushNotification(uid, title, body, 'system');
        }
      }
    };

    checkBell();
    const interval = window.setInterval(checkBell, 15000);
    return () => window.clearInterval(interval);
  }, [instituteVerified, instituteId, uid, institute, resetRequest?.status, pushNotification]);

  const createInstitute = useCallback(
    async (displayName: string) => {
      if (!user) return;
      const cleanName = displayName.trim().slice(0, 80);
      const now = new Date().toISOString();
      const newInstituteId = `konair_${Date.now().toString(36)}`;
      const inviteCode = generateInviteCode();

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'institutes', newInstituteId), {
          name: 'KON AIR',
          inviteCode,
          createdBy: user.uid,
          memberIds: [user.uid],
          student1Uid: user.uid,
          student2Uid: '',
          student1Name: cleanName,
          student2Name: '',
          examCountdowns: DEFAULT_COUNTDOWNS,
          createdAt: now,
          updatedAt: now,
        });
        batch.set(doc(db, 'invites', inviteCode), {
          inviteCode,
          instituteId: newInstituteId,
          createdBy: user.uid,
          status: 'open',
          claimedBy: '',
          createdAt: now,
          updatedAt: now,
        });
        batch.update(doc(db, 'users', user.uid), {
          displayName: cleanName,
          instituteId: newInstituteId,
          slot: 1,
          updatedAt: now,
        });
        await batch.commit();

        // Create member doc and initial studyRoom doc after institute exists (Master Gate!)
        const batch2 = writeBatch(db);
        batch2.set(doc(db, `institutes/${newInstituteId}/members`, user.uid), {
          uid: user.uid,
          slot: 1,
          displayName: cleanName,
          photoURL: user.photoURL || '',
          streakDays: 0,
          lifetimePoints: 0,
          pendingPenaltyPoints: 0,
          studyState: 'idle',
          studySubject: '',
          updatedAt: now,
        });
        batch2.set(doc(db, `institutes/${newInstituteId}/studyRoom`, 'state'), {
          mode: 'focus',
          focusMinutes: 50,
          breakMinutes: 10,
          isRunning: false,
          endsAtMs: 0,
          remainingSeconds: 50 * 60,
          updatedBy: user.uid,
          statuses: {
            [user.uid]: { state: 'idle', subject: '', updatedAt: Date.now() },
          },
          updatedAt: now,
        });
        await batch2.commit();

        setUserDoc((prev) =>
          prev ? { ...prev, displayName: cleanName, instituteId: newInstituteId, slot: 1, updatedAt: now } : prev
        );
        showToast(`Institute created. Invite code: ${inviteCode}`);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `institutes/${newInstituteId}`);
      }
    },
    [user, showToast]
  );

  const joinInstitute = useCallback(
    async (rawCode: string, displayName: string) => {
      if (!user) return;
      const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const cleanName = displayName.trim().slice(0, 80);
      if (code.length < 6 || code.length > 10) {
        throw new Error('Please enter a valid 8-character invitation code.');
      }

      const inviteSnap = await getDoc(doc(db, 'invites', code));
      if (!inviteSnap.exists()) {
        throw new Error('Invitation code not found. Verify the code with your partner.');
      }
      const invite = inviteSnap.data() as { instituteId: string; status: string; createdBy: string };
      if (invite.status !== 'open') {
        throw new Error('This invitation code has already been claimed by a second student.');
      }
      if (invite.instituteId === userDoc?.instituteId) {
        throw new Error('You are already a member of this institute.');
      }

      const targetId = invite.instituteId;
      const now = new Date().toISOString();

      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'invites', code), {
          status: 'claimed',
          claimedBy: user.uid,
          updatedAt: now,
        });
        batch.update(doc(db, 'institutes', targetId), {
          memberIds: arrayUnion(user.uid),
          student2Uid: user.uid,
          student2Name: cleanName,
          updatedAt: now,
        });
        batch.update(doc(db, 'users', user.uid), {
          displayName: cleanName,
          instituteId: targetId,
          slot: 2,
          updatedAt: now,
        });
        await batch.commit();

        await setDoc(doc(db, `institutes/${targetId}/members`, user.uid), {
          uid: user.uid,
          slot: 2,
          displayName: cleanName,
          photoURL: user.photoURL || '',
          streakDays: 0,
          lifetimePoints: 0,
          pendingPenaltyPoints: 0,
          studyState: 'idle',
          studySubject: '',
          updatedAt: now,
        });

        setUserDoc((prev) =>
          prev ? { ...prev, displayName: cleanName, instituteId: targetId, slot: 2, updatedAt: now } : prev
        );
        showToast('Joined KON AIR as KON AIR-2.');
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `institutes/${targetId}`);
      }
    },
    [user, userDoc?.instituteId, showToast]
  );

  const updateDisplayName = useCallback(
    async (newName: string) => {
      if (!user || !userDoc || !instituteId) return;
      const clean = newName.trim().slice(0, 80);
      if (!clean) throw new Error('Display name cannot be empty.');
      const now = new Date().toISOString();
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'users', user.uid), {
          displayName: clean,
          updatedAt: now,
        });
        batch.update(doc(db, `institutes/${instituteId}/members`, user.uid), {
          displayName: clean,
          updatedAt: now,
        });
        if (userDoc.slot === 1) {
          batch.update(doc(db, 'institutes', instituteId), {
            student1Name: clean,
            updatedAt: now,
          });
        } else if (userDoc.slot === 2) {
          batch.update(doc(db, 'institutes', instituteId), {
            student2Name: clean,
            updatedAt: now,
          });
        }
        await batch.commit();
        setUserDoc((prev) => (prev ? { ...prev, displayName: clean, updatedAt: now } : prev));
        showToast('Display name updated.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `institutes/${instituteId}/members/${user.uid}`);
      }
    },
    [user, userDoc, instituteId, showToast]
  );

  // Check if current week needs syllabus seeding prompt helper export
  const value: InstituteContextValue = {
    authReady,
    user,
    userDoc,
    institute,
    members,
    partner,
    selfMember,
    tasks,
    villains,
    activeVillain,
    myActiveVillain,
    partnerActiveVillain,
    villainRequests,
    membershipRequest,
    penaltyLogs,
    attendance,
    syllabus,
    backlogs,
    tests,
    myAttempts,
    partnerAttempts,
    doubts,
    studyRoom,
    events,
    reports,
    notices,
    notifications,
    inAppAlerts,
    notifPrefs,
    journals,
    targets,
    revisions,
    mistakes,
    resetRequest,
    totalDataSizeBytes,
    theme,
    syncState: isOnline ? syncState : 'offline',
    isOnline,
    isAdmin,
    isRestricted,
    dataLoading,
    authError,
    browserNotifPermission,
    browserNotifsEnabled: notifPrefs.browserAlerts,
    inIframe,
    isSecureContext,
    swStatus,
    fcmStatus,
    fcmMessage,
    serverPushStatus,
    signInWithGoogle,
    logout,
    toggleTheme,
    createInstitute,
    joinInstitute,
    updateDisplayName,
    applyPenalty,
    requestJointVillainCreate,
    respondJointVillainCreate,
    requestJointVillainEnd,
    respondJointVillainEnd,
    resolveVillainRequestSolo,
    cancelVillainRequest,
    updateVillainAccent,
    requestMembershipChange,
    approveMembershipChange,
    cancelMembershipChange,
    executeApprovedExit,
    seedMySyllabus,
    generateWeeklyReport,
    pushNotification,
    markNotificationRead,
    toggleNotificationRead,
    markAllNotificationsRead,
    removeAllNotifications,
    dismissInAppAlert,
    updateNotifPrefs,
    enableBrowserNotifications,
    toggleBrowserNotifsEnabled,
    sendTestInAppNotification,
    sendTestBrowserNotification,
    requestFullReset,
    approveFullReset,
    cancelFullReset,
    refreshPartnerAttempt,
    toast,
    showToast,
  };

  return <InstituteContext.Provider value={value}>{children}</InstituteContext.Provider>;
}

// Keep unused imports check clean
export { getDocs, getWeekKey };
