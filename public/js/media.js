import { apiFetch, resolveApiUrl } from './api.js';

/**
 * Compresses an image File on the client using Canvas (max 1600px, quality 0.82)
 * before uploading, saving bandwidth on mobile.
 */
export async function compressImageIfNeeded(file) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return { file, width: null, height: null };
  }

  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1600;
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim && file.size < 400_000) {
        resolve({ file, width, height });
        return;
      }

      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);

      const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve({ file, width, height });
            return;
          }
          const ext = outType === 'image/png' ? '.png' : '.jpg';
          const baseName = file.name.replace(/\.[^.]+$/, '') + ext;
          const compressed = new File([blob], baseName, { type: outType });
          resolve({ file: compressed, width, height });
        },
        outType,
        0.82
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ file, width: null, height: null });
    };
    img.src = url;
  });
}

export async function uploadMediaFile(file, extra = {}) {
  const { file: finalFile, width, height } = await compressImageIfNeeded(file);
  const form = new FormData();
  form.append('file', finalFile);
  if (width) form.append('width', String(width));
  if (height) form.append('height', String(height));
  if (extra.durationSec) form.append('durationSec', String(extra.durationSec));
  if (extra.isVoice) form.append('isVoice', '1');

  const data = await apiFetch('/api/media/upload', {
    method: 'POST',
    body: form
  });
  return data.media;
}

export function openLightbox(src, caption = '') {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  card.className = '';
  card.textContent = '';

  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:10px;';

  const img = document.createElement('img');
  img.src = src;
  img.alt = caption || 'Image preview';
  img.className = 'lightbox-img';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn-ghost';
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => backdrop.classList.add('hidden'));

  wrap.appendChild(img);
  if (caption) {
    const p = document.createElement('p');
    p.style.color = '#fff';
    p.textContent = caption;
    wrap.appendChild(p);
  }
  wrap.appendChild(closeBtn);
  card.appendChild(wrap);
  backdrop.classList.remove('hidden');
}

export async function openMemoriesGallery() {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  card.className = 'modal-card';
  card.textContent = '';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const h3 = document.createElement('h3');
  h3.style.margin = '0';
  h3.textContent = '🖼️ Shared Memories';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', () => backdrop.classList.add('hidden'));
  header.append(h3, closeBtn);
  card.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'gallery-grid';
  card.appendChild(grid);
  backdrop.classList.remove('hidden');

  try {
    const { items } = await apiFetch('/api/messages/memories');
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.textContent = 'No shared media yet. Send a photo or video to start your gallery!';
      card.appendChild(empty);
      return;
    }

    for (const item of items) {
      if (!item.media) continue;
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'gallery-item';
      if (item.media.mimeType.startsWith('image/')) {
        const img = document.createElement('img');
        img.src = resolveApiUrl(item.media.url);
        img.loading = 'lazy';
        img.alt = item.media.originalName;
        cell.appendChild(img);
        cell.addEventListener('click', () => openLightbox(resolveApiUrl(item.media.url), item.media.originalName));
      } else {
        const span = document.createElement('span');
        span.style.cssText = 'font-size:0.75rem;padding:6px;text-align:center;';
        span.textContent = `📄 ${item.media.originalName}`;
        cell.appendChild(span);
        cell.addEventListener('click', () => window.open(resolveApiUrl(item.media.url), '_blank', 'noopener'));
      }
      grid.appendChild(cell);
    }
  } catch (err) {
    const p = document.createElement('p');
    p.textContent = err.message;
    card.appendChild(p);
  }
}
