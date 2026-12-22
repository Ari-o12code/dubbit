import { test } from "node:test";
import assert from "node:assert/strict";
import { createSound } from "../public/js/sound.js";

class Media {
  constructor(src) {
    this.attrs = src ? { src } : {};
    Object.assign(this, { muted: false, volume: 1, paused: true, currentTime: 0, playbackRate: 1 });
  }
  getAttribute(k) { return this.attrs[k] ?? null; }
  play() { this.paused = false; this.onplay?.(); return Promise.resolve(); }
  pause() { this.paused = true; this.onpause?.(); }
  // What the browser does when the visitor uses the player's own sound controls.
  userSound({ muted = this.muted, volume = this.volume }) { this.muted = muted; this.volume = volume; this.onvolumechange?.(); }
}

function fakeCtx() {
  const ctx = { state: "running", destination: {}, gains: [] };
  ctx.createMediaElementSource = () => ({ connect: (n) => n });
  ctx.createGain = () => { const g = { gain: { value: 1 }, connect: (n) => n }; ctx.gains.push(g); return g; };
  return ctx;
}

const originalHeard = (video, ctx) => !video.muted && video.volume > 0 && (ctx?.gains[0] ? ctx.gains[0].gain.value > 0 : true);
const dubHeard = (dub) => !dub.paused && !dub.muted && dub.volume > 0;

function setup(ctx) {
  const video = new Media("blob:video");
  const dub = new Media("blob:dub");
  const sound = createSound(video, dub);
  if (ctx) sound.attach(ctx);
  sound.setMode("dub");
  return { video, dub, sound };
}

for (const [name, ctx] of [["with the audio graph", fakeCtx], ["without the audio graph", () => null]]) {
  test(`the player's own volume and mute never bring the original back under the dub (${name})`, () => {
    const c = ctx();
    const { video, dub } = setup(c);
    video.play();
    assert.ok(dubHeard(dub));
    assert.ok(!originalHeard(video, c));
    video.userSound({ muted: false });
    video.userSound({ volume: 0.4 });
    assert.ok(!originalHeard(video, c), "original is heard under the dub");
    assert.ok(dubHeard(dub));
    assert.equal(dub.volume, 0.4);
  });
}

test("with the audio graph, mute and volume act on the chosen sound", () => {
  const c = fakeCtx();
  const { video, dub, sound } = setup(c);
  video.play();
  video.userSound({ muted: true });
  assert.ok(!dubHeard(dub) && !originalHeard(video, c));
  video.userSound({ muted: false, volume: 0.7 });
  assert.ok(dubHeard(dub));
  assert.equal(dub.volume, 0.7);
  sound.setMode("original");
  assert.ok(originalHeard(video, c) && !dubHeard(dub));
  sound.setMode("dub");
  assert.ok(dubHeard(dub) && !originalHeard(video, c));
});

test("a run without a dub plays the original", () => {
  const video = new Media("blob:video");
  const dub = new Media(null);
  const c = fakeCtx();
  const sound = createSound(video, dub);
  sound.attach(c);
  sound.setMode("dub");
  video.play();
  assert.ok(originalHeard(video, c) && !dubHeard(dub));
});

test("a suspended audio context is not used, so the original is never silenced by it", () => {
  const c = { ...fakeCtx(), state: "suspended" };
  const { sound } = setup(c);
  assert.equal(sound.routed, false);
});
