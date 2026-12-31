import assert from 'node:assert/strict';
import {
  allocateExact100Points,
  formatBytes,
  formatDurationCountdown,
  getSubjectTheme,
  getVillainLevel,
  getVillainPowerForOwner,
} from '../src/lib/utils.js';
import type { Priority, TestQuestion, VillainDoc } from '../src/lib/types.js';
import { shouldDeleteIndexedDb, shouldRemoveStorageKey } from '../src/lib/storageCleanup.js';
import {
  getLocalDateKeyFromIso,
  isDeletionInProgressStatus,
  shouldAutoGenerateWeeklyReport,
  shouldAutoMarkYesterdayAbsent,
  summarizeDeletionFailures,
} from '../src/lib/deletionGuard.js';
import {
  OWNER_ADMIN_EMAIL,
  canAdminMutateTarget,
  canCompletePendingRequestSolo,
  computeInstituteRemovalPatch,
  getUserAccountStatus,
  hasVerifiedInstituteMembership,
  isAccountRestricted,
  isFirestorePermissionDenied,
  isOwnerAdminAccount,
  shouldMarkResetCompleted,
  shouldReopenInviteForInstitute,
} from '../src/lib/admin.js';
import {
  MAX_DOUBT_MEDIA_BYTES,
  classifyAttachmentKind,
  formatFileSize,
  inferMediaMimeType,
  normalizeAttachmentsList,
} from '../src/lib/doubtMedia.js';
import {
  checkMathNotationIntegrity,
  clampNormalizedBBox,
  formatScheduledDateTime,
  isQuestionPublishable,
  reconcileAnswerKeysAndVerifyPaper,
  stripLeadingOptionMarker,
} from '../src/lib/testVerification.js';

function makeTask(id: string, priority: Priority) {
  return { id, priority, difficulty: 'Medium' as const };
}

// 1. allocateExact100Points — priority-only, exact sum = 100
{
  const empty = allocateExact100Points([]);
  assert.deepEqual(empty, {}, 'Empty list should return empty allocation');

  const one = allocateExact100Points([makeTask('a', 'Low')]);
  assert.equal(one.a, 100, 'Single task must receive 100 pts regardless of priority');

  const twoEqual = allocateExact100Points([makeTask('a', 'High'), makeTask('b', 'High')]);
  assert.equal(twoEqual.a + twoEqual.b, 100);
  assert.equal(twoEqual.a, 50);
  assert.equal(twoEqual.b, 50);

  const threeMixed = allocateExact100Points([
    makeTask('h', 'High'),
    makeTask('m', 'Medium'),
    makeTask('l', 'Low'),
  ]);
  assert.equal(threeMixed.h + threeMixed.m + threeMixed.l, 100);
  assert.ok(threeMixed.h > threeMixed.m && threeMixed.m > threeMixed.l, 'High > Medium > Low strictly');
  assert.equal(threeMixed.h, 50);
  assert.equal(threeMixed.m, 33);
  assert.equal(threeMixed.l, 17);

  for (const count of [2, 3, 7, 13]) {
    const priorities: Priority[] = ['High', 'Medium', 'Low'];
    const list = Array.from({ length: count }, (_, i) => makeTask(`t${i}`, priorities[i % 3]));
    const alloc = allocateExact100Points(list);
    const total = Object.values(alloc).reduce((s, n) => s + n, 0);
    assert.equal(total, 100, `Mixed ${count} tasks must sum strictly to 100 (got ${total})`);
    for (const val of Object.values(alloc)) {
      assert.ok(Number.isInteger(val) && val >= 0, 'Each allocation must be a non-negative integer');
    }
  }

  // All Low 7 tasks
  const allLow = Array.from({ length: 7 }, (_, i) => makeTask(`l${i}`, 'Low'));
  const lowAlloc = allocateExact100Points(allLow);
  assert.equal(
    Object.values(lowAlloc).reduce((s, n) => s + n, 0),
    100,
    '7 Low tasks must sum strictly to 100'
  );
  // Difficulty param (legacy optional) must NOT alter priority-only weights
  const withDiff = allocateExact100Points([
    { id: 'h', priority: 'High', difficulty: 'Easy' },
    { id: 'l', priority: 'Low', difficulty: 'Hard' },
  ]);
  assert.equal(withDiff.h, 75);
  assert.equal(withDiff.l, 25);
}

