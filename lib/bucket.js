import { createHash } from "node:crypto";
import { bucketUrl } from "./storage.js";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function corsXml(rules) {
  const tags = (name, list) => (list || []).map((v) => `<${name}>${esc(v)}</${name}>`).join("");
  const body = rules
    .map((r) => `<CORSRule>${tags("AllowedOrigin", r.AllowedOrigins)}${tags("AllowedMethod", r.AllowedMethods)}${tags("AllowedHeader", r.AllowedHeaders)}${tags("ExposeHeader", r.ExposeHeaders)}${r.MaxAgeSeconds ? `<MaxAgeSeconds>${Number(r.MaxAgeSeconds)}</MaxAgeSeconds>` : ""}</CORSRule>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${body}</CORSConfiguration>`;
}

async function code(res) {
  const text = await res.text().catch(() => "");
  return text.match(/<Code>([^<]{1,60})<\/Code>/)?.[1] || `HTTP ${res.status}`;
}

// Creates the bucket if needed and applies CORS. Never throws; returns what happened.
export async function setupBucket(cfg, rules, fetchImpl = fetch) {
  const done = [];
  try {
    const head = await fetchImpl(bucketUrl(cfg, "HEAD"), { method: "HEAD" });
    if (head.status === 404) {
      let made = await fetchImpl(bucketUrl(cfg, "PUT"), { method: "PUT" });
      if (made.status === 400) {
        const where = `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${esc(cfg.region)}</LocationConstraint></CreateBucketConfiguration>`;
        made = await fetchImpl(bucketUrl(cfg, "PUT"), { method: "PUT", body: where });
      }
      if (!made.ok) return { ok: false, done, reason: `could not create the bucket (${await code(made)}). Bucket creation needs a master token.` };
      done.push("bucket created");
    } else if (head.status === 403) {
      return { ok: false, done, reason: "these keys can't open this bucket. Check the bucket name, or that it belongs to this account." };
    } else if (!head.ok) {
      return { ok: false, done, reason: `could not check the bucket (HTTP ${head.status})` };
    } else {
      done.push("bucket found");
    }

    const xml = corsXml(rules);
    const md5 = createHash("md5").update(xml).digest("base64");
    const put = await fetchImpl(bucketUrl(cfg, "PUT", { query: { cors: "" }, headers: { "content-md5": md5 } }), {
      method: "PUT",
      headers: { "content-md5": md5, "content-type": "application/xml" },
      body: xml,
    });
    if (!put.ok) return { ok: false, done, reason: `could not set CORS (${await code(put)}). Setting CORS needs a master token.` };
    done.push("CORS set");

    const get = await fetchImpl(bucketUrl(cfg, "GET", { query: { cors: "" } }));
    const back = get.ok ? await get.text() : "";
    const origins = rules.flatMap((r) => r.AllowedOrigins || []);
    const missing = origins.filter((o) => !back.includes(o));
    if (missing.length) return { ok: false, done, reason: `CORS read back without ${missing.length} of ${origins.length} origins` };
    done.push(`CORS confirmed for ${origins.length} origins`);
    return { ok: true, done };
  } catch (err) {
    return { ok: false, done, reason: `could not reach Hippius (${err?.name || "error"})` };
  }
}
