import { apiFetch, getAuthTokens, resolveApiUrl, setAuthTokens } from './api.js';
import { connectSocket, disconnectSocket, getSocket } from './socket.js';
import {
  initChatState,
  loadMessages,
  loadPinnedMessage,
  markVisibleAsRead,
  renderPinnedBanner,
  sendComposerMessage,
  setFilterMode,
  setSearchQuery,
  clearComposerState,
  handleIncomingMessage,
  handleStatusBulk,
  handleMessageEdited,
  handleMessageDeleted,
  handleReactionsUpdated,
  handleStarred,
  handleExpiredMessages
} from './chat.js';
import { uploadMediaFile, openMemoriesGallery } from './media.js';
import { initVoiceRecorder } from './voice.js';
import { initEmojiPicker } from './emoji.js';
import {
  applyPreferences,
  detectLowEndDevice,
  formatLastSeen,
  getPreferences,
  loadCoupleState,
  openAddDateModal,
  openPreferencesModal,
  openProfileModal,
  renderSpecialDates
} from './couple.js';
import { requestNotificationPermission } from './notifications.js';

let idleTimer = null;
let typingTimeout = null;
let currentIdleTimeoutMs = 30 * 60 * 1000;
let partnerState = null;

// Register Service Worker (app shell only)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Auto-enable Lite mode on low-end devices
if (detectLowEndDevice()) {
  applyPreferences({ liteMode: true });
}

// CSS-only 3D tilt on login card
function setupLogin3DTilt() {
  const card = document.getElementById('login-card');
  const stage = document.getElementById('login-view');
  if (!card || !stage) return;

  let raf = null;
  stage.addEventListener('pointermove', (e) => {
    if (document.body.classList.contains('lite-mode')) return;
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const rect = card.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      const rotX = (-y * 10).toFixed(2);
      const rotY = (x * 10).toFixed(2);
      card.style.transform = `rotateX(${rotX}deg) rotateY(${rotY}deg)`;
    });
  });

  stage.addEventListener('pointerleave', () => {
    card.style.transform = 'rotateX(0deg) rotateY(0deg)';
  });
}

function resetIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  if (!getAuthTokens().sessionToken) return;
  idleTimer = setTimeout(() => {
    performLogout();
  }, currentIdleTimeoutMs);
}

function updatePartnerStatusUI() {
  const el = document.getElementById('partner-status');
  if (!el || !partnerState) return;
  if (partnerState.isTyping) {
    el.textContent = 'typing...';
    el.className = 'partner-status online';
  } else {
    el.textContent = formatLastSeen(
      partnerState.isOnline,
      partnerState.lastSeenAt,
      partnerState.showLastSeen !== false
    );
    el.className = partnerState.isOnline && partnerState.showLastSeen !== false
      ? 'partner-status online'
      : 'partner-status';
  }
}

async function enterChatApp({ user, partner, idleTimeoutMs }) {
  currentIdleTimeoutMs = idleTimeoutMs || 30 * 60 * 1000;
  partnerState = partner ? { ...partner, isTyping: false } : null;

  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');

  document.getElementById('my-name').textContent = user.displayName;
  const myAv = document.getElementById('my-avatar');
  myAv.textContent = user.displayName[0].toUpperCase();
  myAv.style.background = user.avatarColor;

  if (partnerState) {
    document.getElementById('partner-name').textContent = partnerState.displayName;
    const pAv = document.getElementById('partner-avatar');
    pAv.textContent = partnerState.displayName[0].toUpperCase();
    pAv.style.background = partnerState.avatarColor;
    updatePartnerStatusUI();
  }

  initChatState(user, partnerState);
  await Promise.all([loadCoupleState(), loadMessages({ reset: true }), loadPinnedMessage()]);
  requestNotificationPermission();
  resetIdleTimer();

  connectSocket({
    'presence:update': ({ userId, isOnline, lastSeenAt, showLastSeen }) => {
      if (partnerState && partnerState.id === userId) {
        partnerState.isOnline = isOnline;
        partnerState.lastSeenAt = lastSeenAt;
        if (showLastSeen !== undefined) partnerState.showLastSeen = showLastSeen;
        updatePartnerStatusUI();
      }
    },
    'profile:updated': (p) => {
      if (partnerState && partnerState.id === p.userId) {
        partnerState.displayName = p.displayName;
        partnerState.bioStatus = p.bioStatus;
        partnerState.showLastSeen = p.showLastSeen;
        partnerState.isOnline = p.isOnline;
        partnerState.lastSeenAt = p.lastSeenAt;
        document.getElementById('partner-name').textContent = p.displayName;
        document.getElementById('partner-avatar').textContent = p.displayName[0].toUpperCase();
        updatePartnerStatusUI();
      }
    },
    'typing:update': ({ userId, isTyping }) => {
      if (partnerState && partnerState.id === userId) {
        partnerState.isTyping = isTyping;
        updatePartnerStatusUI();
      }
    },
    'message:new': handleIncomingMessage,
    'message:status_bulk': handleStatusBulk,
    'message:edited': handleMessageEdited,
    'message:deleted': handleMessageDeleted,
    'message:reactions_updated': handleReactionsUpdated,
    'message:starred': handleStarred,
    'message:pinned_updated': ({ pinned }) => renderPinnedBanner(pinned),
    'message:expired': handleExpiredMessages,
    'couple:dates_updated': async () => {
      const data = await apiFetch('/api/couple/state');
      renderSpecialDates(data.specialDates);
    },
    'couple:disappearing_updated': ({ disappearingSeconds }) => {
      document.getElementById('disappearing-select').value = String(disappearingSeconds);
    },
    disconnect: (reason) => {
      if (reason === 'io server disconnect') {
        showLoginView();
      }
    }
  });
}

