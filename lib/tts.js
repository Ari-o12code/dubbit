import { request, UpstreamError } from "./http.js";

export function chutesConfig(env = process.env) {
  return {
    url: env.CHUTES_TTS_URL || "https://vonkaiser-audiodojo.chutes.ai/tts/kokoro",
    apiKey: env.CHUTES_API_KEY || "",
  };
}

export async function speak(text, { voice, speed = 1, cfg = chutesConfig(), fetchImpl = fetch } = {}) {
  if (!cfg.apiKey) throw new UpstreamError("Chutes", 500, "Chutes is not configured");
  const input = String(text || "").trim().slice(0, 1000);
  if (!input) throw new UpstreamError("Chutes", 400, "nothing to speak");
  const res = await request(
    "Chutes",
    cfg.url,
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ text: input, voice, speed }),
    },
    { fetchImpl }
  );
  if (!String(res.headers.get("content-type") || "").startsWith("audio/")) {
    throw new UpstreamError("Chutes", 502, "Chutes did not return audio");
  }
  return Buffer.from(await res.arrayBuffer());
}
