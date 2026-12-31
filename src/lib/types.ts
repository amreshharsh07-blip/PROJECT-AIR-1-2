export type Subject = 'Physics' | 'Chemistry' | 'Mathematics';
export type TaskSubject = Subject | 'General';
export type Priority = 'High' | 'Medium' | 'Low';
export type Difficulty = 'Easy' | 'Medium' | 'Hard';
export type TaskFrequency = 'daily' | 'weekly' | 'monthly';
export type TaskScope = 'personal' | 'shared';
export type NavSection =
  | 'dashboard'
  | 'tasks'
  | 'villains'
  | 'games'
  | 'kotaSchool'
  | 'attendance'
  | 'backlogs'
  | 'tests'
  | 'doubts'
  | 'studyroom'
  | 'calendar'
  | 'reports'
  | 'more'
  | 'admin';

export type MoreToolId =
  | 'library'
  | 'aims'
  | 'leaderboards'
  | 'notices'
  | 'achievements'
  | 'streaks'
  | 'revisions'
  | 'mistakes'
  | 'focus'
  | 'journal'
  | 'targets'
  | 'notifications'
  | 'archive'
  | 'export'
  | 'settings';

export type NotificationCategory = 'tasks' | 'tests' | 'notices' | 'attendance' | 'doubts' | 'games' | 'system';

export interface NotificationPreferences {
  inAppToasts: boolean;
  browserAlerts: boolean;
  tasks: boolean;
  tests: boolean;
  notices: boolean;
  attendance: boolean;
  doubts: boolean;
  system: boolean;
}

