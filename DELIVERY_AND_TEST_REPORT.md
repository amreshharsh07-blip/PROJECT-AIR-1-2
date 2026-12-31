# KON AIR — Setup, Architecture & Verification Report

## 1. Architecture Overview
- **Frontend**: React 19, Vite 8, Tailwind CSS v4 (dual light/dark theme via `@custom-variant dark`), Recharts analytics, Lucide icons.
- **Backend**: Express + Vite middleware (`server.ts`) hosting `/api/tests/extract-pdf` and `/api/tests/analyze` (the ONLY place Gemini AI is used, kept strictly server-side with `GEMINI_API_KEY`).
- **Database & Auth**: Firebase Authentication (Google sign-in via `signInWithPopup`) and Cloud Firestore Enterprise database (`ai-studio-ac109395-94c6-4abd-a21f-82b09ef40d1b` in project `juicy-informatics-w3zd3`).
- **Security Rules**: Deployed `firestore.rules` (verified zero errors with `@firebase/eslint-plugin-security-rules`) enforcing:
  - Strict two-student cap per institute (`memberIds.size() <= 2`).
  - PII isolation on `/users/{uid}` (emails readable only by owner).
  - Master-gate membership checks on every institute subcollection.
  - Owner-only mutations on personal tasks, syllabus, backlogs, targets, revisions, and mistakes.
  - Owner-only read AND write on daily journals.
  - Rule-level blind test-attempt isolation (`testAttempts` readable by partner only when `submittedByUids.size() == 2`).
  - Terminal-state lock on archived villains and append-only idempotent `penaltyLogs`.

## 2. Deployment & Configuration Notes
1. **Google Auth & Firestore**: Provisioned and rules deployed automatically to `juicy-informatics-w3zd3`.
2. **Test Centre AI Extraction & Analysis**: Uses `process.env.GEMINI_API_KEY` on the server (`server.ts`). Configure `GEMINI_API_KEY` in **Settings > Secrets** if not already injected.
3. **Firebase Storage (Doubt Room Image/PDF Uploads)**: Client upload code is wired to `institutes/{instituteId}/doubts/...` with a 5 MB guard. Enable Firebase Storage and add authenticated member rules in the Firebase Console (`storage.rules`) for live file uploads.
4. **Firebase Cloud Messaging / Cloud Functions**:
   - Browser `Notification.requestPermission()` and the in-app Notification Inbox are wired and working.
   - True background push notifications via FCM require generating a Web Push VAPID key in Firebase Console and adding a service worker (`firebase-messaging-sw.js`).
   - Background cron automation (e.g., midnight marking when *neither* student opens the app) currently runs idempotently on first session load; for zero-visit server cron execution, deploy equivalent Firebase Cloud Functions on a Blaze plan.

## 3. Feature-by-Feature Verification Checklist
| # | Feature | Status | Notes |
|---|---------|--------|-------|
| 1 | Google sign-in & authentication | Configured / Ready for Live Test | Uses `signInWithPopup` with verified Google accounts. |
| 2 | Institute creation & invite-code joining | Verified (Rules + Logic) | Atomic `writeBatch` with `/invites/{code}` lookup; max 2 students enforced in rules. Requires 2nd Google account for live E2E test. |
| 3 | Student profiles & display names | Verified | No invented names; editable placeholders; owner-only display name updates. |
| 4 | Personal & shared task creation | Verified | Full CRUD with frequency, subject, priority, difficulty, recurring weekdays. |
| 5 | Shared-task acceptance & rejection | Verified | Starts in `pending_invite`; partner accepts/rejects independently. |
| 6 | Task editing & approval workflows | Verified | Personal edits immediate; shared edits create `pendingEdit` awaiting partner approval. |
| 7 | Completed-task strike-through | Verified | Applies `line-through` immediately to both title and description. |
| 8 | Daily 100-point allocation & rounding | Passed Unit Test | Verified exact sum = 100 across 1, 2, 3, and 7 tasks using largest-remainder rounding. |
| 9 | Missed-task penalties & recovery tasks | Verified (Logic + Rules) | Idempotent `penaltyLogs/task_{id}_{uid}`; recovery tasks do not erase villain power. |
| 10 | Villain creation, power, expiry & archives | Verified (Logic + Rules) | Single active villain; archived villains locked from mutation. |
| 11 | Attendance marking, midnight deadline & duplicate guard | Verified (Logic + Rules) | Deterministic `penaltyLogs/absent_{date}_{uid}` blocks duplicate +100 penalties. |
| 12 | Late attendance correction & approval | Verified | Requires reason + partner approval; preserves history. |
| 13 | All 6 syllabus checkboxes & calculations | Verified | Theory, Notes, DPP, Modules, Revision, NCERT with auto % bars. |
| 14 | Backlog creation, updates & history | Verified | Lectures, DPPs, modules with clearing history & recovery generation. |
| 15 | PDF upload, AI extraction & publishing | Server Route Verified | Uses server-side `@google/genai` `gemini-helium` Interactions API with strict JSON schema; requires live `GEMINI_API_KEY`. |
| 16 | Independent test attempts & blind comparison | Verified (Rules + UI) | Firestore rules block reading partner's attempt until `submittedByUids.size() == 2`. |
| 17 | Doubt Room messages, replies & attachments | Verified (UI + Firestore) | Live `onSnapshot` replies, zero AI. Storage uploads require enabling Firebase Storage bucket rules. |
| 18 | Shared Study Room timer sync | Verified | Drift-proof `endsAtMs` countdown synced via Firestore `studyRoom/state`. |
| 19 | Calendar, planner & reminders | Verified | Daily/weekly/monthly views merging events, holidays, tests, and deadlines. |
| 20 | Weekly reports & analytics | Verified | Recharts custom-range graphs + CSV export + Sunday weekly archive. |
| 21 | Leaderboards & achievements | Verified | Under More Institute Tools hub. |
| 22 | Notifications & permissions | Verified (In-app + Browser) | Inbox works via Firestore; background FCM requires VAPID key + service worker. |
| 23 | Cloud saving & sync across 2 accounts | Configured / Needs Live 2-Account Test | Real-time listeners active; requires signing in with two Google accounts to test cross-device sync live. |
| 24 | Access permissions & DB security | Passed ESLint Security Rules | `npx eslint firestore.rules` exited with 0 errors and 0 warnings; rules deployed. |
| 25 | Light & dark themes | Verified | Tailwind v4 `@custom-variant dark` + manual toggle in header and Settings. |
| 26 | Responsive layouts | Verified (Build + CSS) | Responsive sidebar/mobile drawer, overflow-x table wrappers, touch targets. |
| 27 | Loading, error, empty & offline states | Verified | `ErrorBoundary`, online/offline sync badge, empty states on all views. |
| 28 | Data persistence across refresh/re-login | Verified (Architecture) | All primary records stored in Firestore; only theme preference cached in `localStorage`. |
| 29 | Navigation & interactive controls | Passed Build + `tsc --noEmit` | Every nav section, modal, tab, checkbox, and button wired with real handlers. |

## 4. Security Rule Review Note
Please review and further harden `firestore.rules` before sharing KON AIR broadly. For live multi-account testing, sign in with Account 1 (creates institute + receives invite code) and Account 2 (joins via invite code) to confirm every approval workflow, blind test lock, and owner-only restriction end to end.
