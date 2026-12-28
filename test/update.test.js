import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpdateCheck, saveChoices, takeChoices } from "../public/js/update.js";

function setup(versions, busy = () => false) {
  const seen = [];
  let i = 0;
  const check = createUpdateCheck({
    fetchVersion: async () => {
      const v = versions[Math.min(i++, versions.length - 1)];
      if (v instanceof Error) throw v;
      return v;
    },
    busy,
    onChange: (show) => seen.push(show),
  });
  return { check, seen };
}

test("a newer build shows the notice, the same build doesn't", async () => {
  const same = setup(["a", "a", "a"]);
  for (let n = 0; n < 3; n++) await same.check.check();
  assert.deepEqual(same.seen, []);
  const newer = setup(["a", "b"]);
  await newer.check.check();
  await newer.check.check();
  assert.deepEqual(newer.seen, [true]);
});

test("a failed or offline check stays silent", async () => {
  const s = setup([new Error("offline"), "a", new Error("offline"), null, "a"]);
  for (let n = 0; n < 5; n++) await s.check.check();
  assert.deepEqual(s.seen, []);
});

test("the notice waits while work is running", async () => {
  let working = true;
  const s = setup(["a", "b"], () => working);
  await s.check.check();
  await s.check.check();
  assert.deepEqual(s.seen, []);
  working = false;
  s.check.refresh();
  assert.deepEqual(s.seen, [true]);
  working = true;
  s.check.refresh();
  assert.deepEqual(s.seen, [true, false]);
});

function memory() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
}

test("choices come back once after a refresh, for ten minutes", () => {
  const store = memory();
  saveChoices(store, { target: "auto" }, 0);
  assert.deepEqual(takeChoices(store, 60_000), { target: "auto" });
  assert.equal(takeChoices(store, 60_000), null);
  saveChoices(store, { target: "es" }, 0);
  assert.equal(takeChoices(store, 11 * 60_000), null);
  assert.equal(takeChoices(null), null);
});
