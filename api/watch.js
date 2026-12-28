import { handler, HttpError } from "../lib/server.js";
import { UpstreamError } from "../lib/http.js";
import { storageConfig, isStorageConfigured, signedUrl } from "../lib/storage.js";
import { objectExists } from "../lib/cleanup.js";
import { ticketKey, verify } from "../lib/ticket.js";
import { KEY } from "./upload.js";

export const PART = 4 * 1024 * 1024 - 1024; // Vercel replies stop at 4.5 MB
const DIRECT_TTL = 2 * 60 * 60;

function open(query, env) {
  const cfg = storageConfig(env);
  const secret = ticketKey(env);
  if (!isStorageConfigured(cfg) || !secret) throw new UpstreamError("Hippius", 503, "Hippius is not configured");
  const key = `shared/${query.v}.mp4`;
  if (!KEY.test(key) || !verify(secret, "watch", key, query.t)) throw new HttpError(403, "This link has ended.");
  return { cfg, key };
}

export async function watchInfo(query, { env = process.env, fetchImpl = fetch } = {}) {
  const { cfg, key } = open(query, env);
  if (!(await objectExists(cfg, key, fetchImpl))) throw new HttpError(404, "This video is no longer shared.");
  return {
    ends: Number(String(query.t).split(".")[0]) * 1000,
    direct: signedUrl(cfg, "GET", key, DIRECT_TTL, {}, { "response-content-type": "video/mp4", "response-content-disposition": "inline" }),
  };
}

// One part of the video, in answer to the browser's range request.
export async function watchPart(query, range, { env = process.env, fetchImpl = fetch } = {}) {
  const { cfg, key } = open(query, env);
  const m = /^bytes=(\d{1,12})-(\d{0,12})$/.exec(range || "bytes=0-");
  if (!m) throw new HttpError(416, "range not supported");
  const from = Number(m[1]);
  const to = Math.min(m[2] ? Number(m[2]) : Infinity, from + PART - 1);
  if (to < from) throw new HttpError(416, "range not supported");
  const res = await fetchImpl(signedUrl(cfg, "GET", key, 300), { headers: { range: `bytes=${from}-${to}` } });
  const given = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get("content-range") || "");
  console.log(`Hippius part ${from}-${to}: ${res.status}, ${res.headers.get("content-range")}, ${res.headers.get("content-length")}, ${res.headers.get("content-type")}`);
  if (res.status === 404) throw new HttpError(404, "This video is no longer shared.");
  if (res.status === 416) throw new HttpError(416, "range not supported");
  if (!res.ok) throw new UpstreamError("Hippius", 502, `a part returned ${res.status}`);
  let skip = given ? from - Number(given[1]) : from;
  const total = given ? Number(given[3]) : Number(res.headers.get("content-length"));
  if (skip < 0 || !total) throw new UpstreamError("Hippius", 502, "a part came back wrong");
  const want = Math.min(to, total - 1) - from + 1;
  if (want < 1) throw new HttpError(416, "range not supported");
  const parts = [];
  let size = 0;
  for await (const chunk of res.body) {
    const b = Buffer.from(chunk).subarray(skip);
    skip = Math.max(0, skip - chunk.length);
    if (b.length) parts.push(b);
    size += b.length;
    if (size >= want) break;
  }
  if (size < want) throw new UpstreamError("Hippius", 502, "a part was cut short");
  return { body: Buffer.concat(parts).subarray(0, want), from, total };
}

export default handler({
  methods: ["GET"],
  limit: 240,
  run: async function watch(req, res) {
    const query = Object.fromEntries(new URL(req.url, "http://x").searchParams);
    if (!query.part) return watchInfo(query);
    const { body, from, total } = await watchPart(query, req.headers.range);
    res.statusCode = 206;
    res.setHeader("content-type", "video/mp4");
    res.setHeader("content-length", body.length);
    res.setHeader("content-range", `bytes ${from}-${from + body.length - 1}/${total}`);
    res.setHeader("accept-ranges", "bytes");
    res.setHeader("cache-control", "private, max-age=3600");
    res.end(body);
  },
});
