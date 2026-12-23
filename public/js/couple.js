import { apiFetch } from './api.js';
import { setSoundEnabled } from './notifications.js';

let currentPrefs = {
  theme: 'light',
  accentColor: '#e11d48',
  wallpaper: 'none',
  liteMode: false,
  soundEnabled: true
};

export function detectLowEndDevice() {
  const lowCores = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4;
  const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  return lowCores || lowMem || Boolean(reducedMotion);
}

export function applyPreferences(prefs) {
  currentPrefs = { ...currentPrefs, ...prefs };
  document.documentElement.setAttribute('data-theme', currentPrefs.theme);
  document.documentElement.setAttribute('data-wallpaper', currentPrefs.wallpaper);
  document.documentElement.style.setProperty('--accent', currentPrefs.accentColor);
  document.body.classList.toggle('lite-mode', Boolean(currentPrefs.liteMode));
  setSoundEnabled(currentPrefs.soundEnabled);
}

export function getPreferences() {
  return { ...currentPrefs };
}

export async function loadCoupleState() {
  const data = await apiFetch('/api/couple/state');
  const autoLite = detectLowEndDevice();
  applyPreferences({
    ...data.preferences,
    liteMode: data.preferences.liteMode || autoLite
  });
  renderSpecialDates(data.specialDates);
  const disSelect = document.getElementById('disappearing-select');
  if (disSelect) disSelect.value = String(data.disappearingSeconds || 0);
  return data;
}

export function renderSpecialDates(dates) {
  const list = document.getElementById('countdown-list');
  if (!list) return;
  list.textContent = '';

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (const d of dates) {
    const target = new Date(`${d.targetDate}T00:00:00`);
    const diffDays = Math.ceil((target - today) / (1000 * 60 * 60 * 24));
    const item = document.createElement('div');
    item.className = 'countdown-item';

    const left = document.createElement('span');
    left.textContent = `${d.icon} ${d.title}`;

    const rightWrap = document.createElement('div');
    rightWrap.style.cssText = 'display:flex;align-items:center;gap:6px;';

    const days = document.createElement('span');
    days.className = 'countdown-days';
    days.textContent = diffDays === 0 ? 'Today!' : diffDays > 0 ? `${diffDays}d` : `${Math.abs(diffDays)}d ago`;

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = '✕';
    delBtn.title = 'Remove date';
    delBtn.style.cssText = 'font-size:0.75rem;opacity:0.6;';
    delBtn.addEventListener('click', async () => {
      await apiFetch(`/api/couple/dates/${d.id}`, { method: 'DELETE' });
      const refreshed = await apiFetch('/api/couple/state');
      renderSpecialDates(refreshed.specialDates);
    });

    rightWrap.append(days, delBtn);
    item.append(left, rightWrap);
    list.appendChild(item);
  }
}

export function openAddDateModal() {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  card.className = 'modal-card';
  card.textContent = '';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const h3 = document.createElement('h3');
  h3.style.margin = '0';
  h3.textContent = '💖 Add Special Date';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-btn';
  close.textContent = '✕';
  close.addEventListener('click', () => backdrop.classList.add('hidden'));
  header.append(h3, close);

  const form = document.createElement('form');
  form.innerHTML = ''; // Explicit empty, build safely with DOM
  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.required = true;
  titleInput.placeholder = 'e.g. Anniversary, Trip, Date Night';
  titleInput.style.cssText = 'width:100%;min-height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--border);margin-bottom:10px;background:var(--bg-surface-2);';

  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.required = true;
  dateInput.style.cssText = 'width:100%;min-height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--border);margin-bottom:10px;background:var(--bg-surface-2);';

  const iconInput = document.createElement('input');
  iconInput.type = 'text';
  iconInput.value = '💖';
  iconInput.maxLength = 4;
  iconInput.style.cssText = 'width:100%;min-height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--border);margin-bottom:14px;background:var(--bg-surface-2);';

  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'btn-primary';
  submit.style.width = '100%';
  submit.textContent = 'Save Special Date';

  form.append(titleInput, dateInput, iconInput, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await apiFetch('/api/couple/dates', {
      method: 'POST',
      body: JSON.stringify({
        title: titleInput.value.trim(),
        targetDate: dateInput.value,
        icon: iconInput.value.trim() || '💖'
      })
    });
    backdrop.classList.add('hidden');
    const refreshed = await apiFetch('/api/couple/state');
    renderSpecialDates(refreshed.specialDates);
  });

  card.append(header, form);
  backdrop.classList.remove('hidden');
}

