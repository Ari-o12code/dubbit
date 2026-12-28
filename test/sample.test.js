import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { loadSample } from "../public/js/sample.js";

const info = { from: "en", to: "fr", made: "December 22, 2026", size: { width: 640, height: 360 }, cues: [{ start: 0, end: 1, text: "Salut" }] };

test("the example only reads files that ship with the page", async () => {
  const asked = [];
  const s = await loadSample(async (u) => (asked.push(u), new Response(u.endsWith(".json") ? JSON.stringify(info) : new Uint8Array([1, 2, 3]))));
  assert.deepEqual(asked.sort(), ["/sample/dub.wav", "/sample/sample.json", "/sample/sample.mp4"]);
  assert.equal(s.file.size, 3);
  assert.equal(s.dubWav.byteLength, 3);
  assert.deepEqual([s.from, s.to, s.made, s.cues], [info.from, info.to, info.made, info.cues]);
});

test("a missing example gives a plain message", async () => {
  for (const f of [async () => new Response("", { status: 404 }), async () => { throw new TypeError("Failed to fetch"); }]) {
    await assert.rejects(loadSample(f), /couldn't be loaded. Try again/);
  }
});

test("the example's files ship with the page and fit together", () => {
  const dir = new URL("../public/sample/", import.meta.url);
  const s = JSON.parse(readFileSync(new URL("sample.json", dir), "utf8"));
  const wav = readFileSync(new URL("dub.wav", dir));
  const seconds = (wav.length - 44) / wav.readUInt32LE(28);
  assert.ok(s.cues.length > 0 && s.cues.at(-1).end < seconds);
  assert.equal(wav.toString("latin1", 0, 4), "RIFF");
  assert.ok(statSync(new URL("sample.mp4", dir)).size > 100_000);
  assert.match(s.made, /^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
});
