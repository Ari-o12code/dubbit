import { UpstreamError, publicMessage } from "./http.js";

const MAX_BODY = 200_000;
const buckets = new Map();

export function rateLimit(key, limit, windowMs = 60_000, now = Date.now()) {
  const b = buckets.get(key);
  if (!b || now - b.start > windowMs) {
    buckets.set(key, { start: now, count: 1 });
    if (buckets.size > 5000) buckets.clear();
    return true;
  }
  b.count += 1;
  return b.count <= limit;
}

// Browsers send Origin on cross-site calls; other sites can't use a visitor's browser to call these.
export function sameOrigin(req) {
  const origin = req.headers?.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export function clientIp(req) {
  const direct = req.headers?.["x-vercel-forwarded-for"] || req.headers?.["x-real-ip"];
  if (direct) return String(direct).split(",")[0].trim();
  const fwd = req.headers?.["x-forwarded-for"];
  return (Array.isArray(fwd) ? fwd[0] : fwd || "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
}

export async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let raw = typeof req.body === "string" ? req.body : "";
  if (!raw) {
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > MAX_BODY) throw new HttpError(413, "request too large");
    }
  }
  if (raw.length > MAX_BODY) throw new HttpError(413, "request too large");
  try {
    return JSON.parse(raw || "{}");
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

export function handler({ methods, limit, run }) {
  return async (req, res) => {
    try {
      if (!methods.includes(req.method)) {
        res.setHeader("allow", methods.join(", "));
        throw new HttpError(405, "method not allowed");
      }
      if (!sameOrigin(req)) throw new HttpError(403, "requests must come from this site");
      if (!rateLimit(`${run.name}:${clientIp(req)}`, limit)) throw new HttpError(429, "too many requests, try again in a minute");
      const out = await run(req, res);
      if (out !== undefined) sendJson(res, 200, out);
    } catch (err) {
      if (err instanceof UpstreamError) {
        console.error(`${err.service} ${err.status}: ${err.message}`);
        if (!res.headersSent) sendJson(res, err.status === 429 ? 429 : err.status === 422 ? 422 : 503, { error: publicMessage(err), retry: err.status !== 422 });
        return;
      }
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(`${run.name}: ${err?.name || "error"}`);
      const message = status === 500 ? "something went wrong" : err.message;
      if (!res.headersSent) sendJson(res, status >= 400 && status < 600 ? status : 500, { error: message });
    }
  };
}
