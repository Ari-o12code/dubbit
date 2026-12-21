import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpload } from "../api/upload.js";
import { runTranslate } from "../api/translate.js";
import { runSpeak } from "../api/speak.js";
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
  assert.equal(out.getUrl, undefined);
  assert.match(out.ticket, /^\d+\.[\w-]+$/);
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

test("speak picks the voice for the subtitle language", async () => {
  await assert.rejects(runSpeak({ text: "" }), /1 to 600/);
  await assert.rejects(runSpeak({ text: "Habari", lang: "sw" }), /no voice/);
  const bodies = [];
  const deps = {
    cfg: { url: "https://tts.test", apiKey: "k" },
    fetchImpl: async (u, i) => (bodies.push(JSON.parse(i.body)), new Response("x", { headers: { "content-type": "audio/wav" } })),
  };
  await runSpeak({ text: "Hola", lang: "es", voice: "male" }, deps);
  await runSpeak({ text: "Bonjour", lang: "fr", voice: "male" }, deps);
  await runSpeak({ text: "Hi", lang: "en", voice: "../evil" }, deps);
  assert.deepEqual(bodies.map((b) => b.voice), ["em_alex", "ff_siwis", "af_heart"]);
});

test("compress only accepts our own upload keys", async () => {
  const deps = { env: { ...env, VIDAIO_API_KEY: "v" } };
  await assert.rejects(runCompress("POST", { key: "../secret.mp4" }, {}, deps), /unknown upload/);
  let sent;
  const up = await createUpload({ ext: "mp4", size: 10 }, env);
  const out = await runCompress("POST", { key: up.key, ticket: up.ticket }, {}, {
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

test("visitors see plain wording while the log keeps the cause", async () => {
  const { handler } = await import("../lib/server.js");
  const { UpstreamError } = await import("../lib/http.js");
  const logged = [];
  const orig = console.error;
  console.error = (m) => logged.push(m);
  const call = async (err) => {
    const res = { headersSent: false, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
    await handler({ methods: ["POST"], limit: 100, run: async function t() { throw err; } })({ method: "POST", headers: {}, socket: {} }, res);
    return res;
  };
  try {
    const cases = [
      [new UpstreamError("Chutes", 402, "Chutes needs a balance top-up"), 503, "The dubbed voice isn't available right now."],
      [new UpstreamError("Kitani", 401, "Kitani rejected the API key"), 503, "Translation isn't available right now."],
      [new UpstreamError("Hippius", 503, "Hippius is not configured"), 503, "Online storage isn't available right now."],
      [new UpstreamError("Vidaio", 429, "Vidaio is rate limiting requests"), 429, "The compressed copy is busy right now. Try again in a minute."],
      [new UpstreamError("Kitani", 422, "Kitani returned a translation that did not line up"), 422, "Translation didn't come out right. Please try again."],
    ];
    for (const [err, status, text] of cases) {
      const res = await call(err);
      assert.equal(res.statusCode, status);
      assert.equal(res.body.error, text);
      assert.doesNotMatch(res.body.error, /key|balance|top-up|credit|account|configured/i);
    }
    assert.equal(logged[0], "Chutes 402: Chutes needs a balance top-up");
  } finally {
    console.error = orig;
  }
});
