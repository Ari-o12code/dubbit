import { test } from "node:test";
import assert from "node:assert/strict";
import { findWindows, wordsFromChunks, encodeWav, formatBytes } from "../public/js/audio.js";

function tone(seconds, sr, silentAt = []) {
  const x = new Float32Array(seconds * sr);
  for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin(i / 3);
  for (const [a, b] of silentAt) x.fill(0, a * sr, b * sr);
  return x;
}

test("long audio splits into windows under 28 s at a quiet point", () => {
  const sr = 1000;
  const wins = findWindows(tone(70, sr, [[20, 20.5], [45, 45.5]]), sr);
  assert.ok(wins.length >= 3);
  for (const w of wins) assert.ok(w.end - w.start <= 28.001);
  assert.ok(Math.abs(wins[0].end - 20.25) < 0.3, `first cut at ${wins[0].end}`);
  assert.equal(wins.at(-1).end, 70);
  for (let i = 1; i < wins.length; i++) assert.equal(wins[i].start, wins[i - 1].end);
});

test("short audio is one window", () => {
  assert.equal(findWindows(tone(10, 1000), 1000).length, 1);
});

test("word chunks are offset and kept in order", () => {
  const words = wordsFromChunks([
    { text: " Hello", timestamp: [0.5, 0.9] },
    { text: " world.", timestamp: [0.4, null] },
    { text: "", timestamp: [1, 2] },
  ], 30, 58);
  assert.deepEqual(words, [
    { w: "Hello", start: 30.5, end: 30.9 },
    { w: "world.", start: 30.5, end: 30.7 },
  ]);
});

test("WAV header describes 16-bit mono PCM", () => {
  const buf = encodeWav(new Float32Array([0, 1, -1]), 24000);
  const v = new DataView(buf);
  assert.equal(buf.byteLength, 50);
  assert.equal(v.getUint32(24, true), 24000);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getInt16(46, true), 32767);
  assert.equal(v.getInt16(48, true), -32768);
});

test("sizes under 1 MB show in KB, never 0", () => {
  assert.equal(formatBytes(180 * 1024), "180 KB");
  assert.equal(formatBytes(10), "1 KB");
  assert.equal(formatBytes(3 * 1024 * 1024), "3 MB");
  assert.equal(formatBytes(2.5 * 1024 * 1024), "2.5 MB");
  assert.equal(formatBytes(120 * 1024 * 1024), "120 MB");
});
