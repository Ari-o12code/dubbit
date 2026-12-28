import { handler, readJson, HttpError } from "../lib/server.js";
import { UpstreamError } from "../lib/http.js";
import { storageConfig, isStorageConfigured, objectKey, signedUrl } from "../lib/storage.js";
import { objectExists, readStart, removeObject } from "../lib/cleanup.js";
import { mp4Seconds } from "../lib/mp4.js";
import { startCompression, taskStatus } from "../lib/vidaio.js";
import { ticketKey, sign, verify } from "../lib/ticket.js";
import { KEY, TICKET_TTL } from "./upload.js";
import { charge } from "../lib/guard.js";

const LINK_TTL = 24 * 60 * 60;
const PUT_TTL = 7 * 60 * 60; // Vidaio asks for at least 6 hours
const SOURCE_TTL = 2 * 60 * 60;
export const COMPRESS_MAX_SECONDS = 20;

const keyOf = (id) => `shared/${id}.mp4`;
const idOf = (key) => key.slice(7, -4);

function setup(env) {
  const cfg = storageConfig(env);
  const secret = ticketKey(env);
  if (!isStorageConfigured(cfg) || !secret) throw new UpstreamError("Hippius", 503, "Hippius is not configured");
  // The watch page for one stored video, with what the visitor needs to delete it.
  const shared = (key, extra) => ({
    done: true,
    link: `/watch/#${idOf(key)}.${sign(secret, "watch", key, LINK_TTL)}`,
    file: { key, ticket: sign(secret, "shared", key, TICKET_TTL) },
    ...extra,
  });
  return { cfg, secret, shared };
}

// Has Vidaio make a smaller copy. Whenever it can't, the uploaded video is shared as it is.
export async function startShare(body, { env = process.env, before, ...deps } = {}) {
  const { cfg, secret, shared } = setup(env);
  const key = String(body.key || "");
  if (!KEY.test(key)) throw new HttpError(400, "unknown upload");
  if (!verify(secret, "shared", key, body.ticket)) throw new HttpError(403, "not your upload");
  const start = await readStart(cfg, key, 4096, deps.fetchImpl);
  if (!start) throw new UpstreamError("Hippius", 502, "the upload could not be read back");
  const seconds = mp4Seconds(start);
  if (!seconds) {
    await removeObject(cfg, key, deps.fetchImpl).catch(() => {});
    throw new HttpError(400, "Only a finished video can be shared.");
  }
  const plain = (why) => shared(key, { compressed: false, why });
  if (body.plain === true) return plain("unavailable");
  if (seconds > COMPRESS_MAX_SECONDS) return plain("length");
  try {
    if (before) await before();
  } catch (err) {
    console.error(`Vidaio skipped: ${err.message}`);
    return plain(err instanceof HttpError || /daily limit said/.test(err.message) ? "limit" : "unavailable");
  }
  const out = objectKey("shared", "mp4");
  try {
    // H.264, because people open the link on devices we don't know.
    const { id } = await startCompression(signedUrl(cfg, "GET", key, SOURCE_TTL), {
      codec: "h264", idempotencyKey: key, putUrl: signedUrl(cfg, "PUT", out, PUT_TTL), ...deps,
    });
    const job = `${id}~${idOf(key)}~${idOf(out)}`;
    return { done: false, id: job, ticket: sign(secret, "task", job, SOURCE_TTL) };
  } catch (err) {
    console.error(`Vidaio skipped: ${err.message}`);
    return plain("unavailable");
  }
}

export async function shareStatus(query, { env = process.env, ...deps } = {}) {
  const { cfg, secret, shared } = setup(env);
  const job = String(query.id || "");
  if (!verify(secret, "task", job, query.ticket)) throw new HttpError(403, "not your task");
  const [task, source, made] = job.split("~");
  const st = await taskStatus(task, deps);
  if (!st.done) return { done: false, state: st.state };
  if (st.error) console.error(`Vidaio task failed: ${st.error.slice(0, 200)}`);
  if (st.credits) console.log(`Vidaio charged ${st.credits} credits`);
  if (st.state === "completed") {
    if (await objectExists(cfg, keyOf(made), deps.fetchImpl)) {
      await removeObject(cfg, keyOf(source), deps.fetchImpl).catch(() => {});
      return shared(keyOf(made), { compressed: true });
    }
    if (st.delivering) return { done: false, state: "saving" };
    console.error("Vidaio's copy never reached Hippius");
  }
  return shared(keyOf(source), { compressed: false, why: "unavailable" });
}

export default handler({
  methods: ["GET", "POST"],
  limit: 30,
  run: async function compress(req) {
    if (req.method === "GET") return shareStatus(Object.fromEntries(new URL(req.url, "http://x").searchParams));
    return startShare(await readJson(req), { before: () => charge("compress", req, 1) });
  },
});
