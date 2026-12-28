import { buildCues, toSrt, toVtt, toAss } from "/js/cues.js";
import { planDub } from "/js/dubplan.js";
import { decodeToMono16k, findWindows, wordsFromChunks, encodeWav, formatBytes } from "/js/audio.js";
import { decodeClip, renderDub } from "/js/mix.js";
import { canBurn } from "/js/video.js";
import { buildVideo, shareMode, MAX_BUILD_BYTES } from "/js/build.js";
import { voiceFor, voiceChoice } from "/js/voices.js";
import { optional, retry, PlainError, plainMessage } from "/js/flow.js";
import { voiceLines } from "/js/dub.js";
import { loadSample } from "/js/sample.js";
import { createSound } from "/js/sound.js";
import { decideLanguage, languageMessage, nextTarget, subtitlesOnly } from "/js/language.js";
import { createUpdateCheck, saveChoices, takeChoices } from "/js/update.js";

const MAX_BYTES = 500 * 1024 * 1024;
const MAX_SECONDS = 15 * 60;
const COMPRESS_MAX_SECONDS = 10 * 60;

const $ = (id) => document.getElementById(id);
const els = {
  file: $("file"), drop: $("drop"), source: $("source"), target: $("target"), voice: $("voice"), voiceField: $("voiceField"),
  start: $("start"), progress: $("progress"), steps: $("steps"), keepOpen: $("keepOpen"), prep: $("prep"),
  result: $("result"), video: $("video"), dub: $("dub"), useDub: $("useDub"), flip: $("flip"),
  dubLabel: $("dubLabel"), origLabel: $("origLabel"), soundNote: $("soundNote"),
  sample: $("sample"), sampleNote: $("sampleNote"),
  update: $("update"), refresh: $("refresh"), downloads: $("downloads"), lines: $("lines"), makeVideo: $("makeVideo"), burn: $("burn"), makeNote: $("makeNote"),
  share: $("share"), shareOpen: $("shareOpen"), shareCopy: $("shareCopy"), shareDelete: $("shareDelete"), shareNote: $("shareNote"),
};

let status = {};
let file = null;
let duration = 0;
let size = { width: 1920, height: 1080 };
let last = null;
let running = false;
let building = false;
let downloaded = false;
let unsureFile = null;
let runId = 0;
const SHARE_NOTE = "Anyone with the link can watch for 24 hours. Delete Now removes this online copy, and the link stops working.";
let shared = null;
const urls = [];

async function api(path, body, method = "GET") {
  const res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { method }).catch(() => {
    throw new PlainError("Dubbit couldn't be reached. Check your connection and try again.", { retry: true });
  });
  if (!res.ok) {
    const { error, retry } = await res.json().catch(() => ({}));
    throw new PlainError(error || "This step isn't available right now.", { retry: retry ?? res.status >= 500 });
  }
  return res;
}

function option(select, value, label) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  select.append(o);
}

async function init() {
  try {
    status = await (await api("/api/status")).json();
  } catch {
    status = { languages: { en: "English" }, spoken: ["en"] };
  }
  option(els.target, "auto", "Auto (English or French)");
  for (const [code, name] of Object.entries(status.languages)) {
    if (status.spoken?.includes(code)) option(els.source, code, name);
    option(els.target, code, name);
  }
  els.target.value = "auto";
  for (const li of document.querySelectorAll("#subnets li")) li.classList.toggle("on", Boolean(status[li.dataset.key]));
  setupOptions();
  restoreChoices();
  watchVersion();
}

const OPTIONS = ["speech", "storage", "compress"];
const session = (() => { try { return window.sessionStorage; } catch { return null; } })();

function restoreChoices() {
  const c = takeChoices(session);
  if (!c) return;
  const has = (select, value) => [...select.options].some((o) => o.value === value);
  if (has(els.source, c.source)) els.source.value = c.source;
  if (has(els.target, c.target)) {
    els.target.value = c.target;
    els.target.dispatchEvent(new Event("change"));
  }
  if (has(els.voice, c.voice)) els.voice.value = c.voice;
  for (const key of OPTIONS) if (!opt(key).disabled && key in (c.options || {})) opt(key).checked = Boolean(c.options[key]);
  opt("speech").onchange();
}

