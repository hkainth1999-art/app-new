import { resolveApiUrl } from './api.js';
import { uploadMediaFile } from './media.js';

let mediaRecorder = null;
let audioChunks = [];
let stream = null;
let audioCtx = null;
let analyser = null;
let rafId = null;
let startTs = 0;
let timerInterval = null;
let isCancelled = false;

export function formatDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function initVoiceRecorder({ onRecorded }) {
  const voiceBtn = document.getElementById('voice-btn');
  const bar = document.getElementById('voice-recording-bar');
  const cancelBtn = document.getElementById('voice-cancel-btn');
  const sendBtn = document.getElementById('voice-send-btn');
  const timerEl = document.getElementById('voice-timer');
  const canvas = document.getElementById('voice-wave-canvas');
  const msgInput = document.getElementById('msg-input');

  function stopStream() {
    if (rafId) cancelAnimationFrame(rafId);
    if (timerInterval) clearInterval(timerInterval);
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    bar.classList.add('hidden');
    msgInput.classList.remove('hidden');
    voiceBtn.classList.remove('hidden');
  }

  function drawWaveform() {
    if (!analyser) return;
    const ctx = canvas.getContext('2d');
    const data = new Uint8Array(analyser.frequencyBinCount);
    const render = () => {
      analyser.getByteFrequencyData(data);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const bars = 24;
      const step = Math.floor(data.length / bars);
      const barW = canvas.width / bars;
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent') || '#e11d48';
      for (let i = 0; i < bars; i++) {
        const val = data[i * step] / 255;
        const h = Math.max(4, val * canvas.height);
        ctx.fillRect(i * barW + 1, (canvas.height - h) / 2, Math.max(2, barW - 2), h);
      }
      rafId = requestAnimationFrame(render);
    };
    render();
  }

  async function startRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/ogg';

      audioChunks = [];
      isCancelled = false;
      mediaRecorder = new MediaRecorder(stream, { mimeType });

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunks.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        const durationSec = (Date.now() - startTs) / 1000;
        const finalMime = mediaRecorder.mimeType.split(';')[0];
        const ext = finalMime.includes('ogg') ? '.ogg' : '.webm';
        stopStream();
        if (isCancelled || audioChunks.length === 0 || durationSec < 0.4) return;

        const blob = new Blob(audioChunks, { type: finalMime });
        const file = new File([blob], `voice-${Date.now()}${ext}`, { type: finalMime });
        const media = await uploadMediaFile(file, { durationSec: Number(durationSec.toFixed(1)), isVoice: true });
        onRecorded(media);
      };

      // Setup live waveform
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        audioCtx = new Ctx();
        const src = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        drawWaveform();
      }

      startTs = Date.now();
      timerEl.textContent = '0:00';
      timerInterval = setInterval(() => {
        timerEl.textContent = formatDuration((Date.now() - startTs) / 1000);
      }, 250);

      msgInput.classList.add('hidden');
      voiceBtn.classList.add('hidden');
      bar.classList.remove('hidden');
      mediaRecorder.start(150);
    } catch {
      alert('Microphone permission is required to record voice notes.');
    }
  }

  voiceBtn.addEventListener('click', startRecording);
  cancelBtn.addEventListener('click', () => {
    isCancelled = true;
    if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
    else stopStream();
  });
  sendBtn.addEventListener('click', () => {
    isCancelled = false;
    if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
  });
}

/**
 * Creates a custom voice-note player with 1x / 1.5x / 2x speed control.
 */
export function createVoicePlayerElement(media) {
  const wrap = document.createElement('div');
  wrap.className = 'voice-player';

  const audio = document.createElement('audio');
  audio.src = resolveApiUrl(media.url);
  audio.preload = 'metadata';

  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'voice-play-btn';
  playBtn.textContent = '▶️';
  playBtn.setAttribute('aria-label', 'Play voice note');

  const progress = document.createElement('input');
  progress.type = 'range';
  progress.className = 'voice-progress';
  progress.min = '0';
  progress.max = '100';
  progress.value = '0';
  progress.setAttribute('aria-label', 'Voice note progress');

  const durLabel = document.createElement('span');
  durLabel.style.fontSize = '0.75rem';
  durLabel.textContent = formatDuration(media.durationSec || 0);

  const speeds = [1, 1.5, 2];
  let speedIdx = 0;
  const speedBtn = document.createElement('button');
  speedBtn.type = 'button';
  speedBtn.className = 'voice-speed-btn';
  speedBtn.textContent = '1x';
  speedBtn.addEventListener('click', () => {
    speedIdx = (speedIdx + 1) % speeds.length;
    audio.playbackRate = speeds[speedIdx];
    speedBtn.textContent = `${speeds[speedIdx]}x`;
  });

  playBtn.addEventListener('click', () => {
    if (audio.paused) {
      audio.play().catch(() => {});
      playBtn.textContent = '⏸️';
    } else {
      audio.pause();
      playBtn.textContent = '▶️';
    }
  });

  audio.addEventListener('timeupdate', () => {
    if (audio.duration && Number.isFinite(audio.duration)) {
      progress.value = String(Math.round((audio.currentTime / audio.duration) * 100));
      durLabel.textContent = formatDuration(audio.currentTime);
    }
  });

  audio.addEventListener('ended', () => {
    playBtn.textContent = '▶️';
    progress.value = '0';
    durLabel.textContent = formatDuration(media.durationSec || audio.duration || 0);
  });

  progress.addEventListener('input', () => {
    if (audio.duration && Number.isFinite(audio.duration)) {
      audio.currentTime = (Number(progress.value) / 100) * audio.duration;
    }
  });

  wrap.append(playBtn, progress, durLabel, speedBtn);
  return wrap;
}
