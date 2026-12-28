import { toSrt, toVtt, toAss } from "./cues.js";
import { muxPlan } from "./video.js";
import { PlainError } from "./flow.js";

const IDLE = 120_000;
export const MAX_BUILD_BYTES = 300 * 1024 * 1024;
export const MAX_SHARE_BURN_SECONDS = 90;

// What the shared copy is made from. Short videos get the subtitles in the picture if the font can
// draw them. Others keep the picture and take the dub. Anything else shares the original.
export function shareMode({ bytes, duration, dub, webm, drawable = true }) {
  if (bytes > MAX_BUILD_BYTES) return "original";
  if (drawable && duration <= MAX_SHARE_BURN_SECONDS) return "burn";
  return dub && !webm ? "dub" : "original";
}

// Builds the finished video in a worker. Resolves with its bytes and type.
export async function buildVideo({ file, cues, lang, size, dubWav, burn = false, track = true }, { note = () => {}, idle = IDLE } = {}) {
  const ext = (file.name.split(".").pop() || "mp4").toLowerCase();
  const dub = Boolean(dubWav);
  const plan = muxPlan({ ext, lang, dub, burn, track });
  const text = { "subs.srt": () => toSrt(cues), "subs.vtt": () => toVtt(cues), "subs.ass": () => toAss(cues, size) };
  const files = { [`in.${ext}`]: new Uint8Array(await file.arrayBuffer()) };
  const add = (name) => { if (name) files[name] ??= new TextEncoder().encode(text[name]()); };
  add(plan.subs);
  if (dub) files["dub.wav"] = new Uint8Array(dubWav.slice(0));
  let fallback = null;
  if (!burn) {
    const re = muxPlan({ ext, lang, dub, reencode: true, track });
    fallback = { args: re.args, output: re.output };
    add(re.subs);
  }

  const worker = new Worker("/js/mux-worker.js", { type: "module" });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      const watch = () => {
        clearTimeout(timer);
        timer = setTimeout(() => reject(new PlainError("Building the video stopped responding. Try again.")), idle);
      };
      watch();
      note("Getting the video tools ready");
      worker.onerror = (e) => { e.preventDefault?.(); reject(new PlainError("The video tools couldn't load. Try again.")); };
      worker.onmessage = ({ data }) => {
        watch();
        if (data.type === "stage") note(data.text);
        if (data.type === "progress" && data.progress > 0 && data.progress <= 1) note(`Building the video, ${Math.round(data.progress * 100)}%`);
        if (data.type === "error") reject(new PlainError("The video couldn't be built."));
        if (data.type === "done") {
          const webm = !data.converted && plan.output.endsWith(".webm");
          resolve({ data: data.data, ext: webm ? "webm" : "mp4", type: webm ? "video/webm" : "video/mp4" });
        }
      };
      worker.postMessage({ files, args: plan.args, output: plan.output, fallback }, Object.values(files).map((f) => f.buffer));
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