const update = createUpdateCheck({
  fetchVersion: async () => {
    const res = await fetch("/version.json", { cache: "no-store" });
    return res.ok ? (await res.json()).version : null;
  },
  busy: () => running || building,
  onChange: (show) => {
    els.update.hidden = !show;
    document.body.classList.toggle("has-update", show);
  },
});

function watchVersion() {
  update.check();
  setInterval(update.check, 5 * 60_000);
  window.addEventListener("focus", update.check);
}

els.refresh.addEventListener("click", () => {
  if (running || building) return;
  if (last && !downloaded && !confirm("Refreshing clears this result. Download what you need first, or press OK to refresh now.")) return;
  saveChoices(session, {
    source: els.source.value,
    target: els.target.value,
    voice: els.voice.value,
    options: Object.fromEntries(OPTIONS.map((key) => [key, opt(key).checked])),
  });
  location.reload();
});

els.downloads.addEventListener("click", (e) => { if (e.target.closest("a")) downloaded = true; });

const opt = (key) => document.querySelector(`#options input[data-opt="${key}"]`);
const chosen = (key) => Boolean(status[key] && opt(key)?.checked);
// Auto ends up in English or French, which both have voices; English offers both.
const voiceLang = (target) => (target === "auto" ? "en" : target);

function setupOptions() {
  for (const key of ["speech", "storage", "compress"]) {
    const box = opt(key);
    box.checked = Boolean(status[key]);
    box.disabled = !status[key];
    box.closest("label").classList.toggle("off", !status[key]);
  }
  const sync = () => {
    const speech = opt("speech");
    const voiced = Boolean(voiceFor(voiceLang(els.target.value)));
    const label = speech.closest("label");
    if (status.speech) {
      speech.disabled = !voiced;
      if (!voiced) speech.checked = false;
      label.classList.toggle("nolang", !voiced);
    }
    const { options, value } = voiceChoice(voiceLang(els.target.value), els.voice.value);
    els.voice.replaceChildren(...options.map((g) => {
      const o = document.createElement("option");
      o.value = g;
      o.textContent = g === "male" ? "Male" : "Female";
      return o;
    }));
    if (value) els.voice.value = value;
    els.voiceField.hidden = !chosen("speech");
  };
  opt("speech").onchange = sync;
  els.target.addEventListener("change", () => {
    if (status.speech && voiceFor(voiceLang(els.target.value))) opt("speech").checked = true;
    sync();
  });
  opt("compress").onchange = () => { if (opt("compress").checked) opt("storage").checked = true; };
  opt("storage").onchange = () => { if (!opt("storage").checked) opt("compress").checked = false; };
  sync();
}

// Lights a subnet tag while its subnet is working.
function live(key, on) {
  document.querySelector(`#subnets li[data-key="${key}"]`)?.classList.toggle("live", on);
}

async function using(key, work) {
  live(key, true);
  try {
    return await work();
  } finally {
    live(key, false);
  }
}

function pick(f) {
  if (!f) return;
  if (f.size > MAX_BYTES) return alert("Videos up to 500 MB are supported.");
  file = f;
  const probe = document.createElement("video");
  probe.preload = "metadata";
  probe.onloadedmetadata = () => {
    duration = probe.duration;
    if (probe.videoWidth) size = { width: probe.videoWidth, height: probe.videoHeight };
    URL.revokeObjectURL(probe.src);
    if (!Number.isFinite(duration) || duration > MAX_SECONDS) {
      file = null;
      els.start.disabled = true;
      return alert("Videos up to 15 minutes are supported.");
    }
    els.drop.querySelector(".drop-title").textContent = f.name;
    els.start.disabled = false;
    speechModel();
  };
  probe.onerror = () => alert("This browser can't read that video.");
  probe.src = URL.createObjectURL(f);
}

els.file.addEventListener("change", () => pick(els.file.files[0]));
els.drop.addEventListener("dragover", (e) => { e.preventDefault(); els.drop.classList.add("over"); });
els.drop.addEventListener("dragleave", () => els.drop.classList.remove("over"));
els.drop.addEventListener("drop", (e) => { e.preventDefault(); els.drop.classList.remove("over"); pick(e.dataTransfer.files[0]); });