// 2. getVillainLevel — exact boundary transitions across all 5 evolving levels (0-39, 40-89, 90-139, 140-189, 190+)
{
  const cases: [number, number, string][] = [
    [0, 1, 'Awakening'],
    [39, 1, 'Awakening'],
    [40, 2, 'Evolved'],
    [89, 2, 'Evolved'],
    [90, 3, 'Dominant'],
    [139, 3, 'Dominant'],
    [140, 4, 'Nightmare'],
    [189, 4, 'Nightmare'],
    [190, 5, 'Final Form'],
    [500, 5, 'Final Form'],
  ];
  for (const [power, expectedLevel, expectedName] of cases) {
    const info = getVillainLevel(power);
    assert.equal(info.level, expectedLevel, `Power ${power} should be level ${expectedLevel}, got ${info.level}`);
    assert.equal(info.name, expectedName, `Power ${power} should be "${expectedName}", got "${info.name}"`);
  }
  assert.equal(getVillainLevel(-50).level, 1, 'Negative power clamps to level 1');
}

// 3. formatBytes — KB -> MB -> GB dynamic scaling
{
  assert.match(formatBytes(0), /KB|B/i);
  assert.match(formatBytes(2048), /KB/);
  assert.match(formatBytes(5 * 1024 * 1024), /MB/);
  assert.match(formatBytes(2.5 * 1024 * 1024 * 1024), /GB/);
}

// 4. getVillainPowerForOwner — strict independent power isolation
{
  const s1Villain: VillainDoc = {
    id: 'v_s1',
    name: 'Cronos-1',
    description: 'Test sovereign villain',
    imageUrl: '',
    status: 'active',
    ownerUid: 'student1',
    startDate: '2026-01-01',
    endDate: '2026-02-01',
    durationDays: 31,
    powerByStudent: { student1: 420 },
    totalAbsorbed: 420,
    createdBy: 'student1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const s2Villain: VillainDoc = {
    ...s1Villain,
    id: 'v_s2',
    name: 'Cronos-2',
    ownerUid: 'student2',
    powerByStudent: { student2: 85 },
    totalAbsorbed: 85,
  };
  assert.equal(getVillainPowerForOwner(s1Villain, 'student1'), 420);
  assert.equal(getVillainPowerForOwner(s1Villain, 'student2'), 0, 'S1 villain power must never leak to S2');
  assert.equal(getVillainPowerForOwner(s2Villain, 'student2'), 85);
  assert.equal(getVillainPowerForOwner(s2Villain, 'student1'), 0, 'S2 villain power must never leak to S1');
  assert.equal(getVillainPowerForOwner(null, 'student1'), 0);

  // Legacy shared villain fallback
  const legacy: VillainDoc = {
    ...s1Villain,
    ownerUid: undefined,
    powerByStudent: { student1: 150, student2: 300 },
  };
  assert.equal(getVillainPowerForOwner(legacy, 'student1'), 150);
  assert.equal(getVillainPowerForOwner(legacy, 'student2'), 300);
}

// 5. formatDurationCountdown — edge cases
{
  const zero = formatDurationCountdown(0);
  assert.match(zero, /0|Expired|Ended/i);
  const neg = formatDurationCountdown(-5000);
  assert.match(neg, /0|Expired|Ended/i);
  assert.ok(formatDurationCountdown(45_000).includes('45'), 'Should display seconds');
  assert.ok(formatDurationCountdown(2 * 3600_000 + 15 * 60_000).includes('2h'), 'Should display hours');
  assert.ok(formatDurationCountdown(3 * 86400_000 + 4 * 3600_000).includes('3d'), 'Should display days');
}

