import { test } from "node:test";
import assert from "node:assert/strict";
import { createShare } from "../public/js/share.js";
import { PlainError } from "../public/js/flow.js";

const tick = () => new Promise((r) => setTimeout(r, 1));

class El extends EventTarget {
  constructor(kids = []) { super(); this.kids = kids; this.hidden = true; this.attrs = {}; this.focused = 0; this.textContent = ""; }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this[k]; }
  contains(x) { return x === this || this.kids.includes(x); }
  focus() { this.focused++; }
  fire(type, props = {}) { this.dispatchEvent(Object.assign(new Event(type), props)); }
}

const copy = (extra) => ({ link: "https://s3/x", file: { key: "k", ticket: "t" }, compressed: true, ...extra });

function setup({ make = async () => copy(), ...deps } = {}) {
  const e = Object.fromEntries(["toggle", "panel", "choices", "retry", "copy", "open", "stop", "note", "status"].map((k) => [k, new El()]));
  e.wrap = new El([e.toggle, e.panel, e.copy, e.open, e.stop, e.retry]);
  const doc = new El();
  const removed = [];
  const copied = [];
  let made = 0;
  const share = createShare(e, { doc, copyText: async (t) => copied.push(t), remove: async (f) => removed.push(f), ...deps });
  const maker = (...a) => (made++, make(...a));
  share.offer(maker);
  return { e, doc, share, maker, removed, copied, made: () => made, press: () => e.toggle.fire("click") };
}

test("nothing goes online until Share is pressed, and then only once", async () => {
  const { e, made, press } = setup();
  await tick();
  assert.deepEqual([made(), e.wrap.hidden, e.panel.hidden], [0, false, true]);
  press();
  assert.equal(e.choices.hidden, true);
  await tick();
  assert.deepEqual([made(), e.choices.hidden, e.open.href, e.note.textContent], [1, false, "https://s3/x", "Anyone with the link can watch for 24 hours."]);
  press();
  press();
  await tick();
  assert.equal(made(), 1);
});

test("closing the panel while it works doesn't start again, and says when the link is ready", async () => {
  let finish;
  const { e, made, press } = setup({ make: (note) => (note("Storing it on Hippius"), new Promise((r) => { finish = r; })) });
  press();
  assert.equal(e.note.textContent, "Storing it on Hippius");
  press();
  press();
  press();
  assert.equal(made(), 1);
  finish(copy());
  await tick();
  assert.equal(e.status.textContent, "Your link is ready. Press Share.");
});

test("a full-size copy says why it isn't smaller", async () => {
  for (const [why, words] of [["limit", /used up/], ["length", /over 20 seconds/], ["unavailable", /can't make a smaller copy/], ["other", /can't make a smaller copy/]]) {
    const { e, press } = setup({ make: async () => copy({ compressed: false, why }) });
    press();
    await tick();
    assert.equal(e.choices.hidden, false);
    assert.match(e.note.textContent, words);
    assert.match(e.note.textContent, /24 hours/);
  }
});

test("if sharing fails, the message is plain and it can be tried again", async () => {
  let fail = true;
  const { e, made, press } = setup({ make: async () => { if (fail) throw new PlainError("Online storage isn't available right now."); return copy(); } });
  press();
  await tick();
  assert.deepEqual([e.note.textContent, e.retry.hidden, e.choices.hidden], ["Online storage isn't available right now.", false, true]);
  fail = false;
  e.retry.fire("click");
  await tick();
  assert.deepEqual([made(), e.retry.hidden, e.choices.hidden], [2, true, false]);
});

test("moving on to another video drops the copy being made", async () => {
  let finish;
  let wanted;
  const { e, share, maker, removed, press } = setup({ make: (note, w) => ((wanted = w), new Promise((r) => { finish = r; })) });
  press();
  assert.equal(wanted(), true);
  share.hide();
  assert.equal(wanted(), false);
  finish(copy());
  await tick();
  assert.deepEqual([removed.length, e.wrap.hidden, e.open.href], [1, true, undefined]);
  share.offer(maker);
  assert.deepEqual([e.wrap.hidden, e.status.textContent], [false, ""]);
});

test("Escape, a second press, a click outside or tabbing away shuts the panel", async () => {
  const { e, doc, press } = setup();
  press();
  await tick();
  assert.deepEqual([e.panel.hidden, e.toggle.attrs["aria-expanded"]], [false, "true"]);
  doc.fire("pointerdown");
  assert.equal(e.panel.hidden, true);
  press();
  press();
  assert.deepEqual([e.panel.hidden, e.toggle.attrs["aria-expanded"]], [true, "false"]);
  press();
  e.wrap.fire("keydown", { key: "Escape" });
  assert.deepEqual([e.panel.hidden, e.toggle.focused], [true, 1]);
  press();
  e.wrap.fire("focusout", { relatedTarget: e.stop });
  assert.equal(e.panel.hidden, false);
  e.wrap.fire("focusout", { relatedTarget: new El() });
  assert.equal(e.panel.hidden, true);
});

test("Copy Link copies the link, and says what to do when the browser refuses", async () => {
  const ok = setup();
  ok.press();
  await tick();
  ok.e.copy.fire("click");
  await tick();
  assert.deepEqual(ok.copied, ["https://s3/x"]);
  assert.match(ok.e.note.textContent, /^Link copied\./);
  const no = setup({ copyText: async () => { throw new Error("denied"); } });
  no.press();
  await tick();
  no.e.copy.fire("click");
  await tick();
  assert.match(no.e.note.textContent, /Press Open Video/);
});

test("Stop Sharing deletes that copy, says so, and Share can make a new one", async () => {
  const { e, removed, made, press } = setup();
  press();
  await tick();
  e.stop.fire("click");
  await tick();
  assert.deepEqual(removed, [{ key: "k", ticket: "t" }]);
  assert.deepEqual([e.wrap.hidden, e.panel.hidden, e.open.href], [false, true, undefined]);
  assert.match(e.status.textContent, /link no longer works and the online copy is deleted/);
  press();
  await tick();
  assert.equal(made(), 2);
});

test("if stopping fails, the link stays and the message is plain", async () => {
  const { e, press } = setup({ remove: async () => { throw new PlainError("Online storage isn't available right now."); } });
  press();
  await tick();
  e.stop.fire("click");
  await tick();
  assert.deepEqual([e.choices.hidden, e.stop.disabled, e.status.textContent], [false, false, ""]);
  assert.equal(e.note.textContent, "Sharing couldn't be stopped. Online storage isn't available right now.");
});