function showLoginView() {
  disconnectSocket();
  setAuthTokens(null, null);
  if (idleTimer) clearTimeout(idleTimer);
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-view').classList.remove('hidden');
}

async function performLogout() {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ignore errors during logout
  }
  showLoginView();
}

// Auto-logout when tab/browser closes using navigator.sendBeacon
function setupBeaconLogout() {
  const sendLogoutBeacon = () => {
    const { csrfToken } = getAuthTokens();
    if (!csrfToken || !navigator.sendBeacon) return;
    const blob = new Blob([JSON.stringify({ csrfToken })], { type: 'application/json' });
    navigator.sendBeacon(resolveApiUrl('/api/auth/beacon-logout'), blob);
    setAuthTokens(null, null);
  };

  window.addEventListener('pagehide', sendLogoutBeacon);
  window.addEventListener('beforeunload', sendLogoutBeacon);
}

function setupEventListeners() {
  // Login form
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('login-error');
    errBox.classList.add('hidden');

    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;

    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password })
      });
      setAuthTokens(data.sessionToken, data.csrfToken);
      document.getElementById('login-password').value = '';
      await enterChatApp(data);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  });

  // Login Lite mode toggle
  const loginLiteBtn = document.getElementById('login-lite-toggle');
  const syncLiteLabel = () => {
    const isLite = document.body.classList.contains('lite-mode');
    loginLiteBtn.textContent = `Lite Mode: ${isLite ? 'On' : 'Off'}`;
  };
  syncLiteLabel();
  loginLiteBtn.addEventListener('click', () => {
    const next = !document.body.classList.contains('lite-mode');
    applyPreferences({ liteMode: next });
    syncLiteLabel();
  });

  // Logout & idle activity
  document.getElementById('logout-btn').addEventListener('click', performLogout);
  for (const ev of ['pointerdown', 'keydown', 'scroll']) {
    window.addEventListener(ev, resetIdleTimer, { passive: true });
  }

  // Mobile sidebar drawer
  const sidebar = document.getElementById('sidebar');
  document.getElementById('mobile-menu-btn').addEventListener('click', () => {
    sidebar.classList.toggle('open');
  });

  // Navigation pills
  const setActiveNav = (id) => {
    for (const el of document.querySelectorAll('.nav-pill')) el.classList.remove('active');
    document.getElementById(id).classList.add('active');
    sidebar.classList.remove('open');
  };

  document.getElementById('nav-all').addEventListener('click', () => {
    setActiveNav('nav-all');
    setFilterMode('all');
  });
  document.getElementById('nav-starred').addEventListener('click', () => {
    setActiveNav('nav-starred');
    setFilterMode('starred');
  });
  document.getElementById('nav-memories').addEventListener('click', () => {
    sidebar.classList.remove('open');
    openMemoriesGallery();
  });
  document.getElementById('nav-profile').addEventListener('click', () => {
    sidebar.classList.remove('open');
    openProfileModal('me', {
      onMyProfileUpdated: (p) => {
        document.getElementById('my-name').textContent = p.displayName;
        document.getElementById('my-avatar').textContent = p.displayName[0].toUpperCase();
      }
    });
  });
  document.getElementById('partner-profile-btn').addEventListener('click', () => {
    openProfileModal('partner');
  });
  document.getElementById('nav-settings').addEventListener('click', () => {
    sidebar.classList.remove('open');
    openPreferencesModal();
  });

  document.getElementById('add-date-btn').addEventListener('click', openAddDateModal);

  // Disappearing timer
  document.getElementById('disappearing-select').addEventListener('change', async (e) => {
    await apiFetch('/api/couple/settings', {
      method: 'PATCH',
      body: JSON.stringify({ disappearingSeconds: Number(e.target.value) })
    });
  });

  // Miss you quick-send
  document.getElementById('miss-you-btn').addEventListener('click', () => {
    getSocket()?.emit('message:send', {
      type: 'miss_you',
      content: '💗 Thinking of you & missing you!'
    });
    sidebar.classList.remove('open');
  });

  // Quick theme toggle
  document.getElementById('theme-quick-btn').addEventListener('click', async () => {
    const nextTheme = getPreferences().theme === 'dark' ? 'light' : 'dark';
    applyPreferences({ theme: nextTheme });
    await apiFetch('/api/couple/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ theme: nextTheme })
    }).catch(() => {});
  });

  // Search bar (debounced)
  const searchBar = document.getElementById('search-bar');
  const searchInput = document.getElementById('search-input');
  document.getElementById('search-toggle-btn').addEventListener('click', () => {
    searchBar.classList.toggle('hidden');
    if (!searchBar.classList.contains('hidden')) searchInput.focus();
  });
  let searchDebounce = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => setSearchQuery(searchInput.value.trim()), 260);
  });
  document.getElementById('search-clear-btn').addEventListener('click', () => {
    searchInput.value = '';
    setSearchQuery('');
    searchBar.classList.add('hidden');
  });

  // Unpin
  document.getElementById('unpin-btn').addEventListener('click', () => {
    getSocket()?.emit('message:pin', { messageId: 0 });
  });

  // Infinite scroll & scroll-to-bottom FAB
  const wrap = document.getElementById('messages-wrap');
  const scrollBtn = document.getElementById('scroll-bottom-btn');
  document.getElementById('load-older-btn').addEventListener('click', () => loadMessages({ reset: false }));
  wrap.addEventListener('scroll', () => {
    const nearBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 140;
    scrollBtn.classList.toggle('hidden', nearBottom);
    if (wrap.scrollTop < 40 && !document.getElementById('load-older-btn').classList.contains('hidden')) {
      loadMessages({ reset: false });
    }
  });
  scrollBtn.addEventListener('click', () => {
    wrap.scrollTop = wrap.scrollHeight;
  });

  // Composer input, typing indicator, send
  const msgInput = document.getElementById('msg-input');
  const sendBtn = document.getElementById('send-btn');
  const voiceBtn = document.getElementById('voice-btn');

  const syncSendButton = () => {
    const hasText = msgInput.value.trim().length > 0;
    sendBtn.classList.toggle('hidden', !hasText);
    voiceBtn.classList.toggle('hidden', hasText);
    msgInput.style.height = 'auto';
    msgInput.style.height = `${Math.min(msgInput.scrollHeight, 130)}px`;
  };

  msgInput.addEventListener('input', () => {
    syncSendButton();
    const socket = getSocket();
    if (!socket) return;
    socket.emit('typing:start');
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => socket.emit('typing:stop'), 1500);
  });

  const handleSend = async () => {
    const text = msgInput.value;
    if (!text.trim()) return;
    msgInput.value = '';
    syncSendButton();
    getSocket()?.emit('typing:stop');
    await sendComposerMessage(text);
  };

  sendBtn.addEventListener('click', handleSend);
  msgInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });

  document.getElementById('reply-cancel-btn').addEventListener('click', clearComposerState);

  // File upload
  const fileInput = document.getElementById('file-input');
  document.getElementById('attach-btn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const media = await uploadMediaFile(file);
      getSocket()?.emit('message:send', {
        type: media.category,
        content: null,
        mediaId: media.id
      });
    } catch (err) {
      alert(err.message);
    }
  });

  // Voice recorder
  initVoiceRecorder({
    onRecorded: (media) => {
      getSocket()?.emit('message:send', {
        type: 'voice',
        content: null,
        mediaId: media.id
      });
    }
  });

  // Emoji picker (lazy initialized on first open)
  const emojiPopover = document.getElementById('emoji-popover');
  document.getElementById('emoji-toggle-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = emojiPopover.classList.contains('hidden');
    emojiPopover.classList.toggle('hidden');
    if (willOpen) {
      initEmojiPicker({
        popover: emojiPopover,
        searchInput: document.getElementById('emoji-search'),
        catsContainer: document.getElementById('emoji-cats'),
        gridContainer: document.getElementById('emoji-grid'),
        onSelect: (emoji) => {
          msgInput.value += emoji;
          syncSendButton();
          msgInput.focus();
        }
      });
    }
  });

  // Close popovers/menus/modals on outside click or Escape
  document.addEventListener('click', (e) => {
    const menu = document.getElementById('context-menu');
    if (!menu.contains(e.target)) menu.classList.add('hidden');
    if (!emojiPopover.contains(e.target) && e.target.id !== 'emoji-toggle-btn') {
      emojiPopover.classList.add('hidden');
    }
  });

  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') e.target.classList.add('hidden');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.getElementById('modal-backdrop').classList.add('hidden');
      document.getElementById('context-menu').classList.add('hidden');
      emojiPopover.classList.add('hidden');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) markVisibleAsRead();
  });
}

// Bootstrap
setupLogin3DTilt();
setupBeaconLogout();
setupEventListeners();

// Attempt session restore if still open in same browser session
(async () => {
  try {
    const me = await apiFetch('/api/auth/me');
    if (me && me.user) {
      setAuthTokens(getAuthTokens().sessionToken, me.csrfToken);
      await enterChatApp(me);
    }
  } catch {
    showLoginView();
  }
})();
