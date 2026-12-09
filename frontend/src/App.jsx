import { useEffect, useState } from 'react';
import { Zap, Users, Radio, ArrowRight, RotateCcw } from 'lucide-react';
import { API_BASE, createQuizSocket } from './utils/socket';
import {
  clearHostSession,
  clearPlayerSession,
  loadHostSession,
  loadPlayerSession,
  saveHostSession,
  savePlayerSession,
} from './utils/storage';
import { HostDashboard } from './components/HostDashboard';
import { PlayerDashboard } from './components/PlayerDashboard';

export function App() {
  const [socket, setSocket] = useState(null);

  const [activeRole, setActiveRole] = useState(null); // 'host' | 'player' | null
  const [session, setSession] = useState(null);

  // Join form
  const [roomCodeInput, setRoomCodeInput] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || '').toUpperCase();
  });
  const [playerNameInput, setPlayerNameInput] = useState('');
  const [quizTitleInput, setQuizTitleInput] = useState('9 PM Live Quiz Show');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [savedPlayer] = useState(() => loadPlayerSession());
  const [savedHost] = useState(() => loadHostSession());

  useEffect(() => {
    const s = createQuizSocket();
    setSocket(s);
    return () => {
      s.disconnect();
    };
  }, []);

  // If user opened an invite link (?room=XYZ) and already has a saved player session for that room,
  // auto-resume it immediately.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const linkRoom = (params.get('room') || '').trim().toUpperCase();
    if (linkRoom && savedPlayer && savedPlayer.roomCode === linkRoom) {
      setSession(savedPlayer);
      setActiveRole('player');
    }
  }, [savedPlayer]);

  const handleJoinQuiz = async (e) => {
    e.preventDefault();
    const cleanCode = roomCodeInput.trim().toUpperCase();
    const cleanName = playerNameInput.trim();

    if (!cleanCode) {
      setErrorMsg('Please enter a room code.');
      return;
    }
    if (!cleanName) {
      setErrorMsg('Please enter your display name.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/api/rooms/${encodeURIComponent(cleanCode)}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Quiz room not found.');
      }

      const existingSameRoom =
        savedPlayer && savedPlayer.roomCode === cleanCode ? savedPlayer : null;

      const playerSession = {
        roomCode: cleanCode,
        name: cleanName,
        playerId: existingSameRoom?.playerId || null,
        sessionToken: existingSameRoom?.sessionToken || null,
      };
      savePlayerSession(playerSession);
      setSession(playerSession);
      setActiveRole('player');
    } catch (err) {
      setErrorMsg(err.message || 'Unable to connect to quiz server.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');

    try {
      const res = await fetch(`${API_BASE}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: quizTitleInput.trim() || '9 PM Live Quiz Show',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create quiz room.');
      }

      const hostSession = {
        roomCode: data.roomCode,
        hostToken: data.hostToken,
        title: data.title,
      };
      saveHostSession(hostSession);
      setSession(hostSession);
      setActiveRole('host');
    } catch (err) {
      setErrorMsg(err.message || 'Unable to create room.');
    } finally {
      setLoading(false);
    }
  };

  const handleResumePlayer = () => {
    if (!savedPlayer) return;
    setSession(savedPlayer);
    setActiveRole('player');
  };

  const handleResumeHost = () => {
    if (!savedHost) return;
    setSession(savedHost);
    setActiveRole('host');
  };

  const handleExit = () => {
    if (activeRole === 'player') {
      clearPlayerSession();
    } else if (activeRole === 'host') {
      clearHostSession();
    }
    setActiveRole(null);
    setSession(null);
    setErrorMsg('');
  };

  if (activeRole === 'host' && session && socket) {
    return <HostDashboard socket={socket} initialSession={session} onExit={handleExit} />;
  }

  if (activeRole === 'player' && session && socket) {
    return <PlayerDashboard socket={socket} initialSession={session} onExit={handleExit} />;
  }

  return (
    <div className="landing-shell">
      <header className="hero">
        <div className="brand-pill">
          <Zap size={16} />
          <span>PulseQuiz • 9 PM Live Trivia</span>
        </div>
        <h1>Real-Time Live Quiz Show</h1>
        <p className="hero-subtitle">
          Synchronized 10-second questions, server-enforced deadlines, speed-based scoring,
          live leaderboards, and instant reconnect recovery.
        </p>
      </header>

      {(savedPlayer || savedHost) && (
        <div className="resume-bar card">
          <span>Previous session available:</span>
          <div className="resume-actions">
            {savedPlayer && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={handleResumePlayer}
              >
                <RotateCcw size={14} />
                Rejoin {savedPlayer.roomCode} as {savedPlayer.name}
              </button>
            )}
            {savedHost && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={handleResumeHost}
              >
                <RotateCcw size={14} />
                Resume Hosting {savedHost.roomCode}
              </button>
            )}
          </div>
        </div>
      )}

      {errorMsg && <div className="error-banner landing-error">{errorMsg}</div>}

      <div className="landing-grid">
        <section className="card landing-card">
          <div className="card-icon card-icon-player">
            <Users size={22} />
          </div>
          <h2>Join as Player</h2>
          <p className="muted-text">
            Enter the room code shared by your host and compete on the live leaderboard.
          </p>
          <form onSubmit={handleJoinQuiz} className="stack-form">
            <label className="field-label">
              Room Code
              <input
                type="text"
                className="input input-code"
                placeholder="e.g. K7M4P9"
                maxLength={8}
                value={roomCodeInput}
                onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                required
              />
            </label>
            <label className="field-label">
              Your Display Name
              <input
                type="text"
                className="input"
                placeholder="e.g. Alex"
                maxLength={24}
                value={playerNameInput}
                onChange={(e) => setPlayerNameInput(e.target.value)}
                required
              />
            </label>
            <button type="submit" className="btn btn-primary btn-lg" disabled={loading}>
              Join Live Quiz
              <ArrowRight size={18} />
            </button>
          </form>
        </section>

        <section className="card landing-card">
          <div className="card-icon card-icon-host">
            <Radio size={22} />
          </div>
          <h2>Host a Quiz</h2>
          <p className="muted-text">
            Launch a room with preloaded questions (or add your own) and push them live.
          </p>
          <form onSubmit={handleCreateRoom} className="stack-form">
            <label className="field-label">
              Quiz Show Title
              <input
                type="text"
                className="input"
                placeholder="9 PM Live Quiz Show"
                maxLength={80}
                value={quizTitleInput}
                onChange={(e) => setQuizTitleInput(e.target.value)}
              />
            </label>
            <div className="host-feature-notes">
              <span>• 10-second strict server timer per question</span>
              <span>• Duplicate &amp; late answers automatically blocked</span>
              <span>• Automatic player state restore on reconnect</span>
            </div>
            <button type="submit" className="btn btn-secondary btn-lg" disabled={loading}>
              Create Quiz Room
              <ArrowRight size={18} />
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

export default App;
