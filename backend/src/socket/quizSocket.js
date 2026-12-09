function registerQuizSockets(io, engine) {
  function emitPlayersUpdate(room) {
    const leaderboard = engine.getLeaderboard(room, 200);
    const connectedCount = Array.from(room.players.values()).filter((p) => p.connected).length;

    io.to(`${room.roomCode}:host`).emit('host:players_update', {
      roomCode: room.roomCode,
      playerCount: room.players.size,
      connectedCount,
      players: leaderboard,
    });

    io.to(room.roomCode).emit('room:players_count', {
      roomCode: room.roomCode,
      playerCount: room.players.size,
      connectedCount,
    });
  }

  engine.setOnQuestionEnd((roomCode, resultsPayload) => {
    const room = engine.rooms.get(roomCode);
    io.to(roomCode).emit('question:end', resultsPayload);

    if (room) {
      const qSubmissions = room.submissions.get(resultsPayload.questionIndex);
      for (const player of room.players.values()) {
        if (player.socketId) {
          const sub = qSubmissions ? qSubmissions.get(player.playerId) : null;
          io.to(player.socketId).emit('player:round_result', {
            questionIndex: resultsPayload.questionIndex,
            myResult: sub
              ? {
                  selectedOptionIndex: sub.selectedOptionIndex,
                  isCorrect: sub.isCorrect,
                  pointsEarned: sub.pointsEarned,
                  responseTimeMs: sub.responseTimeMs,
                }
              : null,
            me: {
              playerId: player.playerId,
              name: player.name,
              score: player.score,
              correctCount: player.correctCount,
              streak: player.streak,
              lastPointsEarned: player.lastPointsEarned,
              rank: engine.getPlayerRank(room, player.playerId),
            },
          });
        }
      }
      emitPlayersUpdate(room);
    }
  });

  io.on('connection', (socket) => {
    socket.on('host:join', async (data, ack) => {
      try {
        const { roomCode, hostToken } = data || {};
        const room = await engine.connectHost({
          roomCode,
          hostToken,
          socketId: socket.id,
        });

        socket.join(room.roomCode);
        socket.join(`${room.roomCode}:host`);
        socket.data.role = 'host';
        socket.data.roomCode = room.roomCode;

        const state = engine.getHostSyncState(room);
        if (typeof ack === 'function') {
          ack({ ok: true, state });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: err.code || 'HOST_JOIN_FAILED', error: err.message });
        }
      }
    });

    socket.on('host:update_questions', async (data, ack) => {
      try {
        const { roomCode, hostToken, questions } = data || {};
        const room = await engine.updateQuestions({ roomCode, hostToken, questions });
        if (typeof ack === 'function') {
          ack({ ok: true, questions: room.questions });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: err.code || 'UPDATE_FAILED', error: err.message });
        }
      }
    });

    socket.on('host:start_question', async (data, ack) => {
      try {
        const { roomCode, hostToken } = data || {};
        const result = await engine.startNextQuestion({ roomCode, hostToken });

        if (result.finished) {
          io.to(result.payload.roomCode).emit('quiz:finished', result.payload);
        } else {
          io.to(result.payload.roomCode).emit('question:start', result.payload);
        }

        if (typeof ack === 'function') {
          ack({ ok: true, ...result });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: err.code || 'START_FAILED', error: err.message });
        }
      }
    });

    socket.on('host:end_question', async (data, ack) => {
      try {
        const { roomCode, hostToken } = data || {};
        const results = await engine.endQuestionEarly({ roomCode, hostToken });
        if (typeof ack === 'function') {
          ack({ ok: true, results });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: err.code || 'END_FAILED', error: err.message });
        }
      }
    });

    socket.on('host:finish_quiz', async (data, ack) => {
      try {
        const { roomCode, hostToken } = data || {};
        const result = await engine.finishQuiz({ roomCode, hostToken });
        io.to(result.payload.roomCode).emit('quiz:finished', result.payload);
        if (typeof ack === 'function') {
          ack({ ok: true, ...result });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: err.code || 'FINISH_FAILED', error: err.message });
        }
      }
    });

    socket.on('player:join', async (data, ack) => {
      try {
        const { roomCode, name, sessionToken } = data || {};
        const { room, player, reconnected } = await engine.joinPlayer({
          roomCode,
          name,
          sessionToken,
          socketId: socket.id,
        });

        socket.join(room.roomCode);
        socket.data.role = 'player';
        socket.data.roomCode = room.roomCode;
        socket.data.playerId = player.playerId;

        const state = engine.getPlayerSyncState(room, player);
        emitPlayersUpdate(room);

        if (typeof ack === 'function') {
          ack({ ok: true, reconnected, state });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: err.code || 'JOIN_FAILED', error: err.message });
        }
      }
    });

    socket.on('player:submit_answer', async (data, ack) => {
      try {
        const { roomCode, playerId, sessionToken, questionIndex, selectedOptionIndex } =
          data || {};
        const result = await engine.submitAnswer({
          roomCode,
          playerId,
          sessionToken,
          questionIndex,
          selectedOptionIndex,
        });

        const cleanCode = engine.normalizeRoomCode(roomCode);
        io.to(`${cleanCode}:host`).emit('host:answer_progress', {
          roomCode: cleanCode,
          questionIndex: result.questionIndex,
          answeredCount: result.answeredCount,
          totalPlayers: result.totalPlayers,
        });

        if (typeof ack === 'function') {
          ack({ ok: true, ...result });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: err.code || 'SUBMIT_FAILED', error: err.message });
        }
      }
    });

    socket.on('time:ping', (clientSentAt, ack) => {
      if (typeof ack === 'function') {
        ack({ clientSentAt, serverTime: engine.nowFn() });
      }
    });

    socket.on('disconnect', () => {
      const affectedRooms = engine.disconnectSocket(socket.id);
      for (const room of affectedRooms) {
        emitPlayersUpdate(room);
      }
    });
  });
}

module.exports = { registerQuizSockets };
