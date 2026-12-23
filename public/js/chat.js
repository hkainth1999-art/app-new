import { apiFetch, resolveApiUrl } from './api.js';
import { getSocket } from './socket.js';
import { openLightbox } from './media.js';
import { createVoicePlayerElement } from './voice.js';
import { notifyIncomingMessage } from './notifications.js';

let currentUser = null;
let partnerUser = null;
let messages = [];
let hasMore = false;
let filterMode = 'all'; // 'all' | 'starred'
let searchQuery = '';
let replyTarget = null;
let editTarget = null;

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDateLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function tickText(status) {
  if (status === 'read') return '✓✓';
  if (status === 'delivered') return '✓✓';
  return '✓';
}

export function initChatState(user, partner) {
  currentUser = user;
  partnerUser = partner;
  messages = [];
  hasMore = false;
  filterMode = 'all';
  searchQuery = '';
  clearComposerState();
}

export function clearComposerState() {
  replyTarget = null;
  editTarget = null;
  const bar = document.getElementById('reply-bar');
  if (bar) bar.classList.add('hidden');
}

export function setFilterMode(mode) {
  filterMode = mode;
  return loadMessages({ reset: true });
}

export function setSearchQuery(q) {
  searchQuery = q;
  return loadMessages({ reset: true });
}

export async function loadMessages({ reset = false } = {}) {
  const params = new URLSearchParams({ limit: '30' });
  if (!reset && messages.length > 0) {
    params.set('before', String(messages[0].id));
  }
  if (filterMode === 'starred') params.set('starred', '1');
  if (searchQuery) params.set('q', searchQuery);

  const data = await apiFetch(`/api/messages?${params.toString()}`);
  hasMore = data.hasMore;

  if (reset) {
    messages = data.messages;
    renderAllMessages({ scrollToBottom: true });
  } else {
    const wrap = document.getElementById('messages-wrap');
    const prevHeight = wrap.scrollHeight;
    messages = [...data.messages, ...messages];
    renderAllMessages({ scrollToBottom: false });
    wrap.scrollTop = wrap.scrollHeight - prevHeight;
  }

  document.getElementById('load-older-btn').classList.toggle('hidden', !hasMore);
  markVisibleAsRead();
}

export async function loadPinnedMessage() {
  const { pinned } = await apiFetch('/api/messages/pinned');
  renderPinnedBanner(pinned);
}

export function renderPinnedBanner(pinned) {
  const banner = document.getElementById('pinned-banner');
  const text = document.getElementById('pinned-text');
  if (!pinned) {
    banner.classList.add('hidden');
    return;
  }
  text.textContent = `📌 ${pinned.content || (pinned.media ? pinned.media.originalName : 'Pinned message')}`;
  banner.classList.remove('hidden');
}

export function markVisibleAsRead() {
  const socket = getSocket();
  if (!socket || !currentUser || document.hidden) return;
  const unreadIds = messages
    .filter((m) => m.recipientId === currentUser.id && m.status !== 'read')
    .map((m) => m.id);
  if (unreadIds.length > 0) {
    socket.emit('message:read', { messageIds: unreadIds });
  }
}

