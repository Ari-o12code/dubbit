import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/+esm";

env.allowLocalModels = false;
const MODEL = "onnx-community/whisper-base_timestamped";
let asr;

async function device() {
  try {
    if ("gpu" in navigator && (await navigator.gpu.requestAdapter())) return "webgpu";
  } catch {}
  return "wasm";
}

async function load() {
  if (asr) return asr;
  const dev = await device();
  asr = await pipeline("automatic-speech-recognition", MODEL, {
    device: dev,
    dtype: dev === "webgpu" ? "fp32" : "q8",
    progress_callback: (p) => {
      if (p.status === "progress" && p.total) self.postMessage({ type: "model", loaded: p.loaded, total: p.total });
    },
  });
  return asr;
}

self.onmessage = async ({ data }) => {
  try {
    const run = await load();
    const opts = { return_timestamps: "word", task: "transcribe" };
    if (data.language && data.language !== "auto") opts.language = data.language;
    for (let i = 0; i < data.windows.length; i++) {
      const w = data.windows[i];
      const out = await run(data.samples.subarray(w.from, w.to), opts);
      self.postMessage({ type: "window", index: i, count: data.windows.length, chunks: out.chunks || [], text: out.text || "" });
    }
    self.postMessage({ type: "done" });
  } catch (err) {
    self.postMessage({ type: "error", message: String(err?.message || err) });
  }
};
