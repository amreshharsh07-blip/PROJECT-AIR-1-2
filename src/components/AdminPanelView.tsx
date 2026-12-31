import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BarChart3,
  BookOpen,
  Building2,
  CalendarCheck,
  Check,
  CheckCircle2,
  CheckSquare,
  Eye,
  FileText,
  Flame,
  KeyRound,
  Layers,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Target,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import {
  OWNER_ADMIN_EMAIL,
  canAdminMutateTarget,
  computeInstituteRemovalPatch,
  getUserAccountStatus,
  isOwnerAdminAccount,
  isOwnerAdminEmail,
  shouldReopenInviteForInstitute,
} from '../lib/admin';
import type {
  AttendanceDoc,
  BacklogDoc,
  DoubtDoc,
  InstituteDoc,
  MemberDoc,
  MembershipRequestDoc,
  PenaltyLogDoc,
  ResetRequestDoc,
  Subject,
  SyllabusDoc,
  TargetDoc,
  TaskDoc,
  TestAttemptDoc,
  TestPaperDoc,
  UserDoc,
  VillainDoc,
  VillainRequestDoc,
} from '../lib/types';
import {
  formatDateTime,
  formatShortDate,
  getActiveSyllabusCheckpoints,
  getDateKey,
  getSyllabusCompletion,
  getVillainLevel,
  getVillainPowerForOwner,
} from '../lib/utils';
import { Modal } from './ui/Modal';
import { StudentInitialAvatar } from './ui/Primitives';

interface UserDashboardSnapshot {
  user: UserDoc;
  institute: InstituteDoc | null;
  member: MemberDoc | null;
  partnerMember: MemberDoc | null;
  tasks: TaskDoc[];
  villains: VillainDoc[];
  attendance: AttendanceDoc[];
  syllabus: SyllabusDoc[];
  backlogs: BacklogDoc[];
  tests: TestPaperDoc[];
  attempts: TestAttemptDoc[];
  doubts: DoubtDoc[];
  penalties: PenaltyLogDoc[];
  targets: TargetDoc[];
}

type StatusFilter = 'all' | 'active' | 'banned' | 'removed';
type AdminTab = 'users' | 'institutes';

type PendingAction =
  | { type: 'ban'; target: UserDoc }
  | { type: 'remove'; target: UserDoc }
  | { type: 'delete_user'; target: UserDoc }
  | { type: 'delete_institute'; target: InstituteDoc }
  | null;

const STATUS_STYLES = {
  active: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
  banned: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20',
  removed: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20',
} as const;

