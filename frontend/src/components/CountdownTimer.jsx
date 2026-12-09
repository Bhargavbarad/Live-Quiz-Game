import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

export function CountdownTimer({ questionEndsAt, durationMs = 10000, clockOffsetMs = 0 }) {
  const [remainingMs, setRemainingMs] = useState(() => {
    if (!questionEndsAt) return 0;
    return Math.max(0, questionEndsAt - (Date.now() + clockOffsetMs));
  });

  useEffect(() => {
    if (!questionEndsAt) {
      setRemainingMs(0);
      return undefined;
    }

    const update = () => {
      const serverNow = Date.now() + clockOffsetMs;
      setRemainingMs(Math.max(0, questionEndsAt - serverNow));
    };

    update();
    const interval = setInterval(update, 50);
    return () => clearInterval(interval);
  }, [questionEndsAt, clockOffsetMs]);

  const safeDuration = Math.max(1000, durationMs);
  const progressPct = Math.min(100, Math.max(0, (remainingMs / safeDuration) * 100));
  const secondsDisplay = (remainingMs / 1000).toFixed(1);
  const isUrgent = remainingMs <= 3000;

  return (
    <div className={`timer-box ${isUrgent ? 'timer-urgent' : ''}`}>
      <div className="timer-header">
        <span className="timer-label">
          <Clock size={16} />
          Time Remaining
        </span>
        <span className="timer-seconds">{secondsDisplay}s</span>
      </div>
      <div className="timer-track">
        <div className="timer-fill" style={{ width: `${progressPct}%` }} />
      </div>
    </div>
  );
}
