import { writeFileSync } from "node:fs";

const version = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || String(Date.now());
writeFileSync(new URL("../public/version.json", import.meta.url), JSON.stringify({ version }) + "\n");
