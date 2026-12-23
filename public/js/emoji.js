const EMOJI_DATA = {
  '🕒': { label: 'Recent', items: [] },
  '😀': {
    label: 'Smileys',
    items: [
      ['😀', 'grin happy'], ['😂', 'laugh joy'], ['🥰', 'love hearts'], ['😍', 'heart eyes'],
      ['😘', 'kiss'], ['😊', 'blush smile'], ['🤗', 'hug'], ['🥹', 'holding tears'],
      ['😉', 'wink'], ['😌', 'relieved'], ['😴', 'sleep'], ['🤔', 'think'],
      ['😜', 'tongue wink'], ['😭', 'cry'], ['😅', 'sweat'], ['🥺', 'pleading'],
      ['😎', 'cool'], ['🤩', 'star struck'], ['😇', 'angel'], ['🥳', 'party']
    ]
  },
  '❤️': {
    label: 'Love',
    items: [
      ['❤️', 'red heart'], ['💖', 'sparkling heart'], ['💗', 'growing heart'], ['💓', 'beating heart'],
      ['💞', 'revolving hearts'], ['💕', 'two hearts'], ['💘', 'cupid'], ['💝', 'ribbon heart'],
      ['💋', 'kiss mark'], ['🌹', 'rose'], ['🌸', 'blossom'], ['✨', 'sparkles'],
      ['🔥', 'fire'], ['🫶', 'heart hands'], ['🫂', 'people hugging'], ['💍', 'ring']
    ]
  },
  '👍': {
    label: 'Gestures',
    items: [
      ['👍', 'thumbs up'], ['👎', 'thumbs down'], ['👏', 'clap'], ['🙌', 'raised hands'],
      ['🙏', 'please thanks'], ['👌', 'ok'], ['✌️', 'peace'], ['🤞', 'crossed fingers'],
      ['👋', 'wave'], ['💪', 'strong'], ['🤝', 'handshake'], ['👀', 'eyes']
    ]
  },
  '🍕': {
    label: 'Food & Fun',
    items: [
      ['☕', 'coffee'], ['🍵', 'tea'], ['🍕', 'pizza'], ['🍔', 'burger'],
      ['🍰', 'cake'], ['🍫', 'chocolate'], ['🍓', 'strawberry'], ['🍷', 'wine'],
      ['🎬', 'movie'], ['🎵', 'music'], ['🎮', 'game'], ['✈️', 'travel'],
      ['🌙', 'moon'], ['☀️', 'sun'], ['🌈', 'rainbow'], ['🎉', 'celebrate']
    ]
  }
};

let initialized = false;
let activeCat = '😀';
let onSelectCallback = null;

function getRecents() {
  try {
    return JSON.parse(localStorage.getItem('duo_recent_emojis') || '[]');
  } catch {
    return [];
  }
}

function addRecent(emoji) {
  const recents = [emoji, ...getRecents().filter((e) => e !== emoji)].slice(0, 16);
  localStorage.setItem('duo_recent_emojis', JSON.stringify(recents));
}

export function initEmojiPicker({ popover, searchInput, catsContainer, gridContainer, onSelect }) {
  onSelectCallback = onSelect;
  if (initialized) {
    renderGrid(gridContainer, searchInput.value);
    return;
  }
  initialized = true;

  const renderCats = () => {
    catsContainer.textContent = '';
    for (const [icon, group] of Object.entries(EMOJI_DATA)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `emoji-cat-btn${activeCat === icon ? ' active' : ''}`;
      btn.textContent = icon;
      btn.title = group.label;
      btn.addEventListener('click', () => {
        activeCat = icon;
        searchInput.value = '';
        renderCats();
        renderGrid(gridContainer, '');
      });
      catsContainer.appendChild(btn);
    }
  };

  searchInput.addEventListener('input', () => {
    renderGrid(gridContainer, searchInput.value.trim().toLowerCase());
  });

  renderCats();
  renderGrid(gridContainer, '');
}

function renderGrid(gridContainer, query) {
  gridContainer.textContent = '';
  let list = [];

  if (query) {
    for (const [cat, group] of Object.entries(EMOJI_DATA)) {
      if (cat === '🕒') continue;
      for (const [em, keywords] of group.items) {
        if (keywords.includes(query) || em.includes(query)) list.push(em);
      }
    }
  } else if (activeCat === '🕒') {
    list = getRecents();
  } else {
    list = EMOJI_DATA[activeCat].items.map(([em]) => em);
  }

  for (const em of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'emoji-btn';
    btn.textContent = em;
    btn.addEventListener('click', () => {
      addRecent(em);
      if (onSelectCallback) onSelectCallback(em);
    });
    gridContainer.appendChild(btn);
  }
}
