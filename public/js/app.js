import { buildCues, toSrt, toVtt, toAss } from "./cues.js";
import { planDub } from "./dubplan.js";
import { decodeToMono16k, findWindows, wordsFromChunks, encodeWav, SAMPLE_RATE } from "./audio.js";
import { decodeClip, renderDub } from "./mix.js";

const MAX_BYTES = 500 * 1024 * 1024;
const MAX_SECONDS = 15 * 60;
const COMPRESS_MAX_SECONDS = 10 * 60;
const SPEAK_CONCURRENCY = 3;

const $ = (id) => document.getElementById(id);
const els = {
  file: $("file"), drop: $("drop"), source: $("source"), target: $("target"), voice: $("voice"),
  start: $("start"), services: $("services"), progress: $("progress"), steps: $("steps"),
  result: $("result"), video: $("video"), dub: $("dub"), useDub: $("useDub"),
  downloads: $("downloads"), lines: $("lines"),
};

let status = {};
let file = null;
let duration = 0;
const urls = [];

async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  if (!res.ok) {
    const msg = (await res.json().catch(() => ({}))).error || `request failed (${res.status})`;
    throw new Error(msg);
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
    status = { languages: { en: "English" } };
  }
  for (const [code, name] of Object.entries(status.languages)) {
    option(els.source, code, name);
    option(els.target, code, name);
  }
  els.target.value = "fr";
  const missing = [["translate", "translation"], ["speech", "voice"], ["storage", "storage"], ["compress", "compression"]]
    .filter(([k]) => !status[k]).map(([, n]) => n);
  for (const li of document.querySelectorAll("#subnets li")) li.classList.toggle("on", Boolean(status[li.dataset.key]));
  els.services.textContent = missing.length ? `Not set up on this server yet: ${missing.join(", ")}.` : "";
}

function pick(f) {
  if (!f) return;
  if (f.size > MAX_BYTES) return alert("Videos up to 500 MB are supported.");
  file = f;
  const probe = document.createElement("video");
  probe.preload = "metadata";
  probe.onloadedmetadata = () => {
    duration = probe.duration;
    URL.revokeObjectURL(probe.src);
    if (!Number.isFinite(duration) || duration > MAX_SECONDS) {
      file = null;
      els.start.disabled = true;
      return alert("Videos up to 15 minutes are supported.");
    }
    els.drop.querySelector(".drop-title").textContent = f.name;
    els.start.disabled = false;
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
    fail(t) { li.className = "failed"; note.textContent = t; return this; },
  };
}

function transcribe(samples, language, s) {
  return new Promise((resolve, reject) => {
    const windows = findWindows(samples);
    const worker = new Worker("/js/worker.js", { type: "module" });
    const words = [];
    worker.onmessage = ({ data }) => {
      if (data.type === "model") s.note(`Loading the speech model, ${Math.round((data.loaded / data.total) * 100)}%`);
      if (data.type === "window") {
        const w = windows[data.index];
        words.push(...wordsFromChunks(data.chunks, w.start, w.end));
        s.note(`${data.index + 1} of ${data.count} parts`).progress((data.index + 1) / data.count);
      }
      if (data.type === "done") { worker.terminate(); resolve(words); }
      if (data.type === "error") { worker.terminate(); reject(new Error(data.message)); }
    };
    worker.postMessage({ samples, windows: windows.map(({ from, to }) => ({ from, to })), language });
  });
}

function upload(f, s) {
  const ext = f.name.split(".").pop().toLowerCase();
  return api("/api/upload", { kind: "source", ext, size: f.size }).then((r) => r.json()).then(
    (target) => new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", target.putUrl);
      xhr.upload.onprogress = (e) => e.lengthComputable && s.progress(e.loaded / e.total);
      xhr.onload = () => (xhr.status < 300 ? resolve(target) : reject(new Error(`upload failed (${xhr.status})`)));
      xhr.onerror = () => reject(new Error("upload failed"));
      xhr.send(f);
    })
  );
}

