import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Flame,
  Trophy,
  LogOut,
  Wifi,
  WifiOff,
  Lock,
} from 'lucide-react';
import { CountdownTimer } from './CountdownTimer';
import { Leaderboard } from './Leaderboard';
import { emitWithAck } from '../utils/socket';
import { savePlayerSession } from '../utils/storage';

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function PlayerDashboard({ socket, initialSession, onExit }) {
  const [gameState, setGameState] = useState(null);
  const [connected, setConnected] = useState(socket.connected);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const sessionRef = useRef(initialSession);
  sessionRef.current = initialSession;

  const syncPlayer = async () => {
    const sess = sessionRef.current;
    const res = await emitWithAck(socket, 'player:join', {
      roomCode: sess.roomCode,
      name: sess.name,
      sessionToken: sess.sessionToken || null,
    });

    if (!res.ok) {
      setErrorMsg(res.error || 'Could not join or reconnect to quiz room.');
      return;
    }

    if (res.state?.serverTime) {
      setClockOffsetMs(res.state.serverTime - Date.now());
    }

    const updatedSession = {
      roomCode: res.state.roomCode,
      name: res.state.me.name,
      playerId: res.state.me.playerId,
      sessionToken: res.state.me.sessionToken,
    };
    savePlayerSession(updatedSession);

    setGameState(res.state);
    setErrorMsg('');
    if (res.reconnected) {
      setStatusNotice('Reconnected — your score and progress were restored.');
      setTimeout(() => setStatusNotice(''), 3000);
    }
  };

  useEffect(() => {
    const handleConnect = () => {
      setConnected(true);
      syncPlayer();
    };
    const handleDisconnect = () => setConnected(false);
    const handleConnectError = (err) => {
      setConnected(false);
      setErrorMsg(`Socket connection error: ${err.message}. Retrying...`);
    };

    const handlePlayersCount = (data) => {
      setGameState((prev) =>
        prev
          ? {
              ...prev,
              playerCount: data.playerCount,
              connectedCount: data.connectedCount,
            }
          : prev
      );
    };

    const handleQuestionStart = (payload) => {
      if (payload?.serverTime) {
        setClockOffsetMs(payload.serverTime - Date.now());
      }
      setErrorMsg('');
      setSubmitting(false);
      setGameState((prev) =>
        prev
          ? {
              ...prev,
              status: 'QUESTION_ACTIVE',
              currentQuestionIndex: payload.questionIndex,
              totalQuestions: payload.totalQuestions,
              question: payload,
              mySubmission: null,
            }
          : prev
      );
    };

    const handleQuestionEnd = (payload) => {
      if (payload?.serverTime) {
        setClockOffsetMs(payload.serverTime - Date.now());
      }
      setSubmitting(false);
      setGameState((prev) =>
        prev
          ? {
              ...prev,
              status: 'QUESTION_RESULTS',
              question: payload,
              leaderboard: payload.leaderboard,
            }
          : prev
      );
    };

    const handleRoundResult = (data) => {
      setGameState((prev) =>
        prev
          ? {
              ...prev,
              me: {
                ...prev.me,
                ...data.me,
              },
              mySubmission: data.myResult
                ? {
                    questionIndex: data.questionIndex,
                    ...data.myResult,
                  }
                : null,
            }
          : prev
      );
    };

    const handleQuizFinished = (payload) => {
      setGameState((prev) =>
        prev
          ? {
              ...prev,
              status: 'FINISHED',
              leaderboard: payload.leaderboard,
            }
          : prev
      );
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('room:players_count', handlePlayersCount);
    socket.on('question:start', handleQuestionStart);
    socket.on('question:end', handleQuestionEnd);
    socket.on('player:round_result', handleRoundResult);
    socket.on('quiz:finished', handleQuizFinished);

    if (socket.connected) {
      syncPlayer();
    } else {
      socket.connect();
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('room:players_count', handlePlayersCount);
      socket.off('question:start', handleQuestionStart);
      socket.off('question:end', handleQuestionEnd);
      socket.off('player:round_result', handleRoundResult);
      socket.off('quiz:finished', handleQuizFinished);
    };
  }, [socket, initialSession.roomCode]);

  const handleSelectOption = async (optionIdx) => {
    if (
      !gameState ||
      gameState.status !== 'QUESTION_ACTIVE' ||
      gameState.mySubmission ||
      submitting
    ) {
      return;
    }

    setSubmitting(true);
    setErrorMsg('');

    const res = await emitWithAck(socket, 'player:submit_answer', {
      roomCode: gameState.roomCode,
      playerId: gameState.me.playerId,
      sessionToken: gameState.me.sessionToken,
      questionIndex: gameState.currentQuestionIndex,
      selectedOptionIndex: optionIdx,
    });

    setSubmitting(false);

    if (!res.ok) {
      setErrorMsg(res.error || 'Answer could not be submitted.');
      return;
    }

    setGameState((prev) =>
      prev
        ? {
            ...prev,
            mySubmission: {
              questionIndex: res.questionIndex,
              selectedOptionIndex: res.selectedOptionIndex,
              submittedAt: res.submittedAt,
            },
          }
        : prev
    );
  };

  // Keyboard shortcuts 1-4 while a question is active
  useEffect(() => {
    const onKeyDown = (e) => {
      if (
        !gameState ||
        gameState.status !== 'QUESTION_ACTIVE' ||
        gameState.mySubmission ||
        !gameState.question
      ) {
        return;
      }
      const num = Number(e.key);
      if (num >= 1 && num <= gameState.question.options.length) {
        handleSelectOption(num - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [gameState, submitting]);

  if (!gameState) {
    return (
      <div className="centered-panel">
        <div className="card">
          <h2>Joining Quiz Room {initialSession.roomCode}...</h2>
          {errorMsg && <p className="error-banner">{errorMsg}</p>}
          <button type="button" className="btn btn-ghost" onClick={onExit}>
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  const me = gameState.me;
  const q = gameState.question;
  const sub = gameState.mySubmission;

  return (
    <div className="dashboard-shell">
      <header className="topbar card">
        <div className="topbar-left">
          <span className="role-chip role-player">PLAYER</span>
          <div>
            <h1 className="room-title">{gameState.title}</h1>
            <div className="room-meta">
              <span className="room-code-pill">
                Room <strong>{gameState.roomCode}</strong>
              </span>
              <span className="player-identity-pill">{me.name}</span>
            </div>
          </div>
        </div>

        <div className="topbar-right">
          <span className="stat-pill stat-score">
            <Trophy size={15} />
            {me.score.toLocaleString()} pts
          </span>
          {me.rank && <span className="stat-pill">Rank #{me.rank}</span>}
          {me.streak >= 2 && (
            <span className="stat-pill stat-streak">
              <Flame size={15} />
              {me.streak} streak
            </span>
          )}
          <span className={`conn-pill ${connected ? 'conn-pill-ok' : 'conn-pill-warn'}`}>
            {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
            {connected ? 'Live' : 'Reconnecting'}
          </span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onExit}>
            <LogOut size={14} />
            Leave
          </button>
        </div>
      </header>

      {statusNotice && <div className="info-banner">{statusNotice}</div>}
      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      <main className="player-main">
        {gameState.status === 'LOBBY' && (
          <div className="card stage-card centered-stage">
            <div className="pulse-dot" />
            <span className="eyebrow">IN THE LOBBY</span>
            <h2>You're in, {me.name}!</h2>
            <p className="muted-text">
              Waiting for the host to start Question 1 of {gameState.totalQuestions}.{' '}
              {gameState.playerCount} player(s) in the room.
            </p>
          </div>
        )}

        {gameState.status === 'QUESTION_ACTIVE' && q && (
          <div className="card stage-card">
            <div className="stage-top-meta">
              <span className="eyebrow">
                QUESTION {q.questionIndex + 1} OF {q.totalQuestions}
              </span>
              <span className="muted-text">Speed bonus active (500–1000 pts)</span>
            </div>

            <CountdownTimer
              questionEndsAt={q.questionEndsAt}
              durationMs={q.durationMs || 10000}
              clockOffsetMs={clockOffsetMs}
            />

            <h2 className="active-prompt">{q.prompt}</h2>

            <div className="player-options-grid">
              {q.options.map((opt, idx) => {
                const isSelected = sub && sub.selectedOptionIndex === idx;
                const isLocked = Boolean(sub) || submitting;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={isLocked}
                    onClick={() => handleSelectOption(idx)}
                    className={`player-option-btn opt-color-${idx % 4} ${
                      isSelected ? 'option-selected' : ''
                    } ${sub && !isSelected ? 'option-dimmed' : ''}`}
                  >
                    <span className="opt-letter">{OPTION_LABELS[idx]}</span>
                    <span className="opt-text">{opt}</span>
                    {isSelected && <Lock size={16} className="opt-lock-icon" />}
                  </button>
                );
              })}
            </div>

            {sub && (
              <div className="locked-banner">
                <Lock size={16} />
                Answer locked ({OPTION_LABELS[sub.selectedOptionIndex]}). Waiting for the 10-second
                timer to reveal results...
              </div>
            )}
          </div>
        )}

        {gameState.status === 'QUESTION_RESULTS' && q && (
          <div className="player-results-layout">
            <div className="card stage-card">
              <span className="eyebrow">
                ROUND {q.questionIndex + 1} RESULTS
              </span>

              {sub ? (
                sub.isCorrect ? (
                  <div className="verdict-banner verdict-correct">
                    <CheckCircle2 size={24} />
                    <div>
                      <strong>Correct! +{sub.pointsEarned} pts</strong>
                      <span>
                        Answered in {(sub.responseTimeMs / 1000).toFixed(2)}s • Total score:{' '}
                        {me.score.toLocaleString()} pts
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="verdict-banner verdict-wrong">
                    <XCircle size={24} />
                    <div>
                      <strong>Not quite — +0 pts</strong>
                      <span>
                        You picked {OPTION_LABELS[sub.selectedOptionIndex]}, correct was{' '}
                        {OPTION_LABELS[q.correctOptionIndex]}.
                      </span>
                    </div>
                  </div>
                )
              ) : (
                <div className="verdict-banner verdict-timeout">
                  <Clock size={24} />
                  <div>
                    <strong>Time ran out — +0 pts</strong>
                    <span>
                      The correct answer was {OPTION_LABELS[q.correctOptionIndex]}.
                    </span>
                  </div>
                </div>
              )}

              <h3 className="results-prompt">{q.prompt}</h3>

              <div className="results-bars">
                {q.options.map((opt, idx) => {
                  const count = q.optionCounts?.[idx] || 0;
                  const total = Math.max(1, q.answeredCount || 0);
                  const pct = q.answeredCount ? Math.round((count / total) * 100) : 0;
                  const isCorrect = idx === q.correctOptionIndex;
                  const isMine = sub && sub.selectedOptionIndex === idx;

                  return (
                    <div
                      key={idx}
                      className={`result-bar-row ${isCorrect ? 'result-bar-correct' : ''} ${
                        isMine && !isCorrect ? 'result-bar-mine-wrong' : ''
                      }`}
                    >
                      <div className="result-bar-label">
                        <span className="opt-letter">{OPTION_LABELS[idx]}</span>
                        <span>{opt}</span>
                        {isCorrect && <span className="correct-badge">Correct</span>}
                        {isMine && <span className="you-tag">Your pick</span>}
                      </div>
                      <div className="result-bar-track">
                        <div className="result-bar-fill" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="result-bar-count">{pct}%</span>
                    </div>
                  );
                })}
              </div>

              <p className="muted-text waiting-next-note">
                {q.isLastQuestion
                  ? 'Final question complete — waiting for host to show the podium...'
                  : 'Waiting for the host to push the next question...'}
              </p>
            </div>

            <Leaderboard
              players={gameState.leaderboard || []}
              currentPlayerId={me.playerId}
              title="Live Standings"
            />
          </div>
        )}

        {gameState.status === 'FINISHED' && (
          <div className="player-results-layout">
            <div className="card stage-card podium-card">
              <span className="eyebrow">FINAL SCORE</span>
              <h2>
                You finished #{me.rank || '-'} with {me.score.toLocaleString()} pts
              </h2>
              <p className="muted-text">
                {me.correctCount} / {gameState.totalQuestions} correct answers
              </p>
              <div className="podium-grid">
                {(gameState.leaderboard || []).slice(0, 3).map((p) => (
                  <div key={p.playerId} className={`podium-spot podium-rank-${p.rank}`}>
                    <div className="podium-rank">#{p.rank}</div>
                    <div className="podium-name">{p.name}</div>
                    <div className="podium-score">{p.score.toLocaleString()} pts</div>
                  </div>
                ))}
              </div>
              <div className="stage-actions">
                <button type="button" className="btn btn-primary" onClick={onExit}>
                  Join Another Quiz
                </button>
              </div>
            </div>

            <Leaderboard
              players={gameState.leaderboard || []}
              currentPlayerId={me.playerId}
              title="Final Leaderboard"
            />
          </div>
        )}
      </main>
    </div>
  );
}
