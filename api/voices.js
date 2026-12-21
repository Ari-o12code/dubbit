import { handler } from "../lib/server.js";
import { listVoices } from "../lib/tts.js";

let cache = { at: 0, voices: [] };

export async function runVoices(deps = {}, now = Date.now()) {
  if (cache.voices.length && now - cache.at < 600_000) return cache.voices;
  const voices = await listVoices(deps);
  cache = { at: now, voices };
  return voices;
}

export default handler({
  methods: ["GET"],
  limit: 30,
  run: async function voices() {
    return { voices: await runVoices() };
  },
});
