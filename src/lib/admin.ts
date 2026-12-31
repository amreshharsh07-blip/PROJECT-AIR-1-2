import type { InstituteDoc, UserDoc } from './types';

export const OWNER_ADMIN_EMAIL = 'amresh.harsh07@gmail.com';

export type AccountStatus = 'active' | 'banned' | 'removed';

export function isOwnerAdminEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false;
  return email.trim().toLowerCase() === OWNER_ADMIN_EMAIL;
}

export function isOwnerAdminAccount(
  user: { email?: string | null; emailVerified?: boolean } | null | undefined
): boolean {
  if (!user || user.emailVerified !== true) return false;
  return isOwnerAdminEmail(user.email);
}

export function getUserAccountStatus(
  userDoc: Pick<UserDoc, 'status'> | null | undefined
): AccountStatus {
  if (userDoc?.status === 'banned') return 'banned';
  if (userDoc?.status === 'removed') return 'removed';
  return 'active';
}

export function isAccountRestricted(
  userDoc: Pick<UserDoc, 'status'> | null | undefined
): boolean {
  const status = getUserAccountStatus(userDoc);
  return status === 'banned' || status === 'removed';
}

export function canAdminMutateTarget(
  actor: { email?: string | null; emailVerified?: boolean } | null | undefined,
  target: { email?: string | null } | null | undefined
): boolean {
  if (!isOwnerAdminAccount(actor)) return false;
  if (!target?.email) return true;
  // Prevent the owner admin from banning or removing their own account
  return !isOwnerAdminEmail(target.email);
}

export interface InstituteRemovalPatch {
  memberIds: string[];
  student1Uid: string;
  student2Uid: string;
  student1Name: string;
  student2Name: string;
  updatedAt: string;
  promotedUid: string | null;
}

/**
 * Computes a rule-compliant institute update patch when the owner admin removes a user.
 * - Removing student 2 keeps student 1 intact and frees the second seat.
 * - Removing student 1 when student 2 exists promotes student 2 into slot 1.
 * - Removing the sole member leaves memberIds empty so the institute record stays inspectable.
 */
export function computeInstituteRemovalPatch(
  institute: Pick<
    InstituteDoc,
    'memberIds' | 'student1Uid' | 'student2Uid' | 'student1Name' | 'student2Name'
  >,
  targetUid: string,
  nowIso: string
): InstituteRemovalPatch {
  const remainingIds = (institute.memberIds || []).filter((id) => id !== targetUid);

  if (remainingIds.length === 0) {
    return {
      memberIds: [],
      student1Uid: '',
      student2Uid: '',
      student1Name: '',
      student2Name: '',
      updatedAt: nowIso,
      promotedUid: null,
    };
  }

  if (institute.student2Uid === targetUid) {
    return {
      memberIds: [institute.student1Uid || remainingIds[0]],
      student1Uid: institute.student1Uid || remainingIds[0],
      student2Uid: '',
      student1Name: institute.student1Name || '',
      student2Name: '',
      updatedAt: nowIso,
      promotedUid: null,
    };
  }

  if (institute.student1Uid === targetUid && remainingIds.length > 0) {
    const promotedUid = remainingIds[0];
    const promotedName =
      institute.student2Uid === promotedUid ? institute.student2Name || '' : '';
    return {
      memberIds: [promotedUid],
      student1Uid: promotedUid,
      student2Uid: '',
      student1Name: promotedName,
      student2Name: '',
      updatedAt: nowIso,
      promotedUid,
    };
  }

  return {
    memberIds: remainingIds.slice(0, 2),
    student1Uid: institute.student1Uid || remainingIds[0],
    student2Uid: remainingIds.length > 1 ? remainingIds[1] : '',
    student1Name: institute.student1Name || '',
    student2Name: remainingIds.length > 1 ? institute.student2Name || '' : '',
    updatedAt: nowIso,
    promotedUid: null,
  };
}

/**
 * Returns true when an institute currently has 1 active member and an empty Seat 2,
 * meaning its invite code should be open for a new second student to claim.
 */
export function shouldReopenInviteForInstitute(
  institute: Pick<InstituteDoc, 'memberIds' | 'student2Uid'> | null | undefined
): boolean {
  if (!institute) return false;
  return (institute.memberIds || []).length === 1 && !institute.student2Uid;
}

/**
 * Returns true when a pending approval request is stranded because only 1 member remains
 * (e.g., partner exited or was removed while the request was pending).
 */
export function canCompletePendingRequestSolo(
  institute: Pick<InstituteDoc, 'memberIds' | 'student2Uid'> | null | undefined,
  status: string | null | undefined
): boolean {
  if (status !== 'pending' || !institute) return false;
  return (institute.memberIds || []).length <= 1 || !institute.student2Uid;
}

/**
 * Determines whether Delete All Data can transition to 'completed'.
 * If the partner never approved (because they were banned/removed or an owner admin overrode),
 * the remaining active user completing the cloud & local wipe finishes the request immediately.
 */
export function shouldMarkResetCompleted(opts: {
  allMemberIds: string[];
  nextCleared: string[];
  approvals: Record<string, boolean> | null | undefined;
  actorUid: string;
}): boolean {
  const { allMemberIds, nextCleared, approvals, actorUid } = opts;
  return allMemberIds.every(
    (id) => nextCleared.includes(id) || (id !== actorUid && !approvals?.[id])
  );
}

/**
 * Detects Firebase/Firestore permission-denied errors regardless of whether they carry
 * a structured `.code` property or only a formatted error message string.
 */
export function isFirestorePermissionDenied(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'permission-denied') {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('permission-denied')
  );
}

/**
 * Returns true only once the institute document has been loaded and explicitly lists `uid`
 * in its `memberIds`, ensuring subcollection listeners never subscribe against stale or
 * deleted institute IDs.
 */
export function hasVerifiedInstituteMembership(
  institute: Pick<InstituteDoc, 'id' | 'memberIds'> | null | undefined,
  uid: string,
  expectedInstituteId: string
): boolean {
  if (!uid || !expectedInstituteId || !institute) return false;
  if (institute.id !== expectedInstituteId) return false;
  return Array.isArray(institute.memberIds) && institute.memberIds.includes(uid);
}

