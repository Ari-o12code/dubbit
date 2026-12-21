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

let loading;

function load() {
  loading ??= (async () => {
    self.postMessage({ type: "stage", text: "Starting the speech model" });
    const asr = await pipeline("automatic-speech-recognition", MODEL, {
      device: "wasm",
      dtype: "q8",
      progress_callback: (p) => {
        if (p.status === "progress_total" && p.total) self.postMessage({ type: "model", loaded: p.loaded, total: p.total });
      },
    });
    self.postMessage({ type: "ready", threads: env.backends.onnx.wasm?.numThreads || 1 });
    return asr;
  })();
  return loading;
}

async function transcribe({ samples, windows, language }) {
  const run = await load();
  const opts = { return_timestamps: "word", task: "transcribe" };
  if (language && language !== "auto") opts.language = language;
  for (let i = 0; i < windows.length; i++) {
    self.postMessage({ type: "stage", text: `Transcribing part ${i + 1} of ${windows.length}` });
    const out = await run(samples.subarray(windows[i].from, windows[i].to), opts);
    self.postMessage({ type: "window", index: i, count: windows.length, chunks: out.chunks || [] });
  }
  self.postMessage({ type: "done" });
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "warm") await load();
    else await transcribe(data);
  } catch (err) {
    loading = undefined;
    self.postMessage({ type: "error", message: String(err?.message || err) });
  }
};

self.postMessage({ type: "loaded" });
