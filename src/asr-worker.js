import { pipeline, env } from "@huggingface/transformers";

const MODEL = "onnx-community/whisper-base_timestamped";

env.allowLocalModels = false;
env.useWasmCache = false;
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = {
    mjs: "/ort/ort-wasm-simd-threaded.asyncify.mjs",
    wasm: "/ort/ort-wasm-simd-threaded.asyncify.wasm",
  };
}

let asr;

async function load() {
  if (asr) return asr;
  self.postMessage({ type: "stage", text: "Starting the speech model" });
  asr = await pipeline("automatic-speech-recognition", MODEL, {
    device: "wasm",
    dtype: "q8",
    progress_callback: (p) => {
      if (p.status === "progress_total" && p.total) self.postMessage({ type: "model", loaded: p.loaded, total: p.total });
    },
  });
  self.postMessage({ type: "stage", text: "Speech model ready" });
  return asr;
}

self.onmessage = async ({ data }) => {
  try {
    const run = await load();
    const opts = { return_timestamps: "word", task: "transcribe" };
    if (data.language && data.language !== "auto") opts.language = data.language;
    for (let i = 0; i < data.windows.length; i++) {
      const w = data.windows[i];
      self.postMessage({ type: "stage", text: `Transcribing part ${i + 1} of ${data.windows.length}` });
      const out = await run(data.samples.subarray(w.from, w.to), opts);
      self.postMessage({ type: "window", index: i, count: data.windows.length, chunks: out.chunks || [] });
    }
    self.postMessage({ type: "done" });
  } catch (err) {
    self.postMessage({ type: "error", message: String(err?.message || err) });
  }
};

self.postMessage({ type: "loaded" });