export interface UserDoc {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  instituteId: string;
  slot: 0 | 1 | 2;
  theme: 'light' | 'dark';
  fcmToken?: string;
  notifPrefs?: NotificationPreferences;
  status?: 'active' | 'banned' | 'removed';
  bannedReason?: string;
  bannedAt?: string;
  bannedBy?: string;
  removedAt?: string;
  removedBy?: string;
  lastInstituteId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExamCountdown {
  id: string;
  label: string;
  targetDate: string; // YYYY-MM-DD
  kind: 'preset' | 'custom';
}

export type AimAccent = 'indigo' | 'teal' | 'violet' | 'amber' | 'rose' | 'emerald';

export interface AimItem {
  id: string;
  title: string;
  subtitle?: string;
  tag?: string;
  accent: AimAccent;
  targetDate?: string; // YYYY-MM-DD
}

export interface SyllabusCheckpoint {
  key: string;
  label: string;
}

export type SchoolPeriodType = 'period' | 'break' | 'lunch';

export interface SchoolPeriod {
  id: string;
  label: string;
  subject?: string;
  type: SchoolPeriodType;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
}

export interface SchoolSchedule {
  holidayDates?: string[]; // YYYY-MM-DD
  holidayWeekdays: number[]; // 0=Sun..6=Sat
  notificationsEnabled: boolean;
  periods: SchoolPeriod[];
}

export interface InstituteDoc {
  id: string;
  name: string;
  inviteCode: string;
  createdBy: string;
  memberIds: string[];
  student1Uid: string;
  student2Uid: string;
  student1Name: string;
  student2Name: string;
  examCountdowns: ExamCountdown[];
  aims?: AimItem[];
  aimSlideSeconds?: number;
  syllabusCheckpoints?: SyllabusCheckpoint[];
  schoolSchedule?: SchoolSchedule;
  createdAt: string;
  updatedAt: string;
}

export interface MemberDoc {
  uid: string;
  slot: 1 | 2;
  displayName: string;
  photoURL?: string;
  streakDays: number;
  lifetimePoints: number;
  pendingPenaltyPoints: number;
  studyState: 'idle' | 'studying' | 'break';
  studySubject?: string;
  updatedAt: string;
}

export interface TaskEditHistoryItem {
  at: string;
  byUid: string;
  byName: string;
  note: string;
}

export interface PendingTaskEdit {
  proposedBy: string;
  proposedByName: string;
  title: string;
  description: string;
  priority: Priority;
  difficulty: Difficulty;
  frequency: TaskFrequency;
  subject: TaskSubject;
  createdAt: string;
}

export interface TaskDoc {
  id: string;
  title: string;
  description: string;
  ownerUid: string;
  createdBy: string;
  scope: TaskScope;
  frequency: TaskFrequency;
  dateKey: string;
  subject?: TaskSubject;
  priority: Priority;
  difficulty: Difficulty;
  points: number;
  recurring: boolean;
  weekdays: number[]; // 0=Sun..6=Sat
  isRecovery: boolean;
  sourceTaskId?: string;
  status: 'active' | 'pending_invite' | 'rejected' | 'archived';
  acceptedBy: string[];
  completedBy: Record<string, boolean>;
  completedAt?: Record<string, string>;
  lockedPoints?: Record<string, number>;
  penaltyAppliedFor?: Record<string, boolean>;
  pendingEdit?: PendingTaskEdit | null;
  editHistory: TaskEditHistoryItem[];
  createdAt: string;
  updatedAt: string;
}

export type VillainAccent = 'purple' | 'cyan' | 'indigo' | 'teal';

export interface VillainLevelInfo {
  level: 1 | 2 | 3 | 4 | 5;
  name: 'Awakening' | 'Evolved' | 'Dominant' | 'Nightmare' | 'Final Form';
  minPower: number;
  maxPower: number | null; // null for Level 5 (190+)
  nextThreshold: number | null;
  progressPct: number;
  description: string;
}

export interface VillainApprovalEntry {
  at: string;
  action: string;
  byUid: string;
  byName: string;
  note?: string;
}

export interface VillainDoc {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  durationDays: number;
  startDate: string;
  endDate: string;
  status: 'active' | 'archived';
  powerByStudent: Record<string, number>;
  createdBy: string;
  expiredAt?: string;
  createdAt: string;
  updatedAt: string;
  // Upgraded independent 3D villain fields (optional for backwards compatibility with legacy shared docs)
  ownerUid?: string;
  pairGroupId?: string;
  accentColor?: VillainAccent;
  level?: number;
  totalAbsorbed?: number;
  dailyGrowth?: Record<string, number>;
  endReason?: string;
  requestedBy?: string;
  requestedByName?: string;
  approvedBy?: string;
  approvedByName?: string;
  approvalHistory?: VillainApprovalEntry[];
}

export interface VillainRequestDoc {
  id: string;
  type: 'create_joint' | 'end_joint';
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  requestedBy: string;
  requestedByName: string;
  targetPartnerUid: string;
  resolvedBy?: string;
  resolvedByName?: string;
  resolvedAt?: string;
  // For create_joint
  name?: string;
  description?: string;
  durationDays?: number;
  presetId?: string;
  accentByUid?: Record<string, VillainAccent>;
  pairGroupId?: string;
  spawnedVillainIds?: string[];
  // For end_joint
  targetVillainIds?: string[];
  reason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MembershipRequestDoc {
  id: string;
  type: 'exit' | 'join';
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  requestedBy: string;
  requestedByName: string;
  approvals: Record<string, boolean>;
  targetInviteCode?: string;
  reason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PenaltyLogDoc {
  id: string;
  uid: string;
  dateKey: string;
  reason: 'absence' | 'missed_task';
  points: number;
  villainId: string;
  queued: boolean;
  sourceId: string;
  note?: string;
  createdAt: string;
}

export interface AttendanceCorrectionRequest {
  reason: string;
  requestedStatus: 'present' | 'absent';
  requestedBy: string;
  status: 'pending' | 'approved' | 'rejected';
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface AttendanceHistoryItem {
  at: string;
  byUid: string;
  fromStatus: string;
  toStatus: string;
  note: string;
}

export interface AttendanceDoc {
  id: string;
  uid: string;
  dateKey: string;
  status: 'present' | 'absent';
  autoMarked: boolean;
  penaltyApplied: boolean;
  correctionRequest?: AttendanceCorrectionRequest | null;
  history: AttendanceHistoryItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SyllabusDoc {
  id: string;
  uid: string;
  subject: Subject;
  chapterId: string;
  chapterName: string;
  unit: string;
  order: number;
  theory: boolean;
  notes: boolean;
  dpp: boolean;
  modules: boolean;
  revision: boolean;
  ncert: boolean;
  pyq?: boolean;
  extraChecks?: Record<string, boolean>;
  updatedAt: string;
}

export interface ResetRequestDoc {
  id: string;
  requestedBy: string;
  requestedByName: string;
  approvals: Record<string, boolean>;
  clearedBy?: string[];
  status: 'pending' | 'approved' | 'cancelled' | 'completed';
  createdAt: string;
  updatedAt: string;
}

export interface BacklogHistoryItem {
  at: string;
  action: 'created' | 'updated' | 'cleared' | 'reopened';
  note: string;
}

export interface BacklogDoc {
  id: string;
  uid: string;
  subject: Subject;
  chapter: string;
  type: 'lecture' | 'dpp' | 'module';
  title: string;
  count?: number;
  notes?: string;
  status: 'pending' | 'cleared';
  history: BacklogHistoryItem[];
  createdAt: string;
  updatedAt: string;
}

export interface TestDiagramAsset {
  id: string;
  url: string;
  pageIndex: number;
  bbox?: [number, number, number, number]; // [ymin, xmin, ymax, xmax] normalized 0..1000
  caption?: string;
  position?: 'above_prompt' | 'inline' | 'below_prompt';
  width?: number;
  height?: number;
}

export interface TestPageAsset {
  pageIndex: number;
  url: string;
  width: number;
  height: number;
}

export interface TestQuestion {
  id: string;
  number: number;
  originalNumber?: string;
  subject: Subject;
  chapter: string;
  prompt: string;
  options: string[];
  promptDiagrams?: TestDiagramAsset[];
  optionDiagrams?: (TestDiagramAsset | null)[];
  sourcePageIndex?: number;
  questionBBox?: [number, number, number, number];
  confidence?: 'high' | 'medium' | 'low';
  correctIndex: number;
  explanation?: string;
  answerKeySource?: 'pdf_key' | 'inferred' | 'manual';
  needsReview?: boolean;
  reviewNote?: string;
}

export interface TestPaperDoc {
  id: string;
  title: string;
  description?: string;
  subject: 'Full Syllabus' | 'Physics' | 'Chemistry' | 'Mathematics' | 'Combined';
  durationMinutes: number;
  marksCorrect: number;
  marksWrong: number;
  availabilityType: 'immediate' | 'scheduled';
  scheduledFor?: string;
  status: 'draft' | 'published';
  pdfName?: string;
  pdfUrl?: string;
  originalFileMime?: string;
  pageImages?: TestPageAsset[];
  questions: TestQuestion[];
  submittedByUids: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TestAttemptDoc {
  id: string;
  testId: string;
  uid: string;
  status: 'in_progress' | 'submitted';
  answers: Record<string, number>; // questionId -> optionIndex
  markedForReview: string[];
  timePerQuestion: Record<string, number>; // questionId -> seconds
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  accuracy: number;
  aiAnalysis?: string;
  startedAt: string;
  submittedAt?: string;
  updatedAt: string;
}

export interface DoubtAttachmentItem {
  url: string;
  name: string;
  type: string;
  size: number;
}

export interface DoubtDoc {
  id: string;
  authorUid: string;
  authorName: string;
  subject: TaskSubject;
  chapter: string;
  title: string;
  body: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentType?: string;
  attachmentSize?: number;
  attachments?: DoubtAttachmentItem[];
  status: 'open' | 'solved';
  replyCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DoubtReplyDoc {
  id: string;
  doubtId: string;
  authorUid: string;
  authorName: string;
  body: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentType?: string;
  attachmentSize?: number;
  attachments?: DoubtAttachmentItem[];
  createdAt: string;
}

export interface StudyRoomStateDoc {
  mode: 'focus' | 'break';
  focusMinutes: number;
  breakMinutes: number;
  isRunning: boolean;
  endsAtMs: number;
  remainingSeconds: number;
  updatedBy?: string;
  statuses: Record<string, { state: 'idle' | 'studying' | 'break'; subject: string; updatedAt: number }>;
  updatedAt: string;
}

export interface CalendarEventDoc {
  id: string;
  title: string;
  description?: string;
  dateKey: string;
  time?: string;
  scope: 'shared' | 'personal';
  ownerUid: string;
  category: 'exam' | 'holiday' | 'deadline' | 'reminder' | 'event';
  createdAt: string;
  updatedAt: string;
}

export interface WeeklyReportSummaryStudent {
  uid: string;
  name: string;
  weeklyPoints: number;
  attendancePercent: number;
  presentDays: number;
  absentDays: number;
  villainPower: number;
  backlogsAdded: number;
  backlogsCleared: number;
  syllabusPercent: number;
  avgTestScorePercent: number;
  avgAccuracy: number;
  streakDays: number;
}

export interface WeeklyReportDoc {
  id: string;
  weekKey: string;
  startDate: string;
  endDate: string;
  summary: Record<string, WeeklyReportSummaryStudent>;
  createdBy: string;
  createdAt: string;
}

export interface NoticeDoc {
  id: string;
  title: string;
  body: string;
  authorUid: string;
  authorName: string;
  pinned: boolean;
  createdAt: string;
}

export interface NotificationDoc {
  id: string;
  targetUid: string;
  title: string;
  body: string;
  category: string;
  read: boolean;
  createdAt: string;
}

export interface JournalDoc {
  id: string;
  ownerUid: string;
  dateKey: string;
  mood?: string;
  highlights: string;
  blockers?: string;
  tomorrowPlan?: string;
  updatedAt: string;
}

export interface TargetDoc {
  id: string;
  ownerUid: string;
  title: string;
  currentValue: number;
  targetValue: number;
  unit: string;
  deadline?: string;
  status: 'active' | 'achieved';
  createdAt: string;
  updatedAt: string;
}

export interface RevisionDoc {
  id: string;
  ownerUid: string;
  subject: Subject;
  chapter: string;
  lastRevisedAt: string;
  nextRevisionAt: string;
  revisionCount: number;
  confidence: 'Low' | 'Medium' | 'High';
  updatedAt: string;
}

export interface MistakeDoc {
  id: string;
  ownerUid: string;
  subject: Subject;
  chapter: string;
  questionText: string;
  options?: string[];
  yourAnswer?: string;
  correctAnswer?: string;
  explanation?: string;
  lesson: string;
  sourceTestId?: string;
  sourceType?: 'test' | 'game' | 'manual' | 'library';
  sourceName?: string;
  questionId?: string;
  repeatCount?: number;
  revised?: boolean;
  resolved?: boolean;
  lastAttemptedAt?: string;
  createdAt: string;
}

export type GameId =
  | 'battle_1v1'
  | 'coop_missions'
  | 'speed_racer'
  | 'concept_blaster'
  | 'defend_iit'
  | 'periodic_master';

export interface RankTier {
  level: number;
  title: string;
  badge: string;
  minXp: number;
  nextMinXp: number | null;
}

export interface PerGameStats {
  played: number;
  wins: number;
  losses: number;
  xp: number;
  bestScore: number;
  correct: number;
  answered: number;
}

export interface MatchHistoryItem {
  matchId: string;
  gameId: GameId;
  gameTitle: string;
  outcome: 'win' | 'loss' | 'draw' | 'coop_clear' | 'coop_failed';
  myScore: number;
  opponentUid: string;
  opponentName: string;
  opponentScore: number;
  xpDelta: number;
  villainXpTransferred: number;
  accuracy: number;
  correctCount: number;
  wrongCount: number;
  completedAt: string;
}

export interface PlayerArenaProfile {
  uid: string;
  displayName: string;
  photoURL?: string;
  instituteId?: string;
  totalXp: number;
  wins: number;
  losses: number;
  draws: number;
  gamesPlayed: number;
  correctCount: number;
  totalAnswered: number;
  bestScore: number;
  currentWinStreak: number;
  bestWinStreak: number;
  villainXpFed: number;
  achievements: string[];
  perGame: Record<GameId, PerGameStats>;
  recentMatches: MatchHistoryItem[];
  updatedAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  uid: string;
  displayName: string;
  photoURL?: string;
  totalXp: number;
  rankTier: RankTier;
  wins: number;
  losses: number;
  gamesPlayed: number;
  accuracy: number;
  bestScore: number;
  achievements: string[];
  villainXpFed: number;
}

export interface VillainTransferRecord {
  id: string;
  matchId: string;
  gameId: GameId;
  uid: string;
  displayName: string;
  amount: number;
  reason: string;
  timestamp: string;
}

export interface ArenaOverview {
  centralVillainXp: number;
  villainTransfers: VillainTransferRecord[];
  leaderboard: LeaderboardEntry[];
  myProfile: PlayerArenaProfile | null;
  myGlobalRank: number | null;
  myRankTier: RankTier;
}

export interface LibraryPdfDoc {
  id: string;
  instituteId: string;
  uploadedBy: string;
  uploadedByName: string;
  fileName: string;
  title: string;
  subject: Subject | 'Combined';
  chapter: string;
  topic: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  pageCount: number;
  extractedCount: number;
  verifiedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedBankQuestion {
  id: string;
  subject: Subject;
  chapter: string;
  topic: string;
  difficulty: Difficulty;
  prompt: string;
  options: [string, string, string, string];
  correctIndex?: number;
  explanation?: string;
  promptDiagrams?: TestDiagramAsset[];
  optionDiagrams?: Array<TestDiagramAsset | null>;
  sourceType: 'curated_bank' | 'library' | 'test_centre';
  sourceDocId?: string;
  sourceName: string;
  instituteId?: string;
  status?: 'verified' | 'pending_verification' | 'rejected';
  needsReview?: boolean;
  reviewNote?: string;
  createdAt?: string;
  updatedAt?: string;
}




