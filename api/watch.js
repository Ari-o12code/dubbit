import { handler, HttpError } from "../lib/server.js";
import { UpstreamError } from "../lib/http.js";
import { storageConfig, isStorageConfigured, signedUrl } from "../lib/storage.js";
import { objectExists } from "../lib/cleanup.js";
import { ticketKey, verify } from "../lib/ticket.js";
import { KEY } from "./upload.js";

const PLAY_TTL = 2 * 60 * 60;

// The video a signed watch link names.
function open(query, env) {
  const cfg = storageConfig(env);
  const secret = ticketKey(env);
  if (!isStorageConfigured(cfg) || !secret) throw new UpstreamError("Hippius", 503, "Hippius is not configured");
  const key = `shared/${query.v}.mp4`;
  if (!KEY.test(key) || !verify(secret, "watch", key, query.t)) throw new HttpError(403, "This link has ended.");
  return { cfg, key };
}

// A short-lived address for the page's player. The video goes straight from Hippius to the viewer.
export async function watchInfo(query, { env = process.env, fetchImpl = fetch } = {}) {
  const { cfg, key } = open(query, env);
  if (!(await objectExists(cfg, key, fetchImpl))) throw new HttpError(404, "This video is no longer shared.");
  return {
    ends: Number(String(query.t).split(".")[0]) * 1000,
    video: signedUrl(cfg, "GET", key, PLAY_TTL, {}, { "response-content-type": "video/mp4", "response-content-disposition": "inline" }),
  };
}

export default handler({
  methods: ["GET"],
  limit: 60,
  run: async function watch(req) {
    return watchInfo(Object.fromEntries(new URL(req.url, "http://x").searchParams));
  },
});
