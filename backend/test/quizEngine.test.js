const test = require('node:test');
const assert = require('node:assert/strict');
const { QuizEngine, calculateScore } = require('../src/services/quizEngine');

const SAMPLE_QUESTIONS = [
  {
    prompt: 'What is 2 + 2?',
    options: ['3', '4', '5', '6'],
    correctOptionIndex: 1,
    durationMs: 10000,
  },
  {
    prompt: 'Capital of Japan?',
    options: ['Osaka', 'Kyoto', 'Tokyo', 'Nagoya'],
    correctOptionIndex: 2,
    durationMs: 10000,
  },
];

test('calculateScore rewards faster correct answers and gives 0 for wrong answers', () => {
  const instant = calculateScore({ isCorrect: true, responseTimeMs: 0, durationMs: 10000 });
  const mid = calculateScore({ isCorrect: true, responseTimeMs: 5000, durationMs: 10000 });
  const slow = calculateScore({ isCorrect: true, responseTimeMs: 10000, durationMs: 10000 });
  const wrong = calculateScore({ isCorrect: false, responseTimeMs: 100, durationMs: 10000 });

  assert.equal(instant, 1000);
  assert.equal(mid, 750);
  assert.equal(slow, 500);
  assert.equal(wrong, 0);
  assert.ok(instant > mid && mid > slow && slow > wrong);
});

test('public question payload never leaks correctOptionIndex while active', async () => {
  const engine = new QuizEngine();
  const { roomCode, hostToken } = await engine.createRoom({ questions: SAMPLE_QUESTIONS });
  const started = await engine.startNextQuestion({ roomCode, hostToken });

  assert.equal(started.finished, false);
  assert.equal('correctOptionIndex' in started.payload, false);

  engine.disposeAllTimers();
});

test('rejects late answers strictly after 10-second server deadline and accepts before deadline', async () => {
  let fakeNow = 1_000_000;
  const engine = new QuizEngine({ nowFn: () => fakeNow });

  const { roomCode, hostToken } = await engine.createRoom({
    title: 'Deadline Test',
    questions: SAMPLE_QUESTIONS,
  });

  const { player: alice } = await engine.joinPlayer({ roomCode, name: 'Alice' });
  const { player: bob } = await engine.joinPlayer({ roomCode, name: 'Bob' });
  await engine.startNextQuestion({ roomCode, hostToken });

  // Within deadline (9,999ms)
  fakeNow += 9_999;
  const accepted = await engine.submitAnswer({
    roomCode,
    playerId: alice.playerId,
    sessionToken: alice.sessionToken,
    questionIndex: 0,
    selectedOptionIndex: 1,
  });
  assert.equal(accepted.accepted, true);

  // Past deadline (10,001ms) even if timer callback hasn't fired yet
  fakeNow += 2;
  await assert.rejects(
    () =>
      engine.submitAnswer({
        roomCode,
        playerId: bob.playerId,
        sessionToken: bob.sessionToken,
        questionIndex: 0,
        selectedOptionIndex: 1,
      }),
    (err) => err.code === 'TIME_EXPIRED'
  );

  engine.disposeAllTimers();
});

test('prevents duplicate answers for the same question (idempotency)', async () => {
  let fakeNow = 2_000_000;
  const engine = new QuizEngine({ nowFn: () => fakeNow });

  const { roomCode, hostToken } = await engine.createRoom({ questions: SAMPLE_QUESTIONS });
  const { player } = await engine.joinPlayer({ roomCode, name: 'Alice' });
  await engine.startNextQuestion({ roomCode, hostToken });

  fakeNow += 1200;
  const first = await engine.submitAnswer({
    roomCode,
    playerId: player.playerId,
    sessionToken: player.sessionToken,
    questionIndex: 0,
    selectedOptionIndex: 1,
  });
  assert.equal(first.accepted, true);

  fakeNow += 500;
  await assert.rejects(
    () =>
      engine.submitAnswer({
        roomCode,
        playerId: player.playerId,
        sessionToken: player.sessionToken,
        questionIndex: 0,
        selectedOptionIndex: 2,
      }),
    (err) => err.code === 'DUPLICATE_ANSWER'
  );

  engine.disposeAllTimers();
});

