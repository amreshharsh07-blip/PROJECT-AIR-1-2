import { auth } from './firebase';
import type {
  ArenaOverview,
  GameId,
  LibraryPdfDoc,
  PlayerArenaProfile,
  UnifiedBankQuestion,
} from './types';

export interface ArenaRoomPlayer {
  uid: string;
  displayName: string;
  photoURL?: string;
  instituteId?: string;
  connected: boolean;
  ready: boolean;
  score: number;
  xpNet: number;
  villainTransferred: number;
  correctCount: number;
  wrongCount: number;
  streak: number;
  progressPct: number;
  contributions: number;
  lastAnswerIndex: number | null;
  lastAnswerCorrect: boolean | null;
  totalXpSnapshot: number;
}

export interface ArenaRoomQuestion {
  id: string;
  subject: 'Physics' | 'Chemistry' | 'Mathematics';
  chapter: string;
  topic: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  prompt: string;
  options: [string, string, string, string];
  promptDiagrams?: Array<{ id: string; url: string; caption?: string; position?: 'above_prompt' | 'inline' | 'below_prompt'; pageIndex?: number }>;
  optionDiagrams?: Array<{ id: string; url: string; caption?: string; pageIndex?: number } | null>;
  sourceType: string;
  sourceName: string;
  correctIndex?: number;
  explanation?: string;
}

export interface ArenaRoomState {
  roomCode: string;
  matchId: string;
  gameId: GameId;
  gameTitle: string;
  instituteId?: string;
  isPrivate: boolean;
  hostUid: string;
  subject: string;
  chapter: string;
  difficulty: string;
  questionCount: number;
  status: 'waiting' | 'starting' | 'live' | 'finished' | 'cancelled';
  seq: number;
  players: ArenaRoomPlayer[];
  currentRound: number;
  totalRounds: number;
  roundPhase: 'answering' | 'reveal';
  roundStartedAtMs: number;
  roundEndsAtMs: number;
  serverNowMs: number;
  currentQuestion: ArenaRoomQuestion | null;
  mySubmittedRound: { selectedIndex: number; isCorrect: boolean } | null;
  submittedPlayerUids: string[];
  coopState: {
    teamHp: number;
    bossHp: number;
    checkpointIndex: number;
    checkpointCleared: boolean[];
    bothContributedInPair: boolean;
  };
  defenseState: {
    campusIntegrity: number;
    teamEnergy: number;
    turretLevel: number;
    wavesCleared: number;
    bossWaveActive: boolean;
  };
  chatMessages: Array<{
    id: string;
    uid: string;
    displayName: string;
    text: string;
    timestamp: string;
  }>;
  winnerUid: string | null;
  outcomeSummary: string;
  createdAt: string;
}

export interface OpenArenaRoomItem {
  roomCode: string;
  gameId: GameId;
  gameTitle: string;
  hostName: string;
  subject: string;
  difficulty: string;
  playerCount: number;
  instituteId?: string;
}

export interface WrongAnswerFeedback {
  matchId: string;
  gameId: GameId;
  gameTitle: string;
  villainAdded: number;
  centralVillainXp: number;
  mistakePayload: {
    questionId: string;
    subject: 'Physics' | 'Chemistry' | 'Mathematics';
    chapter: string;
    questionText: string;
    options: [string, string, string, string];
    yourAnswer: string;
    correctAnswer: string;
    explanation: string;
    sourceName: string;
    sourceType: 'game';
  };
}

export interface MatchFinishedResult {
  outcome: 'win' | 'loss' | 'draw' | 'coop_clear' | 'coop_failed';
  bonusXp: number;
  roundXpNet: number;
  totalXpDelta: number;
  villainTransferred: number;
  centralVillainXp: number;
  achievements: string[];
}

export async function getAuthTokenStrict(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  return user.getIdToken();
}

export async function fetchArenaOverview(params?: {
  targetUid?: string;
  displayName?: string;
  photoURL?: string;
  instituteId?: string;
}): Promise<ArenaOverview> {
  const token = await getAuthTokenStrict();
  const qs = new URLSearchParams();
  if (params?.targetUid) qs.set('targetUid', params.targetUid);
  if (params?.displayName) qs.set('displayName', params.displayName);
  if (params?.photoURL) qs.set('photoURL', params.photoURL);
  if (params?.instituteId) qs.set('instituteId', params.instituteId);
  const resp = await fetch(`/api/arena/overview?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to load Gaming Arena overview.');
  }
  return resp.json() as Promise<ArenaOverview>;
}

export async function syncTestQuestionsToArenaBank(
  instituteId: string,
  papers: Array<{ id: string; title: string; questions: unknown[] }>
): Promise<number> {
  const token = await getAuthTokenStrict();
  const resp = await fetch('/api/arena/sync-test-questions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ instituteId, papers }),
  });
  if (!resp.ok) return 0;
  const data = (await resp.json()) as { syncedCount?: number };
  return data.syncedCount ?? 0;
}

export async function fetchLibraryDocs(params: {
  instituteId: string;
  subject?: string;
  chapter?: string;
  search?: string;
}): Promise<LibraryPdfDoc[]> {
  const token = await getAuthTokenStrict();
  const qs = new URLSearchParams({ instituteId: params.instituteId });
  if (params.subject && params.subject !== 'ALL') qs.set('subject', params.subject);
  if (params.chapter && params.chapter !== 'ALL') qs.set('chapter', params.chapter);
  if (params.search?.trim()) qs.set('search', params.search.trim());
  const resp = await fetch(`/api/library/docs?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) throw new Error('Failed to load Library PDFs.');
  const data = (await resp.json()) as { docs: LibraryPdfDoc[] };
  return data.docs || [];
}

