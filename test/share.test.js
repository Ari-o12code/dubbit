import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpload, deleteUpload } from "../api/upload.js";
import { startShare, shareStatus } from "../api/compress.js";
import { sweep } from "../lib/cleanup.js";
import { mp4Seconds } from "../lib/mp4.js";
import { HttpError } from "../lib/server.js";
import { UpstreamError } from "../lib/http.js";
import { burnShare, buildVideo } from "../public/js/build.js";
import { getLink } from "../public/js/online.js";

const env = { HIPPIUS_BUCKET: "media", HIPPIUS_ACCESS_KEY_ID: "AK", HIPPIUS_SECRET_ACCESS_KEY: "SK", VIDAIO_API_KEY: "v" };
const cfg = { baseUrl: "https://v.test", apiKey: "v", startPath: "/compression", statusPath: "/compression/{id}" };

function mp4(seconds, { brand = "ftyp" } = {}) {
  const b = Buffer.alloc(200);
  b.writeUInt32BE(32, 0); b.write(brand, 4, "latin1");
  b.writeUInt32BE(160, 32); b.write("moov", 36, "latin1");
  b.writeUInt32BE(108, 40); b.write("mvhd", 44, "latin1");
  b.writeUInt32BE(1000, 60); b.writeUInt32BE(seconds * 1000, 64);
  return b;
}
const done = (extra = {}) => ({ status: "completed", completed_at: new Date().toISOString(), credits_charged: 1, ...extra });

// Stand-ins for Vidaio and Hippius.
function services({ status = done(), arrived = true, start = 200, file = mp4(15) } = {}) {
  const log = [];
  const fetchImpl = async (u, init = {}) => {
    const url = new URL(u);
    const method = init.method || "GET";
    log.push({ host: url.host, path: url.pathname, method, range: init.headers?.range, body: init.body ? JSON.parse(init.body) : null });
    if (url.host === "v.test") return method === "POST" ? new Response('{"task_id":"t1"}', { status: start }) : new Response(JSON.stringify(status));
    if (method === "HEAD") return new Response(null, { status: arrived ? 200 : 404 });
    if (method === "DELETE") return new Response(null, { status: 204 });
    return file ? new Response(file) : new Response(null, { status: 404 });
  };
  const vidaio = () => log.filter((l) => l.host === "v.test" && l.method === "POST");
  return { log, vidaio, deps: { env, cfg, fetchImpl } };
}

async function share(opts, body = {}, extra = {}) {
  const s = services(opts);
  const up = await createUpload({ size: 10 }, env);
  const out = await startShare({ key: up.key, ticket: up.ticket, ...body }, { ...s.deps, ...extra });
  return { ...s, up, out, check: () => shareStatus({ id: out.id, ticket: out.ticket }, s.deps) };
}

const parts = (link) => /^\/watch\/#([0-9a-f-]{36})\.((\d+)\..+)$/.exec(link);
const hours = (link) => Math.round((Number(parts(link)[3]) - Date.now() / 1000) / 36) / 100;

test("Vidaio is asked for H.264, saved to a private place in our own bucket", async () => {
  const { vidaio, up } = await share();
  const [{ body }] = vidaio();
  const put = new URL(body.output.put_url);
  assert.equal(body.codec, "h264");
  assert.equal(new URL(body.video_url).pathname, `/media/${up.key}`);
  assert.equal(put.host, "s3.hippius.com");
  assert.match(put.pathname, /^\/media\/shared\/[0-9a-f-]{36}\.mp4$/);
  assert.ok(Number(put.searchParams.get("X-Amz-Expires")) >= 6 * 3600);
});

test("the smaller copy gets a 24-hour link and the full-size one is deleted", async () => {
  const { check, log, up } = await share();
  const st = await check();
  assert.deepEqual([st.done, st.compressed, hours(st.link)], [true, true, 24]);
  assert.equal(`shared/${parts(st.link)[1]}.mp4`, st.file.key);
  assert.notEqual(st.file.key, up.key);
  assert.deepEqual(log.filter((l) => l.method === "DELETE").map((l) => l.path), [`/media/${up.key}`]);
});

