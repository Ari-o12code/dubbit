import { createHash, createHmac } from "node:crypto";

const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

export function encodeRfc3986(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodePath(path) {
  return path.split("/").map(encodeRfc3986).join("/");
}

export function amzDate(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export function presign({ method, protocol = "https:", host, path, region, accessKeyId, secretAccessKey, expires = 3600, date = new Date(), service = "s3", headers = {}, query: extra = {} }) {
  if (!accessKeyId || !secretAccessKey) throw new Error("missing storage credentials");
  if (!Number.isInteger(expires) || expires < 1 || expires > 604800) throw new Error("expires must be 1 to 604800 seconds");
  const stamp = amzDate(date);
  const day = stamp.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const signed = { host, ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])) };
  const signedNames = Object.keys(signed).sort();
  const query = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": signedNames.join(";"),
    ...extra,
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(query[k])}`)
    .join("&");
  const canonical = [
    method,
    encodePath(path),
    canonicalQuery,
    signedNames.map((k) => `${k}:${signed[k]}\n`).join(""),
    signedNames.join(";"),
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n");
  let key = hmac(`AWS4${secretAccessKey}`, day);
  for (const part of [region, service, "aws4_request"]) key = hmac(key, part);
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return `${protocol}//${host}${encodePath(path)}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
