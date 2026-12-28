import { request, UpstreamError } from "./http.js";

const DELIVERY_WAIT = 90_000;
const FINAL = new Set(["completed", "failed", "cancelled"]);

export function vidaioConfig(env = process.env) {
  return {
    baseUrl: (env.VIDAIO_BASE_URL || "https://api.vidaio.io").replace(/\/+$/, ""),
    apiKey: env.VIDAIO_API_KEY || "",
    startPath: env.VIDAIO_START_PATH || "/compression",
    statusPath: env.VIDAIO_STATUS_PATH || "/compression/{id}",
  };
}

function headers(cfg, extra = {}) {
  if (!cfg.apiKey) throw new UpstreamError("Vidaio", 500, "Vidaio is not configured");
  return { "content-type": "application/json", "x-api-key": cfg.apiKey, ...extra };
}

export async function startCompression(videoUrl, { level = "High", codec, idempotencyKey, putUrl, cfg = vidaioConfig(), fetchImpl = fetch } = {}) {
  if (!/^https:\/\//.test(videoUrl)) throw new UpstreamError("Vidaio", 400, "Vidaio needs an https video link");
  if (!["Low", "Medium", "High"].includes(level)) throw new UpstreamError("Vidaio", 400, "unknown compression level");
  const extra = idempotencyKey ? { "idempotency-key": idempotencyKey } : {};
  const res = await request(
    "Vidaio",
    cfg.baseUrl + cfg.startPath,
    { method: "POST", headers: headers(cfg, extra), body: JSON.stringify({ video_url: videoUrl, compression_type: level, ...(codec && { codec }), ...(putUrl && { output: { put_url: putUrl } }) }) },
    { fetchImpl }
  );
  const data = await res.json();
  const id = data?.task_id || data?.id;
  if (!id) throw new UpstreamError("Vidaio", 502, "Vidaio did not return a task id");
  return { id: String(id) };
}

function safeLink(url) {
  try {
    return new URL(url).protocol === "https:" ? String(url) : null;
  } catch {
    return null;
  }
}

export async function taskStatus(id, { cfg = vidaioConfig(), fetchImpl = fetch, now = Date.now() } = {}) {
  if (!/^[\w-]{1,100}$/.test(id)) throw new UpstreamError("Vidaio", 400, "bad task id");
  const res = await request("Vidaio", cfg.baseUrl + cfg.statusPath.replace("{id}", id), { headers: headers(cfg) }, { fetchImpl });
  const data = await res.json();
  const state = String(data?.status || data?.state || "unknown");
  return {
    state,
    done: FINAL.has(state),
    downloadUrl: state === "completed" ? safeLink(data?.download_url || data?.result?.download_url) : null,
    credits: Number(data?.credits_charged) || null,
    // Whether the result can still arrive in our own storage.
    delivering: state === "completed" && !/fail|error/i.test(data?.delivery?.status || "") && now - Date.parse(data?.completed_at || data?.updated_at || "") < DELIVERY_WAIT,
    error: state === "failed" ? String(data?.message || "Vidaio could not process the video") : null,
  };
}