test("while Vidaio is still working or saving, the page waits", async () => {
  assert.equal((await (await share({ status: { status: "processing" } })).check()).done, false);
  assert.deepEqual(await (await share({ arrived: false })).check(), { done: false, state: "saving" });
});

test("when Vidaio can't start, the full-size copy is shared instead", async () => {
  for (const start of [402, 422, 429, 500]) {
    const { out, up } = await share({ start });
    assert.deepEqual([out.done, out.compressed, out.why, hours(out.link), out.file.key], [true, false, "unavailable", 24, up.key], String(start));
  }
});

test("a used-up daily cap shares the full-size copy without calling Vidaio", async () => {
  for (const err of [new HttpError(429, "You've used today's compressed copies."), new UpstreamError("Vidaio", 503, "daily limit said total")]) {
    const { out, vidaio } = await share({}, {}, { before: async () => { throw err; } });
    assert.deepEqual([out.done, out.compressed, out.why, vidaio().length], [true, false, "limit", 0]);
  }
  const off = await share({}, {}, { before: async () => { throw new UpstreamError("Vidaio", 503, "compress is switched off"); } });
  assert.deepEqual([off.out.why, off.vidaio().length], ["unavailable", 0]);
});

test("long videos and a direct ask skip Vidaio and the cap", async () => {
  let counted = 0;
  const before = async () => { counted++; };
  const long = await share({ file: mp4(21) }, {}, { before });
  const plain = await share({}, { plain: true }, { before });
  assert.deepEqual([long.out.why, plain.out.compressed, long.vidaio().length + plain.vidaio().length, counted], ["length", false, 0, 0]);
});

test("a job that fails or never arrives falls back to the full-size copy", async () => {
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  for (const status of [{ status: "failed", message: "x" }, { status: "cancelled" }, done({ completed_at: old }), done({ delivery: { status: "failed" } })]) {
    const { check, up, log } = await share({ arrived: false, status });
    const st = await check();
    assert.deepEqual([st.done, st.compressed, st.file.key], [true, false, up.key]);
    assert.equal(log.filter((l) => l.method === "DELETE").length, 0);
  }
});

test("only a finished MP4 can get a link, and anything else is deleted", async () => {
  for (const file of [Buffer.from("<html>".padEnd(300)), mp4(5, { brand: "abcd" }), Buffer.alloc(3)]) {
    const s = services({ file });
    const up = await createUpload({ size: 10 }, env);
    await assert.rejects(startShare({ key: up.key, ticket: up.ticket, plain: true }, s.deps), /Only a finished video/);
    assert.deepEqual([s.vidaio().length, s.log.at(-1).method], [0, "DELETE"]);
  }
  const gone = services({ file: null });
  const up = await createUpload({ size: 10 }, env);
  await assert.rejects(startShare({ key: up.key, ticket: up.ticket }, gone.deps), /could not be read back/);
  assert.equal(gone.log[0].range, "bytes=0-4095");
});

test("a visitor can't share, follow or delete someone else's video", async () => {
  const a = await share();
  const b = await share();
  const calls = a.log.length;
  await assert.rejects(startShare({ key: b.up.key, ticket: a.up.ticket }, a.deps), /not your upload/);
  await assert.rejects(startShare({ key: b.up.key }, a.deps), /not your upload/);
  await assert.rejects(startShare({ key: "../secret.mp4", ticket: a.up.ticket }, a.deps), /unknown upload/);
  await assert.rejects(shareStatus({ id: b.out.id, ticket: a.out.ticket }, a.deps), /not your task/);
  const [task, , made] = a.out.id.split("~");
  await assert.rejects(shareStatus({ id: `${task}~${b.out.id.split("~")[1]}~${made}`, ticket: a.out.ticket }, a.deps), /not your task/);
  await assert.rejects(deleteUpload({ key: b.up.key, ticket: a.up.ticket }, env), /not your upload/);
  await assert.rejects(deleteUpload({ key: "shared/../x.mp4", ticket: a.up.ticket }, env), /not your upload/);
  assert.equal(a.log.length, calls);
  const st = await a.check();
  let gone;
  await deleteUpload(st.file, env, async (u, i) => ((gone = [i.method, new URL(u).pathname]), new Response(null, { status: 204 })));
  assert.deepEqual(gone, ["DELETE", `/media/${st.file.key}`]);
});