test('reconnect preserves score, streak, rank, and active question submission state', async () => {
  let fakeNow = 3_000_000;
  const engine = new QuizEngine({ nowFn: () => fakeNow });

  const { roomCode, hostToken } = await engine.createRoom({ questions: SAMPLE_QUESTIONS });
  const { player } = await engine.joinPlayer({ roomCode, name: 'Rejoiner', socketId: 'sock-1' });

  // Question 1: answer correctly after 2s -> 900 pts
  await engine.startNextQuestion({ roomCode, hostToken });
  fakeNow += 2000;
  await engine.submitAnswer({
    roomCode,
    playerId: player.playerId,
    sessionToken: player.sessionToken,
    questionIndex: 0,
    selectedOptionIndex: 1,
  });
  await engine.closeQuestion(roomCode, 0);

  // Disconnect and start Question 2
  engine.disconnectSocket('sock-1');
  await engine.startNextQuestion({ roomCode, hostToken });
  fakeNow += 1500;

  // Player reconnects mid-question 2
  const rejoin = await engine.joinPlayer({
    roomCode,
    sessionToken: player.sessionToken,
    socketId: 'sock-2',
  });
  assert.equal(rejoin.reconnected, true);
  assert.equal(rejoin.player.score, 900);
  assert.equal(rejoin.player.streak, 1);

  const sync = engine.getPlayerSyncState(rejoin.room, rejoin.player);
  assert.equal(sync.status, 'QUESTION_ACTIVE');
  assert.equal(sync.currentQuestionIndex, 1);
  assert.equal(sync.mySubmission, null);
  assert.equal('correctOptionIndex' in sync.question, false);

  // Submit Q2, drop again, reconnect during QUESTION_ACTIVE after already answering
  await engine.submitAnswer({
    roomCode,
    playerId: player.playerId,
    sessionToken: player.sessionToken,
    questionIndex: 1,
    selectedOptionIndex: 2,
  });

  engine.disconnectSocket('sock-2');
  const rejoinAfterAnswer = await engine.joinPlayer({
    roomCode,
    sessionToken: player.sessionToken,
    socketId: 'sock-3',
  });
  const syncAfter = engine.getPlayerSyncState(rejoinAfterAnswer.room, rejoinAfterAnswer.player);
  assert.equal(syncAfter.mySubmission.selectedOptionIndex, 2);
  assert.equal('isCorrect' in syncAfter.mySubmission, false);

  engine.disposeAllTimers();
});

test('leaderboard ranks higher score first and breaks ties by cumulative response time', async () => {
  let fakeNow = 4_000_000;
  const engine = new QuizEngine({ nowFn: () => fakeNow });

  const { roomCode, hostToken } = await engine.createRoom({ questions: SAMPLE_QUESTIONS });
  const { player: fast } = await engine.joinPlayer({ roomCode, name: 'FastPlayer' });
  const { player: slow } = await engine.joinPlayer({ roomCode, name: 'SlowPlayer' });
  const { player: wrong } = await engine.joinPlayer({ roomCode, name: 'WrongPlayer' });

  await engine.startNextQuestion({ roomCode, hostToken });

  fakeNow += 1000;
  await engine.submitAnswer({
    roomCode,
    playerId: fast.playerId,
    sessionToken: fast.sessionToken,
    questionIndex: 0,
    selectedOptionIndex: 1,
  });

  fakeNow += 3000; // 4000ms total
  await engine.submitAnswer({
    roomCode,
    playerId: slow.playerId,
    sessionToken: slow.sessionToken,
    questionIndex: 0,
    selectedOptionIndex: 1,
  });

  await engine.submitAnswer({
    roomCode,
    playerId: wrong.playerId,
    sessionToken: wrong.sessionToken,
    questionIndex: 0,
    selectedOptionIndex: 0,
  });

  const results = await engine.closeQuestion(roomCode, 0);
  assert.equal(results.leaderboard[0].name, 'FastPlayer');
  assert.equal(results.leaderboard[1].name, 'SlowPlayer');
  assert.equal(results.leaderboard[2].name, 'WrongPlayer');
  assert.ok(results.leaderboard[0].score > results.leaderboard[1].score);
  assert.equal(results.leaderboard[2].score, 0);

  engine.disposeAllTimers();
});