function step(label) {
  const li = document.createElement("li");
  const text = document.createElement("span");
  const note = document.createElement("span");
  const bar = document.createElement("div");
  const fill = document.createElement("span");
  text.textContent = label;
  note.className = "note";
  bar.className = "bar hidden";
  bar.append(fill);
  li.append(text, note, bar);
  els.steps.append(li);
  return {
    start() { li.className = "active"; return this; },
    note(t) { note.textContent = t; return this; },
    progress(f) { bar.classList.remove("hidden"); fill.style.width = `${Math.round(f * 100)}%`; return this; },
    done(t = "") { li.className = "done"; bar.classList.add("hidden"); note.textContent = t; return this; },
    fail(t) { li.className = "failed"; bar.classList.add("hidden"); note.textContent = t; return this; },
    skip(t) { li.className = "skipped"; bar.classList.add("hidden"); note.textContent = t; return this; },
  };
}

const START_LIMIT = 60_000;
const IDLE_LIMIT = 120_000;
const LOAD_TRIES = 3;
const LOAD_WAIT = 1500;

let asr = null;

// Starts the speech model as soon as a video is picked, so the download overlaps the other steps.
function speechModel() {
  if (asr) return asr;
  const worker = new Worker("/js/asr-worker.js", { type: "module" });
  const m = { worker, ready: false, listener: null, model: null };
  const send = (data) => {
    if (data.type === "ready") m.ready = true;
    if (data.type === "model") m.model = data;
    m.listener?.(data);
    if (!m.listener) showPrep(data);
  };
  worker.onmessage = ({ data }) => send(data);
  worker.onerror = (e) => {
    e.preventDefault();
    send({ type: "error", message: "The speech model couldn't load. Try again." });
  };
  worker.onmessageerror = () => send({ type: "error", message: "The speech model stopped working. Try again." });
  worker.postMessage({ type: "warm" });
  asr = m;
  return m;
}

function dropModel() {
  asr?.worker.terminate();
  asr = null;
}

function modelNote(data) {
  return `Downloading the speech model, first time only: ${Math.round((data.loaded / data.total) * 100)}% of ${formatBytes(data.total)}`;
}

let decoded = null;
let warmTries = 0;

function showPrep(data) {
  if (data.type === "model") els.prep.textContent = modelNote(data);
  if (data.type === "ready") { els.prep.textContent = "Speech model ready."; warmTries = 0; }
  if (data.type === "error") {
    dropModel();
    if (++warmTries < LOAD_TRIES) {
      els.prep.textContent = `The speech model didn't load. Trying again (${warmTries + 1} of ${LOAD_TRIES}).`;
      setTimeout(speechModel, LOAD_WAIT);
    } else {
      els.prep.textContent = "";
      warmTries = 0;
    }
  }
}

// Asks the speech model which language is spoken. Resolves with per-window scores, or null if it couldn't score.
function detectLanguage(samples, s) {
  return new Promise((resolve, reject) => {
    const m = speechModel();
    let timer;
    const stop = (err, value) => {
      clearTimeout(timer);
      m.listener = null;
      if (err) dropModel();
      err ? reject(err) : resolve(value);
    };
    const watch = (ms, msg) => {
      clearTimeout(timer);
      timer = setTimeout(() => stop(new PlainError(msg)), ms);
    };
    watch(m.ready ? IDLE_LIMIT : START_LIMIT, "The speech model didn't start. Check your connection and try again.");
    if (m.model && !m.ready) s.note(modelNote(m.model)).progress(m.model.loaded / m.model.total);
    m.listener = (data) => {
      watch(IDLE_LIMIT, "The speech model stopped responding. Check your connection and try again.");
      if (data.type === "stage") s.note(data.text);
      if (data.type === "model") s.note(modelNote(data)).progress(data.loaded / data.total);
      if (data.type === "language") stop(null, data.scores);
      if (data.type === "error") stop(new PlainError(data.message));
    };
    m.worker.postMessage({ type: "detect", samples, windows: findWindows(samples).map(({ from, to }) => ({ from, to })) });
  });
}

