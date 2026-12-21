// Runs on deploy: prepares the Hippius bucket when its settings exist. Never fails the build.
import { readFileSync } from "node:fs";
import { storageConfig, isStorageConfigured } from "../lib/storage.js";
import { setupBucket } from "../lib/bucket.js";

const env = process.env;
const cfg = storageConfig(env);
if (env.HIPPIUS_SETUP_ACCESS_KEY_ID && env.HIPPIUS_SETUP_SECRET_ACCESS_KEY) {
  cfg.accessKeyId = env.HIPPIUS_SETUP_ACCESS_KEY_ID;
  cfg.secretAccessKey = env.HIPPIUS_SETUP_SECRET_ACCESS_KEY;
}

if (!isStorageConfigured(cfg)) {
  console.log("Hippius: not configured, skipping bucket setup");
} else {
  const rules = JSON.parse(readFileSync(new URL("./cors.json", import.meta.url), "utf8")).CORSRules;
  const site = env.VERCEL_PROJECT_PRODUCTION_URL;
  if (site && !rules[0].AllowedOrigins.includes(`https://${site}`)) rules[0].AllowedOrigins.push(`https://${site}`);
  const result = await setupBucket(cfg, rules);
  const steps = result.done.join(", ");
  if (result.ok) console.log(`Hippius: ${steps}`);
  else console.log(`Hippius setup skipped: ${result.reason}${steps ? ` (done: ${steps})` : ""}`);
}