function buildMessageElement(msg) {
  const isOut = msg.senderId === currentUser.id;
  const row = document.createElement('div');
  row.className = `msg-row ${isOut ? 'out' : 'in'}`;
  row.dataset.msgId = String(msg.id);

  const bubble = document.createElement('div');
  bubble.className = `msg-bubble${msg.type === 'miss_you' ? ' miss-you' : ''}`;

  if (msg.deletedForEveryone) {
    const em = document.createElement('em');
    em.style.opacity = '0.7';
    em.textContent = '🚫 This message was deleted';
    bubble.appendChild(em);
  } else {
    if (msg.replyTo) {
      const rq = document.createElement('div');
      rq.className = 'msg-reply-quote';
      const who = document.createElement('strong');
      who.textContent = `${msg.replyTo.senderName}: `;
      const snippet = document.createElement('span');
      snippet.textContent = (msg.replyTo.content || `[${msg.replyTo.type}]`).slice(0, 80);
      rq.append(who, snippet);
      bubble.appendChild(rq);
    }

    if (msg.forwardedFromId) {
      const fwd = document.createElement('div');
      fwd.style.cssText = 'font-size:0.72rem;opacity:0.75;margin-bottom:3px;';
      fwd.textContent = '↪ Forwarded';
      bubble.appendChild(fwd);
    }

    if (msg.media) {
      if (msg.type === 'voice') {
        bubble.appendChild(createVoicePlayerElement(msg.media));
      } else if (msg.media.mimeType.startsWith('image/')) {
        const img = document.createElement('img');
        img.src = resolveApiUrl(msg.media.url);
        img.alt = msg.media.originalName;
        img.loading = 'lazy';
        img.className = 'msg-media-img';
        img.addEventListener('click', () => openLightbox(resolveApiUrl(msg.media.url), msg.content || msg.media.originalName));
        bubble.appendChild(img);
      } else if (msg.media.mimeType.startsWith('video/')) {
        const vid = document.createElement('video');
        vid.src = resolveApiUrl(msg.media.url);
        vid.controls = true;
        vid.preload = 'metadata';
        vid.className = 'msg-media-video';
        bubble.appendChild(vid);
      } else if (msg.media.mimeType.startsWith('audio/')) {
        const aud = document.createElement('audio');
        aud.src = resolveApiUrl(msg.media.url);
        aud.controls = true;
        aud.preload = 'metadata';
        bubble.appendChild(aud);
      } else {
        const link = document.createElement('a');
        link.href = resolveApiUrl(msg.media.url);
        link.target = '_blank';
        link.rel = 'noopener';
        link.className = 'msg-file-card';
        link.textContent = `📄 ${msg.media.originalName}`;
        bubble.appendChild(link);
      }
    }

    if (msg.content) {
      const txt = document.createElement('div');
      txt.className = 'msg-text';
      txt.textContent = msg.content;
      bubble.appendChild(txt);
    }

    if (msg.linkPreview && msg.linkPreview.title) {
      const lp = document.createElement('a');
      lp.href = msg.linkPreview.url;
      lp.target = '_blank';
      lp.rel = 'noopener noreferrer';
      lp.className = 'link-preview';
      const title = document.createElement('strong');
      title.textContent = msg.linkPreview.title;
      const host = document.createElement('span');
      host.textContent = msg.linkPreview.hostname || '';
      lp.append(title, host);
      bubble.appendChild(lp);
    }
  }

  // Meta row (starred, edited, time, ticks, menu button)
  const meta = document.createElement('div');
  meta.className = 'msg-meta';

  if (msg.isStarred) {
    const star = document.createElement('span');
    star.textContent = '⭐';
    meta.appendChild(star);
  }
  if (msg.isEdited && !msg.deletedForEveryone) {
    const ed = document.createElement('span');
    ed.textContent = 'edited';
    meta.appendChild(ed);
  }
  const time = document.createElement('span');
  time.textContent = formatTime(msg.createdAt);
  meta.appendChild(time);

  if (isOut) {
    const tick = document.createElement('span');
    tick.textContent = tickText(msg.status);
    tick.style.color = msg.status === 'read' ? '#38bdf8' : 'inherit';
    tick.setAttribute('aria-label', `Status: ${msg.status}`);
    meta.appendChild(tick);
  }

  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'msg-actions-trigger';
  menuBtn.textContent = '▾';
  menuBtn.setAttribute('aria-label', 'Message actions');
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openMessageContextMenu(e.clientX, e.clientY, msg);
  });
  meta.appendChild(menuBtn);

  bubble.appendChild(meta);
  row.appendChild(bubble);

  // Reactions
  if (msg.reactions && msg.reactions.length > 0) {
    const rWrap = document.createElement('div');
    rWrap.className = 'msg-reactions';
    const grouped = new Map();
    for (const r of msg.reactions) {
      grouped.set(r.emoji, (grouped.get(r.emoji) || 0) + 1);
    }
    for (const [emoji, count] of grouped.entries()) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'reaction-chip';
      chip.textContent = count > 1 ? `${emoji} ${count}` : emoji;
      chip.addEventListener('click', () => {
        getSocket()?.emit('message:react', { messageId: msg.id, emoji });
      });
      rWrap.appendChild(chip);
    }
    row.appendChild(rWrap);
  }

  return row;
}

export function renderAllMessages({ scrollToBottom = false } = {}) {
  const list = document.getElementById('messages-list');
  list.textContent = '';

  let lastDate = '';
  const frag = document.createDocumentFragment();

  for (const msg of messages) {
    const label = formatDateLabel(msg.createdAt);
    if (label !== lastDate) {
      lastDate = label;
      const sep = document.createElement('div');
      sep.className = 'date-sep';
      sep.textContent = label;
      frag.appendChild(sep);
    }
    frag.appendChild(buildMessageElement(msg));
  }

  list.appendChild(frag);
  if (scrollToBottom) {
    const wrap = document.getElementById('messages-wrap');
    wrap.scrollTop = wrap.scrollHeight;
  }
}