function transcribe(samples, language, s) {
  return new Promise((resolve, reject) => {
    const windows = findWindows(samples);
    const m = speechModel();
    const words = [];
    let timer;
    const stop = (err, value) => {
      clearTimeout(timer);
      m.listener = null;
      if (err) dropModel();
      err ? reject(err) : resolve(value);
    };
    const watch = (ms, msg) => {
      clearTimeout(timer);
      timer = setTimeout(() => stop(new PlainError(msg)), ms);
    };
    if (m.ready) watch(IDLE_LIMIT, "Transcription stopped responding. Try again.");
    else watch(START_LIMIT, "The speech model didn't start. Check your connection and try again.");
    if (m.model && !m.ready) s.note(modelNote(m.model)).progress(m.model.loaded / m.model.total);
    m.listener = (data) => {
      watch(IDLE_LIMIT, "Transcription stopped responding. Check your connection and try again.");
      if (data.type === "stage") s.note(data.text);
      if (data.type === "model") s.note(modelNote(data)).progress(data.loaded / data.total);
      if (data.type === "window") {
        const w = windows[data.index];
        words.push(...wordsFromChunks(data.chunks, w.start, w.end));
        s.note(`${data.index + 1} of ${data.count} parts`).progress((data.index + 1) / data.count);
      }
      if (data.type === "done") stop(null, words);
      if (data.type === "error") stop(new PlainError(data.message));
    };
    m.worker.postMessage({ samples, windows: windows.map(({ from, to }) => ({ from, to })), language });
  });
}

function removeUpload(target) {
  const q = `key=${encodeURIComponent(target.key)}&ticket=${encodeURIComponent(target.ticket)}`;
  fetch(`/api/upload?${q}`, { method: "DELETE" }).catch(() => {});
}

function upload(f, ext, s) {
  return api("/api/upload", { kind: "source", ext, size: f.size }).then((r) => r.json()).then(
    (target) => new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", target.putUrl);
      xhr.upload.onprogress = (e) => e.lengthComputable && s.progress(e.loaded / e.total);
      const down = () => reject(new PlainError("Online storage isn't available right now."));
      xhr.onload = () => (xhr.status < 300 ? resolve(target) : down());
      xhr.onerror = down;
      xhr.send(f);
    })
  );
}

async function compress(target, share, s) {
  const { id, ticket } = await (await api("/api/compress", { key: target.key, ticket: target.ticket, level: "High", share })).json();
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const st = await (await api(`/api/compress?id=${encodeURIComponent(id)}&ticket=${encodeURIComponent(ticket)}`)).json();
    s.note(st.state);
    if (st.done) {
      if (st.state !== "completed" || !(st.link || st.downloadUrl)) throw new PlainError(st.error || "The compressed copy isn't available right now.");
      return st;
    }
  }
  throw new PlainError("The compressed copy took too long, so it was skipped.");
}

async function speakLine(text, voice, lang) {
  const res = await api("/api/speak", { text, voice, lang });
  return decodeClip(await res.arrayBuffer()).catch(() => {
    throw new PlainError("The dubbed voice isn't available right now.", { retry: true });
  });
}

function blobUrl(content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  urls.push(url);
  return url;
}

function addDownload(label, href, name) {
  const a = document.createElement("a");
  a.textContent = label;
  a.href = href;
  if (name) a.download = name;
  else { a.target = "_blank"; a.rel = "noopener"; }
  els.downloads.append(a);
}