export function AdminPanelView() {
  const { user, showToast } = useInstitute();
  const allowed = isOwnerAdminAccount(user);

  const [tab, setTab] = useState<AdminTab>('users');
  const [usersList, setUsersList] = useState<UserDoc[]>([]);
  const [institutesList, setInstitutesList] = useState<InstituteDoc[]>([]);
  const [membersByInst, setMembersByInst] = useState<Record<string, Record<string, MemberDoc>>>({});
  const [inviteStatusByCode, setInviteStatusByCode] = useState<Record<string, 'open' | 'claimed' | 'missing'>>({});
  const [resetReqsByInst, setResetReqsByInst] = useState<Record<string, ResetRequestDoc | null>>({});
  const [membershipReqsByInst, setMembershipReqsByInst] = useState<Record<string, MembershipRequestDoc | null>>({});
  const [villainReqsByInst, setVillainReqsByInst] = useState<Record<string, VillainRequestDoc[]>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [banReason, setBanReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [inspectingUid, setInspectingUid] = useState<string | null>(null);
  const [dashboardData, setDashboardData] = useState<UserDashboardSnapshot | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setError(null);
    try {
      const [usersSnap, instSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(200))),
        getDocs(query(collection(db, 'institutes'), limit(100))),
      ]);

      const fetchedUsers = usersSnap.docs
        .map((d) => d.data() as UserDoc)
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

      const fetchedInsts = instSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<InstituteDoc, 'id'>) }))
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

      const memberMaps: Record<string, Record<string, MemberDoc>> = {};
      const inviteStatuses: Record<string, 'open' | 'claimed' | 'missing'> = {};
      const resetReqMaps: Record<string, ResetRequestDoc | null> = {};
      const membershipReqMaps: Record<string, MembershipRequestDoc | null> = {};
      const villainReqMaps: Record<string, VillainRequestDoc[]> = {};

      await Promise.all(
        fetchedInsts.slice(0, 60).map(async (inst) => {
          try {
            const [mSnap, invSnap, resetSnap, memReqSnap, vReqSnap] = await Promise.all([
              getDocs(query(collection(db, `institutes/${inst.id}/members`), limit(4))),
              inst.inviteCode ? getDoc(doc(db, 'invites', inst.inviteCode)) : Promise.resolve(null),
              getDoc(doc(db, `institutes/${inst.id}/resetRequests`, 'current')),
              getDoc(doc(db, `institutes/${inst.id}/membershipRequests`, 'current')),
              getDocs(query(collection(db, `institutes/${inst.id}/villainRequests`), limit(20))),
            ]);
            const map: Record<string, MemberDoc> = {};
            mSnap.docs.forEach((docSnap) => {
              map[docSnap.id] = docSnap.data() as MemberDoc;
            });
            memberMaps[inst.id] = map;
            if (inst.inviteCode) {
              if (!invSnap || !invSnap.exists()) {
                inviteStatuses[inst.inviteCode] = 'missing';
              } else {
                inviteStatuses[inst.inviteCode] =
                  invSnap.data()?.status === 'claimed' ? 'claimed' : 'open';
              }
            }
            resetReqMaps[inst.id] = resetSnap.exists()
              ? (resetSnap.data() as ResetRequestDoc)
              : null;
            membershipReqMaps[inst.id] = memReqSnap.exists()
              ? ({ id: memReqSnap.id, ...(memReqSnap.data() as Omit<MembershipRequestDoc, 'id'>) })
              : null;
            villainReqMaps[inst.id] = vReqSnap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<VillainRequestDoc, 'id'>) }))
              .filter((r) => r.status === 'pending');
          } catch {
            memberMaps[inst.id] = {};
          }
        })
      );

      setUsersList(fetchedUsers);
      setInstitutesList(fetchedInsts);
      setMembersByInst(memberMaps);
      setInviteStatusByCode(inviteStatuses);
      setResetReqsByInst(resetReqMaps);
      setMembershipReqsByInst(membershipReqMaps);
      setVillainReqsByInst(villainReqMaps);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load users and institutes.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    if (allowed) {
      void loadDirectory();
    }
  }, [allowed, loadDirectory]);

  const instituteById = useMemo(() => {
    const map: Record<string, InstituteDoc> = {};
    institutesList.forEach((inst) => {
      map[inst.id] = inst;
    });
    return map;
  }, [institutesList]);

  const inspectUserDashboard = useCallback(
    async (target: UserDoc) => {
      if (!allowed) return;
      setInspectingUid(target.uid);
      setDashboardLoading(true);
      setDashboardError(null);
      setDashboardData(null);

      const instId = target.instituteId || target.lastInstituteId || '';
      const inst = instId ? instituteById[instId] || null : null;

      if (!instId || !inst) {
        setDashboardData({
          user: target,
          institute: null,
          member: null,
          partnerMember: null,
          tasks: [],
          villains: [],
          attendance: [],
          syllabus: [],
          backlogs: [],
          tests: [],
          attempts: [],
          doubts: [],
          penalties: [],
          targets: [],
        });
        setDashboardLoading(false);
        return;
      }

      const base = `institutes/${instId}`;
      try {
        const [
          membersSnap,
          tasksSnap,
          villainsSnap,
          attendanceSnap,
          syllabusSnap,
          backlogsSnap,
          testsSnap,
          attemptsSnap,
          doubtsSnap,
          penaltiesSnap,
          targetsSnap,
        ] = await Promise.all([
          getDocs(query(collection(db, `${base}/members`), limit(4))),
          getDocs(query(collection(db, `${base}/tasks`), limit(200))),
          getDocs(query(collection(db, `${base}/villains`), limit(60))),
          getDocs(query(collection(db, `${base}/attendance`), limit(180))),
          getDocs(query(collection(db, `${base}/syllabus`), limit(150))),
          getDocs(query(collection(db, `${base}/backlogs`), limit(150))),
          getDocs(query(collection(db, `${base}/tests`), limit(60))),
          getDocs(query(collection(db, `${base}/testAttempts`), limit(120))),
          getDocs(query(collection(db, `${base}/doubts`), limit(100))),
          getDocs(query(collection(db, `${base}/penaltyLogs`), limit(150))),
          getDocs(query(collection(db, `${base}/targets`), limit(60))),
        ]);

        const allMembers = membersSnap.docs.map((d) => d.data() as MemberDoc);
        const member = allMembers.find((m) => m.uid === target.uid) || null;
        const partnerMember = allMembers.find((m) => m.uid !== target.uid) || null;

        setDashboardData({
          user: target,
          institute: inst,
          member,
          partnerMember,
          tasks: tasksSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaskDoc, 'id'>) })),
          villains: villainsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VillainDoc, 'id'>) })),
          attendance: attendanceSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceDoc, 'id'>) })),
          syllabus: syllabusSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SyllabusDoc, 'id'>) })),
          backlogs: backlogsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BacklogDoc, 'id'>) })),
          tests: testsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TestPaperDoc, 'id'>) })),
          attempts: attemptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TestAttemptDoc, 'id'>) })),
          doubts: doubtsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DoubtDoc, 'id'>) })),
          penalties: penaltiesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PenaltyLogDoc, 'id'>) })),
          targets: targetsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TargetDoc, 'id'>) })),
        });
      } catch (err) {
        setDashboardError(err instanceof Error ? err.message : 'Unable to load user dashboard data.');
      } finally {
        setDashboardLoading(false);
      }
    },
    [allowed, instituteById]
  );

  // Keep inspected user metadata fresh after ban/unban/remove
  useEffect(() => {
    if (!inspectingUid) return;
    const latest = usersList.find((u) => u.uid === inspectingUid);
    if (!latest) {
      setInspectingUid(null);
      setDashboardData(null);
      return;
    }
    setDashboardData((prev) => (prev && prev.user.uid === inspectingUid ? { ...prev, user: latest } : prev));
  }, [usersList, inspectingUid]);

  const handleUnbanOrRestore = async (target: UserDoc) => {
    if (!canAdminMutateTarget(user, target)) return;
    setActionBusy(true);
    setError(null);
    const now = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        status: 'active',
        bannedReason: '',
        bannedAt: '',
        bannedBy: '',
        removedAt: '',
        removedBy: '',
        updatedAt: now,
      });
      setUsersList((prev) =>
        prev.map((u) =>
          u.uid === target.uid
            ? {
                ...u,
                status: 'active',
                bannedReason: '',
                bannedAt: '',
                bannedBy: '',
                removedAt: '',
                removedBy: '',
                updatedAt: now,
              }
            : u
        )
      );
      showToast(`Restored access for ${target.displayName || target.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore account.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmPendingAction = async () => {
    if (!pendingAction || !allowed) return;
    setActionBusy(true);
    setActionError(null);
    const now = new Date().toISOString();
    const adminEmail = user?.email || OWNER_ADMIN_EMAIL;

    try {
      if (pendingAction.type === 'ban') {
        const target = pendingAction.target;
        if (!canAdminMutateTarget(user, target)) {
          throw new Error('Cannot ban the owner account.');
        }
        const reason = banReason.trim().slice(0, 300);
        await updateDoc(doc(db, 'users', target.uid), {
          status: 'banned',
          bannedReason: reason,
          bannedAt: now,
          bannedBy: adminEmail,
          updatedAt: now,
        });
        setUsersList((prev) =>
          prev.map((u) =>
            u.uid === target.uid
              ? { ...u, status: 'banned', bannedReason: reason, bannedAt: now, bannedBy: adminEmail, updatedAt: now }
              : u
          )
        );
        showToast(`Banned ${target.displayName || target.email}.`);
      } else if (pendingAction.type === 'remove') {
        const target = pendingAction.target;
        if (!canAdminMutateTarget(user, target)) {
          throw new Error('Cannot remove the owner account.');
        }
        const batch = writeBatch(db);
        const instId = target.instituteId || '';

        let updatedInst: InstituteDoc | null = null;
        let reopenedCode: string | null = null;
        let nextResetStatus: 'approved' | 'cancelled' | null = null;
        let nextMemStatus: 'approved' | 'cancelled' | null = null;
        if (instId && instituteById[instId]) {
          const inst = instituteById[instId];
          const patch = computeInstituteRemovalPatch(inst, target.uid, now);
          batch.update(doc(db, 'institutes', instId), {
            memberIds: patch.memberIds,
            student1Uid: patch.student1Uid,
            student2Uid: patch.student2Uid,
            student1Name: patch.student1Name,
            student2Name: patch.student2Name,
            updatedAt: patch.updatedAt,
          });
          batch.delete(doc(db, `institutes/${instId}/members`, target.uid));
          if (patch.promotedUid && usersList.some((u) => u.uid === patch.promotedUid)) {
            if (membersByInst[instId]?.[patch.promotedUid]) {
              batch.update(doc(db, `institutes/${instId}/members`, patch.promotedUid), {
                slot: 1,
                updatedAt: now,
              });
            }
            batch.update(doc(db, 'users', patch.promotedUid), {
              slot: 1,
              updatedAt: now,
            });
          }
          if (
            inst.inviteCode &&
            shouldReopenInviteForInstitute({ memberIds: patch.memberIds, student2Uid: patch.student2Uid })
          ) {
            const inviteRef = doc(db, 'invites', inst.inviteCode);
            const inviteSnap = await getDoc(inviteRef);
            if (inviteSnap.exists() && inviteSnap.data()?.status === 'claimed') {
              batch.update(inviteRef, {
                status: 'open',
                claimedBy: '',
                updatedAt: now,
              });
              reopenedCode = inst.inviteCode;
            }
          }

          // Unblock any pending Delete All Data or Membership request that was waiting for the removed user
          const curReset = resetReqsByInst[instId];
          if (curReset && curReset.status === 'pending') {
            nextResetStatus =
              patch.memberIds.length === 1 && curReset.approvals?.[patch.student1Uid]
                ? 'approved'
                : 'cancelled';
            batch.update(doc(db, `institutes/${instId}/resetRequests`, 'current'), {
              status: nextResetStatus,
              updatedAt: now,
            });
          }
          const curMemReq = membershipReqsByInst[instId];
          if (curMemReq && curMemReq.status === 'pending') {
            nextMemStatus =
              patch.memberIds.length === 1 && curMemReq.approvals?.[patch.student1Uid]
                ? 'approved'
                : 'cancelled';
            batch.update(doc(db, `institutes/${instId}/membershipRequests`, 'current'), {
              status: nextMemStatus,
              updatedAt: now,
            });
          }

          updatedInst = {
            ...inst,
            memberIds: patch.memberIds,
            student1Uid: patch.student1Uid,
            student2Uid: patch.student2Uid,
            student1Name: patch.student1Name,
            student2Name: patch.student2Name,
            updatedAt: patch.updatedAt,
          };
        }

        if (usersList.some((u) => u.uid === target.uid)) {
          batch.update(doc(db, 'users', target.uid), {
            status: 'removed',
            instituteId: '',
            slot: 0,
            lastInstituteId: instId || target.lastInstituteId || '',
            removedAt: now,
            removedBy: adminEmail,
            updatedAt: now,
          });
        }

        await batch.commit();

        setUsersList((prev) =>
          prev.map((u) => {
            if (u.uid === target.uid) {
              return {
                ...u,
                status: 'removed',
                instituteId: '',
                slot: 0,
                lastInstituteId: instId || target.lastInstituteId || '',
                removedAt: now,
                removedBy: adminEmail,
                updatedAt: now,
              };
            }
            if (updatedInst && updatedInst.student1Uid === u.uid && u.slot !== 1) {
              return { ...u, slot: 1, updatedAt: now };
            }
            return u;
          })
        );
        if (updatedInst) {
          setInstitutesList((prev) => prev.map((i) => (i.id === updatedInst!.id ? updatedInst! : i)));
          setMembersByInst((prev) => {
            const copy = { ...(prev[updatedInst!.id] || {}) };
            delete copy[target.uid];
            if (updatedInst!.student1Uid && copy[updatedInst!.student1Uid]) {
              copy[updatedInst!.student1Uid] = { ...copy[updatedInst!.student1Uid], slot: 1, updatedAt: now };
            }
            return { ...prev, [updatedInst!.id]: copy };
          });
          if (reopenedCode) {
            setInviteStatusByCode((prev) => ({ ...prev, [reopenedCode!]: 'open' }));
          }
          if (nextResetStatus && resetReqsByInst[instId]) {
            setResetReqsByInst((prev) => ({
              ...prev,
              [instId]: prev[instId] ? { ...prev[instId]!, status: nextResetStatus!, updatedAt: now } : null,
            }));
          }
          if (nextMemStatus && membershipReqsByInst[instId]) {
            setMembershipReqsByInst((prev) => ({
              ...prev,
              [instId]: prev[instId] ? { ...prev[instId]!, status: nextMemStatus!, updatedAt: now } : null,
            }));
          }
        }
        showToast(
          reopenedCode
            ? `Removed ${target.displayName || target.email} and reopened invite code ${reopenedCode}.`
            : `Removed ${target.displayName || target.email} from their institute.`
        );
      } else if (pendingAction.type === 'delete_user') {
        const target = pendingAction.target;
        if (!canAdminMutateTarget(user, target)) {
          throw new Error('Cannot delete the owner account.');
        }
        await deleteDoc(doc(db, 'users', target.uid));
        setUsersList((prev) => prev.filter((u) => u.uid !== target.uid));
        if (inspectingUid === target.uid) {
          setInspectingUid(null);
          setDashboardData(null);
        }
        showToast(`Deleted user record for ${target.displayName || target.email}.`);
      } else if (pendingAction.type === 'delete_institute') {
        const inst = pendingAction.target;
        if ((inst.memberIds || []).length > 0) {
          throw new Error('Remove active members before deleting this institute.');
        }
        await deleteDoc(doc(db, 'institutes', inst.id));
        setInstitutesList((prev) => prev.filter((i) => i.id !== inst.id));
        showToast(`Deleted empty institute ${inst.name}.`);
      }

      setPendingAction(null);
      setBanReason('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed. Please retry.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAdminResolveReset = async (instId: string, decision: 'approved' | 'cancelled') => {
    if (!allowed) return;
    setActionBusy(true);
    setError(null);
    const now = new Date().toISOString();
    try {
      await updateDoc(doc(db, `institutes/${instId}/resetRequests`, 'current'), {
        status: decision,
        updatedAt: now,
      });
      setResetReqsByInst((prev) => ({
        ...prev,
        [instId]: prev[instId] ? { ...prev[instId]!, status: decision, updatedAt: now } : null,
      }));
      showToast(
        decision === 'approved'
          ? 'Approved Delete All Data request. The active student can execute permanent deletion in Settings.'
          : 'Cancelled pending Delete All Data request.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update Delete All Data request.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAdminResolveMembership = async (instId: string, decision: 'approved' | 'cancelled') => {
    if (!allowed) return;
    setActionBusy(true);
    setError(null);
    const now = new Date().toISOString();
    try {
      await updateDoc(doc(db, `institutes/${instId}/membershipRequests`, 'current'), {
        status: decision,
        updatedAt: now,
      });
      setMembershipReqsByInst((prev) => ({
        ...prev,
        [instId]: prev[instId] ? { ...prev[instId]!, status: decision, updatedAt: now } : null,
      }));
      showToast(
        decision === 'approved'
          ? 'Approved pending membership request.'
          : 'Cancelled pending membership request.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update membership request.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAdminCancelVillainReq = async (instId: string, reqId: string) => {
    if (!allowed) return;
    setActionBusy(true);
    setError(null);
    const now = new Date().toISOString();
    try {
      await updateDoc(doc(db, `institutes/${instId}/villainRequests`, reqId), {
        status: 'cancelled',
        updatedAt: now,
      });
      setVillainReqsByInst((prev) => ({
        ...prev,
        [instId]: (prev[instId] || []).filter((r) => r.id !== reqId),
      }));
      showToast('Cancelled pending villain request.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel villain request.');
    } finally {
      setActionBusy(false);
    }
  };

  const stats = useMemo(() => {
    let active = 0;
    let banned = 0;
    let removed = 0;
    usersList.forEach((u) => {
      const s = getUserAccountStatus(u);
      if (s === 'banned') banned += 1;
      else if (s === 'removed') removed += 1;
      else active += 1;
    });
    let totalPoints = 0;
    let studyingNow = 0;
    Object.values(membersByInst).forEach((mMap) => {
      Object.values(mMap).forEach((m) => {
        totalPoints += m.lifetimePoints || 0;
        if (m.studyState === 'studying') studyingNow += 1;
      });
    });
    const emptyInsts = institutesList.filter((i) => (i.memberIds || []).length === 0).length;
    return {
      totalUsers: usersList.length,
      active,
      banned,
      removed,
      totalInstitutes: institutesList.length,
      emptyInsts,
      totalPoints,
      studyingNow,
    };
  }, [usersList, institutesList, membersByInst]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return usersList.filter((u) => {
      const st = getUserAccountStatus(u);
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (!q) return true;
      const inst = u.instituteId ? instituteById[u.instituteId] : u.lastInstituteId ? instituteById[u.lastInstituteId] : null;
      return (
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q) ||
        (inst?.name || '').toLowerCase().includes(q) ||
        (inst?.inviteCode || '').toLowerCase().includes(q)
      );
    });
  }, [usersList, search, statusFilter, instituteById]);

  const filteredInstitutes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return institutesList;
    return institutesList.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.inviteCode.toLowerCase().includes(q) ||
        i.id.toLowerCase().includes(q) ||
        (i.student1Name || '').toLowerCase().includes(q) ||
        (i.student2Name || '').toLowerCase().includes(q)
    );
  }, [institutesList, search]);

  // Derived metrics for inspected user's dashboard
  const inspectedMetrics = useMemo(() => {
    if (!dashboardData) return null;
    const tUid = dashboardData.user.uid;
    const todayKey = getDateKey();

    const userTasks = dashboardData.tasks.filter(
      (t) =>
        t.status === 'active' &&
        (t.scope === 'personal' ? t.ownerUid === tUid : t.acceptedBy?.includes(tUid))
    );
    const todayTasks = userTasks.filter((t) => t.dateKey === todayKey && !t.isRecovery);
    const todayDone = todayTasks.filter((t) => t.completedBy?.[tUid]).length;
    const todayEarned = todayTasks
      .filter((t) => t.completedBy?.[tUid])
      .reduce((s, t) => s + (t.lockedPoints?.[tUid] ?? t.points ?? 0), 0);

    const userAtt = dashboardData.attendance
      .filter((a) => a.uid === tUid)
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    const presentCount = userAtt.filter((a) => a.status === 'present').length;
    const absentCount = userAtt.filter((a) => a.status === 'absent').length;
    const attendancePct =
      userAtt.length > 0 ? Math.round((presentCount / userAtt.length) * 100) : null;

    const checkpoints = getActiveSyllabusCheckpoints(dashboardData.institute);
    const userSyllabus = dashboardData.syllabus.filter((s) => s.uid === tUid);
    const subjects: Subject[] = ['Physics', 'Chemistry', 'Mathematics'];
    const syllabusBySubject = subjects.map((subj) => {
      const chapters = userSyllabus.filter((c) => c.subject === subj);
      const pct = getSyllabusCompletion(chapters, checkpoints).pct;
      return { subject: subj, chapters: chapters.length, pct };
    });

    const userBacklogs = dashboardData.backlogs.filter((b) => b.uid === tUid);
    const pendingBacklogsBySubj: Record<Subject, number> = {
      Physics: 0,
      Chemistry: 0,
      Mathematics: 0,
    };
    let clearedBacklogs = 0;
    userBacklogs.forEach((b) => {
      const n = typeof b.count === 'number' ? b.count : 1;
      if (b.status === 'pending') {
        pendingBacklogsBySubj[b.subject] = (pendingBacklogsBySubj[b.subject] || 0) + n;
      } else {
        clearedBacklogs += n;
      }
    });
    const totalPendingBacklogs =
      pendingBacklogsBySubj.Physics +
      pendingBacklogsBySubj.Chemistry +
      pendingBacklogsBySubj.Mathematics;

    const activeVillain =
      dashboardData.villains.find((v) => v.status === 'active' && v.ownerUid === tUid) ||
      dashboardData.villains.find((v) => v.status === 'active' && !v.ownerUid) ||
      null;
    const villainPower = getVillainPowerForOwner(activeVillain, tUid);
    const villainLevel = getVillainLevel(villainPower);
    const villainDaysLeft = activeVillain
      ? Math.max(0, Math.ceil((new Date(activeVillain.endDate).getTime() - Date.now()) / 86400000))
      : 0;

    const userAttempts = dashboardData.attempts
      .filter((a) => a.uid === tUid && a.status === 'submitted')
      .sort((a, b) => (b.submittedAt || b.updatedAt).localeCompare(a.submittedAt || a.updatedAt));
    const avgScorePct =
      userAttempts.length > 0
        ? Math.round(
            userAttempts.reduce(
              (s, a) => s + (a.maxScore > 0 ? (a.score / a.maxScore) * 100 : 0),
              0
            ) / userAttempts.length
          )
        : null;
    const avgAccuracy =
      userAttempts.length > 0
        ? Math.round(userAttempts.reduce((s, a) => s + (a.accuracy || 0), 0) / userAttempts.length)
        : null;

    const userDoubts = dashboardData.doubts.filter((d) => d.authorUid === tUid);
    const openDoubts = userDoubts.filter((d) => d.status === 'open').length;
    const userTargets = dashboardData.targets.filter((t) => t.ownerUid === tUid);
    const achievedTargets = userTargets.filter((t) => t.status === 'achieved').length;
    const userPenalties = dashboardData.penalties.filter((p) => p.uid === tUid);
    const totalPenaltyPts = userPenalties.reduce((s, p) => s + (p.points || 0), 0);

    return {
      todayTasks,
      todayDone,
      todayEarned,
      userAtt,
      presentCount,
      absentCount,
      attendancePct,
      syllabusBySubject,
      totalSyllabusChapters: userSyllabus.length,
      pendingBacklogsBySubj,
      totalPendingBacklogs,
      clearedBacklogs,
      activeVillain,
      villainPower,
      villainLevel,
      villainDaysLeft,
      userAttempts,
      avgScorePct,
      avgAccuracy,
      openDoubts,
      totalDoubts: userDoubts.length,
      userTargets,
      achievedTargets,
      totalPenaltyPts,
    };
  }, [dashboardData]);

  if (!allowed) {
    return (
      <div className="kon-card p-8 text-center space-y-3 max-w-lg mx-auto mt-10">
        <ShieldAlert className="w-8 h-8 text-rose-500 mx-auto" />
        <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
          Owner Access Only
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          The Admin Panel is strictly restricted to the verified owner account ({OWNER_ADMIN_EMAIL}).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-1">
            <ShieldCheck className="w-4 h-4" />
            Owner Admin Panel · {OWNER_ADMIN_EMAIL}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50">
            Users & Dashboard Control
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Ban, unban, remove accounts, and inspect live dashboards across every institute.
          </p>
        </div>

        <button
          onClick={() => void loadDirectory()}
          disabled={loading}
          className="kon-btn-secondary self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Refreshing...' : 'Refresh Directory'}
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="kon-card p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Users className="w-3.5 h-3.5 text-indigo-500" />
            Total Users
          </div>
          <div className="mt-2 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {stats.totalUsers}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.active} active · {stats.banned} banned · {stats.removed} removed
          </div>
        </div>

        <div className="kon-card p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Building2 className="w-3.5 h-3.5 text-teal-500" />
            Institutes
          </div>
          <div className="mt-2 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {stats.totalInstitutes}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.emptyInsts} empty seat{stats.emptyInsts === 1 ? '' : 's'}
          </div>
        </div>

        <div className="kon-card p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <BarChart3 className="w-3.5 h-3.5 text-amber-500" />
            Total Points
          </div>
          <div className="mt-2 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {stats.totalPoints.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Combined across all members
          </div>
        </div>

        <div className="kon-card p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Flame className="w-3.5 h-3.5 text-rose-500" />
            Studying Now
          </div>
          <div className="mt-2 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {stats.studyingNow}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Live study-room sessions
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Controls Bar */}
      <div className="kon-card p-4 flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="kon-seg inline-flex">
            <button
              type="button"
              onClick={() => setTab('users')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-all ${
                tab === 'users'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Users ({usersList.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('institutes')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-all ${
                tab === 'institutes'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Institutes ({institutesList.length})
            </button>
          </div>

          {tab === 'users' && (
            <div className="flex flex-wrap items-center gap-1">
              {(['all', 'active', 'banned', 'removed'] as StatusFilter[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer capitalize transition-colors ${
                    statusFilter === s
                      ? 'bg-indigo-600/10 border-indigo-500/30 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tab === 'users' ? 'Search name, email, code...' : 'Search institute or code...'}
            className="kon-input pl-9"
          />
        </div>
      </div>

      {/* Main List */}
      {tab === 'users' ? (
        <div className="kon-card overflow-hidden">
          {loading && usersList.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading user accounts from Firestore...
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No users match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Institute</th>
                    <th className="px-4 py-3 text-right">Points</th>
                    <th className="px-4 py-3 text-right">Streak</th>
                    <th className="px-4 py-3 text-right">Penalty</th>
                    <th className="px-4 py-3">Updated</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {filteredUsers.map((u) => {
                    const status = getUserAccountStatus(u);
                    const instId = u.instituteId || '';
                    const inst = instId ? instituteById[instId] : u.lastInstituteId ? instituteById[u.lastInstituteId] : null;
                    const member = instId ? membersByInst[instId]?.[u.uid] : undefined;
                    const isOwner = isOwnerAdminEmail(u.email);
                    const canMutate = canAdminMutateTarget(user, u);
                    const displayName = u.displayName || member?.displayName || 'Unnamed Student';

                    return (
                      <tr
                        key={u.uid}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5 min-w-[200px]">
                            <StudentInitialAvatar
                              name={displayName}
                              slot={u.slot === 2 ? 2 : 1}
                              photoURL={u.photoURL}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                                {displayName}
                                {isOwner && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                                    Owner
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {u.email}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold capitalize ${STATUS_STYLES[status]}`}
                          >
                            {status}
                          </span>
                          {status === 'banned' && u.bannedReason && (
                            <div className="text-[10px] text-rose-600 dark:text-rose-400 mt-1 max-w-[160px] truncate" title={u.bannedReason}>
                              {u.bannedReason}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 min-w-[140px]">
                          {inst ? (
                            <div>
                              <div className="font-medium text-slate-800 dark:text-slate-200">
                                {inst.name} {u.instituteId && u.slot ? `· Seat ${u.slot}` : '(Detached)'}
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                {inst.inviteCode}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">Unassigned</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {member ? member.lifetimePoints.toLocaleString() : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {member ? `${member.streakDays}d` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                          {member ? member.pendingPenaltyPoints : '—'}
                        </td>
                        <td className="px-4 py-3 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                          {u.updatedAt ? formatShortDate(u.updatedAt) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void inspectUserDashboard(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-600/10 hover:bg-indigo-600/20 text-indigo-700 dark:text-indigo-300 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Dashboard
                            </button>

                            {canMutate && status === 'active' && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => {
                                  setActionError(null);
                                  setBanReason('');
                                  setPendingAction({ type: 'ban', target: u });
                                }}
                                title="Ban user"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 cursor-pointer disabled:opacity-50"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                Ban
                              </button>
                            )}

                            {canMutate && (status === 'banned' || status === 'removed') && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => void handleUnbanOrRestore(u)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                {status === 'banned' ? 'Unban' : 'Restore'}
                              </button>
                            )}

                            {canMutate && status !== 'removed' && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => {
                                  setActionError(null);
                                  setPendingAction({ type: 'remove', target: u });
                                }}
                                title="Remove user from institute"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 cursor-pointer disabled:opacity-50"
                              >
                                <UserMinus className="w-3.5 h-3.5" />
                                Remove
                              </button>
                            )}

                            {canMutate && status === 'removed' && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => {
                                  setActionError(null);
                                  setPendingAction({ type: 'delete_user', target: u });
                                }}
                                title="Delete user document permanently"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-600/15 hover:bg-rose-600/25 text-rose-700 dark:text-rose-300 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredInstitutes.length === 0 ? (
            <div className="kon-card p-10 text-center text-sm text-slate-500 dark:text-slate-400 md:col-span-2">
              No institutes found.
            </div>
          ) : (
            filteredInstitutes.map((inst) => {
              const memberCount = (inst.memberIds || []).length;
              const mMap = membersByInst[inst.id] || {};
              const inviteStatus = inst.inviteCode ? inviteStatusByCode[inst.inviteCode] : undefined;
              const canReopen = shouldReopenInviteForInstitute(inst) && inviteStatus === 'claimed';
              return (
                <div key={inst.id} className="kon-card p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-display font-bold text-slate-900 dark:text-slate-100">
                        {inst.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>Code: {inst.inviteCode}</span>
                        {inviteStatus && inviteStatus !== 'missing' && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold ${
                              inviteStatus === 'open'
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            Invite {inviteStatus}
                          </span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${
                        memberCount === 0
                          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20'
                          : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                      }`}
                    >
                      {memberCount}/2 Members
                    </span>
                  </div>

                  {canReopen && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/25 text-xs">
                      <span className="text-amber-900 dark:text-amber-200">
                        Seat 2 is vacant, but code {inst.inviteCode} is still claimed.
                      </span>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={async () => {
                          setActionBusy(true);
                          setError(null);
                          try {
                            await updateDoc(doc(db, 'invites', inst.inviteCode), {
                              status: 'open',
                              claimedBy: '',
                              updatedAt: new Date().toISOString(),
                            });
                            setInviteStatusByCode((prev) => ({ ...prev, [inst.inviteCode]: 'open' }));
                            showToast(`Reopened invite code ${inst.inviteCode}.`);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to reopen invite code.');
                          } finally {
                            setActionBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <KeyRound className="w-3 h-3" />
                        Reopen Invite
                      </button>
                    </div>
                  )}

                  <div className="space-y-1.5 text-xs">
                    {[inst.student1Uid, inst.student2Uid].filter(Boolean).map((mUid, idx) => {
                      const uDoc = usersList.find((x) => x.uid === mUid);
                      const mDoc = mMap[mUid];
                      const seatStatus = uDoc ? getUserAccountStatus(uDoc) : 'active';
                      const syntheticTarget: UserDoc = uDoc || {
                        uid: mUid,
                        email: '',
                        displayName: mDoc?.displayName || (idx === 0 ? inst.student1Name : inst.student2Name) || mUid,
                        instituteId: inst.id,
                        slot: idx === 0 ? 1 : 2,
                        theme: 'light',
                        createdAt: inst.createdAt,
                        updatedAt: inst.updatedAt,
                      };
                      const canRemoveSeat = canAdminMutateTarget(user, syntheticTarget);
                      return (
                        <div
                          key={mUid}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-100/70 dark:bg-slate-800/50"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800 dark:text-slate-200 truncate flex items-center gap-1.5">
                              <span className="truncate">
                                Seat {idx + 1}: {mDoc?.displayName || uDoc?.displayName || (idx === 0 ? inst.student1Name : inst.student2Name) || 'Unnamed'}
                              </span>
                              {seatStatus === 'banned' && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 shrink-0">
                                  Banned
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {uDoc?.email || mUid}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {uDoc && (
                              <button
                                type="button"
                                onClick={() => void inspectUserDashboard(uDoc)}
                                className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                              >
                                Track
                              </button>
                            )}
                            {canRemoveSeat && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => {
                                  setActionError(null);
                                  setPendingAction({ type: 'remove', target: syntheticTarget });
                                }}
                                className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer disabled:opacity-50"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {/* Pending Institute Approval Requests */}
                    {resetReqsByInst[inst.id]?.status === 'pending' && (
                      <div className="mt-2 p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 space-y-2">
                        <div className="flex items-start gap-1.5 text-[11px] font-semibold text-rose-800 dark:text-rose-200">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>
                            Pending Delete All Data (Requested by {resetReqsByInst[inst.id]?.requestedByName})
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleAdminResolveReset(inst.id, 'approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-50"
                          >
                            <Check className="w-3 h-3" />
                            Approve Reset
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleAdminResolveReset(inst.id, 'cancelled')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {membershipReqsByInst[inst.id]?.status === 'pending' && (
                      <div className="mt-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 space-y-2">
                        <div className="flex items-start gap-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>
                            Pending {membershipReqsByInst[inst.id]?.type === 'exit' ? 'Exit' : 'Join/Switch'} Request (
                            {membershipReqsByInst[inst.id]?.requestedByName})
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleAdminResolveMembership(inst.id, 'approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white cursor-pointer disabled:opacity-50"
                          >
                            <Check className="w-3 h-3" />
                            Approve Request
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleAdminResolveMembership(inst.id, 'cancelled')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {(villainReqsByInst[inst.id] || []).map((vReq) => (
                      <div
                        key={vReq.id}
                        className="mt-2 p-3 rounded-lg bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-between gap-2"
                      >
                        <span className="text-[11px] font-medium text-indigo-900 dark:text-indigo-200 truncate">
                          Pending Villain {vReq.type === 'end_joint' ? 'Archive' : 'Create'}: {vReq.name || 'Villain'} ({vReq.requestedByName})
                        </span>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleAdminCancelVillainReq(inst.id, vReq.id)}
                          className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          Clear
                        </button>
                      </div>
                    ))}

                    {memberCount === 0 && (
                      <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800">
                        <span className="text-slate-500 dark:text-slate-400">
                          No active members remain in this institute.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setActionError(null);
                            setPendingAction({ type: 'delete_institute', target: inst });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Institute
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* User Dashboard Tracker Inspector */}
      {inspectingUid && (
        <div className="kon-card p-5 sm:p-6 space-y-5 border-indigo-300/70 dark:border-indigo-700/60">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-slate-800">
            <div className="flex items-start gap-3 min-w-0">
              {dashboardData && (
                <StudentInitialAvatar
                  name={dashboardData.user.displayName || dashboardData.member?.displayName || 'Student'}
                  slot={dashboardData.user.slot === 2 ? 2 : 1}
                  photoURL={dashboardData.user.photoURL}
                  size="md"
                />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50 truncate">
                    {dashboardData?.user.displayName || dashboardData?.member?.displayName || 'User Dashboard'}
                  </h2>
                  {dashboardData && (
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold capitalize ${STATUS_STYLES[getUserAccountStatus(dashboardData.user)]}`}
                    >
                      {getUserAccountStatus(dashboardData.user)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {dashboardData?.user.email}
                  {dashboardData?.institute ? ` · ${dashboardData.institute.name} (${dashboardData.institute.inviteCode})` : ''}
                </p>
                {dashboardData?.partnerMember && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Partner: {dashboardData.partnerMember.displayName || 'Partner'} · Study status:{' '}
                    <span className="capitalize font-medium">{dashboardData.member?.studyState || 'idle'}</span>
                    {dashboardData.member?.studySubject ? ` (${dashboardData.member.studySubject})` : ''}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {dashboardData && (
                <button
                  type="button"
                  onClick={() => void inspectUserDashboard(dashboardData.user)}
                  disabled={dashboardLoading}
                  className="kon-btn-secondary !py-1.5 !px-3 !text-xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${dashboardLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setInspectingUid(null);
                  setDashboardData(null);
                }}
                aria-label="Close user dashboard"
                className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {dashboardLoading ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading live user dashboard metrics...
            </div>
          ) : dashboardError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-200">
              {dashboardError}
            </div>
          ) : dashboardData && !dashboardData.institute ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              This user is not currently linked to an institute, so there are no dashboard records to display.
            </div>
          ) : dashboardData && inspectedMetrics ? (
            <div className="space-y-5">
              {/* Top Metric Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 p-3.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Lifetime Points</div>
                  <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {(dashboardData.member?.lifetimePoints || 0).toLocaleString()}
                  </div>
                  <div className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">
                    {dashboardData.member?.pendingPenaltyPoints || 0} pending penalty
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 p-3.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Current Streak</div>
                  <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {dashboardData.member?.streakDays || 0} days
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    Total penalty logs: {inspectedMetrics.totalPenaltyPts} pts
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 p-3.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Attendance Rate</div>
                  <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {inspectedMetrics.attendancePct !== null ? `${inspectedMetrics.attendancePct}%` : '—'}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {inspectedMetrics.presentCount} present · {inspectedMetrics.absentCount} absent
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 p-3.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active Villain</div>
                  <div className="mt-1 font-display text-base font-bold truncate text-slate-900 dark:text-slate-50">
                    {inspectedMetrics.activeVillain ? inspectedMetrics.activeVillain.name : 'None'}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {inspectedMetrics.activeVillain
                      ? `Power ${inspectedMetrics.villainPower} · Lv.${inspectedMetrics.villainLevel.level} · ${inspectedMetrics.villainDaysLeft}d left`
                      : 'No active villain'}
                  </div>
                </div>
              </div>

              {/* Detail Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Today's Tasks */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <CheckSquare className="w-4 h-4 text-indigo-500" />
                      Today&apos;s Tasks
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {inspectedMetrics.todayDone}/{inspectedMetrics.todayTasks.length} · {inspectedMetrics.todayEarned} pts
                    </span>
                  </div>
                  {inspectedMetrics.todayTasks.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">No tasks scheduled for today.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {inspectedMetrics.todayTasks.slice(0, 10).map((t) => {
                        const done = Boolean(t.completedBy?.[dashboardData.user.uid]);
                        return (
                          <div
                            key={t.id}
                            className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/45"
                          >
                            <span className={`truncate ${done ? 'line-through text-slate-400' : 'text-slate-800 dark:text-slate-200'}`}>
                              {t.title}
                            </span>
                            <span className="font-mono text-[10px] shrink-0 tabular-nums text-slate-500">
                              {t.points}p
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Syllabus Progress */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <BookOpen className="w-4 h-4 text-teal-500" />
                      Syllabus Progress
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {inspectedMetrics.totalSyllabusChapters} chapters
                    </span>
                  </div>
                  <div className="space-y-3">
                    {inspectedMetrics.syllabusBySubject.map((row) => (
                      <div key={row.subject} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {row.subject} ({row.chapters})
                          </span>
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {row.pct}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-teal-500 transition-all"
                            style={{ width: `${row.pct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Backlogs & Activity */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <Layers className="w-4 h-4 text-amber-500" />
                      Backlogs & Targets
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      {inspectedMetrics.totalPendingBacklogs} pending
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    {(['Physics', 'Chemistry', 'Mathematics'] as Subject[]).map((subj) => (
                      <div key={subj} className="rounded-lg bg-slate-50 dark:bg-slate-800/45 p-2">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {inspectedMetrics.pendingBacklogsBySubj[subj]}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">{subj.slice(0, 4)}</div>
                      </div>
                    ))}
                  </div>
                  <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-2 gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      {inspectedMetrics.clearedBacklogs} cleared
                    </div>
                    <div className="flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-indigo-500" />
                      {inspectedMetrics.openDoubts}/{inspectedMetrics.totalDoubts} open doubts
                    </div>
                    <div className="flex items-center gap-1.5 col-span-2">
                      <Target className="w-3.5 h-3.5 text-teal-500" />
                      {inspectedMetrics.achievedTargets}/{inspectedMetrics.userTargets.length} question targets achieved
                    </div>
                  </div>
                </div>
              </div>

              {/* Tests & Recent Attendance */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <FileText className="w-4 h-4 text-indigo-500" />
                      Test Performance
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {inspectedMetrics.userAttempts.length} submitted
                      {inspectedMetrics.avgScorePct !== null ? ` · ${inspectedMetrics.avgScorePct}% avg` : ''}
                      {inspectedMetrics.avgAccuracy !== null ? ` · ${inspectedMetrics.avgAccuracy}% acc` : ''}
                    </span>
                  </div>
                  {inspectedMetrics.userAttempts.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">No submitted tests yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {inspectedMetrics.userAttempts.slice(0, 6).map((a) => {
                        const test = dashboardData.tests.find((t) => t.id === a.testId);
                        return (
                          <div key={a.id} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/45">
                            <span className="truncate text-slate-800 dark:text-slate-200">{test?.title || a.testId}</span>
                            <span className="font-mono text-[11px] tabular-nums shrink-0 ml-2 text-slate-600 dark:text-slate-300">
                              {a.score}/{a.maxScore} ({Math.round(a.accuracy)}%)
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <CalendarCheck className="w-4 h-4 text-emerald-500" />
                      Recent Attendance
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Last updated {formatDateTime(dashboardData.user.updatedAt)}
                    </span>
                  </div>
                  {inspectedMetrics.userAtt.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">No attendance records yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {inspectedMetrics.userAtt.slice(0, 14).map((a) => (
                        <span
                          key={a.id}
                          className={`px-2 py-1 rounded-md text-[10px] font-mono font-semibold border ${
                            a.status === 'present'
                              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {a.dateKey.slice(5)} · {a.status === 'present' ? 'P' : 'A'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        Access controls are enforced in Firestore security rules. Banned or removed accounts immediately lose access to workspace data, while banned users keep their records intact for unbanning.
      </p>

      {/* Confirmation Modal */}
      <Modal
        open={Boolean(pendingAction)}
        onClose={() => {
          if (!actionBusy) {
            setPendingAction(null);
            setActionError(null);
          }
        }}
        title={
          pendingAction?.type === 'ban'
            ? 'Ban User Account'
            : pendingAction?.type === 'remove'
            ? 'Remove User from Institute'
            : pendingAction?.type === 'delete_user'
            ? 'Delete User Record'
            : 'Delete Empty Institute'
        }
        size="md"
      >
        <div className="space-y-4">
          {pendingAction?.type === 'ban' && (
            <>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Ban <strong>{pendingAction.target.displayName || pendingAction.target.email}</strong>? They will immediately be locked out of their dashboard and all institute data until you unban them. Their records will remain preserved.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Reason (optional, shown to the banned user)
                </label>
                <input
                  type="text"
                  value={banReason}
                  onChange={(e) => setBanReason(e.target.value)}
                  maxLength={300}
                  placeholder="e.g. Policy violation or temporary pause"
                  className="kon-input"
                />
              </div>
            </>
          )}

          {pendingAction?.type === 'remove' && (
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Remove <strong>{pendingAction.target.displayName || pendingAction.target.email}</strong> from their institute? Their seat will be vacated (if a partner exists, the partner stays active as Seat 1), and their account will be blocked until restored.
            </p>
          )}

          {pendingAction?.type === 'delete_user' && (
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Permanently delete the Firestore user profile for{' '}
              <strong>{pendingAction.target.displayName || pendingAction.target.email}</strong>? To keep them blocked from signing back in, use <strong>Ban</strong> instead of deleting the record.
            </p>
          )}

          {pendingAction?.type === 'delete_institute' && (
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Permanently delete the empty institute document <strong>{pendingAction.target.name}</strong> ({pendingAction.target.inviteCode})?
            </p>
          )}

          {actionError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
              {actionError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => {
                setPendingAction(null);
                setActionError(null);
              }}
              className="kon-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void handleConfirmPendingAction()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white cursor-pointer"
            >
              {actionBusy
                ? 'Applying...'
                : pendingAction?.type === 'ban'
                ? 'Ban User'
                : pendingAction?.type === 'remove'
                ? 'Remove User'
                : pendingAction?.type === 'delete_user'
                ? 'Delete Record'
                : 'Delete Institute'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
