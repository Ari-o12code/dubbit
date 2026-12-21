import { UpstreamError } from "../lib/http.js";
import { handler, readJson, HttpError } from "../lib/server.js";
import { storageConfig, isStorageConfigured, objectKey, signedUrl } from "../lib/storage.js";
import { MAX_UPLOAD_BYTES } from "../lib/validate.js";

export async function createUpload(body, env = process.env) {
  const cfg = storageConfig(env);
  if (!isStorageConfigured(cfg)) throw new UpstreamError("Hippius", 503, "Hippius is not configured");
  const size = Number(body.size);
  if (!Number.isInteger(size) || size < 1 || size > MAX_UPLOAD_BYTES) throw new HttpError(413, "videos up to 500 MB are supported");
  let key;
  try {
    key = objectKey(body.kind === "output" ? "output" : "source", body.ext);
  } catch {
    throw new HttpError(400, "unsupported file type");
  }
  return {
    key,
    putUrl: signedUrl(cfg, "PUT", key, 900, { "content-length": size }),
    getUrl: signedUrl(cfg, "GET", key, 86400),
  };
}

export default handler({
  methods: ["POST"],
  limit: 10,
  run: async function upload(req) {
    return createUpload(await readJson(req));
  },
});
