const crypto = require('crypto');
const QuizRoomModel = require('../models/QuizRoom');
const SubmissionModel = require('../models/Submission');
const { isMongoConnected } = require('../config/db');
const { DEFAULT_QUESTIONS } = require('../data/defaultQuestions');

const BASE_POINTS = 500;
const MAX_SPEED_BONUS = 500;
const DEFAULT_DURATION_MS = Number(process.env.QUESTION_DURATION_MS) || 10000;

function createError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Pure scoring function:
 * - Incorrect or missing answers earn 0 points.
 * - Correct answers earn BASE_POINTS (500) + up to MAX_SPEED_BONUS (500),
 *   scaled linearly by how quickly the player answered within durationMs.
 */
function calculateScore({ isCorrect, responseTimeMs, durationMs = DEFAULT_DURATION_MS }) {
  if (!isCorrect) return 0;
  const safeDuration = Math.max(1, durationMs);
  const clampedTime = Math.min(Math.max(0, responseTimeMs), safeDuration);
  const speedRatio = 1 - clampedTime / safeDuration;
  return BASE_POINTS + Math.round(MAX_SPEED_BONUS * speedRatio);
}

function generateRoomCode(existsFn) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 25; attempt += 1) {
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      code += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    if (!existsFn(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

function sanitizeQuestions(rawQuestions) {
  const source =
    Array.isArray(rawQuestions) && rawQuestions.length > 0 ? rawQuestions : DEFAULT_QUESTIONS;

  return source.map((q, idx) => {
    const prompt = typeof q?.prompt === 'string' ? q.prompt.trim() : '';
    const options = Array.isArray(q?.options)
      ? q.options.map((opt) => String(opt).trim()).filter(Boolean)
      : [];
    const correctOptionIndex = Number(q?.correctOptionIndex);
    const rawDuration = Number(q?.durationMs);
    const durationMs = Number.isFinite(rawDuration)
      ? Math.min(60000, Math.max(3000, Math.round(rawDuration)))
      : DEFAULT_DURATION_MS;

    if (!prompt) {
      throw createError('INVALID_QUESTIONS', `Question ${idx + 1} must have non-empty prompt text.`);
    }
    if (options.length < 2 || options.length > 6) {
      throw createError(
        'INVALID_QUESTIONS',
        `Question ${idx + 1} must have between 2 and 6 non-empty options.`
      );
    }
    if (
      !Number.isInteger(correctOptionIndex) ||
      correctOptionIndex < 0 ||
      correctOptionIndex >= options.length
    ) {
      throw createError(
        'INVALID_QUESTIONS',
        `Question ${idx + 1} has an invalid correct option index.`
      );
    }

    return {
      prompt,
      options,
      correctOptionIndex,
      durationMs,
    };
  });
}

class QuizEngine {
  constructor({ nowFn = () => Date.now(), onQuestionEnd = null } = {}) {
    this.nowFn = nowFn;
    this.onQuestionEnd = onQuestionEnd;
    this.rooms = new Map();
    this.timers = new Map();
  }

  setOnQuestionEnd(handler) {
    this.onQuestionEnd = handler;
  }

  normalizeRoomCode(roomCode) {
    return String(roomCode || '')
      .trim()
      .toUpperCase();
  }

  async createRoom({ title, questions } = {}) {
    const roomCode = generateRoomCode((code) => this.rooms.has(code));
    const hostToken = generateToken();
    const cleanTitle =
      typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : '9 PM Live Quiz Show';
    const cleanQuestions = sanitizeQuestions(questions);

    const room = {
      roomCode,
      title: cleanTitle,
      hostToken,
      hostSocketId: null,
      status: 'LOBBY',
      currentQuestionIndex: -1,
      questionStartedAt: null,
      questionEndsAt: null,
      questions: cleanQuestions,
      players: new Map(),
      submissions: new Map(), // questionIndex -> Map<playerId, submission>
      closedQuestions: new Set(),
      lastOptionCounts: [],
      createdAt: this.nowFn(),
    };

    this.rooms.set(roomCode, room);
    await this._persistRoom(room);

    return {
      roomCode: room.roomCode,
      title: room.title,
      hostToken: room.hostToken,
      status: room.status,
      totalQuestions: room.questions.length,
      questions: room.questions,
    };
  }

  async getRoom(roomCode) {
    const code = this.normalizeRoomCode(roomCode);
    if (!code) return null;

    if (this.rooms.has(code)) {
      return this.rooms.get(code);
    }

    if (isMongoConnected()) {
      const doc = await QuizRoomModel.findOne({ roomCode: code }).lean();
      if (!doc) return null;

      const submissionsDocs = await SubmissionModel.find({ roomCode: code }).lean();
      const submissions = new Map();
      for (const sub of submissionsDocs) {
        if (!submissions.has(sub.questionIndex)) {
          submissions.set(sub.questionIndex, new Map());
        }
        submissions.get(sub.questionIndex).set(sub.playerId, {
          playerId: sub.playerId,
          questionIndex: sub.questionIndex,
          selectedOptionIndex: sub.selectedOptionIndex,
          isCorrect: sub.isCorrect,
          responseTimeMs: sub.responseTimeMs,
          pointsEarned: sub.pointsEarned,
          submittedAt: sub.submittedAt,
        });
      }

      const players = new Map();
      for (const p of doc.players || []) {
        players.set(p.playerId, {
          ...p,
          connected: false,
          socketId: null,
        });
      }

      const closedQuestions = new Set();
      if (doc.currentQuestionIndex >= 0) {
        const limit =
          doc.status === 'QUESTION_ACTIVE'
            ? doc.currentQuestionIndex
            : doc.currentQuestionIndex + 1;
        for (let i = 0; i < limit; i += 1) {
          closedQuestions.add(i);
        }
      }

      const hydrated = {
        roomCode: doc.roomCode,
        title: doc.title,
        hostToken: doc.hostToken,
        hostSocketId: null,
        status: doc.status,
        currentQuestionIndex: doc.currentQuestionIndex,
        questionStartedAt: doc.questionStartedAt,
        questionEndsAt: doc.questionEndsAt,
        questions: doc.questions,
        players,
        submissions,
        closedQuestions,
        lastOptionCounts: [],
        createdAt: doc.createdAt ? new Date(doc.createdAt).getTime() : this.nowFn(),
      };

      // If server restarted while a question was still open, re-arm or close immediately.
      if (hydrated.status === 'QUESTION_ACTIVE' && hydrated.questionEndsAt !== null) {
        const remaining = hydrated.questionEndsAt - this.nowFn();
        if (remaining <= 0) {
          this.rooms.set(code, hydrated);
          await this.closeQuestion(code, hydrated.currentQuestionIndex);
        } else {
          this.rooms.set(code, hydrated);
          this._scheduleQuestionClose(code, hydrated.currentQuestionIndex, remaining);
        }
      } else {
        this.rooms.set(code, hydrated);
      }

      return hydrated;
    }

    return null;
  }

  async updateQuestions({ roomCode, hostToken, questions }) {
    const room = await this.getRoom(roomCode);
    if (!room) throw createError('ROOM_NOT_FOUND', 'Quiz room not found.');
    if (!hostToken || room.hostToken !== hostToken) {
      throw createError('UNAUTHORIZED', 'Invalid host credentials.');
    }
    if (room.status !== 'LOBBY') {
      throw createError('INVALID_STATE', 'Questions can only be edited while in the lobby.');
    }

    room.questions = sanitizeQuestions(questions);
    await this._persistRoom(room);
    return room;
  }

  async connectHost({ roomCode, hostToken, socketId = null }) {
    const room = await this.getRoom(roomCode);
    if (!room) throw createError('ROOM_NOT_FOUND', 'Quiz room not found.');
    if (!hostToken || room.hostToken !== hostToken) {
      throw createError('UNAUTHORIZED', 'Invalid host credentials.');
    }

    room.hostSocketId = socketId;
    return room;
  }

  disconnectSocket(socketId) {
    if (!socketId) return [];
    const affectedRooms = [];

    for (const room of this.rooms.values()) {
      let changed = false;
      if (room.hostSocketId === socketId) {
        room.hostSocketId = null;
      }
      for (const player of room.players.values()) {
        if (player.socketId === socketId) {
          player.socketId = null;
          player.connected = false;
          player.lastSeenAt = this.nowFn();
          changed = true;
        }
      }
      if (changed) {
        affectedRooms.push(room);
      }
    }

    return affectedRooms;
  }

  async joinPlayer({ roomCode, name, sessionToken = null, socketId = null }) {
    const room = await this.getRoom(roomCode);
    if (!room) throw createError('ROOM_NOT_FOUND', 'Quiz room not found.');

    const now = this.nowFn();

    // 1. Reconnect path via persistent sessionToken
    if (sessionToken) {
      for (const existing of room.players.values()) {
        if (existing.sessionToken === sessionToken) {
          existing.connected = true;
          existing.socketId = socketId;
          existing.lastSeenAt = now;
          if (typeof name === 'string' && name.trim()) {
            existing.name = name.trim().slice(0, 24);
          }
          await this._persistRoom(room);
          return { room, player: existing, reconnected: true };
        }
      }
    }

    // 2. New player registration
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 24) : '';
    if (cleanName.length < 1) {
      throw createError('INVALID_NAME', 'Please enter a display name to join.');
    }

    // Prevent duplicate active names only if not reconnecting with a token;
    // if a disconnected player has the exact same name (case-insensitive) and no token was stored,
    // allow creating a distinct player entry rather than hijacking someone else's score.
    const playerId = generateToken().slice(0, 16);
    const newSessionToken = generateToken();
    const player = {
      playerId,
      sessionToken: newSessionToken,
      name: cleanName,
      score: 0,
      correctCount: 0,
      streak: 0,
      totalResponseTimeMs: 0,
      lastPointsEarned: 0,
      connected: true,
      socketId,
      joinedAt: now,
      lastSeenAt: now,
    };

    room.players.set(playerId, player);
    await this._persistRoom(room);

    return { room, player, reconnected: false };
  }

  async startNextQuestion({ roomCode, hostToken }) {
    const room = await this.getRoom(roomCode);
    if (!room) throw createError('ROOM_NOT_FOUND', 'Quiz room not found.');
    if (!hostToken || room.hostToken !== hostToken) {
      throw createError('UNAUTHORIZED', 'Invalid host credentials.');
    }
    if (room.status === 'QUESTION_ACTIVE') {
      throw createError('QUESTION_ALREADY_ACTIVE', 'A question is already active.');
    }
    if (room.status === 'FINISHED') {
      throw createError('QUIZ_FINISHED', 'This quiz has already finished.');
    }

    const nextIndex = room.currentQuestionIndex + 1;
    if (nextIndex >= room.questions.length) {
      return this.finishQuiz({ roomCode, hostToken });
    }

    const question = room.questions[nextIndex];
    const now = this.nowFn();
    const durationMs = question.durationMs || DEFAULT_DURATION_MS;

    room.currentQuestionIndex = nextIndex;
    room.status = 'QUESTION_ACTIVE';
    room.questionStartedAt = now;
    room.questionEndsAt = now + durationMs;
    room.lastOptionCounts = new Array(question.options.length).fill(0);

    if (!room.submissions.has(nextIndex)) {
      room.submissions.set(nextIndex, new Map());
    }

    this._scheduleQuestionClose(room.roomCode, nextIndex, durationMs);
    await this._persistRoom(room);

    return {
      finished: false,
      payload: this.getPublicQuestionPayload(room),
    };
  }

  async finishQuiz({ roomCode, hostToken }) {
    const room = await this.getRoom(roomCode);
    if (!room) throw createError('ROOM_NOT_FOUND', 'Quiz room not found.');
    if (!hostToken || room.hostToken !== hostToken) {
      throw createError('UNAUTHORIZED', 'Invalid host credentials.');
    }

    this._clearTimer(room.roomCode);
    room.status = 'FINISHED';
    room.questionStartedAt = null;
    room.questionEndsAt = null;
    await this._persistRoom(room);

    return {
      finished: true,
      payload: {
        roomCode: room.roomCode,
        title: room.title,
        status: room.status,
        totalQuestions: room.questions.length,
        leaderboard: this.getLeaderboard(room, 100),
        serverTime: this.nowFn(),
      },
    };
  }

  async endQuestionEarly({ roomCode, hostToken }) {
    const room = await this.getRoom(roomCode);
    if (!room) throw createError('ROOM_NOT_FOUND', 'Quiz room not found.');
    if (!hostToken || room.hostToken !== hostToken) {
      throw createError('UNAUTHORIZED', 'Invalid host credentials.');
    }
    if (room.status !== 'QUESTION_ACTIVE') {
      throw createError('QUESTION_NOT_ACTIVE', 'No active question to close.');
    }

    return this.closeQuestion(room.roomCode, room.currentQuestionIndex);
  }

  async submitAnswer({ roomCode, playerId, sessionToken, questionIndex, selectedOptionIndex }) {
    const room = await this.getRoom(roomCode);
    if (!room) throw createError('ROOM_NOT_FOUND', 'Quiz room not found.');

    const player = room.players.get(playerId);
    if (!player || player.sessionToken !== sessionToken) {
      throw createError('UNAUTHORIZED', 'Invalid player session.');
    }

    if (room.status !== 'QUESTION_ACTIVE') {
      throw createError('QUESTION_NOT_ACTIVE', 'Question is no longer accepting answers.');
    }

    const qIdx = Number(questionIndex);
    if (!Number.isInteger(qIdx) || qIdx !== room.currentQuestionIndex) {
      throw createError('STALE_QUESTION', 'Submitted answer does not match the active question.');
    }

    const now = this.nowFn();
    if (room.questionEndsAt === null || now > room.questionEndsAt) {
      throw createError('TIME_EXPIRED', 'Time has expired for this question.');
    }

    if (!room.submissions.has(qIdx)) {
      room.submissions.set(qIdx, new Map());
    }
    const qSubmissions = room.submissions.get(qIdx);

    // Single-answer idempotency check
    if (qSubmissions.has(playerId)) {
      throw createError(
        'DUPLICATE_ANSWER',
        'You have already submitted an answer for this question.'
      );
    }

    const question = room.questions[qIdx];
    const optionIdx = Number(selectedOptionIndex);
    if (
      !Number.isInteger(optionIdx) ||
      optionIdx < 0 ||
      optionIdx >= question.options.length
    ) {
      throw createError('INVALID_OPTION', 'Selected option is out of range.');
    }

    const durationMs = question.durationMs || DEFAULT_DURATION_MS;
    const responseTimeMs = Math.max(0, Math.min(now - room.questionStartedAt, durationMs));
    const isCorrect = optionIdx === question.correctOptionIndex;
    const pointsEarned = calculateScore({ isCorrect, responseTimeMs, durationMs });

    const submission = {
      playerId,
      questionIndex: qIdx,
      selectedOptionIndex: optionIdx,
      isCorrect,
      responseTimeMs,
      pointsEarned,
      submittedAt: now,
    };

    qSubmissions.set(playerId, submission);
    player.lastSeenAt = now;

    if (isMongoConnected()) {
      try {
        await SubmissionModel.create({
          roomCode: room.roomCode,
          ...submission,
        });
      } catch (err) {
        if (err && err.code === 11000) {
          throw createError(
            'DUPLICATE_ANSWER',
            'You have already submitted an answer for this question.'
          );
        }
        console.warn('[DB] Failed to persist submission:', err.message);
      }
    }

    return {
      accepted: true,
      questionIndex: qIdx,
      selectedOptionIndex: optionIdx,
      submittedAt: now,
      answeredCount: qSubmissions.size,
      totalPlayers: room.players.size,
    };
  }

  async closeQuestion(roomCode, expectedQuestionIndex) {
    const code = this.normalizeRoomCode(roomCode);
    const room = this.rooms.get(code);
    if (!room) return null;

    if (room.status !== 'QUESTION_ACTIVE') return null;
    if (
      expectedQuestionIndex !== undefined &&
      expectedQuestionIndex !== room.currentQuestionIndex
    ) {
      return null;
    }

    const qIdx = room.currentQuestionIndex;
    if (room.closedQuestions.has(qIdx)) return null;

    this._clearTimer(code);
    room.closedQuestions.add(qIdx);

    const question = room.questions[qIdx];
    const qSubmissions = room.submissions.get(qIdx) || new Map();
    const optionCounts = new Array(question.options.length).fill(0);

    for (const player of room.players.values()) {
      const sub = qSubmissions.get(player.playerId);
      if (sub) {
        if (sub.selectedOptionIndex >= 0 && sub.selectedOptionIndex < optionCounts.length) {
          optionCounts[sub.selectedOptionIndex] += 1;
        }
        if (sub.isCorrect) {
          player.score += sub.pointsEarned;
          player.correctCount += 1;
          player.streak += 1;
          player.totalResponseTimeMs += sub.responseTimeMs;
          player.lastPointsEarned = sub.pointsEarned;
        } else {
          player.streak = 0;
          player.lastPointsEarned = 0;
        }
      } else {
        player.streak = 0;
        player.lastPointsEarned = 0;
      }
    }

    room.status = 'QUESTION_RESULTS';
    room.lastOptionCounts = optionCounts;
    await this._persistRoom(room);

    const resultsPayload = {
      roomCode: room.roomCode,
      questionIndex: qIdx,
      totalQuestions: room.questions.length,
      isLastQuestion: qIdx >= room.questions.length - 1,
      prompt: question.prompt,
      options: question.options,
      correctOptionIndex: question.correctOptionIndex,
      optionCounts,
      answeredCount: qSubmissions.size,
      totalPlayers: room.players.size,
      leaderboard: this.getLeaderboard(room, 50),
      serverTime: this.nowFn(),
    };

    if (typeof this.onQuestionEnd === 'function') {
      this.onQuestionEnd(room.roomCode, resultsPayload);
    }

    return resultsPayload;
  }

  getLeaderboard(room, limit = 50) {
    const sorted = Array.from(room.players.values()).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
      if (a.totalResponseTimeMs !== b.totalResponseTimeMs) {
        return a.totalResponseTimeMs - b.totalResponseTimeMs;
      }
      return a.joinedAt - b.joinedAt;
    });

    return sorted.slice(0, limit).map((p, index) => ({
      rank: index + 1,
      playerId: p.playerId,
      name: p.name,
      score: p.score,
      correctCount: p.correctCount,
      streak: p.streak,
      lastPointsEarned: p.lastPointsEarned,
      totalResponseTimeMs: p.totalResponseTimeMs,
      connected: p.connected,
    }));
  }

  getPlayerRank(room, playerId) {
    const all = this.getLeaderboard(room, room.players.size || 1);
    const found = all.find((entry) => entry.playerId === playerId);
    return found ? found.rank : null;
  }

  getPublicQuestionPayload(room) {
    const q = room.questions[room.currentQuestionIndex];
    if (!q) return null;

    // Never include correctOptionIndex while a question is active.
    return {
      roomCode: room.roomCode,
      questionIndex: room.currentQuestionIndex,
      totalQuestions: room.questions.length,
      prompt: q.prompt,
      options: q.options,
      durationMs: q.durationMs || DEFAULT_DURATION_MS,
      questionStartedAt: room.questionStartedAt,
      questionEndsAt: room.questionEndsAt,
      serverTime: this.nowFn(),
    };
  }

  getPlayerSyncState(room, player) {
    const now = this.nowFn();
    const connectedCount = Array.from(room.players.values()).filter((p) => p.connected).length;
    const qIdx = room.currentQuestionIndex;
    const qSubmissions = qIdx >= 0 ? room.submissions.get(qIdx) : null;
    const sub = qSubmissions ? qSubmissions.get(player.playerId) : null;

    let question = null;
    let mySubmission = null;

    if (room.status === 'QUESTION_ACTIVE' && qIdx >= 0) {
      question = this.getPublicQuestionPayload(room);
      if (sub) {
        mySubmission = {
          questionIndex: qIdx,
          selectedOptionIndex: sub.selectedOptionIndex,
          submittedAt: sub.submittedAt,
        };
      }
    } else if (room.status === 'QUESTION_RESULTS' && qIdx >= 0) {
      const q = room.questions[qIdx];
      question = {
        roomCode: room.roomCode,
        questionIndex: qIdx,
        totalQuestions: room.questions.length,
        isLastQuestion: qIdx >= room.questions.length - 1,
        prompt: q.prompt,
        options: q.options,
        correctOptionIndex: q.correctOptionIndex,
        optionCounts: room.lastOptionCounts,
        answeredCount: qSubmissions ? qSubmissions.size : 0,
        totalPlayers: room.players.size,
      };
      if (sub) {
        mySubmission = {
          questionIndex: qIdx,
          selectedOptionIndex: sub.selectedOptionIndex,
          isCorrect: sub.isCorrect,
          pointsEarned: sub.pointsEarned,
          responseTimeMs: sub.responseTimeMs,
          submittedAt: sub.submittedAt,
        };
      }
    }

    return {
      roomCode: room.roomCode,
      title: room.title,
      status: room.status,
      serverTime: now,
      totalQuestions: room.questions.length,
      currentQuestionIndex: room.currentQuestionIndex,
      playerCount: room.players.size,
      connectedCount,
      answeredCount: qSubmissions ? qSubmissions.size : 0,
      me: {
        playerId: player.playerId,
        sessionToken: player.sessionToken,
        name: player.name,
        score: player.score,
        correctCount: player.correctCount,
        streak: player.streak,
        lastPointsEarned: player.lastPointsEarned,
        rank: this.getPlayerRank(room, player.playerId),
      },
      question,
      mySubmission,
      leaderboard: this.getLeaderboard(room, 50),
    };
  }

  getHostSyncState(room) {
    const qIdx = room.currentQuestionIndex;
    const qSubmissions = qIdx >= 0 ? room.submissions.get(qIdx) : null;
    const connectedCount = Array.from(room.players.values()).filter((p) => p.connected).length;
    const currentQ = qIdx >= 0 ? room.questions[qIdx] : null;

    return {
      roomCode: room.roomCode,
      title: room.title,
      status: room.status,
      serverTime: this.nowFn(),
      questions: room.questions,
      totalQuestions: room.questions.length,
      currentQuestionIndex: qIdx,
      questionStartedAt: room.questionStartedAt,
      questionEndsAt: room.questionEndsAt,
      answeredCount: qSubmissions ? qSubmissions.size : 0,
      playerCount: room.players.size,
      connectedCount,
      players: this.getLeaderboard(room, 200),
      currentResults:
        room.status === 'QUESTION_RESULTS' && currentQ
          ? {
              questionIndex: qIdx,
              totalQuestions: room.questions.length,
              isLastQuestion: qIdx >= room.questions.length - 1,
              prompt: currentQ.prompt,
              options: currentQ.options,
              correctOptionIndex: currentQ.correctOptionIndex,
              optionCounts: room.lastOptionCounts,
              answeredCount: qSubmissions ? qSubmissions.size : 0,
              totalPlayers: room.players.size,
            }
          : null,
    };
  }

  _scheduleQuestionClose(roomCode, questionIndex, delayMs) {
    this._clearTimer(roomCode);
    const timer = setTimeout(() => {
      this.closeQuestion(roomCode, questionIndex).catch((err) => {
        console.error('[QuizEngine] Error closing question:', err);
      });
    }, Math.max(0, delayMs));
    this.timers.set(roomCode, timer);
  }

  _clearTimer(roomCode) {
    const existing = this.timers.get(roomCode);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(roomCode);
    }
  }

  disposeAllTimers() {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  async _persistRoom(room) {
    if (!isMongoConnected()) return;
    try {
      await QuizRoomModel.findOneAndUpdate(
        { roomCode: room.roomCode },
        {
          $set: {
            roomCode: room.roomCode,
            title: room.title,
            hostToken: room.hostToken,
            status: room.status,
            currentQuestionIndex: room.currentQuestionIndex,
            questionStartedAt: room.questionStartedAt,
            questionEndsAt: room.questionEndsAt,
            questions: room.questions,
            players: Array.from(room.players.values()).map((p) => ({
              playerId: p.playerId,
              sessionToken: p.sessionToken,
              name: p.name,
              score: p.score,
              correctCount: p.correctCount,
              streak: p.streak,
              totalResponseTimeMs: p.totalResponseTimeMs,
              lastPointsEarned: p.lastPointsEarned,
              connected: p.connected,
              joinedAt: p.joinedAt,
              lastSeenAt: p.lastSeenAt,
            })),
          },
        },
        { upsert: true, new: true }
      );
    } catch (err) {
      console.warn('[DB] Failed to persist room:', err.message);
    }
  }
}

module.exports = {
  QuizEngine,
  calculateScore,
  sanitizeQuestions,
  BASE_POINTS,
  MAX_SPEED_BONUS,
  DEFAULT_DURATION_MS,
};
