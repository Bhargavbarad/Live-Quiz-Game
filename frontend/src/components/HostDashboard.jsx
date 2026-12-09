import { useEffect, useState } from 'react';
import {
  Copy,
  Check,
  Play,
  SkipForward,
  StopCircle,
  Users,
  Plus,
  Trash2,
  Award,
  LogOut,
  Wifi,
  WifiOff,
  ListChecks,
} from 'lucide-react';
import { CountdownTimer } from './CountdownTimer';
import { Leaderboard } from './Leaderboard';
import { emitWithAck } from '../utils/socket';

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function HostDashboard({ socket, initialSession, onExit }) {
  const [hostState, setHostState] = useState(null);
  const [connected, setConnected] = useState(socket.connected);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [copiedType, setCopiedType] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Add Question form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newPrompt, setNewPrompt] = useState('');
  const [newOptions, setNewOptions] = useState(['', '', '', '']);
  const [newCorrectIdx, setNewCorrectIdx] = useState(0);

  const syncHost = async () => {
    const res = await emitWithAck(socket, 'host:join', {
      roomCode: initialSession.roomCode,
      hostToken: initialSession.hostToken,
    });
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not sync host session.');
      return;
    }
    if (res.state?.serverTime) {
      setClockOffsetMs(res.state.serverTime - Date.now());
    }
    setHostState(res.state);
    setAnsweredCount(res.state.answeredCount || 0);
    setErrorMsg('');
  };

  useEffect(() => {
    const handleConnect = () => {
      setConnected(true);
      syncHost();
    };
    const handleDisconnect = () => setConnected(false);
    const handleConnectError = (err) => {
      setConnected(false);
      setErrorMsg(`Socket connection error: ${err.message}. Retrying...`);
    };

    const handlePlayersUpdate = (data) => {
      setHostState((prev) =>
        prev
          ? {
              ...prev,
              playerCount: data.playerCount,
              connectedCount: data.connectedCount,
              players: data.players,
            }
          : prev
      );
    };

    const handleAnswerProgress = (data) => {
      setAnsweredCount(data.answeredCount);
      setHostState((prev) =>
        prev ? { ...prev, playerCount: data.totalPlayers } : prev
      );
    };

    const handleQuestionStart = (payload) => {
      if (payload?.serverTime) {
        setClockOffsetMs(payload.serverTime - Date.now());
      }
      setAnsweredCount(0);
      setHostState((prev) =>
        prev
          ? {
              ...prev,
              status: 'QUESTION_ACTIVE',
              currentQuestionIndex: payload.questionIndex,
              questionStartedAt: payload.questionStartedAt,
              questionEndsAt: payload.questionEndsAt,
              currentResults: null,
            }
          : prev
      );
    };

    const handleQuestionEnd = (payload) => {
      if (payload?.serverTime) {
        setClockOffsetMs(payload.serverTime - Date.now());
      }
      setHostState((prev) =>
        prev
          ? {
              ...prev,
              status: 'QUESTION_RESULTS',
              players: payload.leaderboard,
              currentResults: payload,
            }
          : prev
      );
    };

    const handleQuizFinished = (payload) => {
      setHostState((prev) =>
        prev
          ? {
              ...prev,
              status: 'FINISHED',
              players: payload.leaderboard,
            }
          : prev
      );
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('host:players_update', handlePlayersUpdate);
    socket.on('host:answer_progress', handleAnswerProgress);
    socket.on('question:start', handleQuestionStart);
    socket.on('question:end', handleQuestionEnd);
    socket.on('quiz:finished', handleQuizFinished);

    if (socket.connected) {
      syncHost();
    } else {
      socket.connect();
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('host:players_update', handlePlayersUpdate);
      socket.off('host:answer_progress', handleAnswerProgress);
      socket.off('question:start', handleQuestionStart);
      socket.off('question:end', handleQuestionEnd);
      socket.off('quiz:finished', handleQuizFinished);
    };
  }, [socket, initialSession.roomCode, initialSession.hostToken]);

  const copyValue = async (type, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleStartNext = async () => {
    setBusy(true);
    setErrorMsg('');
    const res = await emitWithAck(socket, 'host:start_question', {
      roomCode: initialSession.roomCode,
      hostToken: initialSession.hostToken,
    });
    if (!res.ok) setErrorMsg(res.error || 'Could not start question.');
    setBusy(false);
  };

  const handleEndEarly = async () => {
    setBusy(true);
    setErrorMsg('');
    const res = await emitWithAck(socket, 'host:end_question', {
      roomCode: initialSession.roomCode,
      hostToken: initialSession.hostToken,
    });
    if (!res.ok) setErrorMsg(res.error || 'Could not end question.');
    setBusy(false);
  };

  const handleFinishQuiz = async () => {
    setBusy(true);
    setErrorMsg('');
    const res = await emitWithAck(socket, 'host:finish_quiz', {
      roomCode: initialSession.roomCode,
      hostToken: initialSession.hostToken,
    });
    if (!res.ok) setErrorMsg(res.error || 'Could not finish quiz.');
    setBusy(false);
  };

  const handleAddQuestion = async (e) => {
    e.preventDefault();
    if (!hostState) return;
    const cleanPrompt = newPrompt.trim();
    const cleanOptions = newOptions.map((o) => o.trim()).filter(Boolean);
    if (!cleanPrompt || cleanOptions.length < 2) {
      setErrorMsg('Enter a question prompt and at least 2 options.');
      return;
    }

    const updated = [
      ...hostState.questions,
      {
        prompt: cleanPrompt,
        options: cleanOptions,
        correctOptionIndex: Math.min(newCorrectIdx, cleanOptions.length - 1),
        durationMs: 10000,
      },
    ];

    setBusy(true);
    const res = await emitWithAck(socket, 'host:update_questions', {
      roomCode: initialSession.roomCode,
      hostToken: initialSession.hostToken,
      questions: updated,
    });
    setBusy(false);

    if (!res.ok) {
      setErrorMsg(res.error || 'Failed to update questions.');
      return;
    }

    setHostState((prev) => (prev ? { ...prev, questions: res.questions } : prev));
    setNewPrompt('');
    setNewOptions(['', '', '', '']);
    setNewCorrectIdx(0);
    setShowAddForm(false);
    setErrorMsg('');
  };

  const handleDeleteQuestion = async (idxToRemove) => {
    if (!hostState || hostState.questions.length <= 1) {
      setErrorMsg('A quiz must keep at least 1 question.');
      return;
    }
    const updated = hostState.questions.filter((_, idx) => idx !== idxToRemove);
    setBusy(true);
    const res = await emitWithAck(socket, 'host:update_questions', {
      roomCode: initialSession.roomCode,
      hostToken: initialSession.hostToken,
      questions: updated,
    });
    setBusy(false);

    if (!res.ok) {
      setErrorMsg(res.error || 'Failed to remove question.');
      return;
    }
    setHostState((prev) => (prev ? { ...prev, questions: res.questions } : prev));
  };

  if (!hostState) {
    return (
      <div className="centered-panel">
        <div className="card">
          <h2>Connecting Host Console...</h2>
          {errorMsg && <p className="error-banner">{errorMsg}</p>}
          <button type="button" className="btn btn-ghost" onClick={onExit}>
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  const inviteUrl = `${window.location.origin}/?room=${hostState.roomCode}`;
  const activeQuestion =
    hostState.currentQuestionIndex >= 0
      ? hostState.questions[hostState.currentQuestionIndex]
      : null;
  const isLastQuestion =
    hostState.currentQuestionIndex >= hostState.questions.length - 1;

  return (
    <div className="dashboard-shell">
      <header className="topbar card">
        <div className="topbar-left">
          <span className="role-chip role-host">HOST CONSOLE</span>
          <div>
            <h1 className="room-title">{hostState.title}</h1>
            <div className="room-meta">
              <span className="room-code-pill">
                Code: <strong>{hostState.roomCode}</strong>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => copyValue('code', hostState.roomCode)}
                  title="Copy room code"
                >
                  {copiedType === 'code' ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </span>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => copyValue('link', inviteUrl)}
              >
                {copiedType === 'link' ? <Check size={14} /> : <Copy size={14} />}
                {copiedType === 'link' ? 'Invite Link Copied' : 'Copy Invite Link'}
              </button>
            </div>
          </div>
        </div>

        <div className="topbar-right">
          <span className="stat-pill">
            <Users size={15} />
            {hostState.connectedCount ?? hostState.playerCount} online / {hostState.playerCount}{' '}
            joined
          </span>
          <span className={`conn-pill ${connected ? 'conn-pill-ok' : 'conn-pill-warn'}`}>
            {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
            {connected ? 'Live' : 'Reconnecting'}
          </span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onExit}>
            <LogOut size={14} />
            Exit
          </button>
        </div>
      </header>

      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      <div className="host-grid">
        <main className="host-main">
          {hostState.status === 'LOBBY' && (
            <div className="card stage-card">
              <div className="stage-header">
                <div>
                  <span className="eyebrow">LOBBY READY</span>
                  <h2>Share code {hostState.roomCode} with players</h2>
                  <p className="muted-text">
                    {hostState.questions.length} questions loaded (10s each). Start whenever
                    players are ready.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={busy}
                  onClick={handleStartNext}
                >
                  <Play size={18} />
                  Start Quiz (Question 1)
                </button>
              </div>

              <div className="divider" />

              <div className="section-heading-row">
                <div className="section-heading">
                  <ListChecks size={18} />
                  <h3>Question Deck ({hostState.questions.length})</h3>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => setShowAddForm((v) => !v)}
                >
                  <Plus size={14} />
                  {showAddForm ? 'Cancel' : 'Add Custom Question'}
                </button>
              </div>

              {showAddForm && (
                <form className="question-form" onSubmit={handleAddQuestion}>
                  <input
                    type="text"
                    className="input"
                    placeholder="Question prompt..."
                    value={newPrompt}
                    onChange={(e) => setNewPrompt(e.target.value)}
                    required
                  />
                  <div className="options-form-grid">
                    {newOptions.map((opt, i) => (
                      <div key={i} className="option-input-row">
                        <label className="radio-correct" title="Mark as correct option">
                          <input
                            type="radio"
                            name="correctOption"
                            checked={newCorrectIdx === i}
                            onChange={() => setNewCorrectIdx(i)}
                          />
                          <span>{OPTION_LABELS[i]}</span>
                        </label>
                        <input
                          type="text"
                          className="input"
                          placeholder={`Option ${OPTION_LABELS[i]}`}
                          value={opt}
                          onChange={(e) => {
                            const next = [...newOptions];
                            next[i] = e.target.value;
                            setNewOptions(next);
                          }}
                          required={i < 2}
                        />
                      </div>
                    ))}
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    Save Question
                  </button>
                </form>
              )}

              <div className="question-deck-list">
                {hostState.questions.map((q, idx) => (
                  <div key={idx} className="deck-item">
                    <div className="deck-item-body">
                      <span className="deck-num">Q{idx + 1}</span>
                      <div>
                        <div className="deck-prompt">{q.prompt}</div>
                        <div className="deck-options-preview">
                          {q.options.map((opt, oIdx) => (
                            <span
                              key={oIdx}
                              className={`mini-opt ${
                                oIdx === q.correctOptionIndex ? 'mini-opt-correct' : ''
                              }`}
                            >
                              {OPTION_LABELS[oIdx]}: {opt}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn danger-hover"
                      onClick={() => handleDeleteQuestion(idx)}
                      title="Delete question"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {hostState.status === 'QUESTION_ACTIVE' && activeQuestion && (
            <div className="card stage-card">
              <div className="stage-top-meta">
                <span className="eyebrow">
                  QUESTION {hostState.currentQuestionIndex + 1} OF {hostState.questions.length}
                </span>
                <span className="answer-progress-pill">
                  {answeredCount} / {hostState.playerCount} answered
                </span>
              </div>

              <CountdownTimer
                questionEndsAt={hostState.questionEndsAt}
                durationMs={activeQuestion.durationMs || 10000}
                clockOffsetMs={clockOffsetMs}
              />

              <h2 className="active-prompt">{activeQuestion.prompt}</h2>

              <div className="host-options-grid">
                {activeQuestion.options.map((opt, idx) => (
                  <div key={idx} className={`host-option-card opt-color-${idx % 4}`}>
                    <span className="opt-letter">{OPTION_LABELS[idx]}</span>
                    <span>{opt}</span>
                  </div>
                ))}
              </div>

              <div className="stage-actions">
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={busy}
                  onClick={handleEndEarly}
                >
                  <StopCircle size={16} />
                  Close Question Early
                </button>
              </div>
            </div>
          )}

          {hostState.status === 'QUESTION_RESULTS' && hostState.currentResults && (
            <div className="card stage-card">
              <div className="stage-top-meta">
                <span className="eyebrow">
                  RESULTS — QUESTION {hostState.currentResults.questionIndex + 1} OF{' '}
                  {hostState.currentResults.totalQuestions}
                </span>
                <span className="answer-progress-pill">
                  {hostState.currentResults.answeredCount} / {hostState.currentResults.totalPlayers}{' '}
                  submitted
                </span>
              </div>

              <h2 className="active-prompt">{hostState.currentResults.prompt}</h2>

              <div className="results-bars">
                {hostState.currentResults.options.map((opt, idx) => {
                  const count = hostState.currentResults.optionCounts?.[idx] || 0;
                  const total = Math.max(1, hostState.currentResults.answeredCount || 0);
                  const pct = hostState.currentResults.answeredCount
                    ? Math.round((count / total) * 100)
                    : 0;
                  const isCorrect = idx === hostState.currentResults.correctOptionIndex;

                  return (
                    <div
                      key={idx}
                      className={`result-bar-row ${isCorrect ? 'result-bar-correct' : ''}`}
                    >
                      <div className="result-bar-label">
                        <span className="opt-letter">{OPTION_LABELS[idx]}</span>
                        <span>{opt}</span>
                        {isCorrect && <span className="correct-badge">Correct</span>}
                      </div>
                      <div className="result-bar-track">
                        <div className="result-bar-fill" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="result-bar-count">
                        {count} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="stage-actions">
                {!isLastQuestion ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-lg"
                    disabled={busy}
                    onClick={handleStartNext}
                  >
                    <SkipForward size={18} />
                    Push Question {hostState.currentQuestionIndex + 2}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-lg"
                    disabled={busy}
                    onClick={handleFinishQuiz}
                  >
                    <Award size={18} />
                    Show Final Podium
                  </button>
                )}
              </div>
            </div>
          )}

          {hostState.status === 'FINISHED' && (
            <div className="card stage-card podium-card">
              <span className="eyebrow">QUIZ COMPLETE</span>
              <h2>Final Podium</h2>
              <div className="podium-grid">
                {hostState.players.slice(0, 3).map((p) => (
                  <div key={p.playerId} className={`podium-spot podium-rank-${p.rank}`}>
                    <div className="podium-rank">#{p.rank}</div>
                    <div className="podium-name">{p.name}</div>
                    <div className="podium-score">{p.score.toLocaleString()} pts</div>
                    <div className="podium-meta">{p.correctCount} correct</div>
                  </div>
                ))}
              </div>
              <div className="stage-actions">
                <button type="button" className="btn btn-primary" onClick={onExit}>
                  Start a New Quiz Room
                </button>
              </div>
            </div>
          )}
        </main>

        <aside className="host-sidebar">
          <Leaderboard
            players={hostState.players || []}
            title={hostState.status === 'LOBBY' ? 'Joined Players' : 'Live Leaderboard'}
          />
        </aside>
      </div>
    </div>
  );
}
