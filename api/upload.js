import { UpstreamError } from "../lib/http.js";
import { handler, readJson, HttpError } from "../lib/server.js";
import { storageConfig, isStorageConfigured, objectKey, signedUrl } from "../lib/storage.js";
import { removeObject, sweep } from "../lib/cleanup.js";
import { ticketKey, sign, verify } from "../lib/ticket.js";
import { charge } from "../lib/guard.js";

export const KEY = /^shared\/[0-9a-f-]{36}\.mp4$/;
export const TICKET_TTL = 26 * 60 * 60; // outlives the 24-hour link, so sharing can always be stopped
export const MAX_SHARE_BYTES = 350 * 1024 * 1024;

function setup(env) {
  const cfg = storageConfig(env);
  const key = ticketKey(env);
  if (!isStorageConfigured(cfg) || !key) throw new UpstreamError("Hippius", 503, "Hippius is not configured");
  return { cfg, key };
}

export async function createUpload(body, env = process.env, before) {
  const { cfg, key: secret } = setup(env);
  const size = Number(body.size);
  if (!Number.isInteger(size) || size < 1 || size > MAX_SHARE_BYTES) throw new HttpError(413, "This video is too big to share.");
  const key = objectKey("shared", "mp4");
  if (before) await before(Math.ceil(size / (1024 * 1024)));
  return {
    key,
    putUrl: signedUrl(cfg, "PUT", key, 900, { "content-length": size, "content-type": "video/mp4" }),
    ticket: sign(secret, "shared", key, TICKET_TTL),
  };
}

export async function deleteUpload(query, env = process.env, fetchImpl = fetch) {
  const { cfg, key: secret } = setup(env);
  const key = String(query.key || "");
  if (!KEY.test(key) || !verify(secret, "shared", key, query.ticket)) throw new HttpError(403, "not your upload");
  if (!(await removeObject(cfg, key, fetchImpl))) throw new UpstreamError("Hippius", 502, "Hippius delete failed");
  return { deleted: true };
}

let lastSweep = 0;
async function sweepNow(env) {
  if (Date.now() - lastSweep < 15 * 60 * 1000) return;
  lastSweep = Date.now();
  const timer = new Promise((r) => setTimeout(r, 3000));
  await Promise.race([sweep(storageConfig(env)).catch((e) => console.error(`Hippius sweep: ${e.message}`)), timer]);
}

export default handler({
  methods: ["POST", "DELETE"],
  limit: 10,
  run: async function upload(req) {
    if (req.method === "DELETE") return deleteUpload(Object.fromEntries(new URL(req.url, "http://x").searchParams));
    const out = await createUpload(await readJson(req), process.env, (mb) => charge("upload", req, mb));
    await sweepNow(process.env);
    return out;
  },
});
