import { pipeline, env, LogitsProcessor } from "@huggingface/transformers";
import { scoreLogits, pickWindows } from "../public/js/language.js";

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

// Reads the first decoding step's logits without changing them.
class FirstStep extends LogitsProcessor {
  constructor(langs, noSpeechId) {
    super();
    this.langs = langs;
    this.noSpeechId = noSpeechId;
    this.score = null;
  }
  _call(ids, logits) {
    this.score ??= scoreLogits(logits[0].data, this.langs, this.noSpeechId);
    return logits;
  }
}

async function detect({ samples, windows }) {
  const run = await load();
  self.postMessage({ type: "stage", text: "Working out the spoken language" });
  let scores = null;
  try {
    const gc = run.model.generation_config;
    const langs = Object.entries(gc.lang_to_id).map(([tok, id]) => [tok.replace(/[<|>]/g, ""), id]);
    const noSpeechId = gc.no_timestamps_token_id - 1;
    scores = [];
    for (const w of pickWindows(windows)) {
      const { input_features } = await run.processor(samples.subarray(w.from, w.to));
      const step = new FirstStep(langs, noSpeechId);
      await run.model.generate({
        inputs: input_features,
        decoder_input_ids: [gc.decoder_start_token_id],
        max_new_tokens: 1,
        logits_processor: [step],
        generation_config: { suppress_tokens: null, begin_suppress_tokens: null, return_timestamps: false },
      });
      if (step.score) scores.push(step.score);
    }
  } catch {
    scores = null;
  }
  self.postMessage({ type: "language", scores });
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
    else if (data.type === "detect") await detect(data);
    else await transcribe(data);
  } catch (err) {
    loading = undefined;
    console.error(err);
    self.postMessage({ type: "error", message: "The speech model stopped working. Try again." });
  }
};

self.postMessage({ type: "loaded" });
