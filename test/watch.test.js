import { test } from "node:test";
import assert from "node:assert/strict";
import { watchInfo, watchPart, PART } from "../api/watch.js";
import { ticketKey, sign } from "../lib/ticket.js";
import { parseLink, watch } from "../public/js/watch.js";

const env = { HIPPIUS_BUCKET: "media", HIPPIUS_ACCESS_KEY_ID: "AK", HIPPIUS_SECRET_ACCESS_KEY: "SK" };
const v = "0b9d2f4e-1c3a-4f5b-8d6e-7a8b9c0d1e2f";
const ticket = (kind = "watch", ttl = 3600) => sign(ticketKey(env), kind, `shared/${v}.mp4`, ttl);
const query = { v, t: ticket() };
const file = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

// Hippius with a stored file. "ignore" answers a range with the whole file.
function hippius(mode = "range", data = file) {
  const calls = [];
  const fetchImpl = async (u, init = {}) => {
    calls.push({ url: new URL(u), method: init.method || "GET", range: init.headers?.range });
    if (mode === "gone") return new Response(null, { status: 404 });
    if (init.method === "HEAD") return new Response(null, { status: 200 });
    if (mode === "ignore") return new Response(data, { headers: { "content-length": String(data.length) } });
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.range).map(Number);
    if (a >= data.length) return new Response(null, { status: 416 });
    const end = Math.min(b, data.length - 1);
    return new Response(data.subarray(a, mode === "short" ? a + 3 : end + 1), { status: 206, headers: { "content-range": `bytes ${a}-${end}/${data.length}` } });
  };
  return { calls, deps: { env, fetchImpl } };
}

test("a watch link gives a short storage link that opens in the page", async () => {
  const { calls, deps } = hippius();
  const info = await watchInfo(query, deps);
  const direct = new URL(info.direct).searchParams;
  assert.equal(info.ends, Number(query.t.split(".")[0]) * 1000);
  assert.deepEqual([direct.get("X-Amz-Expires"), direct.get("response-content-type"), direct.get("response-content-disposition")], ["7200", "video/mp4", "inline"]);
  assert.deepEqual(calls.map((c) => [c.method, c.url.pathname]), [["HEAD", `/media/shared/${v}.mp4`]]);
});

test("only a signed link opens a video, and Hippius isn't asked otherwise", async () => {
  const { calls, deps } = hippius();
  const other = "11111111-1c3a-4f5b-8d6e-7a8b9c0d1e2f";
  for (const q of [{ v }, { v: other, t: query.t }, { v, t: ticket("shared") }, { v, t: ticket("watch", -1) }, { v: "../secret", t: query.t }, { v: "https://evil.test/a", t: query.t }]) {
    await assert.rejects(watchInfo(q, deps), /This link has ended/);
    await assert.rejects(watchPart(q, "bytes=0-", deps), /This link has ended/);
  }
  assert.equal(calls.length, 0);
});

test("after Stop Sharing the page says the video is no longer shared", async () => {
  const { deps } = hippius("gone");
  await assert.rejects(watchInfo(query, deps), /no longer shared/);
  await assert.rejects(watchPart(query, "bytes=0-", deps), /no longer shared/);
});

test("the right bytes come back, whether or not Hippius honours the range", async () => {
  for (const mode of ["range", "ignore"]) {
    for (const [range, from, to] of [["bytes=0-", 0, 4999], ["bytes=0-1", 0, 1], ["bytes=1200-1299", 1200, 1299], ["bytes=4990-9999", 4990, 4999], [undefined, 0, 4999]]) {
      const out = await watchPart(query, range, hippius(mode).deps);
      assert.deepEqual([out.from, out.total], [from, 5000]);
      assert.ok(out.body.equals(file.subarray(from, to + 1)), `${mode} ${range}`);
    }
  }
});

test("a big video comes in parts that fit Vercel's limit", async () => {
  const big = Buffer.alloc(PART + 100, 7);
  const out = await watchPart(query, "bytes=0-", hippius("range", big).deps);
  assert.deepEqual([out.body.length, out.total], [PART, big.length]);
  assert.ok(PART < 4.5 * 1000 * 1000);
});

test("bad ranges and cut-short parts are refused", async () => {
  for (const r of ["bytes=5-2", "bytes=-5", "bytes=0-1,4-5", "bytes=9000-"]) await assert.rejects(watchPart(query, r, hippius().deps), /range not supported/);
  await assert.rejects(watchPart(query, "bytes=0-", hippius("short").deps), /cut short/);
});

class Player extends EventTarget {
  constructor() { super(); this.hidden = true; }
}

test("the page plays from Hippius, then through Dubbit, then says so plainly", async () => {
  const player = new Player();
  const note = {};
  const hash = `#${v}.${query.t}`;
  const asked = [];
  await watch({ hash, player, note, fetchImpl: async (u) => (asked.push(u), Response.json({ direct: "https://s3/direct", ends: Date.now() + 1000 })) });
  assert.deepEqual([asked[0], player.src], [`/api/watch?v=${v}&t=${query.t}`, "https://s3/direct"]);
  player.dispatchEvent(new Event("error"));
  assert.equal(player.src, `/api/watch?v=${v}&t=${query.t}&part=1`);
  player.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(player.hidden, false);
  assert.match(note.textContent, /^This link works until /);
  player.dispatchEvent(new Event("error"));
  assert.deepEqual([player.hidden, note.textContent], [true, "The video couldn't be played. Refresh to try again."]);
});

test("the page plays nothing but a Dubbit link, and shows the server's reason", async () => {
  for (const h of ["", "#https://evil.test/a.mp4", `#${v}`, `#${v}.12.a/b`, `#${v}.12.ab&x=1`]) assert.equal(parseLink(h), null, h);
  const player = new Player();
  const note = {};
  await watch({ hash: "#https://evil.test/a.mp4", player, note, fetchImpl: () => assert.fail("asked the server") });
  assert.equal(player.src, undefined);
  await watch({ hash: `#${v}.${query.t}`, player, note, fetchImpl: async () => Response.json({ error: "This video is no longer shared." }, { status: 404 }) });
  assert.deepEqual([player.src, note.textContent], [undefined, "This video is no longer shared."]);
});
