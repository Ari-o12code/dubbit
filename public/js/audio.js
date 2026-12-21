export const SAMPLE_RATE = 16000;
const MAX_WINDOW = 28;
const MIN_WINDOW = 8;

function rms(samples, from, to) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

export function findWindows(samples, sr = SAMPLE_RATE, maxLen = MAX_WINDOW, minLen = MIN_WINDOW) {
  const total = samples.length;
  const step = Math.round(sr * 0.05);
  const windows = [];
  let start = 0;
  while (total - start > maxLen * sr) {
    let best = start + maxLen * sr;
    let bestEnergy = Infinity;
    for (let at = start + minLen * sr; at + step <= start + maxLen * sr; at += step) {
      const e = rms(samples, at, at + step);
      if (e < bestEnergy) {
        bestEnergy = e;
        best = at + Math.floor(step / 2);
      }
    }
    windows.push([start, best]);
    start = best;
  }
  if (total > start) windows.push([start, total]);
  return windows.map(([a, b]) => ({ start: a / sr, end: b / sr, from: a, to: b }));
}

export function wordsFromChunks(chunks, offset, windowEnd) {
  const words = [];
  for (const c of chunks || []) {
    const text = String(c?.text ?? "").trim();
    const [s, e] = c?.timestamp || [];
    if (!text || !Number.isFinite(s)) continue;
    const start = offset + s;
    const end = offset + (Number.isFinite(e) && e > s ? e : s + 0.3);
    if (start >= windowEnd + 0.5) continue;
    words.push({ w: text, start: round(start), end: round(Math.min(end, windowEnd)) });
  }
  for (let i = 1; i < words.length; i++) {
    if (words[i].start < words[i - 1].start) words[i].start = words[i - 1].start;
    if (words[i].end <= words[i].start) words[i].end = round(words[i].start + 0.1);
  }
  return words;
}

function round(t) {
  return Math.round(t * 1000) / 1000;
}

export function encodeWav(samples, sr) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return buf;
}

export async function decodeToMono16k(file, onStage = () => {}) {
  onStage("Reading the audio track");
  const bytes = await file.arrayBuffer();
  const ctx = new AudioContext();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(bytes);
  } finally {
    ctx.close();
  }
  onStage("Shrinking the audio for transcription");
  const frames = Math.ceil(decoded.duration * SAMPLE_RATE);
  const off = new OfflineAudioContext(1, frames, SAMPLE_RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0).slice();
}

export function formatBytes(bytes) {
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? Number(mb.toFixed(1)) : Math.round(mb)} MB`;
}
