import { Trophy, Flame, Wifi, WifiOff } from 'lucide-react';

export function Leaderboard({ players = [], currentPlayerId = null, title = 'Live Leaderboard' }) {
  if (!players.length) {
    return (
      <div className="card leaderboard-card">
        <div className="section-heading">
          <Trophy size={18} className="accent-gold" />
          <h3>{title}</h3>
        </div>
        <p className="muted-text">No players have joined yet.</p>
      </div>
    );
  }

  return (
    <div className="card leaderboard-card">
      <div className="section-heading">
        <Trophy size={18} className="accent-gold" />
        <h3>{title}</h3>
        <span className="badge badge-subtle">{players.length} players</span>
      </div>

      <div className="leaderboard-list">
        {players.map((p) => {
          const isMe = currentPlayerId && p.playerId === currentPlayerId;
          const medalClass =
            p.rank === 1
              ? 'rank-gold'
              : p.rank === 2
              ? 'rank-silver'
              : p.rank === 3
              ? 'rank-bronze'
              : '';

          return (
            <div
              key={p.playerId}
              className={`leaderboard-row ${isMe ? 'leaderboard-row-me' : ''}`}
            >
              <div className="leaderboard-left">
                <span className={`rank-pill ${medalClass}`}>#{p.rank}</span>
                <span className="player-name-text">
                  {p.name}
                  {isMe && <span className="you-tag">You</span>}
                </span>
                {p.streak >= 2 && (
                  <span className="streak-pill" title={`${p.streak} correct in a row`}>
                    <Flame size={12} />
                    {p.streak}
                  </span>
                )}
              </div>

              <div className="leaderboard-right">
                {p.lastPointsEarned > 0 && (
                  <span className="delta-pts">+{p.lastPointsEarned}</span>
                )}
                <span className="score-pts">{p.score.toLocaleString()} pts</span>
                <span
                  className={`conn-dot ${p.connected ? 'conn-online' : 'conn-offline'}`}
                  title={p.connected ? 'Online' : 'Reconnecting'}
                >
                  {p.connected ? <Wifi size={12} /> : <WifiOff size={12} />}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
