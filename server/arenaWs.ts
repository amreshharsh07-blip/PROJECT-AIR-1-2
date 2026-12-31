import http from 'http';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GameId,
  VALID_GAME_IDS,
  ensurePlayerProfile,
  getArenaOverview,
  recordMatchCompletion,
  recordRoundXpEvent,
} from './arenaStore.js';
import { UnifiedQuestion, selectMatchQuestions } from './questionBank.js';

export const GAME_TITLES: Record<GameId, string> = {
  battle_1v1: '1v1 JEE Battle',
  coop_missions: 'Co-op Missions',
  speed_racer: 'JEE Speed Racer',
  concept_blaster: 'Concept Blaster',
  defend_iit: 'Defend IIT',
  periodic_master: 'Periodic Master',
};

const ROUND_DURATION_MS = 35_000;
const ROUND_REVEAL_MS = 2_400;
const START_COUNTDOWN_MS = 2_500;
const DISCONNECT_GRACE_MS = 35_000;
const CORRECT_XP_REWARD = 25;
const WRONG_XP_PENALTY = 15;
const WIN_BONUS_XP = 60;
const DRAW_BONUS_XP = 20;
const COOP_CLEAR_BONUS_XP = 65;

export interface AuthedSocketUser {
  uid: string;
  email?: string;
}

