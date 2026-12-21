import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpload } from "../api/upload.js";
import { runTranslate } from "../api/translate.js";
import { runSpeak } from "../api/speak.js";
import { runVoices } from "../api/voices.js";
import { runCompress } from "../api/compress.js";
import { serviceStatus } from "../api/status.js";
import { handler, HttpError } from "../lib/server.js";

const env = { HIPPIUS_BUCKET: "media", HIPPIUS_ACCESS_KEY_ID: "AK", HIPPIUS_SECRET_ACCESS_KEY: "SK" };

test("upload signs the exact size and a short-lived PUT", async () => {
  const out = await createUpload({ kind: "source", ext: "mp4", size: 1234 }, env);
  const put = new URL(out.putUrl);
  assert.match(out.key, /^uploads\/[0-9a-f-]{36}\.mp4$/);
  assert.equal(put.searchParams.get("X-Amz-SignedHeaders"), "content-length;host");
  assert.equal(put.searchParams.get("X-Amz-Expires"), "900");
  assert.equal(new URL(out.getUrl).searchParams.get("X-Amz-Expires"), "86400");
});

test("upload refuses big files, odd types and missing storage", async () => {
  await assert.rejects(createUpload({ ext: "mp4", size: 600 * 1024 * 1024 }, env), /500 MB/);
  await assert.rejects(createUpload({ ext: "exe", size: 10 }, env), /unsupported/);
  await assert.rejects(createUpload({ ext: "mp4", size: 10 }, {}), /not configured/);
});

test("translate checks languages and timing before calling the model", async () => {
  let called = false;
  const deps = { cfg: { baseUrl: "https://k.test/v1", apiKey: "k", model: "m" }, fetchImpl: async () => ((called = true), new Response("{}")) };
  await assert.rejects(runTranslate({ target: "xx", cues: [{ start: 0, end: 1, text: "a" }] }, deps), /unsupported target/);
  await assert.rejects(runTranslate({ target: "fr", cues: [{ start: 2, end: 1, text: "a" }] }, deps), /timing/);
  await assert.rejects(runTranslate({ target: "fr", cues: [] }, deps), /no subtitles/);
  assert.equal(called, false);
});

test("translate names both languages to the model", async () => {
  let prompt;
  const out = await runTranslate(
    { target: "fr", source: "en", cues: [{ start: 0, end: 1, text: "Hi." }] },
    {
      cfg: { baseUrl: "https://k.test/v1", apiKey: "k", model: "m" },
      fetchImpl: async (u, init) => ((prompt = JSON.parse(init.body).messages[1].content), new Response(JSON.stringify({ choices: [{ message: { content: '["Salut."]' } }] }))),
    }
  );
  assert.match(prompt, /from English to French/);
  assert.equal(out.cues[0].text, "Salut.");
});

test("speak limits length and falls back to the default voice", async () => {
  await assert.rejects(runSpeak({ text: "" }), /1 to 600/);
  const bodies = [];
  const deps = { cfg: { baseUrl: "https://s.test", apiKey: "k", voice: "v1" }, fetchImpl: async (u, i) => (bodies.push(JSON.parse(i.body)), new Response("x")) };
  await runSpeak({ text: "Bonjour", voice: "../evil" }, deps);
  await runSpeak({ text: "Bonjour", voice: "hpp4J3VqNfWAUOO0d1Us" }, deps);
  assert.equal(bodies[0].voice, "v1");
  assert.equal(bodies[1].voice, "hpp4J3VqNfWAUOO0d1Us");
});

test("voice list keeps safe ids and is cached", async () => {
  let calls = 0;
  const deps = {
    cfg: { baseUrl: "https://s.test", apiKey: "k" },
    fetchImpl: async () => (calls++, Response.json({ voices: [{ voice_id: "abc_1", name: "Ada" }, { voice_id: "<x>", name: "bad" }] })),
  };
  const first = await runVoices(deps, 1_000);
  const second = await runVoices(deps, 2_000);
  assert.deepEqual(first, [{ id: "abc_1", name: "Ada" }]);
  assert.equal(second, first);
  assert.equal(calls, 1);
});

test("compress only accepts our own upload keys", async () => {
  const deps = { env: { ...env, VIDAIO_API_KEY: "v" } };
  await assert.rejects(runCompress("POST", { key: "../secret.mp4" }, {}, deps), /unknown upload/);
  let sent;
  const out = await runCompress("POST", { key: "uploads/123e4567-e89b-12d3-a456-426614174000.mp4" }, {}, {
    ...deps,
    cfg: { baseUrl: "https://v.test", apiKey: "v", startPath: "/compression", statusPath: "/compression/{id}" },
    fetchImpl: async (u, init) => ((sent = JSON.parse(init.body)), new Response('{"task_id":"t9"}')),
  });
  assert.equal(out.id, "t9");
  assert.match(sent.video_url, /^https:\/\/s3\.hippius\.com\/media\/uploads\//);
});

test("status reports booleans only", () => {
  const s = serviceStatus({ ...env, KITANI_API_KEY: "secret-k", KITANI_MODEL: "m" });
  assert.equal(s.storage, true);
  assert.equal(s.translate, true);
  assert.equal(s.speech, false);
  assert.doesNotMatch(JSON.stringify(s), /secret-k|SK/);
});

function fakeRes() {
  return { headers: {}, statusCode: 0, body: "", headersSent: false, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
}

test("handler maps errors and hides unexpected ones", async () => {
  const h = handler({ methods: ["POST"], limit: 2, run: async function boom() { throw new Error("db password leaked"); } });
  const req = { method: "POST", headers: { "x-forwarded-for": "9.9.9.9" } };
  const r1 = fakeRes();
  await h(req, r1);
  assert.equal(r1.statusCode, 500);
  assert.doesNotMatch(r1.body, /password/);
  const r2 = fakeRes();
  await h({ ...req, method: "GET" }, r2);
  assert.equal(r2.statusCode, 405);
});

test("handler rate limits per address", async () => {
  const h = handler({ methods: ["GET"], limit: 2, run: async function limited() { return { ok: true }; } });
  const codes = [];
  for (let i = 0; i < 3; i++) {
    const r = fakeRes();
    await h({ method: "GET", headers: { "x-forwarded-for": "7.7.7.7" } }, r);
    codes.push(r.statusCode);
  }
  assert.deepEqual(codes, [200, 200, 429]);
  const other = fakeRes();
  await h({ method: "GET", headers: { "x-forwarded-for": "8.8.8.8" } }, other);
  assert.equal(other.statusCode, 200);
});

test("HttpError keeps its status", () => {
  assert.equal(new HttpError(413, "x").status, 413);
});
