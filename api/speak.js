import { handler, readJson, HttpError } from "../lib/server.js";
import { speak } from "../lib/tts.js";
import { charge } from "../lib/guard.js";
import { voiceFor } from "../public/js/voices.js";

export async function runSpeak(body, deps = {}) {
  const text = String(body.text ?? "").trim();
  if (!text || text.length > 600) throw new HttpError(400, "each line must be 1 to 600 characters");
  const voice = voiceFor(String(body.lang ?? ""), body.voice === "male" ? "male" : "female");
  if (!voice) throw new HttpError(400, "no voice for this language yet");
  const { before, ...rest } = deps;
  if (before) await before();
  return speak(text, { voice, ...rest });
}

export default handler({
  methods: ["POST"],
  limit: 120,
  run: async function speech(req, res) {
    const body = await readJson(req);
    const audio = await runSpeak(body, { before: () => charge("speech", req, 1) });
    res.statusCode = 200;
    res.setHeader("content-type", "audio/wav");
    res.setHeader("cache-control", "no-store");
    res.end(audio);
  },
});
