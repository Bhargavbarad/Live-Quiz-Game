const express = require('express');
const { isMongoConnected } = require('../config/db');
const { DEFAULT_QUESTIONS } = require('../data/defaultQuestions');

function createQuizRoutes(engine) {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      mongoConnected: isMongoConnected(),
      serverTime: Date.now(),
    });
  });

  router.get('/questions/default', (_req, res) => {
    res.json({ questions: DEFAULT_QUESTIONS });
  });

  router.post('/rooms', async (req, res) => {
    try {
      const { title, questions } = req.body || {};
      const created = await engine.createRoom({ title, questions });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err.message || 'Failed to create room.' });
    }
  });

  router.get('/rooms/:roomCode', async (req, res) => {
    try {
      const room = await engine.getRoom(req.params.roomCode);
      if (!room) {
        return res.status(404).json({ error: 'Quiz room not found.' });
      }
      return res.json({
        roomCode: room.roomCode,
        title: room.title,
        status: room.status,
        playerCount: room.players.size,
        totalQuestions: room.questions.length,
        currentQuestionIndex: room.currentQuestionIndex,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.put('/rooms/:roomCode/questions', async (req, res) => {
    try {
      const hostToken = req.headers['x-host-token'] || req.body?.hostToken;
      const room = await engine.updateQuestions({
        roomCode: req.params.roomCode,
        hostToken,
        questions: req.body?.questions,
      });
      res.json({
        roomCode: room.roomCode,
        totalQuestions: room.questions.length,
        questions: room.questions,
      });
    } catch (err) {
      const status =
        err.code === 'ROOM_NOT_FOUND' ? 404 : err.code === 'UNAUTHORIZED' ? 403 : 400;
      res.status(status).json({ error: err.message });
    }
  });

  return router;
}

module.exports = { createQuizRoutes };