// 6. storageCleanup — clears app storage while preserving Firebase Auth persistence
{
  assert.equal(shouldRemoveStorageKey('kon_air_pomo_focus'), true);
  assert.equal(shouldRemoveStorageKey('kon_air_notif_prefs'), true);
  assert.equal(shouldRemoveStorageKey('kon_air_theme'), true);
  assert.equal(shouldRemoveStorageKey('custom_user_key'), true);
  assert.equal(shouldRemoveStorageKey(''), false);
  assert.equal(shouldRemoveStorageKey('firebase:authUser:AIza123:[DEFAULT]'), false);
  assert.equal(shouldRemoveStorageKey('firebase:host:app.firebaseio.com'), false);
  assert.equal(shouldRemoveStorageKey('firebaseLocalStorageDb'), false);

  assert.equal(shouldDeleteIndexedDb('kon-air-cache'), true);
  assert.equal(shouldDeleteIndexedDb('app-offline-drafts'), true);
  assert.equal(shouldDeleteIndexedDb(''), false);
  assert.equal(shouldDeleteIndexedDb('firebaseLocalStorageDb'), false);
  assert.equal(shouldDeleteIndexedDb('firebase-heartbeat-database'), false);
  assert.equal(shouldDeleteIndexedDb('firebase-installations-database'), false);
  assert.equal(shouldDeleteIndexedDb('firebase-messaging-database'), false);
}

// 7. deletionGuard — prevents background recreation after Delete All Data
{
  assert.equal(getLocalDateKeyFromIso('2026-12-30T12:00:00.000Z'), '2026-12-30');
  assert.equal(getLocalDateKeyFromIso('2026-12-29'), '2026-12-29');
  assert.equal(getLocalDateKeyFromIso(''), '');
  assert.equal(getLocalDateKeyFromIso(null), '');

  assert.equal(
    shouldAutoMarkYesterdayAbsent({
      instituteCreatedAt: '2026-01-01T12:00:00.000Z',
      clearedAt: '2026-12-30T12:00:00.000Z',
      yesterdayKey: '2026-12-29',
    }),
    false,
    'Must not mark yesterday absent when data was cleared today'
  );
  assert.equal(
    shouldAutoMarkYesterdayAbsent({
      instituteCreatedAt: '2026-01-01T12:00:00.000Z',
      clearedAt: '2026-12-29T12:00:00.000Z',
      yesterdayKey: '2026-12-29',
    }),
    false,
    'Must not mark yesterday absent on the same date data was cleared'
  );
  assert.equal(
    shouldAutoMarkYesterdayAbsent({
      instituteCreatedAt: '2026-01-01T12:00:00.000Z',
      clearedAt: '2026-12-28T12:00:00.000Z',
      yesterdayKey: '2026-12-29',
    }),
    true,
    'Should resume marking absent for days strictly after deletion date'
  );
  assert.equal(
    shouldAutoMarkYesterdayAbsent({
      instituteCreatedAt: '2026-12-30T12:00:00.000Z',
      clearedAt: null,
      yesterdayKey: '2026-12-29',
    }),
    false,
    'Must not mark yesterday absent before the institute was created'
  );
  assert.equal(
    shouldAutoMarkYesterdayAbsent({
      instituteCreatedAt: '2026-12-20T12:00:00.000Z',
      clearedAt: null,
      yesterdayKey: '2026-12-29',
    }),
    true,
    'Should mark yesterday absent when no deletion tombstone exists and institute existed'
  );

  assert.equal(
    shouldAutoGenerateWeeklyReport({
      taskCount: 0,
      attendanceCount: 0,
      backlogCount: 0,
      syllabusCount: 0,
      penaltyCount: 0,
    }),
    false,
    'Must not auto-generate empty weekly reports after Delete All Data'
  );
  assert.equal(
    shouldAutoGenerateWeeklyReport({
      taskCount: 1,
      attendanceCount: 0,
      backlogCount: 0,
      syllabusCount: 0,
      penaltyCount: 0,
    }),
    true
  );

  assert.equal(isDeletionInProgressStatus('approved'), true);
  assert.equal(isDeletionInProgressStatus('pending'), false);
  assert.equal(isDeletionInProgressStatus('completed'), false);
  assert.equal(isDeletionInProgressStatus('cancelled'), false);
  assert.equal(isDeletionInProgressStatus(null), false);

  assert.equal(summarizeDeletionFailures([]), '');
  const summary = summarizeDeletionFailures(['tasks', 'tasks', 'attendance', '']);
  assert.match(summary, /tasks, attendance/);
  assert.doesNotMatch(summary, /tasks, tasks/);
}

