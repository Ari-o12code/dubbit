import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpload, deleteUpload } from "../api/upload.js";
import { runCompress } from "../api/compress.js";
import { sign, verify, ticketKey } from "../lib/ticket.js";
import { sweep, parseList } from "../lib/cleanup.js";
import { taskStatus } from "../lib/vidaio.js";
import { handler, clientIp, sameOrigin } from "../lib/server.js";

const env = { HIPPIUS_BUCKET: "media", HIPPIUS_ACCESS_KEY_ID: "AK", HIPPIUS_SECRET_ACCESS_KEY: "SK", VIDAIO_API_KEY: "v" };
const vcfg = { baseUrl: "https://v.test", apiKey: "v", startPath: "/compression", statusPath: "/compression/{id}" };

test("tickets are bound to one value, one kind and expire", () => {
  const key = ticketKey(env);
  const t = sign(key, "upload", "a", 60, 1_000_000);
  assert.ok(verify(key, "upload", "a", t, 1_000_000));
  assert.ok(!verify(key, "upload", "b", t, 1_000_000));
  assert.ok(!verify(key, "task", "a", t, 1_000_000));
  assert.ok(!verify(key, "upload", "a", t, 1_000_000 + 61_000));
  assert.ok(!verify(ticketKey({ HIPPIUS_SECRET_ACCESS_KEY: "other" }), "upload", "a", t, 1_000_000));
  assert.ok(!verify(key, "upload", "a", "9999999999.forged", 1_000_000));
  assert.equal(ticketKey({}), null);
});

test("a visitor can't compress, read or delete someone else's upload", async () => {
  const mine = await createUpload({ ext: "mp4", size: 10 }, env);
  const theirs = await createUpload({ ext: "mp4", size: 10 }, env);
  let calls = 0;
  const deps = { env, cfg: vcfg, fetchImpl: async () => (calls++, new Response('{"task_id":"t1","status":"completed"}')) };
  await assert.rejects(runCompress("POST", { key: theirs.key, ticket: mine.ticket }, {}, deps), /not your upload/);
  await assert.rejects(runCompress("POST", { key: theirs.key }, {}, deps), /not your upload/);
  await assert.rejects(runCompress("GET", {}, { id: "t1" }, deps), /not your task/);
  await assert.rejects(deleteUpload({ key: theirs.key, ticket: mine.ticket }, env), /not your upload/);
  assert.equal(calls, 0);
  const started = await runCompress("POST", { key: mine.key, ticket: mine.ticket }, {}, deps);
  await assert.rejects(runCompress("GET", {}, { id: "t2", ticket: started.ticket }, deps), /not your task/);
  const st = await runCompress("GET", {}, { id: "t1", ticket: started.ticket }, deps);
  assert.equal(st.state, "completed");
  let deleted;
  await deleteUpload({ key: mine.key, ticket: mine.ticket }, env, async (u, i) => ((deleted = [i.method, new URL(u).pathname]), new Response(null, { status: 204 })));
  assert.deepEqual(deleted, ["DELETE", `/media/${mine.key}`]);
});

test("compression gets a link that lasts 2 hours, not a day", async () => {
  const up = await createUpload({ ext: "mp4", size: 10 }, env);
  let sent;
  await runCompress("POST", { key: up.key, ticket: up.ticket }, {}, { env, cfg: vcfg, fetchImpl: async (u, i) => ((sent = JSON.parse(i.body)), new Response('{"task_id":"t"}')) });
  assert.equal(new URL(sent.video_url).searchParams.get("X-Amz-Expires"), "7200");
});

test("sweep deletes only objects past their lifetime and follows pages", async () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const page1 = `<ListBucketResult><Contents><Key>uploads/old.mp4</Key><LastModified>2026-12-22T09:00:00Z</LastModified></Contents><Contents><Key>uploads/new.mp4</Key><LastModified>2026-12-22T11:30:00Z</LastModified></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>n2</NextContinuationToken></ListBucketResult>`;
  const page2 = `<ListBucketResult><Contents><Key>uploads/older.webm</Key><LastModified>2026-12-20T09:00:00Z</LastModified></Contents><IsTruncated>false</IsTruncated></ListBucketResult>`;
  const removed = [];
  const fetchImpl = async (u, init = {}) => {
    const url = new URL(u);
    if (init.method === "DELETE") return removed.push(url.pathname), new Response(null, { status: 204 });
    return new Response(url.searchParams.get("continuation-token") === "n2" ? page2 : page1);
  };
  const out = await sweep({ endpoint: "https://s3.test", region: "r", bucket: "media", accessKeyId: "a", secretAccessKey: "s" }, { now, fetchImpl });
  assert.deepEqual(out, { listed: 3, deleted: 2 });
  assert.deepEqual(removed, ["/media/uploads/old.mp4", "/media/uploads/older.webm"]);
  assert.equal(parseList("<x/>").items.length, 0);
});

test("only https download links from Vidaio reach the page", async () => {
  const run = (url) => taskStatus("t1", { cfg: vcfg, fetchImpl: async () => new Response(JSON.stringify({ status: "completed", download_url: url })) });
  assert.equal((await run("https://cdn.test/v.mp4")).downloadUrl, "https://cdn.test/v.mp4");
  assert.equal((await run("javascript:alert(1)")).downloadUrl, null);
  assert.equal((await run("http://cdn.test/v.mp4")).downloadUrl, null);
});

function fakeRes() {
  return { headers: {}, statusCode: 0, body: "", headersSent: false, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
}

test("calls from another site are refused before any work", async () => {
  let ran = 0;
  const h = handler({ methods: ["POST"], limit: 50, run: async function probe() { ran++; return { ok: true }; } });
  const res = fakeRes();
  await h({ method: "POST", headers: { host: "dubbit.test", origin: "https://evil.test", "x-real-ip": "1.1.1.1" } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(ran, 0);
  const ok = fakeRes();
  await h({ method: "POST", headers: { host: "dubbit.test", origin: "https://dubbit.test", "x-real-ip": "1.1.1.2" } }, ok);
  assert.equal(ok.statusCode, 200);
  assert.ok(sameOrigin({ headers: { host: "a" } }));
  assert.ok(!sameOrigin({ headers: { host: "a", origin: "null" } }));
});

test("the visitor address comes from the platform header, not a spoofable one", () => {
  assert.equal(clientIp({ headers: { "x-forwarded-for": "6.6.6.6", "x-vercel-forwarded-for": "1.2.3.4" } }), "1.2.3.4");
  assert.equal(clientIp({ headers: { "x-forwarded-for": "6.6.6.6", "x-real-ip": "1.2.3.5" } }), "1.2.3.5");
});
