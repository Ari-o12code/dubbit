import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceLines } from "../public/js/dub.js";
import { PlainError } from "../public/js/flow.js";
import { runSpeak } from "../api/speak.js";

const sleep = async () => {};
const cues = ["a", "b", "c", "d"].map((text) => ({ text }));

test("a voice line that fails once is asked for again and the dub is kept", async () => {
  const calls = [];
  const seen = [];
  const clips = await voiceLines(cues, {
    sleep,
    onLine: (n) => seen.push(n),
    speak: async ({ text }) => {
      calls.push(text);
      if (text === "c" && calls.filter((t) => t === "c").length === 1) throw new PlainError("busy", { retry: true });
      return text.toUpperCase();
    },
  });
  assert.deepEqual(clips, ["A", "B", "C", "D"]);
  assert.equal(calls.length, 5);
  assert.deepEqual(seen, [1, 2, 3, 4]);
});

test("a line that keeps failing is tried 3 times, then the voice is given up", async () => {
  let n = 0;
  await assert.rejects(voiceLines([{ text: "x" }], { sleep, speak: async () => { n++; throw new PlainError("down", { retry: true }); } }), /down/);
  assert.equal(n, 3);
});

test("a visitor at their daily cap is not retried", async () => {
  let n = 0;
  await assert.rejects(voiceLines([{ text: "x" }], { sleep, speak: async () => { n++; throw new PlainError("You've used today's dubbed voice lines."); } }), /today's/);
  assert.equal(n, 1);
});

test("every try is counted against the daily cap", async () => {
  let counted = 0;
  let sent = 0;
  const deps = {
    before: async () => counted++,
    cfg: { url: "https://tts.test", apiKey: "k" },
    fetchImpl: async () => (++sent < 3 ? new Response("", { status: 500 }) : new Response("wav", { headers: { "content-type": "audio/wav" } })),
  };
  await voiceLines([{ text: "Hola" }], {
    sleep,
    speak: ({ text }) => runSpeak({ text, lang: "es" }, deps).catch((e) => { throw Object.assign(e, { retry: true }); }),
  });
  assert.deepEqual([sent, counted], [3, 3]);
});
