import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpload, deleteUpload } from "../api/upload.js";
import { runCompress } from "../api/compress.js";
import { sweep } from "../lib/cleanup.js";
import { shareMode, buildVideo } from "../public/js/build.js";
import { muxPlan } from "../public/js/video.js";

const env = { HIPPIUS_BUCKET: "media", HIPPIUS_ACCESS_KEY_ID: "AK", HIPPIUS_SECRET_ACCESS_KEY: "SK", VIDAIO_API_KEY: "v" };
const cfg = { baseUrl: "https://v.test", apiKey: "v", startPath: "/compression", statusPath: "/compression/{id}" };
const done = (extra = {}) => ({ status: "completed", download_url: "https://cdn.test/v.mp4", completed_at: new Date().toISOString(), ...extra });

// Stand-ins for Vidaio and Hippius.
function services({ status = done(), stored = true, refuseOutput = false } = {}) {
  const log = [];
  const fetchImpl = async (u, init = {}) => {
    const url = new URL(u);
    const body = init.body ? JSON.parse(init.body) : null;
    log.push({ host: url.host, path: url.pathname, method: init.method || "GET", body });
    if (url.host !== "v.test") return new Response(null, { status: init.method === "HEAD" ? (stored ? 200 : 404) : 204 });
    if (init.method === "POST") return refuseOutput && body.output ? new Response("{}", { status: 422 }) : new Response('{"task_id":"t1"}');
    return new Response(JSON.stringify(status));
  };
  return { log, deps: { env, cfg, fetchImpl } };
}

async function started(opts, share = true) {
  const s = services(opts);
  const up = await createUpload({ ext: "mp4", size: 10 }, env);
  const job = await runCompress("POST", { key: up.key, ticket: up.ticket, share }, {}, s.deps);
  return { ...s, up, job, check: () => runCompress("GET", {}, { id: job.id, ticket: job.ticket }, s.deps) };
}

test("Vidaio is given a private place in our own bucket for the shared copy", async () => {
  const { log } = await started();
  const put = new URL(log[0].body.output.put_url);
  assert.equal(put.host, "s3.hippius.com");
  assert.match(put.pathname, /^\/media\/shared\/[0-9a-f-]{36}\.mp4$/);
  assert.ok(Number(put.searchParams.get("X-Amz-Expires")) >= 6 * 3600);
});

