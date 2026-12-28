import { test } from "node:test";
import assert from "node:assert/strict";
import { planDub } from "../public/js/dubplan.js";
import { startCompression, taskStatus } from "../lib/vidaio.js";
import { speak } from "../lib/tts.js";

test("clips that fit play at normal speed", () => {
  const plan = planDub([{ start: 0, end: 2 }, { start: 3, end: 5 }], [1.5, 1], 10);
  assert.deepEqual(plan[0], { start: 0, rate: 1, end: 1.5, overflow: false });
});

test("long clips speed up to fit, capped at 1.35x", () => {
  const [a, b] = planDub([{ start: 0, end: 2 }, { start: 2, end: 4 }], [2.3, 9], 6);
  assert.ok(a.rate > 1 && a.rate <= 1.35 && !a.overflow);
  assert.equal(b.rate, 1.35);
  assert.equal(b.overflow, true);
});

test("each cue needs a clip", () => {
  assert.throws(() => planDub([{ start: 0 }], []), /one clip/);
});

const vcfg = { baseUrl: "https://vidaio.test", apiKey: "vk", startPath: "/compression", statusPath: "/compression/{id}" };

test("Vidaio start sends the key header and https link only", async () => {
  let seen;
  const out = await startCompression("https://s3.hippius.com/b/x.mp4", {
    cfg: vcfg,
    fetchImpl: async (url, init) => ((seen = { url, init }), new Response('{"task_id":"t1"}')),
  });
  assert.equal(out.id, "t1");
  assert.equal(seen.init.headers["x-api-key"], "vk");
  assert.deepEqual(JSON.parse(seen.init.body), { video_url: "https://s3.hippius.com/b/x.mp4", compression_type: "High" });
  await assert.rejects(startCompression("http://x/y.mp4", { cfg: vcfg }), /https/);
});

test("Vidaio status reads completion and rejects odd ids", async () => {
  const s = await taskStatus("t1", { cfg: vcfg, fetchImpl: async () => new Response('{"status":"completed","download_url":"https://d/x"}') });
  assert.deepEqual(s, { state: "completed", done: true, downloadUrl: "https://d/x", credits: null, delivering: false, error: null });
  await assert.rejects(taskStatus("../admin", { cfg: vcfg }), /bad task id/);
});

test("Chutes speech posts text and voice and returns audio", async () => {
  let body, auth;
  const buf = await speak("Bonjour", {
    voice: "ff_siwis",
    cfg: { url: "https://tts.test/tts/kokoro", apiKey: "ck" },
    fetchImpl: async (url, init) => {
      body = JSON.parse(init.body);
      auth = init.headers.authorization;
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/wav" } });
    },
  });
  assert.equal(buf.length, 3);
  assert.deepEqual(body, { text: "Bonjour", voice: "ff_siwis", speed: 1 });
  assert.equal(auth, "Bearer ck");
  await assert.rejects(
    speak("Bonjour", { voice: "ff_siwis", cfg: { url: "https://tts.test", apiKey: "ck" }, fetchImpl: async () => Response.json({ error: "x" }) }),
    /did not return audio/
  );
});