export function openPreferencesModal() {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  card.className = 'modal-card';
  card.textContent = '';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const h3 = document.createElement('h3');
  h3.style.margin = '0';
  h3.textContent = '🎨 Theme & Preferences';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-btn';
  close.textContent = '✕';
  close.addEventListener('click', () => backdrop.classList.add('hidden'));
  header.append(h3, close);

  const prefs = getPreferences();

  const makeRow = (labelText, control) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);';
    const label = document.createElement('span');
    label.textContent = labelText;
    row.append(label, control);
    return row;
  };

  const accentInput = document.createElement('input');
  accentInput.type = 'color';
  accentInput.value = prefs.accentColor;
  accentInput.addEventListener('change', async () => {
    applyPreferences({ accentColor: accentInput.value });
    await apiFetch('/api/couple/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ accentColor: accentInput.value })
    });
  });

  const wallSelect = document.createElement('select');
  for (const [val, label] of [['none', 'Clean'], ['hearts', 'Soft Dots'], ['aurora', 'Aurora'], ['dots', 'Grid'], ['sunset', 'Sunset']]) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    if (prefs.wallpaper === val) opt.selected = true;
    wallSelect.appendChild(opt);
  }
  wallSelect.addEventListener('change', async () => {
    applyPreferences({ wallpaper: wallSelect.value });
    await apiFetch('/api/couple/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ wallpaper: wallSelect.value })
    });
  });

  const liteCheck = document.createElement('input');
  liteCheck.type = 'checkbox';
  liteCheck.checked = prefs.liteMode;
  liteCheck.addEventListener('change', async () => {
    applyPreferences({ liteMode: liteCheck.checked });
    await apiFetch('/api/couple/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ liteMode: liteCheck.checked })
    });
  });

  const soundCheck = document.createElement('input');
  soundCheck.type = 'checkbox';
  soundCheck.checked = prefs.soundEnabled;
  soundCheck.addEventListener('change', async () => {
    applyPreferences({ soundEnabled: soundCheck.checked });
    await apiFetch('/api/couple/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ soundEnabled: soundCheck.checked })
    });
  });

  card.append(
    header,
    makeRow('Accent Color', accentInput),
    makeRow('Chat Wallpaper', wallSelect),
    makeRow('Lite Mode (disable 3D/blur)', liteCheck),
    makeRow('Notification Sound', soundCheck)
  );
  backdrop.classList.remove('hidden');
}

