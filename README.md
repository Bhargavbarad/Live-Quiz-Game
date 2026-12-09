# PulseQuiz — Real-Time Live Quiz Game (MERN + Socket.IO)

A real-time multiplayer live quiz application built with **MongoDB, Express, React, Node.js, and Socket.IO**. A host creates a room, manages questions, and pushes them one by one with a strict **10-second** server-enforced answer window. Faster correct answers earn higher scores, a live leaderboard updates after every question, and players who drop off on patchy mobile networks can reconnect seamlessly without losing their score or progress.

---

## Key Features Implemented

- **Host Dashboard**
  - One-click room creation with a 6-character Room Code and copyable invite link (`/?room=CODE`).
  - Preloaded 6-question deck ready to play immediately, plus inline custom question creation and deletion in the lobby.
  - Push questions one by one, watch live `answered / total` progress, optionally close a question early, inspect per-option vote distributions, and view the live leaderboard and final Top-3 podium.
- **Player Dashboard**
  - Join via Room Code (or auto-filled invite link) + Display Name.
  - Synchronized 10.0s countdown timer calibrated using server timestamps (`serverTime - Date.now()`).
  - Tap-friendly answer cards (`A–D`) with keyboard shortcuts (`1–4`) and instant locked-in state.
  - Round-by-round personal feedback (`Correct +pts`, response time, streak, rank) and live standings.
- **Fairness, Correctness & Network Resilience**
  - **Strict Server-Side Deadline:** Incoming answers are validated against `now <= questionEndsAt` on the server—client clocks cannot bypass the 10-second window.
  - **Single-Answer Idempotency:** Each `(roomCode, questionIndex, playerId)` can be submitted at most once, enforced both in memory and via a unique compound index in MongoDB (`Submission` schema).
  - **No Early Answer Leakage:** `correctOptionIndex` and mid-round score updates are never sent while a question is active; they are revealed only when the round closes.
  - **Speed-Based Scoring & Deterministic Tie-Breaking:** Correct answers earn `500` base points + up to `500` speed bonus (`500–1000` pts). Ties on total score break by correct count, then fastest cumulative response time.
  - **Reconnect Recovery:** Persistent `sessionToken` (`localStorage`) lets players (and hosts) refresh or reconnect mid-question or between rounds and immediately restore score, streak, rank, active timer, and locked submission status.
  - **Zero-Friction Persistence:** Uses Mongoose (`QuizRoom` & `Submission` models) when `MONGO_URI` is available, and automatically falls back to an in-memory store if MongoDB is not running locally.

---

## Design Note: Scaling to 100,000 Concurrent Players Answering at the Same Moment

If 100,000 players join the 9 PM show on patchy mobile networks and submit answers inside the same 10-second window, a single Node.js + MongoDB process would hit socket, CPU, and write-lock bottlenecks. Here is how I would scale this architecture to handle **100,000 concurrent players**:

