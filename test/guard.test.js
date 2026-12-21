import { test } from "node:test";
import assert from "node:assert/strict";
import { charge, visitorId } from "../lib/guard.js";
import { publicMessage } from "../lib/http.js";
import { runSpeak } from "../api/speak.js";
import { runTranslate } from "../api/translate.js";
import { createUpload } from "../api/upload.js";

const env = { VERCEL: "1", DUBBIT_LIMITS_URL: "https://db.test", DUBBIT_LIMITS_KEY: "pub", DUBBIT_SECRET: "s3cret" };
const req = { headers: { "x-real-ip": "203.0.113.9" } };
const reply = (body, status = 200) => async (u, init) => ((reply.last = { u, init }), new Response(JSON.stringify(body), { status }));

test("a paid call goes through only when the daily count says ok", async () => {
  await charge("speech", req, 1, { env, fetchImpl: reply("ok") });
  const sent = JSON.parse(reply.last.init.body);
  assert.equal(reply.last.u, "https://db.test/rest/v1/rpc/dubbit_take");
  assert.deepEqual([sent.p_service, sent.p_units, sent.p_secret], ["speech", 1, "s3cret"]);
  assert.equal(sent.p_visitor, visitorId(req, "s3cret"));
  assert.doesNotMatch(sent.p_visitor, /203/);
});

test("a visitor over their cap gets a plain limit message", async () => {
  await assert.rejects(charge("speech", req, 1, { env, fetchImpl: reply("visitor") }), (e) => e.status === 429 && /today's dubbed voice/.test(e.message));
});

test("the shared budget, the off switch and a broken store all refuse", async () => {
  for (const fetchImpl of [reply("total"), reply("off"), reply("denied"), reply({ message: "x" }, 500), async () => { throw new Error("down"); }]) {
    await assert.rejects(charge("translate", req, 1, { env, fetchImpl }), (e) => e.status === 503 && publicMessage(e) === "Translation isn't available right now.");
  }
});

test("without the store settings paid calls stay off, on Vercel even if asked not to count", async () => {
  let called = false;
  const fetchImpl = async () => ((called = true), new Response('"ok"'));
  await assert.rejects(charge("compress", req, 1, { env: { VERCEL: "1" }, fetchImpl }), /not configured/);
  await assert.rejects(charge("compress", req, 1, { env: { VERCEL: "1", DUBBIT_LIMITS: "off" }, fetchImpl }), /not configured/);
  await assert.rejects(charge("upload", req, 1, { env: { ...env, DUBBIT_OFF: "upload" }, fetchImpl }), /switched off/);
  await charge("upload", req, 1, { env: { DUBBIT_LIMITS: "off" }, fetchImpl });
  assert.equal(called, false);
});

test("bad input is refused before anything is counted", async () => {
  let counted = 0;
  const before = async () => counted++;
  await assert.rejects(runSpeak({ text: "", lang: "en" }, { before }), /1 to 600/);
  await assert.rejects(runTranslate({ target: "xx", cues: [{ start: 0, end: 1, text: "a" }] }, { before }), /unsupported/);
  await assert.rejects(createUpload({ ext: "exe", size: 10 }, { HIPPIUS_BUCKET: "b", HIPPIUS_ACCESS_KEY_ID: "a", HIPPIUS_SECRET_ACCESS_KEY: "s" }, before), /unsupported/);
  assert.equal(counted, 0);
  let units;
  await createUpload({ ext: "mp4", size: 3 * 1024 * 1024 + 1 }, { HIPPIUS_BUCKET: "b", HIPPIUS_ACCESS_KEY_ID: "a", HIPPIUS_SECRET_ACCESS_KEY: "s" }, async (n) => (units = n));
  assert.equal(units, 4);
});

test("status can tell the counter is ready without counting anything", async () => {
  const { limitsReady } = await import("../lib/guard.js");
  let sent;
  assert.equal(await limitsReady(env, async (u, i) => ((sent = JSON.parse(i.body)), new Response('"ready"'))), true);
  assert.equal(sent.p_units, 0);
  assert.equal(await limitsReady(env, async () => new Response('"denied"')), false);
  assert.equal(await limitsReady(env, async () => { throw new Error("down"); }), false);
  assert.equal(await limitsReady({}), false);
});
