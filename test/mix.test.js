import { test } from "node:test";
import assert from "node:assert/strict";
import { renderDub } from "../public/js/mix.js";

class FakeContext {
  static last;
  constructor(ch, length, rate) { this.length = length; this.rate = rate; this.sources = []; this.destination = {}; FakeContext.last = this; }
  createBufferSource() { const s = { playbackRate: {}, connect: () => s, start: (at) => (s.at = at) }; this.sources.push(s); return s; }
  createBuffer() { throw new Error("original audio should not be mixed in"); }
  createGain() { throw new Error("original audio should not be mixed in"); }
  async startRendering() { return { getChannelData: () => new Float32Array(this.length) }; }
}

test("the dub holds only the voiced lines, placed at their times", async () => {
  const clips = [{ id: "a" }, null, { id: "c" }];
  const plan = [{ start: 0.5, rate: 1 }, { start: 2, rate: 1 }, { start: 4, rate: 1.1 }];
  const out = await renderDub({ duration: 6, plan, clips, bed: new Float32Array(10), bedRate: 16000, Context: FakeContext });
  const ctx = FakeContext.last;
  assert.deepEqual(ctx.sources.map((s) => [s.buffer.id, s.at, s.playbackRate.value]), [["a", 0.5, 1], ["c", 4, 1.1]]);
  assert.equal(out.samples.length, 6 * 24000);
});
