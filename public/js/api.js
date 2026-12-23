import { APP_CONFIG } from './config.js';

const state = {
  sessionToken: sessionStorage.getItem('duo_token') || null,
  csrfToken: sessionStorage.getItem('duo_csrf') || null
};

export function resolveApiUrl(path) {
  if (!path || path.startsWith('http://') || path.startsWith('https://')) return path;
  const base = (APP_CONFIG.API_BASE_URL || '').replace(/\/$/, '');
  return `${base}${path}`;
}

export function setAuthTokens(sessionToken, csrfToken) {
  state.sessionToken = sessionToken;
  state.csrfToken = csrfToken;
  if (sessionToken) sessionStorage.setItem('duo_token', sessionToken);
  else sessionStorage.removeItem('duo_token');
  if (csrfToken) sessionStorage.setItem('duo_csrf', csrfToken);
  else sessionStorage.removeItem('duo_csrf');
}

export function getAuthTokens() {
  return { ...state };
}

export async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.sessionToken) {
    headers.set('Authorization', `Bearer ${state.sessionToken}`);
  }
  if (state.csrfToken && options.method && !['GET', 'HEAD', 'OPTIONS'].includes(options.method.toUpperCase())) {
    headers.set('X-CSRF-Token', state.csrfToken);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(resolveApiUrl(url), {
    ...options,
    headers,
    credentials: 'include'
  });

  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
