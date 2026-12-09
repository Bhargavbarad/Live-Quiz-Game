const PLAYER_KEY = 'pulsequiz_player_session';
const HOST_KEY = 'pulsequiz_host_session';

export function savePlayerSession(session) {
  try {
    localStorage.setItem(PLAYER_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPlayerSession() {
  try {
    const raw = localStorage.getItem(PLAYER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearPlayerSession() {
  try {
    localStorage.removeItem(PLAYER_KEY);
  } catch {
    // Ignore
  }
}

export function saveHostSession(session) {
  try {
    localStorage.setItem(HOST_KEY, JSON.stringify(session));
  } catch {
    // Ignore
  }
}

export function loadHostSession() {
  try {
    const raw = localStorage.getItem(HOST_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearHostSession() {
  try {
    localStorage.removeItem(HOST_KEY);
  } catch {
    // Ignore
  }
}
