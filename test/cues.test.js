import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCues, toSrt, toVtt, toAss } from "../public/js/cues.js";

const w = (word, start, end) => ({ w: word, start, end });

test("one cue per sentence", () => {
  const cues = buildCues([{ words: [w("Hello", 0, 0.4), w("there.", 0.5, 0.9), w("Next", 2, 2.4), w("one.", 2.5, 3)] }]);
  assert.deepEqual(cues.map((c) => c.text), ["Hello there.", "Next one."]);
});

test("short cues stretch to 1.4 s without overlapping the next", () => {
  const cues = buildCues([{ words: [w("Hi.", 0, 0.3), w("Yes.", 1, 1.3)] }]);
  assert.equal(cues[0].end, 0.96);
  assert.ok(cues[0].end < cues[1].start);
  assert.equal(cues[1].end, 2.4);
});

test("long sentences split at a word time", () => {
  const words = Array.from({ length: 12 }, (_, i) => w(i === 11 ? "end." : `w${i}`, i, i + 0.8));
  const cues = buildCues([{ words }]);
  assert.ok(cues.length >= 3);
  for (const c of cues) assert.ok(c.end - c.start <= 5.01, `cue ${c.text} too long`);
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i - 1].end < cues[i].start);
});

test("overlapping speech never gives overlapping cues", () => {
  const cues = buildCues([{ words: [w("First", 0, 1), w("line.", 1, 2.4)] }, { words: [w("Second.", 2.2, 3)] }]);
  assert.ok(cues[0].end < cues[1].start);
});

test("cues never run past the video", () => {
  const cues = buildCues([{ words: [w("Bye.", 9.5, 9.8)] }], 10);
  assert.equal(cues[0].end, 10);
});

test("segments without word timings still produce cues", () => {
  const cues = buildCues([{ start: 1, end: 3, text: "Plain segment." }]);
  assert.deepEqual(cues, [{ start: 1, end: 3, text: "Plain segment." }]);
});

test("SRT, VTT and ASS formats", () => {
  const cues = [{ start: 61.5, end: 63.25, text: "Hi {there}" }];
  assert.equal(toSrt(cues), "1\n00:01:01,500 --> 00:01:03,250\nHi {there}\n");
  assert.ok(toVtt(cues).startsWith("WEBVTT\n\n00:01:01.500 --> 00:01:03.250"));
  const ass = toAss(cues);
  assert.match(ass, /Dialogue: 0,0:01:01\.50,0:01:03\.25,Default,Hi there/);
  assert.doesNotMatch(ass, /[{}]/);
});
