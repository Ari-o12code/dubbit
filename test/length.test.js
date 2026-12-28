import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { muxPlan } from "../public/js/video.js";
import { toSrt, toVtt } from "../public/js/cues.js";

// Runs the same ffmpeg the browser uses.
const core = new URL("../node_modules/@ffmpeg/core/dist/esm/", import.meta.url);
globalThis.self = globalThis;
globalThis.location = { href: core.href };
const { default: create } = await import(new URL("ffmpeg-core.js", core));
const hint = btoa(JSON.stringify({ wasmURL: "x", workerURL: "" }));
const ff = await create({ wasmBinary: readFileSync(new URL("ffmpeg-core.wasm", core)), mainScriptUrlOrBlob: `x#${hint}` });
let log = "";
ff.setLogger(({ message }) => { log += `${message}\n`; });
ff.setProgress(() => {});

function run(...args) {
  log = "";
  const code = ff.exec(...args);
  ff.reset();
  return code;
}

// Length of the picture alone, read from the last progress line.
function pictureSeconds(name) {
  run("-i", name, "-map", "0:v:0", "-c", "copy", "-f", "null", "-");
  const [h, m, s] = log.match(/time=(\d+):(\d+):([\d.]+)/g).at(-1).slice(5).split(":").map(Number);
  return h * 3600 + m * 60 + s;
}

const cues = [{ start: 0.5, end: 1.5, text: "Salut" }, { start: 2.5, end: 3.5, text: "Fin" }];
ff.FS.writeFile("subs.srt", new TextEncoder().encode(toSrt(cues)));
ff.FS.writeFile("subs.vtt", new TextEncoder().encode(toVtt(cues)));
run("-f", "lavfi", "-i", "testsrc=s=160x90:r=10:d=5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "in.mp4");
run("-f", "lavfi", "-i", "testsrc=s=160x90:r=10:d=5", "-c:v", "libvpx", "in.webm");
run("-f", "lavfi", "-i", "sine=440:d=5", "-ar", "24000", "dub.wav");
run("-f", "lavfi", "-i", "sine=440:d=3", "-ar", "24000", "short.wav");

for (const [name, opts] of [["mp4", { ext: "mp4" }], ["webm", { ext: "webm" }], ["converted", { ext: "mp4", reencode: true }]]) {
  test(`the ${name} download keeps the whole picture after the last subtitle starts`, () => {
    const p = muxPlan({ ...opts, lang: "fr", dub: true });
    for (const dub of ["dub.wav", "short.wav"]) {
      assert.equal(run(...p.args.map((a) => (a === "dub.wav" ? dub : a))), 0);
      assert.ok(pictureSeconds(p.output) > 4.5, `${dub}: ${pictureSeconds(p.output)}`);
    }
  });
}
