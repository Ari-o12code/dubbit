const MIN_CUE = 1.4;
const MAX_CUE = 5;
const GAP = 0.04;
const SENTENCE_END = /[.!?…。！？]["')\]]*$/;

function wordsOf(segment) {
  if (segment.words?.length) return segment.words;
  const text = (segment.text || "").trim();
  return text ? [{ w: text, start: segment.start, end: segment.end }] : [];
}

function splitSentences(words) {
  const out = [];
  let cur = [];
  for (const w of words) {
    cur.push(w);
    if (SENTENCE_END.test(w.w)) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

function splitLong(words) {
  const span = words.at(-1).end - words[0].start;
  if (span <= MAX_CUE || words.length < 2) return [words];
  const target = words[0].start + span / 2;
  let cut = 1;
  for (let i = 1; i < words.length; i++) {
    if (Math.abs(words[i].start - target) < Math.abs(words[cut].start - target)) cut = i;
  }
  return [...splitLong(words.slice(0, cut)), ...splitLong(words.slice(cut))];
}

function joinWords(words) {
  return words.map((w) => w.w).join(" ").replace(/\s+([,.!?;:])/g, "$1").trim();
}

export function buildCues(segments, duration = Infinity) {
  const words = segments.flatMap(wordsOf).filter((w) => w.w && w.end > w.start);
  words.sort((a, b) => a.start - b.start);
  const groups = splitSentences(words).flatMap(splitLong);
  const cues = groups.map((g) => ({ start: g[0].start, end: g.at(-1).end, text: joinWords(g) }));

  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    const next = cues[i + 1];
    const limit = Math.min(next ? next.start - GAP : duration, duration);
    if (c.end - c.start < MIN_CUE) c.end = Math.min(c.start + MIN_CUE, limit);
    if (next && c.end > next.start - GAP) c.end = next.start - GAP;
    c.start = round(c.start);
    c.end = round(Math.max(c.end, c.start + 0.1));
  }
  return cues.filter((c) => c.text);
}

function round(t) {
  return Math.round(t * 1000) / 1000;
}

function stamp(t, sep) {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(r, 3)}`;
}

export function toSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${stamp(c.start, ",")} --> ${stamp(c.end, ",")}\n${c.text}\n`).join("\n");
}

export function toVtt(cues) {
  const body = cues.map((c) => `${stamp(c.start, ".")} --> ${stamp(c.end, ".")}\n${c.text}\n`).join("\n");
  return `WEBVTT\n\n${body}`;
}

function assTime(t) {
  const cs = Math.round(t * 100);
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const p = (n) => String(n).padStart(2, "0");
  return `${h}:${p(m)}:${p(s)}.${p(cs % 100)}`;
}

function assEscape(text) {
  return text.replace(/\\/g, "\\\\").replace(/[{}]/g, "").replace(/\n/g, "\\N");
}

export function toAss(cues, { width = 1080, height = 1920, font = "Montserrat SemiBold" } = {}) {
  const size = Math.round(Math.min(width, height) * 0.052);
  const margin = Math.round(height * (height > width ? 0.088 : 0.06));
  const head = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV",
    `Style: Default,${font},${size},&H00FFFFFF,&H80000000,&H80000000,0,3,8,0,2,40,40,${margin}`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Text",
  ];
  const lines = cues.map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,${assEscape(c.text)}`);
  return [...head, ...lines, ""].join("\n");
}
