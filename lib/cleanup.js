import { bucketUrl, signedUrl } from "./storage.js";

export const MAX_AGE_MS = 2 * 60 * 60 * 1000;
export const SHARE_AGE_MS = 25 * 60 * 60 * 1000;

export function parseList(xml) {
  const items = [];
  for (const m of String(xml).matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const key = m[1].match(/<Key>([^<]+)<\/Key>/)?.[1];
    const when = Date.parse(m[1].match(/<LastModified>([^<]+)<\/LastModified>/)?.[1] || "");
    if (key) items.push({ key, modified: when });
  }
  const more = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  const next = String(xml).match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1];
  return { items, next: more ? next : undefined };
}

export async function objectExists(cfg, key, fetchImpl = fetch) {
  try {
    return (await fetchImpl(signedUrl(cfg, "HEAD", key, 300), { method: "HEAD" })).ok;
  } catch {
    return false;
  }
}

export async function removeObject(cfg, key, fetchImpl = fetch) {
  const res = await fetchImpl(signedUrl(cfg, "DELETE", key, 300), { method: "DELETE" });
  return res.ok || res.status === 404;
}

// The first bytes of an object, without reading the rest. Null when it can't be read.
export async function readStart(cfg, key, bytes = 4096, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(signedUrl(cfg, "GET", key, 300), { headers: { range: `bytes=0-${bytes - 1}` } });
    if (!res.ok) return null;
    const parts = [];
    let size = 0;
    for await (const part of res.body) {
      parts.push(Buffer.from(part));
      size += part.length;
      if (size >= bytes) break;
    }
    return Buffer.concat(parts).subarray(0, bytes);
  } catch {
    return null;
  }
}

// Deletes anything older than maxAge and shared videos older than shareAge. Returns counts only.
export async function sweep(cfg, { maxAge = MAX_AGE_MS, shareAge = SHARE_AGE_MS, now = Date.now(), fetchImpl = fetch, pages = 5 } = {}) {
  let listed = 0;
  let deleted = 0;
  let token;
  for (let page = 0; page < pages; page++) {
    const query = { "list-type": "2", "max-keys": "500", ...(token ? { "continuation-token": token } : {}) };
    const res = await fetchImpl(bucketUrl(cfg, "GET", { query }));
    if (!res.ok) throw new Error(`list returned ${res.status}`);
    const { items, next } = parseList(await res.text());
    listed += items.length;
    for (const item of items) {
      const old = !Number.isFinite(item.modified) || now - item.modified > (item.key.startsWith("shared/") ? shareAge : maxAge);
      if (old && (await removeObject(cfg, item.key, fetchImpl))) deleted++;
    }
    if (!next) break;
    token = next;
  }
  return { listed, deleted };
}
