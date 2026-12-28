import { randomUUID } from "node:crypto";
import { presign } from "./sigv4.js";

export function storageConfig(env = process.env) {
  return {
    endpoint: (env.HIPPIUS_ENDPOINT || "https://s3.hippius.com").replace(/\/+$/, ""),
    region: env.HIPPIUS_REGION || "decentralized",
    bucket: env.HIPPIUS_BUCKET || "",
    accessKeyId: env.HIPPIUS_ACCESS_KEY_ID || "",
    secretAccessKey: env.HIPPIUS_SECRET_ACCESS_KEY || "",
  };
}

export function isStorageConfigured(cfg) {
  return Boolean(cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey);
}

const KINDS = {
  source: { ext: ["mp4", "mov", "webm", "m4v"], prefix: "uploads" },
  audio: { ext: ["wav", "mp3", "webm", "ogg"], prefix: "audio" },
  shared: { ext: ["mp4"], prefix: "shared" },
  output: { ext: ["mp4", "srt", "vtt", "ass", "json", "wav", "mp3"], prefix: "outputs" },
};

export function objectKey(kind, ext, id = randomUUID()) {
  const spec = KINDS[kind];
  const clean = String(ext || "").toLowerCase().replace(/^\./, "");
  if (!spec || !spec.ext.includes(clean)) throw new Error("unsupported file type");
  return `${spec.prefix}/${id}.${clean}`;
}

export function signedUrl(cfg, method, key, expires = 3600, headers = {}) {
  const url = new URL(cfg.endpoint);
  return presign({
    method,
    protocol: url.protocol,
    host: url.host,
    path: `/${cfg.bucket}/${key}`,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    expires,
    headers,
  });
}

export function bucketUrl(cfg, method, { query = {}, headers = {}, expires = 300 } = {}) {
  const url = new URL(cfg.endpoint);
  return presign({
    method,
    protocol: url.protocol,
    host: url.host,
    path: `/${cfg.bucket}`,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    expires,
    headers,
    query,
  });
}