test("the finished copy comes back as a link that ends after 24 hours", async () => {
  const { check } = await started();
  const st = await check();
  const link = new URL(st.link);
  assert.equal(st.done, true);
  assert.match(link.pathname, /^\/media\/shared\//);
  assert.equal(link.searchParams.get("X-Amz-Expires"), "86400");
  assert.equal(`/media/${st.file.key}`, link.pathname);
});

test("while Vidaio is still saving the copy, the page waits", async () => {
  const { check } = await started({ stored: false });
  const st = await check();
  assert.deepEqual([st.done, st.state, st.link], [false, "saving", undefined]);
});

test("a copy that never arrives falls back to Vidaio's own link", async () => {
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  for (const status of [done({ completed_at: old }), done({ delivery: { status: "failed" } }), done({ completed_at: undefined })]) {
    const st = await (await started({ stored: false, status })).check();
    assert.deepEqual([st.done, st.downloadUrl, st.link], [true, "https://cdn.test/v.mp4", undefined]);
  }
});

test("if Vidaio refuses our storage, it still compresses", async () => {
  const { log, job, check } = await started({ refuseOutput: true });
  assert.equal(log.filter((l) => l.method === "POST").length, 2);
  assert.equal(log[1].body.output, undefined);
  assert.equal(job.id, "t1");
  assert.equal((await check()).downloadUrl, "https://cdn.test/v.mp4");
});

test("without a finished video nothing is shared", async () => {
  const { log, check } = await started({}, false);
  assert.equal(log[0].body.output, undefined);
  assert.equal((await check()).link, undefined);
});

test("a visitor can delete their shared copy and nobody else's", async () => {
  const mine = await (await started()).check();
  const theirs = await (await started()).check();
  await assert.rejects(deleteUpload({ key: theirs.file.key, ticket: mine.file.ticket }, env), /not your upload/);
  await assert.rejects(deleteUpload({ key: "shared/../uploads/x.mp4", ticket: mine.file.ticket }, env), /not your upload/);
  let gone;
  await deleteUpload(mine.file, env, async (u, i) => ((gone = [i.method, new URL(u).pathname]), new Response(null, { status: 204 })));
  assert.deepEqual(gone, ["DELETE", `/media/${mine.file.key}`]);
});

test("a job id can't be changed to point at another shared copy", async () => {
  const a = await started();
  const b = await started();
  const swapped = `t1~${b.job.id.split("~")[1]}`;
  await assert.rejects(runCompress("GET", {}, { id: swapped, ticket: a.job.ticket }, a.deps), /not your task/);
});

test("an upload ticket can't be used to read or delete a shared copy", async () => {
  const { up, check } = await started();
  const st = await check();
  await assert.rejects(deleteUpload({ key: st.file.key, ticket: up.ticket }, env), /not your upload/);
  await assert.rejects(runCompress("POST", { key: st.file.key, ticket: st.file.ticket, share: true }, {}, { env, cfg }), /unknown upload/);
});

test("shared copies live a day, uploads two hours", async () => {
  const now = Date.parse("2026-12-30T12:00:00Z");
  const item = (key, hours) => `<Contents><Key>${key}</Key><LastModified>${new Date(now - hours * 3600_000).toISOString()}</LastModified></Contents>`;
  const xml = `<R>${item("shared/new.mp4", 20)}${item("shared/old.mp4", 25)}${item("uploads/old.mp4", 3)}${item("uploads/new.mp4", 1)}</R>`;
  const removed = [];
  await sweep({ endpoint: "https://s3.test", region: "r", bucket: "media", accessKeyId: "a", secretAccessKey: "s" }, {
    now,
    fetchImpl: async (u, init = {}) => (init.method === "DELETE" ? (removed.push(new URL(u).pathname), new Response(null, { status: 204 })) : new Response(xml)),
  });
  assert.deepEqual(removed, ["/media/shared/old.mp4", "/media/uploads/old.mp4"]);
});

test("short videos share with subtitles in the picture, longer dubs keep the picture", () => {
  const mb = 1024 * 1024;
  assert.equal(shareMode({ bytes: mb, duration: 15, dub: true, webm: false }), "burn");
  assert.equal(shareMode({ bytes: mb, duration: 15, dub: false, webm: true }), "burn");
  assert.equal(shareMode({ bytes: mb, duration: 300, dub: true, webm: false }), "dub");
  assert.equal(shareMode({ bytes: mb, duration: 15, dub: true, webm: false, drawable: false }), "dub");
  assert.equal(shareMode({ bytes: mb, duration: 15, dub: false, webm: false, drawable: false }), "original");
  assert.equal(shareMode({ bytes: mb, duration: 300, dub: false, webm: false }), "original");
  assert.equal(shareMode({ bytes: mb, duration: 300, dub: true, webm: true }), "original");
  assert.equal(shareMode({ bytes: 400 * mb, duration: 15, dub: true, webm: false }), "original");
});

test("a shared dub holds one picture and one sound track, the dub", () => {
  const { args, subs } = muxPlan({ ext: "mp4", lang: "fr", dub: true, track: false });
  assert.equal(subs, null);
  assert.deepEqual(args.filter((a, i) => args[i - 1] === "-map"), ["0:v:0", "1:a:0"]);
  assert.ok(!args.includes("-c:s"));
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
  reply = { type: "error", message: "RuntimeError: abort" };
  await assert.rejects(buildVideo(job), (e) => e.message === "The video couldn't be built.");
  assert.equal(ended, 2);
  delete globalThis.Worker;
});
