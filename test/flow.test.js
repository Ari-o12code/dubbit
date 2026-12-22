import { test } from "node:test";
import assert from "node:assert/strict";
import { optional, inLanes } from "../public/js/flow.js";

const fakeStep = () => ({ skipped: null, skip(t) { this.skipped = t; return this; } });

test("an optional step that fails is skipped with its reason and the run goes on", async () => {
  const s = fakeStep();
  const r = await optional(s, async () => { throw new Error("The dubbed voice isn't available right now."); });
  assert.equal(r.ok, false);
  assert.equal(s.skipped, "The dubbed voice isn't available right now.");
  const good = await optional(fakeStep(), async () => 42);
  assert.deepEqual(good, { ok: true, value: 42 });
});

test("lanes keep order and run in parallel", async () => {
  let active = 0, peak = 0;
  const out = await inLanes([1, 2, 3, 4, 5], 3, async (x) => {
    active++; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return x * 10;
  });
  assert.deepEqual(out, [10, 20, 30, 40, 50]);
  assert.equal(peak, 3);
});

test("one failed voice line fails the whole batch and stops new requests", async () => {
  const started = [];
  await assert.rejects(
    inLanes([0, 1, 2, 3, 4, 5, 6, 7], 2, async (x) => {
      started.push(x);
      await new Promise((r) => setTimeout(r, 2));
      if (x === 1) throw new Error("The dubbed voice isn't available right now.");
      return x;
    }),
    /dubbed voice/
  );
  assert.ok(started.length < 8);
});

test("a failed load is tried again with a pause, and the last error shows only when tries run out", async () => {
  const { retry } = await import("../public/js/flow.js");
  const notes = [];
  const waits = [];
  let n = 0;
  const out = await retry(async (i) => { n++; if (i < 3) throw new Error(`fail ${i}`); return "words"; }, {
    onRetry: (next, total) => notes.push(`${next}/${total}`),
    sleep: async (ms) => waits.push(ms),
  });
  assert.equal(out, "words");
  assert.equal(n, 3);
  assert.deepEqual(notes, ["2/3", "3/3"]);
  assert.deepEqual(waits, [1500, 1500]);
  await assert.rejects(retry(async (i) => { throw new Error(`fail ${i}`); }, { sleep: async () => {} }), /fail 3/);
});
