# KON AIR — Firestore Security Specification

## 1. Core Data Invariants
1. **Strict Two-Student Cap**: Every institute document holds at most 2 members (`memberIds.size() <= 2`). No third Google account can join or read institute data.
2. **PII Isolation**: `/users/{uid}` (containing `email` and `fcmToken`) is readable and writable strictly by `uid`. Partner names and non-PII stats live in `/institutes/{instituteId}/members/{uid}`.
3. **Master Gate Sync**: Every subcollection under `/institutes/{instituteId}/...` validates `isMember(instituteId)` against the parent institute document.
4. **Personal Record Ownership**: Personal tasks, syllabus chapters, backlogs, personal calendar events, daily journals, personal targets, revisions, and mistake entries may only be mutated by their `ownerUid`. Journals are strictly owner-only for **both** read and write.
5. **Blind Test Attempts**: A student's `testAttempts` document is readable by the partner ONLY after BOTH students have submitted (`submittedByUids.size() == 2` on the parent test document, and both have `status == 'submitted'`).
6. **Terminal-State Archiving**: Archived villains (`status == 'archived'`) cannot be modified or deleted. Penalty logs (`penaltyLogs`) are append-only (no update/delete) with deterministic IDs (`absent_{dateKey}_{uid}` or `task_{taskId}_{uid}`) to prevent duplicate penalties.
7. **Server/Rule Validation**: All string fields enforce `.size()` bounds, IDs match `^[a-zA-Z0-9_\-]+$`, and verified Google sign-in (`email_verified == true`) is enforced on writes.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Be Denied)
1. **Shadow Field Injection on User**: Creating `/users/{uid}` with extra field `isAdmin: true`.
2. **Cross-Account Profile Read**: Student 2 attempting `get(/users/{student1Uid})` to read Student 1's email.
3. **Third-Student Institute Join**: User 3 attempting to add their UID to an institute where `memberIds.size() == 2`.
4. **Unverified Email Write**: Creating a task with `request.auth.token.email_verified == false`.
5. **ID Poisoning**: Creating a document at `/institutes/bad$id%20...` exceeding 128 chars or containing invalid characters.
6. **Personal Task Tampering**: Student 2 attempting to modify or mark complete Student 1's `scope: 'personal'` task.
7. **Completed Task Tampering**: Attempting to alter `lockedPoints` on a task where partner has already completed it.
8. **Archived Villain Mutation**: Attempting to lower `powerByStudent` on a villain whose `status == 'archived'`.
9. **Duplicate Absence Penalty Overwrite**: Attempting to `update` or `delete` `/penaltyLogs/absent_2026-12-29_{uid}`.
10. **Premature Test Peek**: Student 1 attempting to read Student 2's `testAttempts/{testId}_{student2Uid}` while `submittedByUids.size() < 2`.
11. **Private Journal Read**: Student 2 attempting to read Student 1's `/journals/2026-12-29_{student1Uid}`.
12. **Blanket Collection Enumeration**: Any authenticated non-member attempting `list` on `/institutes` or `/invites`.