// 8. admin — strict verified owner authorization, ban/remove status, and member removal patching
{
  const owner = { email: OWNER_ADMIN_EMAIL, emailVerified: true };
  const ownerMixedCase = { email: 'Amresh.Harsh07@gmail.com', emailVerified: true };
  const spoofedUnverified = { email: OWNER_ADMIN_EMAIL, emailVerified: false };
  const regularUser = { email: 'student@example.com', emailVerified: true };

  assert.equal(isOwnerAdminAccount(owner), true);
  assert.equal(isOwnerAdminAccount(ownerMixedCase), true);
  assert.equal(isOwnerAdminAccount(spoofedUnverified), false, 'Unverified email must never gain admin access');
  assert.equal(isOwnerAdminAccount(regularUser), false);
  assert.equal(isOwnerAdminAccount(null), false);

  assert.equal(canAdminMutateTarget(owner, regularUser), true);
  assert.equal(canAdminMutateTarget(owner, owner), false, 'Owner must not ban or remove themselves');
  assert.equal(canAdminMutateTarget(regularUser, { email: 'other@example.com' }), false);

  assert.equal(getUserAccountStatus({}), 'active');
  assert.equal(getUserAccountStatus({ status: 'banned' }), 'banned');
  assert.equal(getUserAccountStatus({ status: 'removed' }), 'removed');
  assert.equal(isAccountRestricted({ status: 'active' }), false);
  assert.equal(isAccountRestricted({ status: 'banned' }), true);
  assert.equal(isAccountRestricted({ status: 'removed' }), true);

  const nowIso = '2026-12-30T12:00:00.000Z';
  const twoStudentInst = {
    memberIds: ['u1', 'u2'],
    student1Uid: 'u1',
    student2Uid: 'u2',
    student1Name: 'One',
    student2Name: 'Two',
  };

  const removeS2 = computeInstituteRemovalPatch(twoStudentInst, 'u2', nowIso);
  assert.deepEqual(removeS2.memberIds, ['u1']);
  assert.equal(removeS2.student1Uid, 'u1');
  assert.equal(removeS2.student2Uid, '');
  assert.equal(removeS2.promotedUid, null);

  const removeS1 = computeInstituteRemovalPatch(twoStudentInst, 'u1', nowIso);
  assert.deepEqual(removeS1.memberIds, ['u2']);
  assert.equal(removeS1.student1Uid, 'u2');
  assert.equal(removeS1.student1Name, 'Two');
  assert.equal(removeS1.student2Uid, '');
  assert.equal(removeS1.promotedUid, 'u2');

  const removeSole = computeInstituteRemovalPatch(
    { memberIds: ['u1'], student1Uid: 'u1', student2Uid: '', student1Name: 'One', student2Name: '' },
    'u1',
    nowIso
  );
  assert.deepEqual(removeSole.memberIds, []);
  assert.equal(removeSole.student1Uid, '');
  assert.equal(removeSole.promotedUid, null);

  assert.equal(shouldReopenInviteForInstitute(twoStudentInst), false, 'Full 2-member institute must not reopen invite');
  assert.equal(shouldReopenInviteForInstitute(removeS2), true, 'Removing Seat 2 vacates Seat 2 and should reopen invite');
  assert.equal(shouldReopenInviteForInstitute(removeS1), true, 'Removing Seat 1 promotes Seat 2 and vacates Seat 2 so invite should reopen');
  assert.equal(shouldReopenInviteForInstitute(removeSole), false, 'Empty 0-member institute cannot be joined and must not reopen invite');
  assert.equal(shouldReopenInviteForInstitute(null), false);

  assert.equal(canCompletePendingRequestSolo(removeS2, 'pending'), true, 'Stale pending request after Seat 2 exit can finish solo');
  assert.equal(canCompletePendingRequestSolo(twoStudentInst, 'pending'), false, 'Active 2-member institute requires dual or unavailable partner path');
  assert.equal(canCompletePendingRequestSolo(removeS2, 'approved'), false);

  assert.equal(
    shouldMarkResetCompleted({
      allMemberIds: ['u1', 'u2'],
      nextCleared: ['u1'],
      approvals: { u1: true },
      actorUid: 'u1',
    }),
    true,
    'Reset completes immediately when unavailable partner never needed to approve'
  );
  assert.equal(
    shouldMarkResetCompleted({
      allMemberIds: ['u1', 'u2'],
      nextCleared: ['u1'],
      approvals: { u1: true, u2: true },
      actorUid: 'u1',
    }),
    false,
    'Reset waits for second active approver to finish private cleanup when both approved'
  );

  assert.equal(isFirestorePermissionDenied({ code: 'permission-denied' }), true);
  assert.equal(
    isFirestorePermissionDenied(new Error('Missing or insufficient permissions.')),
    true
  );
  assert.equal(isFirestorePermissionDenied(new Error('network-request-failed')), false);
  assert.equal(isFirestorePermissionDenied(null), false);

  assert.equal(
    hasVerifiedInstituteMembership({ id: 'inst_1', memberIds: ['u1', 'u2'] }, 'u2', 'inst_1'),
    true
  );
  assert.equal(
    hasVerifiedInstituteMembership({ id: 'inst_1', memberIds: ['u1'] }, 'u2', 'inst_1'),
    false,
    'Removed user must not pass verified membership check'
  );
  assert.equal(
    hasVerifiedInstituteMembership({ id: 'inst_2', memberIds: ['u1'] }, 'u1', 'inst_1'),
    false,
    'Mismatched instituteId must not pass verified membership check'
  );
  assert.equal(hasVerifiedInstituteMembership(null, 'u1', 'inst_1'), false);
}

