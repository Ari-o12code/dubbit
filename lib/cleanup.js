import { bucketUrl, signedUrl } from "./storage.js";

export const MAX_AGE_MS = 2 * 60 * 60 * 1000;
export const SHARE_AGE_MS = 24 * 60 * 60 * 1000;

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

// Deletes uploads older than maxAge and shared videos older than shareAge. Returns counts only.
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
