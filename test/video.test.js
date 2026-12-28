import { test } from "node:test";
import assert from "node:assert/strict";
import { muxPlan, canBurn } from "../public/js/video.js";
import { toAss } from "../public/js/cues.js";

test("soft subtitles copy the picture and add the dub", () => {
  const p = muxPlan({ ext: "mp4", lang: "fr", dub: true });
  assert.deepEqual(p.args.slice(0, 6), ["-i", "in.mp4", "-i", "dub.wav", "-i", "subs.srt"]);
  assert.ok(p.args.join(" ").includes("-map 1:a:0 -map 2:s:0 -c:v copy"));
  assert.ok(p.args.includes("mov_text"));
  assert.ok(p.args.includes("language=fra"));
  assert.equal(p.output, "out.mp4");
});

test("without a dub the original audio is kept if present", () => {
  const p = muxPlan({ ext: "mov", lang: "yo" });
  assert.ok(p.args.join(" ").includes("-map 0:a:0? -map 1:s:0"));
  assert.ok(!p.args.includes("-shortest"));
});

test("webm stays webm with vtt subtitles", () => {
  const p = muxPlan({ ext: "webm", lang: "es" });
  assert.equal(p.output, "out.webm");
  assert.equal(p.subs, "subs.vtt");
  assert.ok(p.args.includes("webvtt") && p.args.includes("libopus"));
});

test("burned-in subtitles re-encode with the ass filter", () => {
  const p = muxPlan({ ext: "webm", lang: "de", burn: true });
  assert.equal(p.output, "out.mp4");
  assert.ok(p.args.includes("ass=subs.ass:fontsdir=/fonts"));
  assert.ok(p.args.includes("libx264"));
  assert.ok(!p.args.join(" ").includes(":s:0"));
});

test("subtitles are only burned in when the font can draw them", () => {
  const ok = (text) => canBurn([{ text: "Hello" }, { text }]);
  for (const text of ["Ça marche, déjà !", "Ẹ kú ọjọ́ ṣe dáadáa", "Ɓera ɗan ƙasa", "Ị nọ ụlọ ọṅụ", "Привет, объём", "Güneş ığdır", "100% \u2026 \u201cok\u201d"]) assert.ok(ok(text), text);
  for (const text of ["مرحبا", "नमस्ते", "你好", "こんにちは", "안녕하세요"]) assert.ok(!ok(text), text);
});

test("ass subtitles scale with the video size", () => {
  const land = toAss([], { width: 1920, height: 1080 });
  const port = toAss([], { width: 1080, height: 1920 });
  assert.match(land, /PlayResX: 1920\nPlayResY: 1080/);
  assert.match(land, /Montserrat SemiBold,56,/);
  assert.match(port, /Montserrat SemiBold,56,.*,169$/m);
});
