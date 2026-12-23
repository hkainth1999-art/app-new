import { getAuthTokens } from './api.js';
import { APP_CONFIG } from './config.js';

let socket = null;

export function connectSocket(handlers) {
  disconnectSocket();
  const { sessionToken } = getAuthTokens();
  const targetUrl = APP_CONFIG.SOCKET_URL || undefined;

  socket = io(targetUrl, {
    auth: { token: sessionToken },
    withCredentials: true,
    transports: ['websocket', 'polling']
  });

  for (const [event, fn] of Object.entries(handlers)) {
    socket.on(event, fn);
  }

  return socket;
}

export function getSocket() {
  return socket;
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