function showResult(file, cues, dubUrl, lang, source) {
  downloaded = false;
  els.result.classList.remove("hidden");
  els.video.src = URL.createObjectURL(file);
  els.video.querySelectorAll("track").forEach((t) => t.remove());
  const track = document.createElement("track");
  track.kind = "subtitles";
  track.label = status.languages[lang] || lang;
  track.srclang = lang;
  track.src = blobUrl(toVtt(cues), "text/vtt");
  track.default = true;
  els.video.append(track);
  if (dubUrl) els.dub.src = dubUrl;
  else if (els.dub.getAttribute("src")) {
    els.dub.removeAttribute("src");
    els.dub.load();
  }
  els.burn.disabled = !canBurn(cues);
  if (els.burn.disabled) {
    els.burn.checked = false;
    els.makeNote.textContent = "Subtitles in this language can't be burned into the picture yet. They come as a track you can turn on.";
  }
  els.flip.hidden = !dubUrl;
  els.useDub.checked = true;
  els.dubLabel.textContent = status.languages[lang] || "Dubbed";
  els.origLabel.textContent = source && source !== "auto" ? status.languages[source] || "Original" : "Original";
  els.lines.replaceChildren(...cues.map((c) => {
    const li = document.createElement("li");
    const t = document.createElement("time");
    t.textContent = new Date(c.start * 1000).toISOString().slice(14, 19);
    li.append(t, document.createTextNode(c.text));
    return li;
  }));
  const base = file.name.replace(/\.[^.]+$/, "");
  addDownload("Subtitles (SRT)", blobUrl(toSrt(cues), "application/x-subrip"), `${base}.${lang}.srt`);
  addDownload("Subtitles (VTT)", blobUrl(toVtt(cues), "text/vtt"), `${base}.${lang}.vtt`);
  addDownload("Burn-in Subtitles (ASS)", blobUrl(toAss(cues), "text/plain"), `${base}.${lang}.ass`);
  if (dubUrl) addDownload("Dubbed Voice (WAV)", dubUrl, `${base}.${lang}.dub.wav`);
  sound.setMode("dub");
  soundNote();
}

const sound = createSound(els.video, els.dub);
let audioCtx = null;

// Made on the Start click, so browsers let it play.
function unlockAudio() {
  try {
    audioCtx ??= new AudioContext();
    audioCtx.resume().then(() => sound.attach(audioCtx)).catch(() => {});
    sound.attach(audioCtx);
  } catch {
    audioCtx = null;
  }
}

function soundNote() {
  const has = Boolean(els.dub.getAttribute("src"));
  const dub = has && els.useDub.checked;
  els.soundNote.textContent = has ? `The download will have the ${dub ? `${els.dubLabel.textContent} voice` : "original sound"}.` : "";
}

els.flip.addEventListener("change", () => {
  sound.setMode(els.useDub.checked ? "dub" : "original");
  soundNote();
});

function showShare({ link, file: stored }) {
  shared = { link, stored };
  els.shareOpen.href = link;
  els.shareNote.textContent = SHARE_NOTE;
  els.shareDelete.disabled = false;
  els.share.hidden = false;
}

function hideShare() {
  shared = null;
  els.share.hidden = true;
  els.shareOpen.removeAttribute("href");
}

els.shareCopy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(shared.link);
    els.shareNote.textContent = `Copied. ${SHARE_NOTE}`;
  } catch {
    els.shareNote.textContent = "Your browser didn't allow copying. Press Open Video and copy its address.";
  }
});

els.shareDelete.addEventListener("click", async () => {
  const { stored } = shared;
  els.shareDelete.disabled = true;
  try {
    await api(`/api/upload?key=${encodeURIComponent(stored.key)}&ticket=${encodeURIComponent(stored.ticket)}`, null, "DELETE");
    hideShare();
  } catch {
    els.shareDelete.disabled = false;
    els.shareNote.textContent = "It couldn't be deleted just now. Try again. It is removed by itself after the link ends.";
  }
});

const warnLeave = (e) => { e.preventDefault(); e.returnValue = ""; };

function clearResult() {
  els.result.classList.add("hidden");
  els.steps.replaceChildren();
  els.downloads.replaceChildren();
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  last = null;
  els.makeNote.textContent = "";
  hideShare();
}

