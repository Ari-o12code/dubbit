// Spoken-language detection from Whisper's first decoding step.
export const MIN_TOP = 0.45;
export const MAX_NO_SPEECH = 0.5;

// Language and no-speech probabilities from one step of logits.
export function scoreLogits(logits, langs, noSpeechId) {
  let max = -Infinity;
  for (const v of logits) if (v > max) max = v;
  let sum = 0;
  for (const v of logits) sum += Math.exp(v - max);
  const noSpeech = Math.exp(logits[noSpeechId] - max) / sum;
  let lmax = -Infinity;
  for (const [, id] of langs) lmax = Math.max(lmax, logits[id]);
  let lsum = 0;
  const raw = langs.map(([code, id]) => {
    const e = Math.exp(logits[id] - lmax);
    lsum += e;
    return [code, e];
  });
  return { noSpeech, probs: Object.fromEntries(raw.map(([c, e]) => [c, e / lsum])) };
}

// Up to n windows spread over the video: the first, the middle and the last.
export function pickWindows(windows, n = 3) {
  if (windows.length <= n) return windows;
  const at = [0, Math.floor((windows.length - 1) / 2), windows.length - 1];
  return [...new Set(at)].slice(0, n).map((i) => windows[i]);
}

// Averages the windows that hold speech. Returns the language, or why it can't tell.
export function decideLanguage(scores, offered, { minTop = MIN_TOP, maxNoSpeech = MAX_NO_SPEECH } = {}) {
  const speech = (scores || []).filter((s) => s && s.noSpeech <= maxNoSpeech);
  if (!speech.length) return { ok: false, reason: "unclear" };
  const total = {};
  for (const s of speech) for (const [code, p] of Object.entries(s.probs)) total[code] = (total[code] || 0) + p / speech.length;
  const [code, p] = Object.entries(total).sort((a, b) => b[1] - a[1])[0];
  if (p < minTop) return { ok: false, reason: "unclear", code, p };
  if (!Object.hasOwn(offered, code)) return { ok: false, reason: "unsupported", code, p };
  return { ok: true, code, p };
}

export function languageMessage(reason) {
  return reason === "unsupported"
    ? "This sounds like a language Dubbit doesn't offer yet. If it's one of the listed languages, choose it under Spoken in, then press Try again."
    : "Dubbit couldn't tell which language is spoken. Choose it under Spoken in, then press Try again.";
}

// Auto translates English speech to French and anything else to English. A picked language stays.
export function nextTarget(spoken, target) {
  if (target !== "auto") return target;
  return spoken === "en" ? "fr" : "en";
}

// Same language as the target: subtitles straight from the transcript, unless Detect was unsure of this file.
export function subtitlesOnly({ spoken, target, file, unsureFile }) {
  return spoken === target && file !== unsureFile;
}