// 9. doubtMedia — 200 MB limit, MIME inference, kind classification, and normalization
{
  assert.equal(MAX_DOUBT_MEDIA_BYTES, 200 * 1024 * 1024);
  assert.equal(inferMediaMimeType('notes.PDF', ''), 'application/pdf');
  assert.equal(inferMediaMimeType('lecture.mp4', 'application/octet-stream'), 'video/mp4');
  assert.equal(inferMediaMimeType('diagram.webp', ''), 'image/webp');
  assert.equal(inferMediaMimeType('solution.py', ''), 'text/plain');
  assert.equal(inferMediaMimeType('archive.zip', ''), 'application/zip');

  assert.equal(classifyAttachmentKind('image/png', 'pic.png'), 'image');
  assert.equal(classifyAttachmentKind('', 'recording.mov'), 'video');
  assert.equal(classifyAttachmentKind('audio/mpeg', 'voice.mp3'), 'audio');
  assert.equal(classifyAttachmentKind('application/pdf', 'sheet.pdf'), 'pdf');
  assert.equal(classifyAttachmentKind('text/markdown', 'notes.md'), 'text');
  assert.equal(classifyAttachmentKind('application/zip', 'pack.zip'), 'file');

  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(150 * 1024 * 1024), '150.0 MB');

  const legacyNorm = normalizeAttachmentsList({
    attachmentUrl: '/api/doubt-media/inst1/f1',
    attachmentName: 'handout.pdf',
    attachmentType: '',
    attachmentSize: 4096,
  });
  assert.equal(legacyNorm.length, 1);
  assert.equal(legacyNorm[0].type, 'application/pdf');
  assert.equal(legacyNorm[0].size, 4096);

  const multiNorm = normalizeAttachmentsList({
    attachmentUrl: '/api/doubt-media/inst1/ignored',
    attachments: [
      { url: '/api/doubt-media/inst1/a', name: 'img.jpg', type: 'image/jpeg', size: 1200 },
      { url: '/api/doubt-media/inst1/b', name: 'clip.mp4', type: 'video/mp4', size: 180_000_000 },
    ],
  });
  assert.equal(multiNorm.length, 2);
  assert.equal(multiNorm[1].size, 180_000_000);
}

