import { handler, readJson, HttpError } from "../lib/server.js";
import { UpstreamError } from "../lib/http.js";
import { storageConfig, isStorageConfigured, objectKey, signedUrl } from "../lib/storage.js";
import { objectExists } from "../lib/cleanup.js";
import { startCompression, taskStatus } from "../lib/vidaio.js";
import { ticketKey, sign, verify } from "../lib/ticket.js";
import { KEY, TICKET_TTL } from "./upload.js";
import { charge } from "../lib/guard.js";

const PUT_TTL = 7 * 60 * 60; // Vidaio asks for at least 6 hours
const SHARE_TTL = 24 * 60 * 60;

// A job id is Vidaio's task id, plus the name of the shared video when Vidaio saves it to Hippius.
function parseJob(job) {
  const [task, name] = String(job).split("~");
  return { task, shared: /^[0-9a-f-]{36}$/.test(name || "") ? `shared/${name}.mp4` : null };
}

async function start(url, putUrl, opts) {
  try {
    return { ...(await startCompression(url, { ...opts, putUrl })), saved: true };
  } catch (err) {
    if (![400, 422].includes(err.status)) throw err;
    console.error("Vidaio refused the storage link, compressing without it");
    return startCompression(url, { ...opts, idempotencyKey: `${opts.idempotencyKey}:plain` });
  }
}

export async function runCompress(method, body, query, { env = process.env, before, ...deps } = {}) {
  const cfg = storageConfig(env);
  const secret = ticketKey(env);
  if (!isStorageConfigured(cfg) || !secret) throw new UpstreamError("Hippius", 503, "Hippius is not configured");
  if (method === "GET") {
    const job = String(query.id || "");
    if (!verify(secret, "task", job, query.ticket)) throw new HttpError(403, "not your task");
    const { task, shared } = parseJob(job);
    const { credits, delivering, ...st } = await taskStatus(task, deps);
    if (st.error) {
      console.error(`Vidaio task failed: ${st.error.slice(0, 200)}`);
      st.error = "The compressed copy isn't available right now.";
    }
    if (st.state !== "completed") return st;
    if (shared && (await objectExists(cfg, shared, deps.fetchImpl))) {
      if (credits) console.log(`Vidaio charged ${credits} credits`);
      return {
        ...st,
        link: signedUrl(cfg, "GET", shared, SHARE_TTL),
        file: { key: shared, ticket: sign(secret, "shared", shared, SHARE_TTL) },
      };
    }
    if (shared && delivering) return { state: "saving", done: false, downloadUrl: null, error: null };
    if (credits) console.log(`Vidaio charged ${credits} credits, no shared copy`);
    return st;
  }
  const key = String(body.key || "");
  if (!KEY.test(key)) throw new HttpError(400, "unknown upload");
  if (!verify(secret, "upload", key, body.ticket)) throw new HttpError(403, "not your upload");
  if (before) await before();
  const level = ["Low", "Medium", "High"].includes(body.level) ? body.level : "High";
  const source = signedUrl(cfg, "GET", key, TICKET_TTL);
  const opts = { level, idempotencyKey: key, ...deps };
  const shared = body.share === true ? objectKey("shared", "mp4") : null;
  const { id, saved } = shared ? await start(source, signedUrl(cfg, "PUT", shared, PUT_TTL), opts) : await startCompression(source, opts);
  const job = saved ? `${id}~${shared.slice(7, -4)}` : id;
  return { id: job, ticket: sign(secret, "task", job, 3 * 60 * 60) };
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