export function formatLastSeen(isOnline, lastSeenAt, showLastSeen = true) {
  if (!showLastSeen) return 'Last seen hidden';
  if (isOnline) return 'Online now';
  if (!lastSeenAt) return 'Offline';

  const diffMs = Date.now() - lastSeenAt;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Last seen just now';
  if (mins < 60) return `Last seen ${mins}m ago`;

  const d = new Date(lastSeenAt);
  const today = new Date();
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Last seen today at ${timeStr}`;
  return `Last seen ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${timeStr}`;
}

export async function openProfileModal(mode = 'partner', { onMyProfileUpdated } = {}) {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  card.className = 'modal-card neu-surface';
  card.textContent = '';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const h3 = document.createElement('h3');
  h3.style.margin = '0';
  h3.textContent = mode === 'me' ? '👤 My Profile' : '💖 Partner Profile';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-btn';
  close.textContent = '✕';
  close.addEventListener('click', () => backdrop.classList.add('hidden'));
  header.append(h3, close);
  card.appendChild(header);
  backdrop.classList.remove('hidden');

  const data = await apiFetch('/api/couple/profile');
  const target = mode === 'me' ? data.me : data.partner;
  if (!target) return;

  const top = document.createElement('div');
  top.style.cssText = 'display:flex;align-items:center;gap:14px;margin-bottom:16px;';
  const av = document.createElement('div');
  av.className = 'avatar';
  av.style.cssText = `width:58px;height:58px;font-size:1.4rem;background:${target.avatarColor};`;
  av.textContent = target.displayName[0].toUpperCase();

  const meta = document.createElement('div');
  const nameEl = document.createElement('strong');
  nameEl.style.fontSize = '1.1rem';
  nameEl.textContent = target.displayName;
  const userEl = document.createElement('div');
  userEl.style.cssText = 'font-size:0.82rem;color:var(--text-muted);';
  userEl.textContent = `@${target.username}`;
  const seenEl = document.createElement('div');
  seenEl.style.cssText = 'font-size:0.82rem;color:var(--accent);margin-top:2px;';
  seenEl.textContent =
    mode === 'me'
      ? target.showLastSeen
        ? 'Online & Last Seen visible'
        : 'Last Seen hidden'
      : formatLastSeen(target.isOnline, target.lastSeenAt, target.showLastSeen);

  meta.append(nameEl, userEl, seenEl);
  top.append(av, meta);
  card.appendChild(top);

  // Shared stats box
  const statsBox = document.createElement('div');
  statsBox.className = 'card-box';
  statsBox.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);text-align:center;gap:8px;margin-bottom:16px;';
  for (const [val, lbl] of [
    [data.stats.totalMessages, 'Messages'],
    [data.stats.mediaCount, 'Media'],
    [data.stats.voiceCount, 'Voices']
  ]) {
    const cell = document.createElement('div');
    const num = document.createElement('strong');
    num.style.cssText = 'display:block;font-size:1.1rem;color:var(--accent);';
    num.textContent = String(val);
    const label = document.createElement('small');
    label.style.color = 'var(--text-muted)';
    label.textContent = lbl;
    cell.append(num, label);
    statsBox.appendChild(cell);
  }
  card.appendChild(statsBox);

  if (mode === 'partner') {
    const bioBox = document.createElement('div');
    bioBox.className = 'card-box';
    const bTitle = document.createElement('div');
    bTitle.className = 'card-box-title';
    bTitle.textContent = 'Status / Bio';
    const bText = document.createElement('p');
    bText.style.margin = '0';
    bText.textContent = target.bioStatus || 'Available 💖';
    bioBox.append(bTitle, bText);
    card.appendChild(bioBox);
    return;
  }

  // Editable form for "me"
  const form = document.createElement('form');
  const nameIn = document.createElement('input');
  nameIn.type = 'text';
  nameIn.required = true;
  nameIn.maxLength = 40;
  nameIn.value = target.displayName;
  nameIn.placeholder = 'Display Name';
  nameIn.style.cssText = 'width:100%;min-height:44px;padding:0 12px;border-radius:12px;border:none;box-shadow:var(--neu-in);background:var(--bg-surface-2);margin-bottom:10px;';

  const bioIn = document.createElement('input');
  bioIn.type = 'text';
  bioIn.maxLength = 120;
  bioIn.value = target.bioStatus || '';
  bioIn.placeholder = 'Your status / bio (e.g. Missing you 💖)';
  bioIn.style.cssText = 'width:100%;min-height:44px;padding:0 12px;border-radius:12px;border:none;box-shadow:var(--neu-in);background:var(--bg-surface-2);margin-bottom:12px;';

  const privacyRow = document.createElement('label');
  privacyRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;font-size:0.9rem;';
  const pSpan = document.createElement('span');
  pSpan.textContent = 'Show Online & Last Seen';
  const pCheck = document.createElement('input');
  pCheck.type = 'checkbox';
  pCheck.checked = target.showLastSeen;
  privacyRow.append(pSpan, pCheck);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.className = 'btn-primary';
  saveBtn.style.width = '100%';
  saveBtn.textContent = 'Save Profile';

  form.append(nameIn, bioIn, privacyRow, saveBtn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await apiFetch('/api/couple/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        displayName: nameIn.value.trim(),
        bioStatus: bioIn.value.trim(),
        showLastSeen: pCheck.checked
      })
    });
    if (onMyProfileUpdated) onMyProfileUpdated(res.profile);
    backdrop.classList.add('hidden');
  });
  card.appendChild(form);
}
