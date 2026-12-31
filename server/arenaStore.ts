import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type GameId =
  | 'battle_1v1'
  | 'coop_missions'
  | 'speed_racer'
  | 'concept_blaster'
  | 'defend_iit'
  | 'periodic_master';

export const VALID_GAME_IDS: GameId[] = [
  'battle_1v1',
  'coop_missions',
  'speed_racer',
  'concept_blaster',
  'defend_iit',
  'periodic_master',
];

export interface RankTier {
  level: number;
  title: string;
  badge: string;
  minXp: number;
  nextMinXp: number | null;
}

export const RANK_TIERS: RankTier[] = [
  { level: 1, title: 'Kota Rookie', badge: 'Tier I', minXp: 0, nextMinXp: 250 },
  { level: 2, title: 'Mains Challenger', badge: 'Tier II', minXp: 250, nextMinXp: 700 },
  { level: 3, title: 'JEE Strategist', badge: 'Tier III', minXp: 700, nextMinXp: 1500 },
  { level: 4, title: 'IIT Vanguard', badge: 'Tier IV', minXp: 1500, nextMinXp: 3000 },
  { level: 5, title: 'AIR Contender', badge: 'Tier V', minXp: 3000, nextMinXp: 6000 },
  { level: 6, title: 'Grandmaster AIR 1', badge: 'Apex', minXp: 6000, nextMinXp: null },
];