function openMessageContextMenu(x, y, msg) {
  const menu = document.getElementById('context-menu');
  menu.textContent = '';

  const socket = getSocket();
  const isOut = msg.senderId === currentUser.id;

  const addAction = (label, fn) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      menu.classList.add('hidden');
      fn();
    });
    menu.appendChild(btn);
  };

  // Quick reactions row
  const reactRow = document.createElement('div');
  reactRow.style.cssText = 'display:flex;gap:4px;padding:4px 6px;border-bottom:1px solid var(--border);';
  for (const em of ['❤️', '😂', '🥹', '👍', '🔥']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText = 'padding:4px;min-height:32px;font-size:1.1rem;';
    b.textContent = em;
    b.addEventListener('click', () => {
      menu.classList.add('hidden');
      socket?.emit('message:react', { messageId: msg.id, emoji: em });
    });
    reactRow.appendChild(b);
  }
  menu.appendChild(reactRow);

  if (!msg.deletedForEveryone) {
    addAction('↩️ Reply', () => {
      replyTarget = msg;
      editTarget = null;
      const bar = document.getElementById('reply-bar');
      document.getElementById('reply-bar-text').textContent = `Replying to: ${(msg.content || msg.media?.originalName || msg.type).slice(0, 50)}`;
      bar.classList.remove('hidden');
      document.getElementById('msg-input').focus();
    });

    if (msg.content) {
      addAction('📋 Copy text', () => navigator.clipboard?.writeText(msg.content).catch(() => {}));
    }

    addAction('↪️ Forward', () => {
      socket?.emit('message:send', {
        type: msg.type === 'miss_you' ? 'text' : msg.type,
        content: msg.content,
        mediaId: msg.media?.id || null,
        forwardedFromId: msg.id
      });
    });

    addAction(msg.isStarred ? '☆ Unstar' : '⭐ Star', () => {
      socket?.emit('message:star', { messageId: msg.id });
    });

    addAction(msg.isPinned ? '📌 Unpin' : '📌 Pin', () => {
      socket?.emit('message:pin', { messageId: msg.id });
    });

    if (isOut && msg.type === 'text') {
      addAction('✏️ Edit', () => {
        editTarget = msg;
        replyTarget = null;
        const bar = document.getElementById('reply-bar');
        document.getElementById('reply-bar-text').textContent = `Editing message`;
        bar.classList.remove('hidden');
        const input = document.getElementById('msg-input');
        input.value = msg.content || '';
        input.dispatchEvent(new Event('input'));
        input.focus();
      });
    }
  }

  addAction('🗑️ Delete for me', () => {
    socket?.emit('message:delete', { messageId: msg.id, scope: 'me' });
  });

  if (isOut && !msg.deletedForEveryone) {
    addAction('🚫 Delete for everyone', () => {
      socket?.emit('message:delete', { messageId: msg.id, scope: 'everyone' });
    });
  }

  const left = Math.min(x, window.innerWidth - 190);
  const top = Math.min(y, window.innerHeight - 320);
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.classList.remove('hidden');
}

export async function sendComposerMessage(text) {
  const socket = getSocket();
  if (!socket || !text.trim()) return;

  if (editTarget) {
    socket.emit('message:edit', { messageId: editTarget.id, content: text.trim() });
    clearComposerState();
    return;
  }

  // Optional link preview detection
  let linkPreview = null;
  const urlMatch = text.match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    try {
      const res = await apiFetch(`/api/link-preview?url=${encodeURIComponent(urlMatch[0])}`);
      linkPreview = res.preview || null;
    } catch {
      linkPreview = null;
    }
  }

  socket.emit('message:send', {
    clientMsgId: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    type: 'text',
    content: text.trim(),
    replyToId: replyTarget ? replyTarget.id : null,
    linkPreview
  });
  clearComposerState();
}

export function triggerHeartBurst() {
  if (document.body.classList.contains('lite-mode')) return;
  const emojis = ['💖', '💗', '💓', '✨', '💕'];
  for (let i = 0; i < 7; i++) {
    const el = document.createElement('span');
    el.className = 'heart-burst';
    el.textContent = emojis[i % emojis.length];
    el.style.setProperty('--bx', `${Math.round((Math.random() - 0.5) * 200)}px`);
    el.style.animationDelay = `${i * 70}ms`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1500);
  }
}

export function handleIncomingMessage(msg) {
  messages.push(msg);
  renderAllMessages({ scrollToBottom: true });

  if (msg.type === 'miss_you') {
    triggerHeartBurst();
  }

  if (msg.senderId !== currentUser.id) {
    notifyIncomingMessage(partnerUser?.displayName || 'Partner', msg.content || `Sent a ${msg.type}`);
    markVisibleAsRead();
  }
}

export function handleStatusBulk({ ids, status }) {
  const idSet = new Set(ids);
  let changed = false;
  for (const m of messages) {
    if (idSet.has(m.id)) {
      m.status = status;
      changed = true;
    }
  }
  if (changed) renderAllMessages();
}

export function handleMessageEdited({ id, content, isEdited, updatedAt }) {
  const m = messages.find((x) => x.id === id);
  if (m) {
    m.content = content;
    m.isEdited = isEdited;
    m.updatedAt = updatedAt;
    renderAllMessages();
  }
}

export function handleMessageDeleted({ id, scope }) {
  if (scope === 'me') {
    messages = messages.filter((x) => x.id !== id);
  } else {
    const m = messages.find((x) => x.id === id);
    if (m) {
      m.deletedForEveryone = true;
      m.content = null;
      m.media = null;
    }
  }
  renderAllMessages();
}

export function handleReactionsUpdated({ messageId, reactions }) {
  const m = messages.find((x) => x.id === messageId);
  if (m) {
    m.reactions = reactions;
    renderAllMessages();
  }
}

export function handleStarred({ messageId, isStarred }) {
  const m = messages.find((x) => x.id === messageId);
  if (m) {
    m.isStarred = isStarred;
    renderAllMessages();
  }
}

export function handleExpiredMessages({ ids }) {
  const idSet = new Set(ids);
  messages = messages.filter((m) => !idSet.has(m.id));
  renderAllMessages();
}
