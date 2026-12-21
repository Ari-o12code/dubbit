import { handler } from "../lib/server.js";
import { storageConfig, isStorageConfigured } from "../lib/storage.js";
import { sweep } from "../lib/cleanup.js";

export async function runCleanup(env = process.env, deps = {}) {
  const cfg = storageConfig(env);
  if (!isStorageConfigured(cfg)) return { listed: 0, deleted: 0 };
  return sweep(cfg, deps);
}

// Safe to call by anyone: it only removes uploads past their lifetime.
export default handler({
  methods: ["GET"],
  limit: 6,
  run: async function cleanup() {
    return runCleanup();
  },
});
