import { handler, readJson, HttpError } from "../lib/server.js";
import { storageConfig, isStorageConfigured, signedUrl } from "../lib/storage.js";
import { startCompression, taskStatus } from "../lib/vidaio.js";

const KEY = /^uploads\/[0-9a-f-]{36}\.(mp4|mov|m4v|webm)$/;

export async function runCompress(method, body, query, { env = process.env, ...deps } = {}) {
  if (method === "GET") {
    const id = String(query.id || "");
    return taskStatus(id, deps);
  }
  const cfg = storageConfig(env);
  if (!isStorageConfigured(cfg)) throw new HttpError(503, "storage is not configured");
  if (!KEY.test(String(body.key || ""))) throw new HttpError(400, "unknown upload");
  const level = ["Low", "Medium", "High"].includes(body.level) ? body.level : "High";
  return startCompression(signedUrl(cfg, "GET", body.key, 21600), { level, idempotencyKey: body.key, ...deps });
}

export default handler({
  methods: ["GET", "POST"],
  limit: 30,
  run: async function compress(req) {
    const query = Object.fromEntries(new URL(req.url, "http://x").searchParams);
    const body = req.method === "POST" ? await readJson(req) : {};
    return runCompress(req.method, body, query);
  },
});