- **Horizontal WebSocket Gateway Tier + Pub/Sub Fan-Out:** Run a fleet of stateless WebSocket gateway nodes (e.g., 10–20 pods behind an L7 load balancer supporting WebSockets, each holding 5k–10k connections) connected via a **Redis Pub/Sub / Socket.IO Redis Adapter** (or NATS) so the host's `question:start` broadcast fans out once per gateway pod rather than looping 100,000 times from a single server.
- **Edge-to-Core Atomic Idempotency & In-Memory Scoring in Redis:** Never write 100,000 raw MongoDB inserts synchronously during the 10-second burst. Instead, handle `submitAnswer` against **Redis** using a single atomic Lua script (`SETNX` on `ans:{room}:{qIdx}:{playerId}` for O(1) duplicate prevention + server timestamp check against `questionEndsAt` + `ZINCRBY` on the room's **Redis Sorted Set (`ZSET`)** leaderboard in O(log N)).
- **Asynchronous Write-Behind Persistence (Queue + Batch Inserts):** Push accepted submissions onto a message stream (**Kafka** or **Redis Streams**) and let background workers drain batches (`insertMany` with `ordered: false`) into MongoDB/Postgres asynchronously so database disk I/O never adds tail latency to the live 10-second answer path.
- **Pre-Computed Top-N Leaderboard & Delta Payloads:** At 100,000 players, broadcasting the full player array after every question would saturate bandwidth (`100k × ~10 MB` per round). Instead, compute the **Top 50** once from the Redis `ZSET` (`ZREVRANGE`), send that small shared payload to everyone, and compute each player's personal rank (`ZREVRANK`) on demand or via lightweight per-socket deltas.
- **Clock Sync, Jittered Reconnects & Lightweight Payloads:** Pair `question:start` with server epoch timestamps (`questionEndsAt`) and an NTP-style RTT ping on connect so phones on slow 3G/4G compute exact remaining time despite network delay; configure **exponential backoff + random jitter** on Socket.IO reconnects to prevent a thundering herd if a gateway restarts, and use sticky/compact state hydration (`GET /sync` or `player:join` with `sessionToken`) backed by Redis rather than full room dumps.
- **Pre-Warming, Rate Limiting & Graceful Degradation:** Because the show starts at a known time (9 PM), pre-warm gateway autoscaling and Redis shards at 8:50 PM, apply per-IP/per-token rate limiting at the edge (Cloudflare / API Gateway) to drop duplicate client taps before they hit application pods, and keep question payloads pure text/JSON (< 2 KB) behind CDN caching for static assets.

---

## Project Structure

```text
Live-Quiz-Game/
├── backend/
│   ├── src/
│   │   ├── config/db.js             # MongoDB connection with graceful in-memory fallback
│   │   ├── data/defaultQuestions.js # 6 preloaded trivia/engineering questions
│   │   ├── models/
│   │   │   ├── QuizRoom.js          # Room, questions, and player session schema
│   │   │   └── Submission.js        # Unique indexed (roomCode, questionIndex, playerId)
│   │   ├── routes/quizRoutes.js     # REST endpoints (/api/health, /api/rooms, etc.)
│   │   ├── services/quizEngine.js   # Core game state machine, scoring, timers, sync
│   │   ├── socket/quizSocket.js     # Socket.IO event handlers
│   │   ├── app.js                   # Express + Socket.IO server factory
│   │   └── server.js                # Entrypoint
│   ├── test/
│   │   ├── quizEngine.test.js       # Unit tests (scoring, deadlines, idempotency, reconnect)
│   │   └── socketFlow.test.js       # End-to-end Socket.IO integration test
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── CountdownTimer.jsx   # Server-clock-offset synchronized 10s timer
│   │   │   ├── HostDashboard.jsx    # Host lobby, deck editor, live control, podium
│   │   │   ├── Leaderboard.jsx      # Ranked standings with streak & online status
│   │   │   └── PlayerDashboard.jsx  # Player lobby, answer pad, round verdicts, podium
│   │   ├── utils/
│   │   │   ├── socket.js            # Socket.IO client + ack timeout helper
│   │   │   └── storage.js           # localStorage session persistence for reconnects
│   │   ├── App.jsx
│   │   ├── main.jsx
│   │   └── styles.css
│   ├── .env.example
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
└── README.md
```

---

## Local Setup & Running

### Prerequisites
- **Node.js 18+** (verified on Node `v24.11.1`)
- **MongoDB** (optional — if `MONGO_URI` is not set or MongoDB is not running locally, the backend automatically uses its in-memory store so the app works immediately)

### 1. Start the Backend
```bash
cd backend
npm install
# Optional: copy .env.example to .env if you want to set a custom MONGO_URI or PORT
npm start
```
Backend runs on `http://localhost:4000`.

### 2. Start the Frontend
In a separate terminal:
```bash
cd frontend
npm install
npm run dev
```
Frontend runs on `http://localhost:5173`.

### 3. How to Test Live Gameplay Locally
1. Open `http://localhost:5173` in Browser Window A → click **Create Quiz Room** (you'll get a 6-character Room Code and Copy Invite Link button).
2. Open `http://localhost:5173` in Browser Window B (or an Incognito tab / phone on LAN) → join using the Room Code and a Player Name.
3. On the Host console, click **Start Quiz (Question 1)**.
4. Watch the synchronized 10-second timer tick down, pick an option on the player tab (try clicking twice or refreshing mid-round to verify duplicate protection and reconnect state recovery!), and view the updated leaderboard after the timer expires.

---

## Automated Tests & Build Verification

Run the backend unit and Socket.IO integration tests:
```bash
cd backend
npm test
```

Build the React frontend for production:
```bash
cd frontend
npm run build
```
