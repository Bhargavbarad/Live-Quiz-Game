require('dotenv').config();
const { connectDB } = require('./config/db');
const { createQuizServer } = require('./app');

const PORT = Number(process.env.PORT) || 4000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || '*';
const MONGO_URI = process.env.MONGO_URI || '';

async function start() {
  await connectDB(MONGO_URI);
  const { httpServer } = createQuizServer({ clientOrigin: CLIENT_ORIGIN });

  httpServer.listen(PORT, () => {
    console.log(`[Server] Live Quiz backend listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