async function compress(key, s) {
  const { id } = await (await api("/api/compress", { key, level: "High" })).json();
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const st = await (await api(`/api/compress?id=${encodeURIComponent(id)}`)).json();
    s.note(st.state);
    if (st.done) {
      if (st.state !== "completed") throw new Error(st.error || st.state);
      return st.downloadUrl;
    }
  }
  throw new Error("compression is taking too long");
}

async function voiceLines(cues, voice, s) {
  const clips = new Array(cues.length);
  let next = 0;
  let done = 0;
  async function lane() {
    while (next < cues.length) {
      const i = next++;
      const res = await api("/api/speak", { text: cues[i].text, voice });
      clips[i] = await decodeClip(await res.arrayBuffer());
      s.note(`${++done} of ${cues.length} lines`).progress(done / cues.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(SPEAK_CONCURRENCY, cues.length) }, lane));
  return clips;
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

function showResult(cues, dubUrl, lang) {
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
  addDownload("Burn-in subtitles (ASS)", blobUrl(toAss(cues), "text/plain"), `${base}.${lang}.ass`);
  if (dubUrl) addDownload("Dubbed voice (WAV)", dubUrl, `${base}.${lang}.dub.wav`);
  syncDub();
}

function syncDub() {
  const v = els.video;
  const a = els.dub;
  const on = () => els.useDub.checked && a.src;
  const align = () => { if (on() && Math.abs(a.currentTime - v.currentTime) > 0.15) a.currentTime = v.currentTime; };
  v.muted = Boolean(on());
  v.onplay = () => { if (on()) { align(); a.play(); } };
  v.onpause = () => a.pause();
  v.onseeked = align;
  v.ontimeupdate = align;
  v.onratechange = () => { a.playbackRate = v.playbackRate; };
  els.useDub.onchange = () => { v.muted = Boolean(on()); if (on() && !v.paused) { align(); a.play(); } else a.pause(); };
}

async function run() {
  els.start.disabled = true;
  els.progress.classList.remove("hidden");
  els.result.classList.add("hidden");
  els.steps.replaceChildren();
  els.downloads.replaceChildren();
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const lang = els.target.value;
  const source = els.source.value;

  const side = (async () => {
    if (!status.storage) return;
    const up = step("Upload to Hippius storage (SN75)").start();
    try {
      const target = await upload(file, up);
      up.done();
      if (!status.compress) return;
      const c = step("Compress a light copy with Vidaio (SN85)").start();
      if (duration > COMPRESS_MAX_SECONDS) return c.done("skipped, Vidaio takes up to 10 minutes");
      const link = await compress(target.key, c);
      c.done();
      addDownload("Compressed video (AV1)", link);
    } catch (err) {
      up.fail(err.message);
    }
  })();

  try {
    const a = step("Pull out the audio").start();
    const samples = await decodeToMono16k(file, (t) => a.note(t));
    a.done(`${Math.round((samples.length * 2) / 1024 / 1024)} MB of speech audio instead of ${Math.round(file.size / 1024 / 1024)} MB of video`);

    const t = step("Transcribe on this device").start();
    const words = await transcribe(samples, source, t);
    const cues = buildCues([{ words }], duration);
    if (!cues.length) throw Object.assign(new Error("no speech found"), { step: t });
    t.done(`${cues.length} lines`);

    const tr = step("Translate with Kitani (SN132)").start();
    const translated = (await (await api("/api/translate", { cues, target: lang, source })).json()).cues;
    tr.done();

    let dubUrl = null;
    if (status.speech) {
      const v = step("Voice the dub with Soren (SN84)").start();
      const clips = await voiceLines(translated, els.voice.value, v);
      v.done();
      const m = step("Mix the dubbed track").start();
      const plan = planDub(translated, clips.map((c) => c.duration), duration);
      const out = await renderDub({ duration, plan, clips, bed: samples, bedRate: SAMPLE_RATE });
      dubUrl = blobUrl(encodeWav(out.samples, out.rate), "audio/wav");
      const tight = plan.filter((p) => p.overflow).length;
      m.done(tight ? `${tight} lines run long` : "");
    }
    showResult(translated, dubUrl, lang);
  } catch (err) {
    step("Stopped").fail(err.message);
  } finally {
    els.start.disabled = false;
    await side;
  }
}

els.start.addEventListener("click", run);
init();
