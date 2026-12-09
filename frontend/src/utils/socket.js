import { io } from 'socket.io-client';

const defaultBackendUrl =
  typeof window !== 'undefined'
    ? `${window.location.protocol}//${window.location.hostname}:4000`
    : 'http://localhost:4000';

const API_BASE = import.meta.env.VITE_API_URL || defaultBackendUrl;
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || defaultBackendUrl;

export { API_BASE, SOCKET_URL };

export function createQuizSocket() {
  return io(SOCKET_URL, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 3000,
    timeout: 8000,
  });
}

export function emitWithAck(socket, event, payload) {
  return new Promise((resolve) => {
    socket.timeout(6000).emit(event, payload, (err, res) => {
      if (err) {
        resolve({ ok: false, code: 'NETWORK_TIMEOUT', error: 'Connection timed out. Retrying...' });
        return;
      }
      resolve(res || { ok: false, error: 'No response from server.' });
    });
  });
}