async function run() {
  const id = ++runId;
  const current = () => id === runId;
  const source = els.source.value;
  const video = { file, duration, size };
  running = true;
  update.refresh();
  unlockAudio();
  els.start.disabled = true;
  els.sample.disabled = true;
  els.sampleNote.textContent = "";
  els.start.textContent = "Translate Video";
  els.keepOpen.classList.remove("hidden");
  window.addEventListener("beforeunload", warnLeave);
  els.progress.classList.remove("hidden");
  clearResult();
  const target = els.target.value;
  let lang = target;

  const want = { speech: chosen("speech"), storage: chosen("storage"), compress: chosen("compress") };

  // Sends the finished video through Hippius and Vidaio. The result is already on the page,
  // so whatever fails here only skips the shared copy.
  async function shareStep({ cues, dubWav }) {
    const ext = (video.file.name.split(".").pop() || "").toLowerCase();
    const mode = shareMode({ bytes: video.file.size, duration: video.duration, dub: Boolean(dubWav), webm: ext === "webm", drawable: canBurn(cues) });
    let copy = { blob: video.file, ext, finished: false };
    if (!current()) return;
    if (mode !== "original") {
      const b = step("Put the finished video together").start();
      const built = await optional(b, () => buildVideo(
        { file: video.file, cues, lang, size: video.size, dubWav, burn: mode === "burn", track: false },
        { note: (t) => b.note(t) },
      ));
      if (built.ok) {
        b.done();
        copy = { blob: new Blob([built.value.data], { type: built.value.type }), ext: built.value.ext, finished: true };
      } else b.skip("Skipped, so the original video is used.");
    }
    if (!current()) return;
    const up = step("Upload to Hippius storage (SN75)").start();
    const stored = await optional(up, () => using("storage", () => upload(copy.blob, copy.ext, up)));
    if (stored.ok) up.done();
    try {
      if (want.compress && current()) await compressStep(stored, copy.finished);
    } finally {
      if (stored.ok) removeUpload(stored.value);
    }
  }

  async function compressStep(stored, finished) {
    const c = step("Compress a light copy with Vidaio (SN85)").start();
    if (!stored.ok) return c.skip("Skipped, because the upload didn't finish.");
    if (video.duration > COMPRESS_MAX_SECONDS) return c.skip("Skipped, the compressed copy takes videos up to 10 minutes.");
    const made = await optional(c, () => using("compress", () => compress(stored.value, finished, c)));
    if (!made.ok) return;
    c.done();
    if (!current()) return;
    if (made.value.link) showShare(made.value);
    else addDownload(finished ? "Compressed Video (AV1)" : "Compressed Original (AV1)", made.value.downloadUrl);
  }

  let cur;
  try {
    const a = (cur = step("Pull out the audio").start());
    const samples = decoded?.file === video.file ? decoded.samples : await decodeToMono16k(video.file, (t) => a.note(t)).catch(() => {
      throw new PlainError("This browser couldn't read the sound in this video.");
    });
    decoded = { file: video.file, samples };
    a.done(`${formatBytes(samples.length * 2)} of speech audio instead of ${formatBytes(video.file.size)} of video`);

    const t = (cur = step("Transcribe on this device").start());
    // A failed try drops its worker, so each retry starts a fresh one. Earlier steps aren't repeated.
    const tries = {
      tries: LOAD_TRIES,
      wait: LOAD_WAIT,
      onRetry: (n, total) => t.note(`The speech model stopped. Trying again (${n} of ${total}).`).progress(0),
    };
    let spoken = source;
    if (source === "auto") {
      const heard = decideLanguage(await retry(() => detectLanguage(samples, t), tries), status.languages);
      if (!heard.ok) {
        unsureFile = file;
        els.source.focus();
        throw new PlainError(languageMessage(heard.reason));
      }
      spoken = heard.code;
    }
    // The select stays on Auto, so the next video is judged afresh.
    lang = nextTarget(spoken, target);
    if (!Object.hasOwn(status.languages, lang)) lang = "en";
    const voice = voiceChoice(lang, els.voice.value).value;
    const only = subtitlesOnly({ spoken, target: lang, file: video.file, unsureFile });
    want.speech = want.speech && Boolean(voice) && !only;
    const words = await retry(() => transcribe(samples, spoken, t), tries);
    const cues = buildCues([{ words }], video.duration);
    if (!cues.length) throw new PlainError("No speech was found in this video.");
    t.done(`${cues.length} lines`);

    const tr = (cur = step("Translate with Kitani (SN132)").start());
    let translated = cues;
    if (only) tr.skip(`This video is already in ${status.languages[lang]}, so you're getting subtitles only.`);
    else {
      translated = await using("translate", async () => (await (await api("/api/translate", { cues, target: lang, source: spoken })).json()).cues);
      tr.done();
    }

    let dubUrl = null;
    let dubWav = null;
    cur = null;
    if (want.speech) {
      const v = step("Voice the dub with Chutes (SN64)").start();
      const voiced = await optional(v, () => using("speech", () => voiceLines(translated, {
        speak: (cue) => speakLine(cue.text, voice, lang),
        onLine: (n) => v.note(`${n} of ${translated.length} lines`).progress(n / translated.length),
      })));
      if (voiced.ok) {
        v.done();
        const m = step("Mix the dubbed track").start();
        const mixed = await optional(m, async () => {
          const plan = planDub(translated, voiced.value.map((c) => c.duration), video.duration);
          const out = await renderDub({ duration: video.duration, plan, clips: voiced.value });
          return { plan, wav: encodeWav(out.samples, out.rate) };
        });
        if (mixed.ok) {
          dubWav = mixed.value.wav;
          dubUrl = blobUrl(dubWav, "audio/wav");
          const tight = mixed.value.plan.filter((p) => p.overflow).length;
          m.done(tight ? `${tight} lines run long` : "");
        }
      }
    }
    last = { file: video.file, size: video.size, cues: translated, lang, dubWav };
    showResult(video.file, translated, dubUrl, lang, spoken);
    els.start.disabled = false;
    // Trial page: no dub means nothing worth compressing, so stop before the paid step.
    if (want.storage && chosen("speech") && !only && !dubWav) step("Shared copy").start().skip("Skipped, because there is no dub to check.");
    else if (want.storage) await shareStep({ cues: translated, dubWav });
  } catch (err) {
    const msg = plainMessage(err);
    if (cur) cur.fail(msg);
    else step("Stopped").fail(msg);
    els.start.textContent = "Try Again";
  } finally {
    if (current()) {
      els.start.disabled = false;
      els.sample.disabled = false;
      window.removeEventListener("beforeunload", warnLeave);
      els.keepOpen.classList.add("hidden");
      running = false;
      update.refresh();
    }
  }
}