export async function uploadLibraryPdf(params: {
  instituteId: string;
  file: File;
  title: string;
  subject: string;
  chapter: string;
  topic: string;
  pageCount: number;
  uploadedByName: string;
}): Promise<LibraryPdfDoc> {
  const token = await getAuthTokenStrict();
  const qs = new URLSearchParams({
    instituteId: params.instituteId,
    fileName: params.file.name,
    mimeType: 'application/pdf',
    title: params.title,
    subject: params.subject,
    chapter: params.chapter,
    topic: params.topic,
    pageCount: String(params.pageCount),
    uploadedByName: params.uploadedByName,
  });
  const resp = await fetch(`/api/library/upload?${qs.toString()}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/pdf',
      Authorization: `Bearer ${token}`,
    },
    body: params.file,
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to upload Library PDF.');
  }
  const data = (await resp.json()) as { doc: LibraryPdfDoc };
  return data.doc;
}

export async function updateLibraryDocMeta(
  docId: string,
  patch: Partial<Pick<LibraryPdfDoc, 'title' | 'subject' | 'chapter' | 'topic' | 'pageCount'>>
): Promise<LibraryPdfDoc> {
  const token = await getAuthTokenStrict();
  const resp = await fetch(`/api/library/docs/${encodeURIComponent(docId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(patch),
  });
  if (!resp.ok) throw new Error('Failed to update PDF details.');
  const data = (await resp.json()) as { doc: LibraryPdfDoc };
  return data.doc;
}

export async function deleteLibraryDoc(docId: string): Promise<void> {
  const token = await getAuthTokenStrict();
  const resp = await fetch(`/api/library/docs/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) throw new Error('Failed to delete Library PDF.');
}

export async function fetchUnifiedQuestions(params: {
  instituteId?: string;
  subject?: string;
  chapter?: string;
  topic?: string;
  difficulty?: string;
  status?: string;
  sourceType?: string;
  search?: string;
  includeCurated?: boolean;
}): Promise<{
  questions: UnifiedBankQuestion[];
  facets: { chapters: string[]; topics: string[] };
  counts: { total: number; verified: number; pending: number };
}> {
  const token = await getAuthTokenStrict();
  const qs = new URLSearchParams();
  if (params.instituteId) qs.set('instituteId', params.instituteId);
  if (params.subject) qs.set('subject', params.subject);
  if (params.chapter) qs.set('chapter', params.chapter);
  if (params.topic) qs.set('topic', params.topic);
  if (params.difficulty) qs.set('difficulty', params.difficulty);
  if (params.status) qs.set('status', params.status);
  if (params.sourceType) qs.set('sourceType', params.sourceType);
  if (params.search) qs.set('search', params.search);
  if (params.includeCurated === false) qs.set('includeCurated', '0');

  const resp = await fetch(`/api/library/questions?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) throw new Error('Failed to load Question Bank.');
  return resp.json();
}

export async function saveExtractedLibraryQuestions(payload: {
  instituteId: string;
  sourceDocId: string;
  sourceName: string;
  questions: Array<Record<string, unknown>>;
}): Promise<{ savedCount: number; questions: UnifiedBankQuestion[] }> {
  const token = await getAuthTokenStrict();
  const resp = await fetch('/api/library/questions/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to store extracted questions.');
  }
  return resp.json();
}

export async function updateBankQuestion(
  questionId: string,
  patch: Partial<UnifiedBankQuestion>
): Promise<UnifiedBankQuestion> {
  const token = await getAuthTokenStrict();
  const resp = await fetch(`/api/library/questions/${encodeURIComponent(questionId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(patch),
  });
  if (!resp.ok) throw new Error('Failed to update question.');
  const data = (await resp.json()) as { question: UnifiedBankQuestion };
  return data.question;
}

export async function deleteBankQuestion(questionId: string): Promise<void> {
  const token = await getAuthTokenStrict();
  const resp = await fetch(`/api/library/questions/${encodeURIComponent(questionId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) throw new Error('Failed to delete question.');
}

export type ArenaWsEvent =
  | { type: 'authenticated'; uid: string; profile: PlayerArenaProfile; overview: ArenaOverview }
  | { type: 'auth_error'; error: string }
  | { type: 'error'; error: string }
  | { type: 'waiting_for_player'; message: string }
  | { type: 'open_rooms'; rooms: OpenArenaRoomItem[] }
  | { type: 'invite_received'; roomCode: string; gameId: GameId; gameTitle: string; fromUid: string; fromName: string; subject: string; difficulty: string }
  | { type: 'invite_sent'; roomCode: string; targetUid: string }
  | { type: 'room_created' | 'player_joined' | 'player_rejoined' | 'player_left' | 'player_disconnected' | 'room_state' | 'match_starting' | 'round_started' | 'submission_update' | 'round_revealed' | 'coop_chat_update' | 'match_cancelled'; room: ArenaRoomState }
  | { type: 'answer_ack'; roundIndex: number; selectedIndex: number; isCorrect: boolean; xpDelta: number; villainAdded: number; centralVillainXp: number }
  | { type: 'wrong_answer_feedback' } & WrongAnswerFeedback
  | { type: 'match_finished'; room: ArenaRoomState; overview: ArenaOverview; myResult: MatchFinishedResult }
  | { type: 'left_room' }
  | { type: 'pong'; serverNowMs: number };

export function buildArenaWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/arena`;
}
