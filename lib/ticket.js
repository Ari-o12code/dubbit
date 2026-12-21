import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Signing key derived from the storage secret, so no extra setting is needed.
export function ticketKey(env = process.env) {
  const base = env.HIPPIUS_SECRET_ACCESS_KEY || "";
  return base ? createHash("sha256").update(`dubbit-ticket:${base}`).digest() : null;
}

const mac = (key, kind, value, exp) => createHmac("sha256", key).update(`${kind}\n${value}\n${exp}`).digest("base64url");

export function sign(key, kind, value, ttlSeconds, now = Date.now()) {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  return `${exp}.${mac(key, kind, value, exp)}`;
}

export function verify(key, kind, value, ticket, now = Date.now()) {
  const [expText, sig] = String(ticket || "").split(".");
  const exp = Number(expText);
  if (!key || !sig || !Number.isInteger(exp) || exp < now / 1000) return false;
  const want = Buffer.from(mac(key, kind, value, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