export function getRankTier(xp: number): RankTier {
  const safeXp = Math.max(0, Math.floor(xp || 0));
  let matched = RANK_TIERS[0];
  for (const tier of RANK_TIERS) {
    if (safeXp >= tier.minXp) matched = tier;
  }
  return matched;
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

interface ArenaStateFile {
  centralVillainXp: number;
  villainTransfers: VillainTransferRecord[];
  profiles: Record<string, PlayerArenaProfile>;
  processedRoundEvents: string[];
  processedMatchIds: string[];
}

const ARENA_DATA_DIR = path.join(__dirname, '..', '.arena-data');
const ARENA_STATE_FILE = path.join(ARENA_DATA_DIR, 'arena-state.json');

let storeLock: Promise<void> = Promise.resolve();
function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = storeLock.then(fn, fn);
  storeLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function emptyPerGame(): Record<GameId, PerGameStats> {
  return {
    battle_1v1: { played: 0, wins: 0, losses: 0, xp: 0, bestScore: 0, correct: 0, answered: 0 },
    coop_missions: { played: 0, wins: 0, losses: 0, xp: 0, bestScore: 0, correct: 0, answered: 0 },
    speed_racer: { played: 0, wins: 0, losses: 0, xp: 0, bestScore: 0, correct: 0, answered: 0 },
    concept_blaster: { played: 0, wins: 0, losses: 0, xp: 0, bestScore: 0, correct: 0, answered: 0 },
    defend_iit: { played: 0, wins: 0, losses: 0, xp: 0, bestScore: 0, correct: 0, answered: 0 },
    periodic_master: { played: 0, wins: 0, losses: 0, xp: 0, bestScore: 0, correct: 0, answered: 0 },
  };
}

let cachedState: ArenaStateFile | null = null;

function loadState(): ArenaStateFile {
  if (cachedState) return cachedState;
  try {
    if (fs.existsSync(ARENA_STATE_FILE)) {
      const raw = fs.readFileSync(ARENA_STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ArenaStateFile>;
      cachedState = {
        centralVillainXp: typeof parsed.centralVillainXp === 'number' ? Math.max(0, parsed.centralVillainXp) : 0,
        villainTransfers: Array.isArray(parsed.villainTransfers) ? parsed.villainTransfers : [],
        profiles: parsed.profiles && typeof parsed.profiles === 'object' ? parsed.profiles : {},
        processedRoundEvents: Array.isArray(parsed.processedRoundEvents) ? parsed.processedRoundEvents : [],
        processedMatchIds: Array.isArray(parsed.processedMatchIds) ? parsed.processedMatchIds : [],
      };
      return cachedState;
    }
  } catch {
    // fallback to clean state
  }
  cachedState = {
    centralVillainXp: 0,
    villainTransfers: [],
    profiles: {},
    processedRoundEvents: [],
    processedMatchIds: [],
  };
  return cachedState;
}

async function persistState(state: ArenaStateFile): Promise<void> {
  await fs.promises.mkdir(ARENA_DATA_DIR, { recursive: true });
  const tmpPath = `${ARENA_STATE_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, ARENA_STATE_FILE);
}

function getOrCreateProfileInState(
  state: ArenaStateFile,
  info: { uid: string; displayName: string; photoURL?: string; instituteId?: string }
): PlayerArenaProfile {
  const existing = state.profiles[info.uid];
  if (existing) {
    if (info.displayName && info.displayName !== 'Aspirant') existing.displayName = info.displayName;
    if (info.photoURL) existing.photoURL = info.photoURL;
    if (info.instituteId) existing.instituteId = info.instituteId;
    for (const gid of VALID_GAME_IDS) {
      if (!existing.perGame[gid]) {
        existing.perGame[gid] = { played: 0, wins: 0, losses: 0, xp: 0, bestScore: 0, correct: 0, answered: 0 };
      }
    }
    return existing;
  }
  const created: PlayerArenaProfile = {
    uid: info.uid,
    displayName: info.displayName || 'Aspirant',
    photoURL: info.photoURL,
    instituteId: info.instituteId,
    totalXp: 100,
    wins: 0,
    losses: 0,
    draws: 0,
    gamesPlayed: 0,
    correctCount: 0,
    totalAnswered: 0,
    bestScore: 0,
    currentWinStreak: 0,
    bestWinStreak: 0,
    villainXpFed: 0,
    achievements: [],
    perGame: emptyPerGame(),
    recentMatches: [],
    updatedAt: new Date().toISOString(),
  };
  state.profiles[info.uid] = created;
  return created;
}

export async function ensurePlayerProfile(info: {
  uid: string;
  displayName: string;
  photoURL?: string;
  instituteId?: string;
}): Promise<PlayerArenaProfile> {
  return withStoreLock(async () => {
    const state = loadState();
    const prof = getOrCreateProfileInState(state, info);
    await persistState(state);
    return structuredClone(prof);
  });
}

export async function recordRoundXpEvent(params: {
  eventKey: string;
  matchId: string;
  gameId: GameId;
  uid: string;
  displayName: string;
  photoURL?: string;
  instituteId?: string;
  isCorrect: boolean;
  xpReward: number;
  wrongPenalty: number;
}): Promise<{
  applied: boolean;
  xpDelta: number;
  villainAdded: number;
  centralVillainXp: number;
  playerTotalXp: number;
}> {
  return withStoreLock(async () => {
    const state = loadState();
    const prof = getOrCreateProfileInState(state, {
      uid: params.uid,
      displayName: params.displayName,
      photoURL: params.photoURL,
      instituteId: params.instituteId,
    });

    if (state.processedRoundEvents.includes(params.eventKey)) {
      return {
        applied: false,
        xpDelta: 0,
        villainAdded: 0,
        centralVillainXp: state.centralVillainXp,
        playerTotalXp: prof.totalXp,
      };
    }

    state.processedRoundEvents.push(params.eventKey);
    if (state.processedRoundEvents.length > 4000) {
      state.processedRoundEvents = state.processedRoundEvents.slice(-2500);
    }

    let xpDelta = 0;
    let villainAdded = 0;
    const gameStats = prof.perGame[params.gameId];

    if (params.isCorrect) {
      xpDelta = Math.max(0, Math.floor(params.xpReward));
      prof.totalXp += xpDelta;
      prof.correctCount += 1;
      prof.totalAnswered += 1;
      gameStats.xp += xpDelta;
      gameStats.correct += 1;
      gameStats.answered += 1;
    } else {
      const requestedPenalty = Math.max(0, Math.floor(params.wrongPenalty));
      // Deduct XP from player (clamped at 0 balance, OR full villain transfer equal to deducted XP)
      const actualDeducted = Math.min(prof.totalXp, requestedPenalty);
      // Even if a rookie has 0 XP, transfer at least base mistake drain if deducted, Wait:
      // Prompt states: "Wrong answers deduct XP and transfer the same amount to the villain"
      // To strictly satisfy "transfer the same amount to the villain", we deduct actualDeducted and transfer actualDeducted,
      // OR allow XP penalty down to 0 so villain receives exact amount deducted. Let's deduct `requestedPenalty` down to 0,
      // AND give every new player a 100 XP Arena Starter Grant OR if totalXp < penalty, transfer actualDeducted!
      // Giving every player 100 Starter Arena XP ensures wrong answers on match #1 ALWAYS have XP to deduct & transfer 1:1!
      xpDelta = -actualDeducted;
      prof.totalXp -= actualDeducted;
      prof.totalAnswered += 1;
      gameStats.xp = Math.max(0, gameStats.xp - actualDeducted);
      gameStats.answered += 1;

      villainAdded = actualDeducted;
      if (villainAdded > 0) {
        state.centralVillainXp += villainAdded;
        prof.villainXpFed += villainAdded;
        state.villainTransfers.unshift({
          id: `vt_${crypto.randomBytes(6).toString('hex')}`,
          matchId: params.matchId,
          gameId: params.gameId,
          uid: params.uid,
          displayName: prof.displayName,
          amount: villainAdded,
          reason: `Wrong answer in ${params.gameId}`,
          timestamp: new Date().toISOString(),
        });
        state.villainTransfers = state.villainTransfers.slice(0, 60);
      }
    }

    prof.updatedAt = new Date().toISOString();
    await persistState(state);

    return {
      applied: true,
      xpDelta,
      villainAdded,
      centralVillainXp: state.centralVillainXp,
      playerTotalXp: prof.totalXp,
    };
  });
}

function evaluateAchievements(prof: PlayerArenaProfile, latestMatch: MatchHistoryItem): string[] {
  const set = new Set(prof.achievements);
  if (prof.wins >= 1) set.add('First Victory');
  if (prof.gamesPlayed >= 5) set.add('Arena Regular');
  if (prof.gamesPlayed >= 20) set.add('JEE Veteran');
  if (prof.currentWinStreak >= 3) set.add('3-Match Win Streak');
  if (prof.totalXp >= 500) set.add('500 XP Club');
  if (prof.totalXp >= 1500) set.add('IIT Vanguard Tier');
  if (latestMatch.accuracy === 100 && latestMatch.correctCount >= 3) set.add('100% Sniper');
  if (latestMatch.gameId === 'periodic_master' && latestMatch.outcome === 'win') set.add('Mendeleev Prodigy');
  if (latestMatch.gameId === 'speed_racer' && latestMatch.outcome === 'win') set.add('Nitro Thinker');
  if (latestMatch.gameId === 'concept_blaster' && latestMatch.outcome === 'win') set.add('Target Destroyer');
  if ((latestMatch.gameId === 'coop_missions' || latestMatch.gameId === 'defend_iit') && latestMatch.outcome === 'coop_clear') {
    set.add('Duo Synergy');
  }
  return Array.from(set);
}

export async function recordMatchCompletion(params: {
  matchId: string;
  gameId: GameId;
  gameTitle: string;
  players: Array<{
    uid: string;
    displayName: string;
    photoURL?: string;
    instituteId?: string;
    score: number;
    outcome: 'win' | 'loss' | 'draw' | 'coop_clear' | 'coop_failed';
    bonusXp: number;
    roundXpNet: number;
    villainXpTransferred: number;
    correctCount: number;
    wrongCount: number;
    opponentUid: string;
    opponentName: string;
    opponentScore: number;
  }>;
}): Promise<{ applied: boolean; updatedProfiles: PlayerArenaProfile[]; centralVillainXp: number }> {
  return withStoreLock(async () => {
    const state = loadState();
    if (state.processedMatchIds.includes(params.matchId)) {
      return {
        applied: false,
        updatedProfiles: params.players
          .map((p) => state.profiles[p.uid])
          .filter((p): p is PlayerArenaProfile => Boolean(p))
          .map((p) => structuredClone(p)),
        centralVillainXp: state.centralVillainXp,
      };
    }

    state.processedMatchIds.push(params.matchId);
    if (state.processedMatchIds.length > 1000) {
      state.processedMatchIds = state.processedMatchIds.slice(-600);
    }

    const now = new Date().toISOString();
    const updatedProfiles: PlayerArenaProfile[] = [];

    for (const p of params.players) {
      const prof = getOrCreateProfileInState(state, {
        uid: p.uid,
        displayName: p.displayName,
        photoURL: p.photoURL,
        instituteId: p.instituteId,
      });

      const bonus = Math.max(0, Math.floor(p.bonusXp));
      prof.totalXp += bonus;
      prof.perGame[params.gameId].xp += bonus;
      prof.gamesPlayed += 1;
      prof.perGame[params.gameId].played += 1;

      if (p.outcome === 'win' || p.outcome === 'coop_clear') {
        prof.wins += 1;
        prof.perGame[params.gameId].wins += 1;
        prof.currentWinStreak += 1;
        if (prof.currentWinStreak > prof.bestWinStreak) prof.bestWinStreak = prof.currentWinStreak;
      } else if (p.outcome === 'loss' || p.outcome === 'coop_failed') {
        prof.losses += 1;
        prof.perGame[params.gameId].losses += 1;
        prof.currentWinStreak = 0;
      } else {
        prof.draws += 1;
      }

      if (p.score > prof.bestScore) prof.bestScore = p.score;
      if (p.score > prof.perGame[params.gameId].bestScore) {
        prof.perGame[params.gameId].bestScore = p.score;
      }

      const answered = p.correctCount + p.wrongCount;
      const accuracy = answered > 0 ? Math.round((p.correctCount / answered) * 100) : 0;

      const historyEntry: MatchHistoryItem = {
        matchId: params.matchId,
        gameId: params.gameId,
        gameTitle: params.gameTitle,
        outcome: p.outcome,
        myScore: p.score,
        opponentUid: p.opponentUid,
        opponentName: p.opponentName,
        opponentScore: p.opponentScore,
        xpDelta: p.roundXpNet + bonus,
        villainXpTransferred: p.villainXpTransferred,
        accuracy,
        correctCount: p.correctCount,
        wrongCount: p.wrongCount,
        completedAt: now,
      };

      prof.recentMatches = [historyEntry, ...prof.recentMatches].slice(0, 30);
      prof.achievements = evaluateAchievements(prof, historyEntry);
      prof.updatedAt = now;
      updatedProfiles.push(structuredClone(prof));
    }

    await persistState(state);
    return {
      applied: true,
      updatedProfiles,
      centralVillainXp: state.centralVillainXp,
    };
  });
}

export function getGlobalLeaderboard(): LeaderboardEntry[] {
  const state = loadState();
  const list = Object.values(state.profiles).map((prof) => {
    const accuracy =
      prof.totalAnswered > 0 ? Math.round((prof.correctCount / prof.totalAnswered) * 100) : 0;
    return {
      rank: 0,
      uid: prof.uid,
      displayName: prof.displayName,
      photoURL: prof.photoURL,
      totalXp: prof.totalXp,
      rankTier: getRankTier(prof.totalXp),
      wins: prof.wins,
      losses: prof.losses,
      gamesPlayed: prof.gamesPlayed,
      accuracy,
      bestScore: prof.bestScore,
      achievements: prof.achievements,
      villainXpFed: prof.villainXpFed,
    };
  });

  list.sort((a, b) => {
    if (b.totalXp !== a.totalXp) return b.totalXp - a.totalXp;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
    return a.displayName.localeCompare(b.displayName);
  });

  return list.map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

export function getArenaOverview(uid?: string) {
  const state = loadState();
  const leaderboard = getGlobalLeaderboard();
  const profile = uid ? state.profiles[uid] ?? null : null;
  const rankEntry = uid ? leaderboard.find((l) => l.uid === uid) ?? null : null;

  return {
    centralVillainXp: state.centralVillainXp,
    villainTransfers: state.villainTransfers.slice(0, 20),
    leaderboard,
    myProfile: profile,
    myGlobalRank: rankEntry?.rank ?? null,
    myRankTier: profile ? getRankTier(profile.totalXp) : RANK_TIERS[0],
  };
}

export function getArenaOverviewForUser(uid: string) {
  return getArenaOverview(uid);
}

// Helper for tests
export function __resetArenaStoreForTests() {
  cachedState = {
    centralVillainXp: 0,
    villainTransfers: [],
    profiles: {},
    processedRoundEvents: [],
    processedMatchIds: [],
  };
}