// Shows a dub made earlier, so visitors can see a result without a run.
async function showSample() {
  if (running) return;
  if (building) {
    els.sampleNote.textContent = "Your video is still being built. Try again when it's done.";
    return;
  }
  unlockAudio();
  els.sample.disabled = true;
  els.sampleNote.textContent = "Loading the example";
  try {
    const s = await loadSample();
    if (running || building) return;
    clearResult();
    els.progress.classList.add("hidden");
    last = { file: s.file, size: s.size, cues: s.cues, lang: s.to, dubWav: s.dubWav };
    showResult(s.file, s.cues, blobUrl(s.dubWav, "audio/wav"), s.to, s.from);
    downloaded = true;
    const names = status.languages;
    els.sampleNote.textContent = `This ${names[s.from] || s.from} video was dubbed into ${names[s.to] || s.to} with Dubbit on ${s.made}. Playing it here doesn't run anything new.`;
    els.result.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    els.sampleNote.textContent = plainMessage(err);
  } finally {
    els.sample.disabled = running;
  }
}

els.start.addEventListener("click", run);
els.sample.addEventListener("click", showSample);
init();

async function makeVideo() {
  if (!last) return;
  if (last.file.size > MAX_BUILD_BYTES) {
    els.makeNote.textContent = "Videos over 300 MB are too big to build in the browser. The subtitle files below still work.";
    return;
  }
  const { file: video, lang, cues, size: frame } = last;
  const burn = els.burn.checked;
  els.makeVideo.disabled = true;
  building = true;
  update.refresh();
  window.addEventListener("beforeunload", warnLeave);
  try {
    const made = await buildVideo(
      { file: video, cues, lang, size: frame, dubWav: els.useDub.checked ? last.dubWav : null, burn },
      { note: (t) => { els.makeNote.textContent = `${t}. Keep this tab open.`; } },
    );
    const url = blobUrl(made.data, made.type);
    const name = `${video.name.replace(/\.[^.]+$/, "")}.${lang}${burn ? ".subtitled" : ""}.${made.ext}`;
    addDownload(`Your Video (${made.ext.toUpperCase()})`, url, name);
    downloaded = true;
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    els.makeNote.textContent = burn ? "Done. The subtitles are part of the picture." : "Done. Turn the subtitles on in your video player if they don't show.";
  } catch (err) {
    els.makeNote.textContent = `${plainMessage(err, "The video couldn't be built.")} The subtitle files below still work.`;
  } finally {
    els.makeVideo.disabled = false;
    building = false;
    update.refresh();
    if (!running) window.removeEventListener("beforeunload", warnLeave);
  }
}

els.makeVideo.addEventListener("click", makeVideo);
