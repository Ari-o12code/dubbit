import { createHmac } from "node:crypto";
import { request, UpstreamError } from "./http.js";
import { HttpError, clientIp } from "./server.js";

const SERVICES = { translate: "Kitani", speech: "Chutes", upload: "Hippius", compress: "Vidaio" };
const LABELS = { translate: "translations", speech: "dubbed voice lines", upload: "uploads", compress: "compressed copies" };

export function guardConfig(env = process.env) {
  return {
    url: (env.DUBBIT_LIMITS_URL || "").replace(/\/+$/, ""),
    key: env.DUBBIT_LIMITS_KEY || "",
    secret: env.DUBBIT_SECRET || "",
    off: new Set(String(env.DUBBIT_OFF || "").split(",").map((s) => s.trim()).filter(Boolean)),
    // Only for local work; ignored on Vercel.
    disabled: !env.VERCEL && env.DUBBIT_LIMITS === "off",
  };
}

export function visitorId(req, secret) {
  return createHmac("sha256", secret).update(`visitor:${clientIp(req)}`).digest("hex").slice(0, 32);
}

// True when the counter answers with the right secret. Counts nothing.
export async function limitsReady(env = process.env, fetchImpl = fetch) {
  const cfg = guardConfig(env);
  if (!cfg.url || !cfg.key || !cfg.secret) return false;
  try {
    const res = await request(
      "Limits",
      `${cfg.url}/rest/v1/rpc/dubbit_take`,
      {
        method: "POST",
        headers: { "content-type": "application/json", apikey: cfg.key, authorization: `Bearer ${cfg.key}` },
        body: JSON.stringify({ p_secret: cfg.secret, p_service: "status", p_visitor: "status", p_units: 0 }),
      },
      { timeoutMs: 5000, fetchImpl }
    );
    return (await res.json()) === "ready";
  } catch {
    return false;
  }
}

// Counts units against today's cap for one paid service. Refuses when the count can't be made.
export async function charge(service, req, units = 1, { env = process.env, fetchImpl = fetch } = {}) {
  const name = SERVICES[service];
  if (!name) throw new Error(`unknown service ${service}`);
  const cfg = guardConfig(env);
  if (cfg.off.has(service) || cfg.off.has("all")) throw new UpstreamError(name, 503, `${service} is switched off`);
  if (cfg.disabled) return;
  if (!cfg.url || !cfg.key || !cfg.secret) throw new UpstreamError(name, 503, "daily limits are not configured");
  let verdict;
  try {
    const res = await request(
      "Limits",
      `${cfg.url}/rest/v1/rpc/dubbit_take`,
      {
        method: "POST",
        headers: { "content-type": "application/json", apikey: cfg.key, authorization: `Bearer ${cfg.key}` },
        body: JSON.stringify({ p_secret: cfg.secret, p_service: service, p_visitor: visitorId(req, cfg.secret), p_units: units }),
      },
      { timeoutMs: 5000, fetchImpl }
    );
    verdict = await res.json();
  } catch (err) {
    throw new UpstreamError(name, 503, `daily limits unavailable (${err.message})`);
  }
  if (verdict === "ok") return;
  if (verdict === "visitor") throw new HttpError(429, `You've used today's ${LABELS[service]}. Please come back tomorrow.`);
  throw new UpstreamError(name, 503, `daily limit said ${String(verdict).slice(0, 20)}`);
}
