import { handler, readJson, HttpError } from "../lib/server.js";
import { speak } from "../lib/tts.js";

const VOICES = new Set(["alloy", "echo", "fable", "onyx", "nova", "shimmer"]);

export async function runSpeak(body, deps = {}) {
  const text = String(body.text ?? "").trim();
  if (!text || text.length > 600) throw new HttpError(400, "each line must be 1 to 600 characters");
  const voice = VOICES.has(body.voice) ? body.voice : "alloy";
  return speak(text, { voice, format: "mp3", ...deps });
}

export default handler({
  methods: ["POST"],
  limit: 120,
  run: async function speech(req, res) {
    const audio = await runSpeak(await readJson(req));
    res.statusCode = 200;
    res.setHeader("content-type", "audio/mpeg");
    res.setHeader("cache-control", "no-store");
    res.end(audio);
  },
});
