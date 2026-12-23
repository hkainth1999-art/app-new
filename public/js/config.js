// Backend connection config for Netlify / split-origin deployments.
// When using Netlify's proxy in netlify.toml (recommended), leave API_BASE_URL as ''.
// Set SOCKET_URL to your persistent Node.js backend (e.g. 'https://duo-backend.onrender.com')
// because Netlify does not host persistent WebSocket servers.
export const APP_CONFIG = {
  API_BASE_URL: '',
  SOCKET_URL: ''
};
