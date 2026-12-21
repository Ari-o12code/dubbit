import { handler, readJson, HttpError } from "../lib/server.js";
import { UpstreamError } from "../lib/http.js";
import { storageConfig, isStorageConfigured, signedUrl } from "../lib/storage.js";
import { startCompression, taskStatus } from "../lib/vidaio.js";
import { ticketKey, sign, verify } from "../lib/ticket.js";
import { KEY, TICKET_TTL } from "./upload.js";
import { charge } from "../lib/guard.js";

export async function runCompress(method, body, query, { env = process.env, before, ...deps } = {}) {
  const cfg = storageConfig(env);
  const secret = ticketKey(env);
  if (!isStorageConfigured(cfg) || !secret) throw new UpstreamError("Hippius", 503, "Hippius is not configured");
  if (method === "GET") {
    const id = String(query.id || "");
    if (!verify(secret, "task", id, query.ticket)) throw new HttpError(403, "not your task");
    const st = await taskStatus(id, deps);
    if (st.error) {
      console.error(`Vidaio task failed: ${st.error.slice(0, 200)}`);
      st.error = "The compressed copy isn't available right now.";
    }
    return st;
  }
  const key = String(body.key || "");
  if (!KEY.test(key)) throw new HttpError(400, "unknown upload");
  if (!verify(secret, "upload", key, body.ticket)) throw new HttpError(403, "not your upload");
  if (before) await before();
  const level = ["Low", "Medium", "High"].includes(body.level) ? body.level : "High";
  const { id } = await startCompression(signedUrl(cfg, "GET", key, TICKET_TTL), { level, idempotencyKey: key, ...deps });
  return { id, ticket: sign(secret, "task", id, 3 * 60 * 60) };
}

export default handler({
  methods: ["GET", "POST"],
  limit: 30,
  run: async function compress(req) {
    const query = Object.fromEntries(new URL(req.url, "http://x").searchParams);
    const body = req.method === "POST" ? await readJson(req) : {};
    return runCompress(req.method, body, query, { before: () => charge("compress", req, 1) });
  },
});
