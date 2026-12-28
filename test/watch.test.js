import { test } from "node:test";
import assert from "node:assert/strict";
import { watchInfo } from "../api/watch.js";
import { ticketKey, sign } from "../lib/ticket.js";
import { parseLink, watch } from "../public/js/watch.js";

const env = { HIPPIUS_BUCKET: "media", HIPPIUS_ACCESS_KEY_ID: "AK", HIPPIUS_SECRET_ACCESS_KEY: "SK" };
const v = "0b9d2f4e-1c3a-4f5b-8d6e-7a8b9c0d1e2f";
const ticket = (kind = "watch", ttl = 3600) => sign(ticketKey(env), kind, `shared/${v}.mp4`, ttl);
const query = { v, t: ticket() };

function hippius(status = 200) {
  const calls = [];
  const fetchImpl = async (u, init = {}) => {
    calls.push({ url: new URL(u), method: init.method || "GET" });
    return new Response(null, { status });
  };
  return { calls, deps: { env, fetchImpl } };
}

test("a watch link gives a short storage link that opens in the page", async () => {
  const { calls, deps } = hippius();
  const info = await watchInfo(query, deps);
  const direct = new URL(info.video).searchParams;
  assert.equal(info.ends, Number(query.t.split(".")[0]) * 1000);
  assert.deepEqual([direct.get("X-Amz-Expires"), direct.get("response-content-type"), direct.get("response-content-disposition")], ["7200", "video/mp4", "inline"]);
  assert.deepEqual(calls.map((c) => [c.method, c.url.pathname]), [["HEAD", `/media/shared/${v}.mp4`]]);
});

test("only a signed link opens a video, and Hippius isn't asked otherwise", async () => {
  const { calls, deps } = hippius();
  const other = "11111111-1c3a-4f5b-8d6e-7a8b9c0d1e2f";
  for (const q of [{ v }, { v: other, t: query.t }, { v, t: ticket("shared") }, { v, t: ticket("watch", -1) }, { v: "../secret", t: query.t }, { v: "https://evil.test/a", t: query.t }]) {
    await assert.rejects(watchInfo(q, deps), /This link has ended/);
  }
  assert.equal(calls.length, 0);
});

test("after Stop Sharing the page says the video is no longer shared", async () => {
  const { deps } = hippius(404);
  await assert.rejects(watchInfo(query, deps), /no longer shared/);
});

class Player extends EventTarget {
  constructor() { super(); this.hidden = true; }
}

const reply = async () => Response.json({ video: "https://s3/video", ends: Date.now() + 1000 });
const page = (extra) => ({ hash: `#${v}.${query.t}`, player: new Player(), note: {}, fetchImpl: reply, ...extra });

test("the page shows the player once the video has loaded", async () => {
  const asked = [];
  const p = page({ wait: 5, fetchImpl: (u) => (asked.push(u), reply()) });
  await watch(p);
  assert.deepEqual([asked, p.player.src, p.player.hidden], [[`/api/watch?v=${v}&t=${query.t}`], "https://s3/video", true]);
  p.player.dispatchEvent(new Event("loadedmetadata"));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(p.player.hidden, false);
  assert.match(p.note.textContent, /^This link works until /);
});

test("a video that fails or stalls gets a plain message", async () => {
  const failed = page();
  await watch(failed);
  failed.player.dispatchEvent(new Event("error"));
  const stalled = page({ wait: 5 });
  await watch(stalled);
  await new Promise((r) => setTimeout(r, 20));
  for (const p of [failed, stalled]) assert.deepEqual([p.player.hidden, p.note.textContent], [true, "The video couldn't be played. Refresh to try again."]);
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
