import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreLogits, pickWindows, decideLanguage, languageMessage, nextTarget, subtitlesOnly } from "../public/js/language.js";
import { LANGUAGES } from "../lib/validate.js";
import { serviceStatus } from "../api/status.js";
import { runTranslate } from "../api/translate.js";

// Scores measured with Whisper base on real clips (Dec 28): language probabilities and no-speech chance.
const measured = {
  englishDemo: { noSpeech: 0.3, probs: { en: 0.709, fr: 0.282, pt: 0.002 } },
  french: { noSpeech: 0.025, probs: { fr: 0.998, en: 0.0005 } },
  frenchAfterMusic: { noSpeech: 0.054, probs: { fr: 0.997, en: 0.001 } },
  spanish: { noSpeech: 0.007, probs: { es: 0.985, en: 0.01 } },
  music: { noSpeech: 0.648, probs: { en: 0.413, nn: 0.275 } },
  noise: { noSpeech: 0.787, probs: { nn: 0.459, en: 0.2 } },
  silence: { noSpeech: 0.929, probs: { en: 0.343, cy: 0.182 } },
};

test("clear speech is detected, the English demo clip included", () => {
  assert.deepEqual(pick(decideLanguage([measured.englishDemo], LANGUAGES)), { ok: true, code: "en" });
  assert.deepEqual(pick(decideLanguage([measured.french], LANGUAGES)), { ok: true, code: "fr" });
  assert.deepEqual(pick(decideLanguage([measured.frenchAfterMusic], LANGUAGES)), { ok: true, code: "fr" });
  assert.deepEqual(pick(decideLanguage([measured.spanish], LANGUAGES)), { ok: true, code: "es" });
});

test("music, noise and silence don't decide the language", () => {
  for (const s of [measured.music, measured.noise, measured.silence]) assert.equal(decideLanguage([s], LANGUAGES).reason, "unclear");
  assert.deepEqual(pick(decideLanguage([measured.music, measured.french, measured.silence], LANGUAGES)), { ok: true, code: "fr" });
});

test("an uncertain guess asks the visitor to choose", () => {
  const r = decideLanguage([{ noSpeech: 0.1, probs: { fr: 0.4, es: 0.35, it: 0.25 } }], LANGUAGES);
  assert.equal(r.ok, false);
  assert.equal(r.reason, "unclear");
  assert.match(languageMessage(r.reason), /couldn't tell.*Spoken in/);
});

test("a failed detection asks the visitor to choose, never falls back to English", () => {
  for (const scores of [null, [], [null]]) {
    const r = decideLanguage(scores, LANGUAGES);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "unclear");
  }
});

test("a language Dubbit doesn't offer gets its own message", () => {
  const r = decideLanguage([{ noSpeech: 0.05, probs: { nl: 0.97, de: 0.02 } }], LANGUAGES);
  assert.equal(r.reason, "unsupported");
  assert.match(languageMessage(r.reason), /doesn't offer/);
});

test("logits become language and no-speech chances", () => {
  const logits = new Float32Array(10).fill(-5);
  logits[3] = 4; // fr
  logits[4] = 2; // en
  logits[9] = 0; // no speech
  const s = scoreLogits(logits, [["fr", 3], ["en", 4]], 9);
  assert.ok(Math.abs(s.probs.fr + s.probs.en - 1) < 1e-9);
  assert.ok(s.probs.fr > 0.85);
  assert.ok(s.noSpeech > 0 && s.noSpeech < 0.05);
});

test("windows are sampled from the start, middle and end", () => {
  const ws = Array.from({ length: 9 }, (_, i) => ({ from: i }));
  assert.deepEqual(pickWindows(ws).map((w) => w.from), [0, 4, 8]);
  assert.equal(pickWindows(ws.slice(0, 2)).length, 2);
});

test("Auto translates English to French and anything else to English", () => {
  assert.equal(nextTarget("fr", "auto"), "en");
  assert.equal(nextTarget("es", "auto"), "en");
  assert.equal(nextTarget("en", "auto"), "fr");
});

test("a language picked in Translate to always stays", () => {
  assert.equal(nextTarget("es", "fr"), "fr");
  assert.equal(nextTarget("fr", "es"), "es");
  assert.equal(nextTarget("en", "de"), "de");
  assert.equal(nextTarget("fr", "fr"), "fr");
});

test("a video already in the target language gets subtitles only", () => {
  const video = {};
  assert.equal(subtitlesOnly({ spoken: "fr", target: "fr", file: video, unsureFile: null }), true);
  assert.equal(subtitlesOnly({ spoken: "es", target: "fr", file: video, unsureFile: null }), false);
});

test("a video Detect was unsure of runs in full, even in the same language", () => {
  const video = {};
  assert.equal(subtitlesOnly({ spoken: "fr", target: "fr", file: video, unsureFile: video }), false);
});

test("a new video after an unsure one is judged afresh", () => {
  const first = {};
  const second = {};
  assert.equal(subtitlesOnly({ spoken: "fr", target: "fr", file: second, unsureFile: first }), true);
});

function pick(r) {
  return { ok: r.ok, code: r.code };
}

// Codes Whisper can transcribe, from Transformers.js 4.3.2.
const WHISPER = "en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su".split(" ");

test("Spoken in offers only languages Whisper knows, and Igbo stays a target", () => {
  const { spoken, languages } = serviceStatus({});
  assert.deepEqual(spoken.filter((c) => !WHISPER.includes(c)), []);
  assert.deepEqual(Object.keys(languages).filter((c) => !spoken.includes(c)), ["ig"]);
  assert.equal(languages.ig, "Igbo");
});

test("the server refuses Igbo as the spoken language and takes it as the target", async () => {
  const cues = [{ start: 0, end: 1, text: "Hi." }];
  const deps = {
    cfg: { baseUrl: "https://k.test/v1", apiKey: "k", model: "m" },
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"1":"Ndewo."}' } }] })),
  };
  await assert.rejects(runTranslate({ source: "ig", target: "en", cues }, deps), /unsupported source/);
  assert.equal((await runTranslate({ source: "en", target: "ig", cues }, deps)).cues[0].text, "Ndewo.");
});