export interface RoomPlayerState {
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

export interface ChatMessageItem {
  id: string;
  uid: string;
  displayName: string;
  text: string;
  timestamp: string;
}

export interface GameRoomInternal {
  roomCode: string;
  matchId: string;
  gameId: GameId;
  instituteId?: string;
  isPrivate: boolean;
  hostUid: string;
  subject: string;
  chapter: string;
  difficulty: string;
  questionCount: number;
  status: 'waiting' | 'starting' | 'live' | 'finished' | 'cancelled';
  seq: number;
  players: RoomPlayerState[];
  questions: UnifiedQuestion[];
  currentRound: number;
  roundPhase: 'answering' | 'reveal';
  roundStartedAtMs: number;
  roundEndsAtMs: number;
  submissionsByRound: Record<number, Record<string, { selectedIndex: number; submittedAtMs: number; isCorrect: boolean }>>;
  // Game-specific state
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
  chatMessages: ChatMessageItem[];
  disconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
  roundTimer: ReturnType<typeof setTimeout> | null;
  phaseTimer: ReturnType<typeof setTimeout> | null;
  winnerUid: string | null;
  outcomeSummary: string;
  createdAt: string;
}

interface ClientConn {
  ws: WebSocket;
  user: AuthedSocketUser | null;
  displayName: string;
  photoURL?: string;
  instituteId?: string;
  roomCode: string | null;
}

function generateRoomCode(existing: Set<string>): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 30; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[crypto.randomInt(0, chars.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `KR${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function sanitizeQuestionForClient(q: UnifiedQuestion, includeAnswer: boolean) {
  return {
    id: q.id,
    subject: q.subject,
    chapter: q.chapter,
    topic: q.topic,
    difficulty: q.difficulty,
    prompt: q.prompt,
    options: q.options,
    promptDiagrams: q.promptDiagrams ?? [],
    optionDiagrams: q.optionDiagrams ?? [],
    sourceType: q.sourceType,
    sourceName: q.sourceName,
    ...(includeAnswer
      ? {
          correctIndex: q.correctIndex,
          explanation: q.explanation,
        }
      : {}),
  };
}

export function attachArenaWebSocketServer(
  httpServer: http.Server,
  verifyTokenFn: (idToken: string) => Promise<AuthedSocketUser | null>,
  options?: { wsPath?: string }
) {
  const wss = new WebSocketServer({
    server: httpServer,
    path: options?.wsPath || '/ws/arena',
  });

  const connections = new Set<ClientConn>();
  const userSockets = new Map<string, Set<ClientConn>>();
  const rooms = new Map<string, GameRoomInternal>();

  function sendJson(conn: ClientConn, payload: unknown) {
    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify(payload));
    }
  }

  function broadcastToUser(uid: string, payload: unknown) {
    const set = userSockets.get(uid);
    if (!set) return;
    for (const c of set) {
      sendJson(c, payload);
    }
  }

  function buildClientRoomView(room: GameRoomInternal, viewerUid: string) {
    const activeQ =
      room.status === 'live' && room.questions[room.currentRound]
        ? sanitizeQuestionForClient(
            room.questions[room.currentRound],
            room.roundPhase === 'reveal'
          )
        : null;

    const mySubmission = room.submissionsByRound[room.currentRound]?.[viewerUid] ?? null;

    return {
      roomCode: room.roomCode,
      matchId: room.matchId,
      gameId: room.gameId,
      gameTitle: GAME_TITLES[room.gameId],
      instituteId: room.instituteId,
      isPrivate: room.isPrivate,
      hostUid: room.hostUid,
      subject: room.subject,
      chapter: room.chapter,
      difficulty: room.difficulty,
      questionCount: room.questionCount,
      status: room.status,
      seq: room.seq,
      players: room.players,
      currentRound: room.currentRound,
      totalRounds: room.questions.length,
      roundPhase: room.roundPhase,
      roundStartedAtMs: room.roundStartedAtMs,
      roundEndsAtMs: room.roundEndsAtMs,
      serverNowMs: Date.now(),
      currentQuestion: activeQ,
      mySubmittedRound: mySubmission
        ? {
            selectedIndex: mySubmission.selectedIndex,
            isCorrect: mySubmission.isCorrect,
          }
        : null,
      submittedPlayerUids: Object.keys(room.submissionsByRound[room.currentRound] ?? {}),
      coopState: room.coopState,
      defenseState: room.defenseState,
      chatMessages: room.chatMessages.slice(-40),
      winnerUid: room.winnerUid,
      outcomeSummary: room.outcomeSummary,
      createdAt: room.createdAt,
    };
  }

  function broadcastRoomState(room: GameRoomInternal, eventType = 'room_state') {
    room.seq += 1;
    for (const p of room.players) {
      broadcastToUser(p.uid, {
        type: eventType,
        room: buildClientRoomView(room, p.uid),
      });
    }
  }

  function broadcastPublicRoomsList() {
    const openRooms = Array.from(rooms.values())
      .filter((r) => r.status === 'waiting' && r.players.length < 2 && !r.isPrivate)
      .map((r) => ({
        roomCode: r.roomCode,
        gameId: r.gameId,
        gameTitle: GAME_TITLES[r.gameId],
        hostName: r.players[0]?.displayName || 'Host',
        subject: r.subject,
        difficulty: r.difficulty,
        playerCount: r.players.length,
        instituteId: r.instituteId,
      }));
    for (const conn of connections) {
      if (conn.user) {
        sendJson(conn, { type: 'open_rooms', rooms: openRooms });
      }
    }
  }

  function clearRoomTimers(room: GameRoomInternal) {
    if (room.roundTimer) {
      clearTimeout(room.roundTimer);
      room.roundTimer = null;
    }
    if (room.phaseTimer) {
      clearTimeout(room.phaseTimer);
      room.phaseTimer = null;
    }
    for (const t of room.disconnectTimers.values()) {
      clearTimeout(t);
    }
    room.disconnectTimers.clear();
  }

  async function finalizeMatch(room: GameRoomInternal, reason: 'completed' | 'forfeit', forfeitWinnerUid?: string) {
    if (room.status === 'finished' || room.status === 'cancelled') return;
    clearRoomTimers(room);
    room.status = 'finished';

    if (room.players.length < 2) {
      room.status = 'cancelled';
      room.outcomeSummary = 'Match cancelled before 2 players competed.';
      broadcastRoomState(room, 'match_cancelled');
      return;
    }

    const [p1, p2] = room.players;
    const isCoop = room.gameId === 'coop_missions' || room.gameId === 'defend_iit';

    let p1Outcome: 'win' | 'loss' | 'draw' | 'coop_clear' | 'coop_failed' = 'draw';
    let p2Outcome: 'win' | 'loss' | 'draw' | 'coop_clear' | 'coop_failed' = 'draw';
    let p1Bonus = 0;
    let p2Bonus = 0;

    if (reason === 'forfeit' && forfeitWinnerUid) {
      room.winnerUid = forfeitWinnerUid;
      if (forfeitWinnerUid === p1.uid) {
        p1Outcome = isCoop ? 'coop_failed' : 'win';
        p2Outcome = isCoop ? 'coop_failed' : 'loss';
        p1Bonus = isCoop ? 0 : WIN_BONUS_XP;
        room.outcomeSummary = `${p1.displayName} won by opponent forfeit.`;
      } else {
        p1Outcome = isCoop ? 'coop_failed' : 'loss';
        p2Outcome = isCoop ? 'coop_failed' : 'win';
        p2Bonus = isCoop ? 0 : WIN_BONUS_XP;
        room.outcomeSummary = `${p2.displayName} won by opponent forfeit.`;
      }
    } else if (isCoop) {
      const bothContributed = p1.contributions >= 1 && p2.contributions >= 1;
      const survivalSuccess =
        room.gameId === 'coop_missions'
          ? room.coopState.teamHp > 0 && (p1.correctCount + p2.correctCount) >= Math.ceil(room.questions.length * 0.5)
          : room.defenseState.campusIntegrity > 0 && (p1.correctCount + p2.correctCount) >= Math.ceil(room.questions.length * 0.5);

      if (bothContributed && survivalSuccess) {
        p1Outcome = 'coop_clear';
        p2Outcome = 'coop_clear';
        p1Bonus = COOP_CLEAR_BONUS_XP;
        p2Bonus = COOP_CLEAR_BONUS_XP;
        room.winnerUid = null;
        room.outcomeSummary = `Mission Accomplished! Both ${p1.displayName} and ${p2.displayName} contributed cleanly.`;
      } else {
        p1Outcome = 'coop_failed';
        p2Outcome = 'coop_failed';
        room.winnerUid = null;
        room.outcomeSummary = !bothContributed
          ? 'Co-op Mission Failed: Both players must contribute answers to clear the mission.'
          : 'Co-op Mission Failed: Team defenses were overwhelmed.';
      }
    } else {
      const p1Acc = p1.correctCount + p1.wrongCount > 0 ? p1.correctCount / (p1.correctCount + p1.wrongCount) : 0;
      const p2Acc = p2.correctCount + p2.wrongCount > 0 ? p2.correctCount / (p2.correctCount + p2.wrongCount) : 0;

      if (p1.score > p2.score || (p1.score === p2.score && p1Acc > p2Acc)) {
        p1Outcome = 'win';
        p2Outcome = 'loss';
        p1Bonus = WIN_BONUS_XP;
        room.winnerUid = p1.uid;
        room.outcomeSummary = `${p1.displayName} wins (${p1.score} vs ${p2.score})!`;
      } else if (p2.score > p1.score || (p2.score === p1.score && p2Acc > p1Acc)) {
        p1Outcome = 'loss';
        p2Outcome = 'win';
        p2Bonus = WIN_BONUS_XP;
        room.winnerUid = p2.uid;
        room.outcomeSummary = `${p2.displayName} wins (${p2.score} vs ${p1.score})!`;
      } else {
        p1Outcome = 'draw';
        p2Outcome = 'draw';
        p1Bonus = DRAW_BONUS_XP;
        p2Bonus = DRAW_BONUS_XP;
        room.winnerUid = null;
        room.outcomeSummary = `Match Drawn at ${p1.score} pts each!`;
      }
    }

    const res = await recordMatchCompletion({
      matchId: room.matchId,
      gameId: room.gameId,
      gameTitle: GAME_TITLES[room.gameId],
      players: [
        {
          uid: p1.uid,
          displayName: p1.displayName,
          photoURL: p1.photoURL,
          instituteId: p1.instituteId,
          score: p1.score,
          outcome: p1Outcome,
          bonusXp: p1Bonus,
          roundXpNet: p1.xpNet,
          villainXpTransferred: p1.villainTransferred,
          correctCount: p1.correctCount,
          wrongCount: p1.wrongCount,
          opponentUid: p2.uid,
          opponentName: p2.displayName,
          opponentScore: p2.score,
        },
        {
          uid: p2.uid,
          displayName: p2.displayName,
          photoURL: p2.photoURL,
          instituteId: p2.instituteId,
          score: p2.score,
          outcome: p2Outcome,
          bonusXp: p2Bonus,
          roundXpNet: p2.xpNet,
          villainXpTransferred: p2.villainTransferred,
          correctCount: p2.correctCount,
          wrongCount: p2.wrongCount,
          opponentUid: p1.uid,
          opponentName: p1.displayName,
          opponentScore: p1.score,
        },
      ],
    });

    for (const updated of res.updatedProfiles) {
      const rp = room.players.find((pl) => pl.uid === updated.uid);
      if (rp) {
        rp.totalXpSnapshot = updated.totalXp;
      }
    }

    room.seq += 1;
    for (const p of room.players) {
      const overview = getArenaOverview(p.uid);
      const myUpdated = res.updatedProfiles.find((u) => u.uid === p.uid) ?? overview.myProfile;
      broadcastToUser(p.uid, {
        type: 'match_finished',
        room: buildClientRoomView(room, p.uid),
        overview,
        myResult: {
          outcome: p.uid === p1.uid ? p1Outcome : p2Outcome,
          bonusXp: p.uid === p1.uid ? p1Bonus : p2Bonus,
          roundXpNet: p.xpNet,
          totalXpDelta: p.xpNet + (p.uid === p1.uid ? p1Bonus : p2Bonus),
          villainTransferred: p.villainTransferred,
          centralVillainXp: res.centralVillainXp,
          achievements: myUpdated?.achievements ?? [],
        },
      });
    }
  }

  function advanceOrRevealRound(room: GameRoomInternal) {
    if (room.status !== 'live' || room.roundPhase !== 'answering') return;
    if (room.roundTimer) {
      clearTimeout(room.roundTimer);
      room.roundTimer = null;
    }

    // Penalize timeout in co-op slightly? No, unanswered doesn't lose XP, just no gain
    room.roundPhase = 'reveal';
    room.roundStartedAtMs = Date.now();
    room.roundEndsAtMs = room.roundStartedAtMs + ROUND_REVEAL_MS;

    // Checkpoint evaluation on Co-op / Defend IIT every 2 rounds
    if (room.gameId === 'coop_missions' && (room.currentRound + 1) % 2 === 0) {
      const [p1, p2] = room.players;
      const rA = room.submissionsByRound[room.currentRound - 1] ?? {};
      const rB = room.submissionsByRound[room.currentRound] ?? {};
      const p1Did = Boolean(rA[p1.uid] || rB[p1.uid]);
      const p2Did = Boolean(rA[p2.uid] || rB[p2.uid]);
      room.coopState.bothContributedInPair = p1Did && p2Did;
      if (p1Did && p2Did) {
        room.coopState.checkpointIndex += 1;
        room.coopState.checkpointCleared.push(true);
      } else {
        room.coopState.checkpointCleared.push(false);
        room.coopState.teamHp = Math.max(0, room.coopState.teamHp - 15);
      }
    }

    if (room.gameId === 'defend_iit' && (room.currentRound + 1) % 2 === 0) {
      const [p1, p2] = room.players;
      const rA = room.submissionsByRound[room.currentRound - 1] ?? {};
      const rB = room.submissionsByRound[room.currentRound] ?? {};
      const p1Did = Boolean(rA[p1.uid] || rB[p1.uid]);
      const p2Did = Boolean(rA[p2.uid] || rB[p2.uid]);
      if (p1Did && p2Did) {
        room.defenseState.wavesCleared += 1;
      } else {
        room.defenseState.campusIntegrity = Math.max(0, room.defenseState.campusIntegrity - 15);
      }
    }

    broadcastRoomState(room, 'round_revealed');

    const earlyWin =
      (room.gameId === 'speed_racer' && room.players.some((p) => p.progressPct >= 100)) ||
      (room.gameId === 'coop_missions' && (room.coopState.teamHp <= 0 || room.coopState.bossHp <= 0)) ||
      (room.gameId === 'defend_iit' && room.defenseState.campusIntegrity <= 0);

    room.phaseTimer = setTimeout(() => {
      if (room.status !== 'live') return;
      if (earlyWin || room.currentRound + 1 >= room.questions.length) {
        void finalizeMatch(room, 'completed');
        return;
      }
      startRound(room, room.currentRound + 1);
    }, ROUND_REVEAL_MS);
  }

  function startRound(room: GameRoomInternal, roundIndex: number) {
    if (room.status !== 'live') return;
    room.currentRound = roundIndex;
    room.roundPhase = 'answering';
    room.roundStartedAtMs = Date.now();
    room.roundEndsAtMs = room.roundStartedAtMs + ROUND_DURATION_MS;
    if (!room.submissionsByRound[roundIndex]) {
      room.submissionsByRound[roundIndex] = {};
    }
    for (const p of room.players) {
      p.lastAnswerIndex = null;
      p.lastAnswerCorrect = null;
    }

    if (room.gameId === 'defend_iit') {
      room.defenseState.bossWaveActive = roundIndex === room.questions.length - 1;
    }

    broadcastRoomState(room, 'round_started');

    room.roundTimer = setTimeout(() => {
      advanceOrRevealRound(room);
    }, ROUND_DURATION_MS);
  }

  function tryStartMatch(room: GameRoomInternal) {
    if (room.status !== 'waiting') return;
    // STRICT 2-PLAYER ENFORCEMENT: Cannot start with 1 player!
    if (room.players.length !== 2) return;
    if (room.players[0].uid === room.players[1].uid) return;
    if (!room.players.every((p) => p.connected && p.ready)) return;

    const selected = selectMatchQuestions({
      gameId: room.gameId,
      instituteId: room.instituteId,
      subject: room.subject,
      chapter: room.chapter,
      difficulty: room.difficulty,
      count: room.questionCount,
    });

    if (selected.length === 0) return;

    room.questions = selected;
    room.status = 'starting';
    room.matchId = `m_${crypto.randomBytes(8).toString('hex')}`;
    room.roundStartedAtMs = Date.now();
    room.roundEndsAtMs = room.roundStartedAtMs + START_COUNTDOWN_MS;
    room.currentRound = 0;

    broadcastRoomState(room, 'match_starting');
    broadcastPublicRoomsList();

    room.phaseTimer = setTimeout(() => {
      if (room.status !== 'starting') return;
      if (room.players.length !== 2 || !room.players.every((p) => p.connected)) {
        room.status = 'waiting';
        for (const p of room.players) p.ready = false;
        broadcastRoomState(room, 'room_state');
        return;
      }
      room.status = 'live';
      startRound(room, 0);
    }, START_COUNTDOWN_MS);
  }

  function handlePlayerLeaveOrDisconnect(conn: ClientConn, isExplicitLeave: boolean) {
    const code = conn.roomCode;
    const uid = conn.user?.uid;
    if (!code || !uid) return;
    const room = rooms.get(code);
    conn.roomCode = null;
    if (!room) return;

    const pIdx = room.players.findIndex((p) => p.uid === uid);
    if (pIdx < 0) return;

    // Check if same user still has another open socket in this room
    const otherOpen = Array.from(userSockets.get(uid) ?? []).some(
      (c) => c !== conn && c.ws.readyState === WebSocket.OPEN && c.roomCode === code
    );
    if (!isExplicitLeave && otherOpen) return;

    if (room.status === 'waiting') {
      if (isExplicitLeave || room.players.length === 1) {
        room.players.splice(pIdx, 1);
        if (room.players.length === 0) {
          clearRoomTimers(room);
          rooms.delete(code);
        } else {
          room.hostUid = room.players[0].uid;
          room.players[0].ready = false;
          broadcastRoomState(room, 'player_left');
        }
        broadcastPublicRoomsList();
      } else {
        room.players[pIdx].connected = false;
        room.players[pIdx].ready = false;
        broadcastRoomState(room, 'player_disconnected');
      }
      return;
    }

    if (room.status === 'starting' || room.status === 'live') {
      const opponent = room.players.find((p) => p.uid !== uid);
      if (isExplicitLeave) {
        room.players[pIdx].connected = false;
        if (opponent) {
          void finalizeMatch(room, 'forfeit', opponent.uid);
        }
        return;
      }

      room.players[pIdx].connected = false;
      broadcastRoomState(room, 'player_disconnected');

      const existingTimer = room.disconnectTimers.get(uid);
      if (existingTimer) clearTimeout(existingTimer);
      const t = setTimeout(() => {
        room.disconnectTimers.delete(uid);
        const stillDisconnected = room.players.find((p) => p.uid === uid && !p.connected);
        if (stillDisconnected && (room.status === 'starting' || room.status === 'live') && opponent) {
          void finalizeMatch(room, 'forfeit', opponent.uid);
        }
      }, DISCONNECT_GRACE_MS);
      room.disconnectTimers.set(uid, t);
    }
  }

  wss.on('connection', (ws) => {
    const conn: ClientConn = {
      ws,
      user: null,
      displayName: 'Aspirant',
      roomCode: null,
    };
    connections.add(conn);

    ws.on('message', async (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(rawData)) as Record<string, unknown>;
      } catch {
        sendJson(conn, { type: 'error', error: 'Malformed WebSocket message.' });
        return;
      }

      const type = String(msg.type || '');

      if (type === 'ping') {
        sendJson(conn, { type: 'pong', serverNowMs: Date.now() });
        return;
      }

      if (type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        const authed = await verifyTokenFn(token);
        if (!authed) {
          sendJson(conn, { type: 'auth_error', error: 'Invalid or expired authentication token.' });
          return;
        }
        conn.user = authed;
        conn.displayName =
          typeof msg.displayName === 'string' && msg.displayName.trim()
            ? msg.displayName.trim().slice(0, 60)
            : authed.email?.split('@')[0] || 'Aspirant';
        conn.photoURL = typeof msg.photoURL === 'string' ? msg.photoURL.slice(0, 500) : undefined;
        conn.instituteId = typeof msg.instituteId === 'string' ? msg.instituteId.slice(0, 128) : undefined;

        let set = userSockets.get(authed.uid);
        if (!set) {
          set = new Set();
          userSockets.set(authed.uid, set);
        }
        set.add(conn);

        const prof = await ensurePlayerProfile({
          uid: authed.uid,
          displayName: conn.displayName,
          photoURL: conn.photoURL,
          instituteId: conn.instituteId,
        });

        sendJson(conn, {
          type: 'authenticated',
          uid: authed.uid,
          profile: prof,
          overview: getArenaOverview(authed.uid),
        });
        broadcastPublicRoomsList();
        return;
      }

      if (!conn.user) {
        sendJson(conn, { type: 'error', error: 'Authenticate before sending arena commands.' });
        return;
      }

      const uid = conn.user.uid;

      if (type === 'list_rooms') {
        broadcastPublicRoomsList();
        return;
      }

      if (type === 'create_room') {
        const gameId = String(msg.gameId || '') as GameId;
        if (!VALID_GAME_IDS.includes(gameId)) {
          sendJson(conn, { type: 'error', error: 'Invalid game selected.' });
          return;
        }

        // Clean up any stale waiting room created by this host
        if (conn.roomCode) {
          handlePlayerLeaveOrDisconnect(conn, true);
        }

        const roomCode = generateRoomCode(new Set(rooms.keys()));
        const prof = await ensurePlayerProfile({
          uid,
          displayName: conn.displayName,
          photoURL: conn.photoURL,
          instituteId: conn.instituteId,
        });

        const questionCount = Math.max(4, Math.min(12, Number(msg.questionCount) || 6));
        const room: GameRoomInternal = {
          roomCode,
          matchId: `pending_${roomCode}`,
          gameId,
          instituteId: conn.instituteId,
          isPrivate: msg.isPrivate !== false,
          hostUid: uid,
          subject: typeof msg.subject === 'string' && msg.subject.trim() ? msg.subject.trim() : 'ALL',
          chapter: typeof msg.chapter === 'string' && msg.chapter.trim() ? msg.chapter.trim() : 'ALL',
          difficulty: typeof msg.difficulty === 'string' && msg.difficulty.trim() ? msg.difficulty.trim() : 'ALL',
          questionCount,
          status: 'waiting',
          seq: 1,
          players: [
            {
              uid,
              displayName: conn.displayName,
              photoURL: conn.photoURL,
              instituteId: conn.instituteId,
              connected: true,
              ready: false,
              score: 0,
              xpNet: 0,
              villainTransferred: 0,
              correctCount: 0,
              wrongCount: 0,
              streak: 0,
              progressPct: 0,
              contributions: 0,
              lastAnswerIndex: null,
              lastAnswerCorrect: null,
              totalXpSnapshot: prof.totalXp,
            },
          ],
          questions: [],
          currentRound: 0,
          roundPhase: 'answering',
          roundStartedAtMs: 0,
          roundEndsAtMs: 0,
          submissionsByRound: {},
          coopState: {
            teamHp: 100,
            bossHp: 100,
            checkpointIndex: 0,
            checkpointCleared: [],
            bothContributedInPair: true,
          },
          defenseState: {
            campusIntegrity: 100,
            teamEnergy: 20,
            turretLevel: 1,
            wavesCleared: 0,
            bossWaveActive: false,
          },
          chatMessages: [],
          disconnectTimers: new Map(),
          roundTimer: null,
          phaseTimer: null,
          winnerUid: null,
          outcomeSummary: '',
          createdAt: new Date().toISOString(),
        };

        rooms.set(roomCode, room);
        conn.roomCode = roomCode;
        broadcastRoomState(room, 'room_created');
        broadcastPublicRoomsList();
        return;
      }

      if (type === 'join_room' || type === 'rejoin_room') {
        const roomCode = String(msg.roomCode || '').trim().toUpperCase();
        const room = rooms.get(roomCode);
        if (!room) {
          sendJson(conn, { type: 'error', error: `Room "${roomCode}" not found or has ended.` });
          return;
        }

        const existingPlayer = room.players.find((p) => p.uid === uid);
        if (existingPlayer) {
          existingPlayer.connected = true;
          existingPlayer.displayName = conn.displayName;
          const timer = room.disconnectTimers.get(uid);
          if (timer) {
            clearTimeout(timer);
            room.disconnectTimers.delete(uid);
          }
          conn.roomCode = roomCode;
          broadcastRoomState(room, 'player_rejoined');
          return;
        }

        if (room.status !== 'waiting') {
          sendJson(conn, { type: 'error', error: 'Match has already started and is locked to its 2 players.' });
          return;
        }

        if (room.players.length >= 2) {
          sendJson(conn, { type: 'error', error: 'This room already has 2 players.' });
          return;
        }

        if (conn.roomCode && conn.roomCode !== roomCode) {
          handlePlayerLeaveOrDisconnect(conn, true);
        }

        const prof = await ensurePlayerProfile({
          uid,
          displayName: conn.displayName,
          photoURL: conn.photoURL,
          instituteId: conn.instituteId,
        });

        room.players.push({
          uid,
          displayName: conn.displayName,
          photoURL: conn.photoURL,
          instituteId: conn.instituteId,
          connected: true,
          ready: false,
          score: 0,
          xpNet: 0,
          villainTransferred: 0,
          correctCount: 0,
          wrongCount: 0,
          streak: 0,
          progressPct: 0,
          contributions: 0,
          lastAnswerIndex: null,
          lastAnswerCorrect: null,
          totalXpSnapshot: prof.totalXp,
        });
        conn.roomCode = roomCode;
        broadcastRoomState(room, 'player_joined');
        broadcastPublicRoomsList();
        return;
      }

      if (type === 'invite_partner') {
        const roomCode = String(msg.roomCode || conn.roomCode || '').trim().toUpperCase();
        const targetUid = typeof msg.targetUid === 'string' ? msg.targetUid.trim() : '';
        const room = rooms.get(roomCode);
        if (!room || !targetUid || targetUid === uid) {
          sendJson(conn, { type: 'error', error: 'Invalid invite target or room.' });
          return;
        }
        broadcastToUser(targetUid, {
          type: 'invite_received',
          roomCode: room.roomCode,
          gameId: room.gameId,
          gameTitle: GAME_TITLES[room.gameId],
          fromUid: uid,
          fromName: conn.displayName,
          subject: room.subject,
          difficulty: room.difficulty,
        });
        sendJson(conn, { type: 'invite_sent', roomCode: room.roomCode, targetUid });
        return;
      }

      if (type === 'set_ready') {
        const roomCode = String(msg.roomCode || conn.roomCode || '').trim().toUpperCase();
        const room = rooms.get(roomCode);
        if (!room) {
          sendJson(conn, { type: 'error', error: 'Room not found.' });
          return;
        }
        const player = room.players.find((p) => p.uid === uid);
        if (!player) {
          sendJson(conn, { type: 'error', error: 'You are not inside this room.' });
          return;
        }
        if (room.status !== 'waiting') {
          sendJson(conn, { type: 'error', error: 'Cannot toggle readiness after match start.' });
          return;
        }

        const wantReady = Boolean(msg.ready);
        if (wantReady && room.players.length < 2) {
          // Allow player to signal ready, OR explain waiting for 2nd player — NEVER start with 1 player!
          player.ready = true;
          broadcastRoomState(room, 'room_state');
          sendJson(conn, {
            type: 'waiting_for_player',
            message: 'Waiting for Player 2 to join and confirm Ready. Matches strictly require 2 players.',
          });
          return;
        }

        player.ready = wantReady;
        broadcastRoomState(room, 'room_state');
        tryStartMatch(room);
        return;
      }

      if (type === 'start_match') {
        const roomCode = String(msg.roomCode || conn.roomCode || '').trim().toUpperCase();
        const room = rooms.get(roomCode);
        if (!room) {
          sendJson(conn, { type: 'error', error: 'Room not found.' });
          return;
        }
        if (room.players.length !== 2) {
          sendJson(conn, {
            type: 'error',
            error: 'Cannot start with 1 player. Exactly 2 distinct players must join and be Ready.',
          });
          return;
        }
        if (!room.players.every((p) => p.connected && p.ready)) {
          sendJson(conn, { type: 'error', error: 'Both players must click Ready before starting.' });
          return;
        }
        tryStartMatch(room);
        return;
      }

      if (type === 'coop_chat') {
        const roomCode = String(msg.roomCode || conn.roomCode || '').trim().toUpperCase();
        const room = rooms.get(roomCode);
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 260) : '';
        if (!room || !text || !room.players.some((p) => p.uid === uid)) return;
        room.chatMessages.push({
          id: `ch_${crypto.randomBytes(5).toString('hex')}`,
          uid,
          displayName: conn.displayName,
          text,
          timestamp: new Date().toISOString(),
        });
        room.chatMessages = room.chatMessages.slice(-40);
        broadcastRoomState(room, 'coop_chat_update');
        return;
      }

      if (type === 'submit_answer') {
        const roomCode = String(msg.roomCode || conn.roomCode || '').trim().toUpperCase();
        const room = rooms.get(roomCode);
        if (!room || room.status !== 'live' || room.roundPhase !== 'answering') {
          sendJson(conn, { type: 'error', error: 'No active answering round in this room.' });
          return;
        }

        const roundIndex = Number(msg.roundIndex);
        const selectedIndex = Number(msg.selectedIndex);
        if (
          !Number.isInteger(roundIndex) ||
          roundIndex !== room.currentRound ||
          !Number.isInteger(selectedIndex) ||
          selectedIndex < 0 ||
          selectedIndex > 3
        ) {
          sendJson(conn, { type: 'error', error: 'Invalid round or option selection.' });
          return;
        }

        if (Date.now() > room.roundEndsAtMs + 600) {
          sendJson(conn, { type: 'error', error: 'Round timer already expired.' });
          return;
        }

        const player = room.players.find((p) => p.uid === uid);
        if (!player) {
          sendJson(conn, { type: 'error', error: 'Player does not belong to this match.' });
          return;
        }

        const roundSubs = room.submissionsByRound[roundIndex] || (room.submissionsByRound[roundIndex] = {});
        if (roundSubs[uid]) {
          // Strict duplicate submission guard
          sendJson(conn, { type: 'error', error: 'Duplicate answer rejected for this round.' });
          return;
        }

        const question = room.questions[roundIndex];
        const isCorrect = selectedIndex === question.correctIndex;
        roundSubs[uid] = { selectedIndex, submittedAtMs: Date.now(), isCorrect };

        player.lastAnswerIndex = selectedIndex;
        player.lastAnswerCorrect = isCorrect;
        player.contributions += 1;

        const xpEvent = await recordRoundXpEvent({
          eventKey: `${room.matchId}:r${roundIndex}:${uid}`,
          matchId: room.matchId,
          gameId: room.gameId,
          uid,
          displayName: player.displayName,
          photoURL: player.photoURL,
          instituteId: player.instituteId,
          isCorrect,
          xpReward: CORRECT_XP_REWARD,
          wrongPenalty: WRONG_XP_PENALTY,
        });

        player.totalXpSnapshot = xpEvent.playerTotalXp;

        if (isCorrect) {
          player.correctCount += 1;
          player.streak += 1;
          player.xpNet += xpEvent.xpDelta;
          const streakBonus = Math.min(30, (player.streak - 1) * 10);
          player.score += 100 + streakBonus;

          if (room.gameId === 'speed_racer') {
            const stepPct = Math.max(18, Math.ceil(100 / Math.max(4, room.questions.length - 1)));
            player.progressPct = Math.min(100, player.progressPct + stepPct);
          } else if (room.gameId === 'coop_missions') {
            const bossDamage = Math.ceil(100 / Math.max(4, room.questions.length * 1.5));
            room.coopState.bossHp = Math.max(0, room.coopState.bossHp - bossDamage);
          } else if (room.gameId === 'defend_iit') {
            room.defenseState.teamEnergy = Math.min(100, room.defenseState.teamEnergy + 20);
            room.defenseState.turretLevel = Math.min(4, 1 + Math.floor(room.defenseState.teamEnergy / 30));
          } else {
            player.progressPct = Math.min(100, Math.round(((roundIndex + 1) / room.questions.length) * 100));
          }
        } else {
          player.wrongCount += 1;
          player.streak = 0;
          player.score = Math.max(0, player.score - 25);
          player.xpNet += xpEvent.xpDelta;
          player.villainTransferred += xpEvent.villainAdded;

          if (room.gameId === 'coop_missions') {
            room.coopState.teamHp = Math.max(0, room.coopState.teamHp - 20);
          } else if (room.gameId === 'defend_iit') {
            room.defenseState.campusIntegrity = Math.max(0, room.defenseState.campusIntegrity - 18);
          }

          // Send private Mistake Notebook payload ONLY to the student who answered wrongly!
          sendJson(conn, {
            type: 'wrong_answer_feedback',
            matchId: room.matchId,
            gameId: room.gameId,
            gameTitle: GAME_TITLES[room.gameId],
            villainAdded: xpEvent.villainAdded,
            centralVillainXp: xpEvent.centralVillainXp,
            mistakePayload: {
              questionId: question.id,
              subject: question.subject,
              chapter: question.chapter,
              questionText: question.prompt,
              options: question.options,
              yourAnswer: question.options[selectedIndex] || `Option ${String.fromCharCode(65 + selectedIndex)}`,
              correctAnswer:
                question.options[question.correctIndex] ||
                `Option ${String.fromCharCode(65 + question.correctIndex)}`,
              explanation: question.explanation,
              sourceName: `${GAME_TITLES[room.gameId]} (${question.sourceName})`,
              sourceType: 'game',
            },
          });
        }

        // Send round acknowledgement to submitting player
        sendJson(conn, {
          type: 'answer_ack',
          roundIndex,
          selectedIndex,
          isCorrect,
          xpDelta: xpEvent.xpDelta,
          villainAdded: xpEvent.villainAdded,
          centralVillainXp: xpEvent.centralVillainXp,
        });

        broadcastRoomState(room, 'submission_update');

        // Reveal as soon as BOTH players have submitted for this round
        const allSubmitted = room.players.every((p) => Boolean(roundSubs[p.uid]));
        if (allSubmitted) {
          advanceOrRevealRound(room);
        }
        return;
      }

      if (type === 'leave_room') {
        handlePlayerLeaveOrDisconnect(conn, true);
        sendJson(conn, { type: 'left_room' });
        return;
      }
    });

    ws.on('close', () => {
      connections.delete(conn);
      if (conn.user) {
        const set = userSockets.get(conn.user.uid);
        if (set) {
          set.delete(conn);
          if (set.size === 0) userSockets.delete(conn.user.uid);
        }
      }
      handlePlayerLeaveOrDisconnect(conn, false);
    });
  });

  return {
    wss,
    getActiveRoomCount: () => rooms.size,
  };
}
