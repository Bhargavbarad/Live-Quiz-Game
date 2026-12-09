const test = require('node:test');
const assert = require('node:assert/strict');
const { io: createClient } = require('socket.io-client');
const { createQuizServer } = require('../src/app');

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    socket.emit(event, payload, (res) => {
      if (!res) return reject(new Error(`Empty ack for ${event}`));
      resolve(res);
    });
  });
}

function waitForEvent(socket, event, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

test('end-to-end Socket.IO quiz flow: create, join, answer, duplicate guard, auto-close, and reconnect', async () => {
  const { httpServer, io, engine } = createQuizServer({ clientOrigin: '*' });

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Create room via HTTP API with a fast 3-second test question (minimum allowed duration)
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Socket Integration Show',
      questions: [
        {
          prompt: 'Which protocol enables full-duplex real-time transport?',
          options: ['FTP', 'WebSocket', 'SMTP', 'DNS'],
          correctOptionIndex: 1,
          durationMs: 3000,
        },
      ],
    }),
  });
  assert.equal(createRes.status, 201);
  const { roomCode, hostToken } = await createRes.json();

  const hostSocket = createClient(baseUrl, { transports: ['websocket'] });
  const playerSocket = createClient(baseUrl, { transports: ['websocket'] });

  try {
    await Promise.all([
      waitForEvent(hostSocket, 'connect'),
      waitForEvent(playerSocket, 'connect'),
    ]);

    const hostAck = await emitAck(hostSocket, 'host:join', { roomCode, hostToken });
    assert.equal(hostAck.ok, true);

    const joinAck = await emitAck(playerSocket, 'player:join', { roomCode, name: 'Maya' });
    assert.equal(joinAck.ok, true);
    const { playerId, sessionToken } = joinAck.state.me;

    const questionStartPromise = waitForEvent(playerSocket, 'question:start');
    const questionEndPromise = waitForEvent(playerSocket, 'question:end', 5000);

    const startAck = await emitAck(hostSocket, 'host:start_question', { roomCode, hostToken });
    assert.equal(startAck.ok, true);

    const questionPayload = await questionStartPromise;
    assert.equal(questionPayload.questionIndex, 0);
    assert.equal('correctOptionIndex' in questionPayload, false);

    // Valid answer
    const submitAck = await emitAck(playerSocket, 'player:submit_answer', {
      roomCode,
      playerId,
      sessionToken,
      questionIndex: 0,
      selectedOptionIndex: 1,
    });
    assert.equal(submitAck.ok, true);

    // Duplicate answer rejected
    const dupAck = await emitAck(playerSocket, 'player:submit_answer', {
      roomCode,
      playerId,
      sessionToken,
      questionIndex: 0,
      selectedOptionIndex: 0,
    });
    assert.equal(dupAck.ok, false);
    assert.equal(dupAck.code, 'DUPLICATE_ANSWER');

    // Wait for server timer to close question and broadcast results
    const endPayload = await questionEndPromise;
    assert.equal(endPayload.correctOptionIndex, 1);
    assert.equal(endPayload.leaderboard[0].name, 'Maya');
    assert.ok(endPayload.leaderboard[0].score >= 500);

    // Simulate network drop and reconnect with sessionToken
    playerSocket.disconnect();
    const reconnectedSocket = createClient(baseUrl, { transports: ['websocket'] });
    await waitForEvent(reconnectedSocket, 'connect');

    const rejoinAck = await emitAck(reconnectedSocket, 'player:join', {
      roomCode,
      sessionToken,
    });
    assert.equal(rejoinAck.ok, true);
    assert.equal(rejoinAck.reconnected, true);
    assert.equal(rejoinAck.state.me.score, endPayload.leaderboard[0].score);
    assert.equal(rejoinAck.state.status, 'QUESTION_RESULTS');

    reconnectedSocket.disconnect();
  } finally {
    hostSocket.disconnect();
    playerSocket.disconnect();
    engine.disposeAllTimers();
    await new Promise((resolve) => io.close(resolve));
  }
});