test("shared copies outlive their link by an hour, anything else goes after two", async () => {
  const now = Date.parse("2026-12-30T12:00:00Z");
  const item = (key, h) => `<Contents><Key>${key}</Key><LastModified>${new Date(now - h * 3600_000).toISOString()}</LastModified></Contents>`;
  const xml = `<R>${item("shared/new.mp4", 24.5)}${item("shared/old.mp4", 26)}${item("uploads/old.mp4", 3)}</R>`;
  const removed = [];
  await sweep({ endpoint: "https://s3.test", region: "r", bucket: "media", accessKeyId: "a", secretAccessKey: "s" }, {
    now,
    fetchImpl: async (u, init = {}) => (init.method === "DELETE" ? (removed.push(new URL(u).pathname), new Response(null, { status: 204 })) : new Response(xml)),
  });
  assert.deepEqual(removed, ["/media/shared/old.mp4", "/media/uploads/old.mp4"]);
});

test("the length is read from the start of an MP4", () => {
  assert.equal(mp4Seconds(mp4(15)), 15);
  assert.equal(mp4Seconds(mp4(0)), null);
  assert.equal(mp4Seconds(Buffer.alloc(0)), null);
  assert.equal(mp4Seconds(mp4(15).subarray(0, 50)), null);
});

test("the page asks for the full-size copy when the checks keep failing", async () => {
  const asked = [];
  const answer = (o) => ({ json: async () => o });
  const api = async (path, body) => {
    asked.push(body ? { ...body } : "check");
    if (body?.plain) return answer({ done: true, link: "https://s3/plain", compressed: false });
    if (body) return answer({ done: false, id: "t", ticket: "x" });
    throw new Error("down");
  };
  const out = await getLink({ key: "k", ticket: "t" }, { api, sleep: async () => {} });
  assert.equal(out.link, "https://s3/plain");
  assert.deepEqual(asked, [{ key: "k", ticket: "t" }, "check", "check", "check", { key: "k", ticket: "t", plain: true }]);
});

test("short videos share with subtitles in the picture when the font can draw them", () => {
  assert.equal(burnShare(15, [{ text: "Salut" }]), true);
  assert.equal(burnShare(300, [{ text: "Salut" }]), false);
  assert.equal(burnShare(15, [{ text: "你好" }]), false);
});

test("building passes the dub and the subtitles to the worker and hides raw errors", async () => {
  const sent = [];
  let reply = { type: "done", data: new Uint8Array([1]), converted: false };
  let ended = 0;
  globalThis.Worker = class {
    postMessage(d) { sent.push(d); setTimeout(() => this.onmessage({ data: reply }), 1); }
    terminate() { ended++; }
  };
  const job = { file: new File([new Uint8Array(4)], "a.mp4"), cues: [{ start: 0, end: 1, text: "Salut" }], lang: "fr", size: { width: 640, height: 360 }, dubWav: new ArrayBuffer(8), burn: true };
  const out = await buildVideo(job);
  assert.deepEqual([out.ext, out.type], ["mp4", "video/mp4"]);
  assert.deepEqual(Object.keys(sent[0].files).sort(), ["dub.wav", "in.mp4", "subs.ass"]);
  assert.equal(job.dubWav.byteLength, 8);
  const webm = { ...job, file: new File([new Uint8Array(4)], "a.webm"), burn: false };
  assert.equal((await buildVideo(webm)).ext, "webm");
  assert.equal((await buildVideo({ ...webm, mp4: true })).ext, "mp4");
  reply = { type: "error", message: "RuntimeError: abort" };
  await assert.rejects(buildVideo(job), (e) => e.message === "The video couldn't be built.");
  assert.equal(ended, 4);
  delete globalThis.Worker;
});
