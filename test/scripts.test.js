import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../public/js/", import.meta.url);
const scripts = readdirSync(dir).filter((f) => f.endsWith(".js") && f !== "asr-worker.js");

test("every page script parses", () => {
  for (const f of scripts) {
    const r = spawnSync(process.execPath, ["--check", "--input-type=module"], { input: readFileSync(new URL(f, dir)) });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test("every element the page script asks for is in the page", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const app = readFileSync(new URL("app.js", dir), "utf8");
  const ids = [...app.matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]);
  assert.ok(ids.length > 20);
  for (const id of ids) assert.ok(html.includes(`id="${id}"`), id);
});

test("the watch page has what its script asks for", () => {
  const html = readFileSync(new URL("../public/watch/index.html", import.meta.url), "utf8");
  const script = readFileSync(new URL("watch.js", dir), "utf8");
  for (const [, id] of script.matchAll(/getElementById\("([\w-]+)"\)/g)) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /noindex/);
});