// 10. Test Centre verification, math integrity, diagram options, subject colors, and scheduled formatting
{
  assert.ok(getSubjectTheme('Physics').badge.includes('sky'));
  assert.notEqual(getSubjectTheme('Physics').badge, getSubjectTheme('Chemistry').badge);
  assert.notEqual(getSubjectTheme('Chemistry').badge, getSubjectTheme('Mathematics').badge);
  assert.notEqual(getSubjectTheme('Mathematics').badge, getSubjectTheme('General').badge);

  assert.deepEqual(clampNormalizedBBox([100, 200, 400, 700]), [100, 200, 400, 700]);
  assert.equal(clampNormalizedBBox([10, 10, 12, 12]), undefined, 'Tiny <6px box must be rejected');
  assert.equal(stripLeadingOptionMarker('(B) $\\frac{x^2}{2}$'), '$\\frac{x^2}{2}$');

  assert.deepEqual(checkMathNotationIntegrity('Find $\\int_0^1 x^2\\,dx$ for $\\text{H}_2\\text{O}$'), []);
  assert.ok(checkMathNotationIntegrity('Evaluate $x^2 + 1').length > 0, 'Unclosed $ must flag');
  assert.ok(checkMathNotationIntegrity('Compute $\\frac{1}{2$').length > 0, 'Unbalanced braces must flag');

  const q1: TestQuestion = {
    id: 'q1',
    number: 1,
    originalNumber: '1',
    subject: 'Physics',
    chapter: 'Circuits',
    prompt: 'Find the equivalent resistance in the circuit shown in figure.',
    options: ['', '', '', ''],
    optionDiagrams: [
      { id: 'd0', url: '/api/test-media/inst/opt0', pageIndex: 0 },
      { id: 'd1', url: '/api/test-media/inst/opt1', pageIndex: 0 },
      { id: 'd2', url: '/api/test-media/inst/opt2', pageIndex: 0 },
      { id: 'd3', url: '/api/test-media/inst/opt3', pageIndex: 0 },
    ],
    correctIndex: 0,
    answerKeySource: 'inferred',
    needsReview: true,
    reviewNote: 'Answer inferred (not found in paper)',
  };

  assert.equal(isQuestionPublishable(q1), true, 'Diagram-only options must be publishable');

  const q3: TestQuestion = {
    id: 'q3',
    number: 2,
    originalNumber: '3',
    subject: 'Chemistry',
    chapter: 'Stoichiometry',
    prompt: 'Calculate moles in $18\\text{ g}$ of $\\text{H}_2\\text{O}$.',
    options: ['1', '2', '3', '4'],
    correctIndex: 0,
    answerKeySource: 'inferred',
    needsReview: true,
  };

  const reconciled = reconcileAnswerKeysAndVerifyPaper([q1, q3], [
    { number: 1, answer: 'C' },
    { number: 3, answer: 'A' },
  ]);

  assert.equal(reconciled.questions[0].correctIndex, 2, 'Key entry C must map to index 2');
  assert.equal(reconciled.questions[0].answerKeySource, 'pdf_key');
  assert.equal(reconciled.questions[1].correctIndex, 0);
  assert.equal(reconciled.questions[1].needsReview, false, 'Matched key without other errors clears review flag');
  assert.deepEqual(reconciled.report.missingNumbers, [2], 'Skipped Q2 between Q1 and Q3 must be detected');
  assert.equal(reconciled.report.withOptionDiagramsCount, 1);

  const formattedSched = formatScheduledDateTime('2026-12-31T14:30');
  assert.ok(formattedSched.includes('31') && formattedSched.toLowerCase().includes('pm'), 'Should format date + 12h time');
}

console.log('ALL CORE UNIT TESTS PASSED (10 suites)');
