import { request, UpstreamError } from "./http.js";

export function sorenConfig(env = process.env) {
  return {
    baseUrl: (env.SOREN_BASE_URL || "").replace(/\/+$/, ""),
    apiKey: env.SOREN_API_KEY || "",
    model: env.SOREN_MODEL || "",
  };
}

export async function speak(text, { voice = "alloy", format = "mp3", cfg = sorenConfig(), fetchImpl = fetch } = {}) {
  if (!cfg.baseUrl || !cfg.apiKey) throw new UpstreamError("Soren", 500, "Soren is not configured");
  const input = String(text || "").trim().slice(0, 1000);
  if (!input) throw new UpstreamError("Soren", 400, "nothing to speak");
  const res = await request(
    "Soren",
    `${cfg.baseUrl}/audio/speech`,
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: cfg.model || undefined, input, voice, response_format: format }),
    },
    { fetchImpl }
  );
  return Buffer.from(await res.arrayBuffer());
}
