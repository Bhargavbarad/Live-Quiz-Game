const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const { QuizEngine } = require('./services/quizEngine');
const { createQuizRoutes } = require('./routes/quizRoutes');
const { registerQuizSockets } = require('./socket/quizSocket');

function createQuizServer({ clientOrigin = '*', engineOptions = {} } = {}) {
  const app = express();
  const corsOrigin =
    clientOrigin === '*' ? true : clientOrigin.split(',').map((origin) => origin.trim());

  app.use(
    cors({
      origin: corsOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const engine = new QuizEngine(engineOptions);
  app.use('/api', createQuizRoutes(engine));

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      methods: ['GET', 'POST', 'PUT'],
      credentials: true,
    },
    pingInterval: 10000,
    pingTimeout: 5000,
  });

  registerQuizSockets(io, engine);

  return { app, httpServer, io, engine };
}

module.exports = { createQuizServer };
