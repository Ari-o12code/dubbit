import { handler } from "../lib/server.js";
import { storageConfig, isStorageConfigured } from "../lib/storage.js";
import { kitaniConfig } from "../lib/translate.js";
import { chutesConfig } from "../lib/tts.js";
import { vidaioConfig } from "../lib/vidaio.js";
import { LANGUAGES, SPOKEN } from "../lib/validate.js";
import { limitsReady } from "../lib/guard.js";

export function serviceStatus(env = process.env) {
  const k = kitaniConfig(env);
  return {
    storage: isStorageConfigured(storageConfig(env)),
    translate: Boolean(k.apiKey && k.model),
    speech: Boolean(chutesConfig(env).apiKey),
    compress: Boolean(vidaioConfig(env).apiKey) && isStorageConfigured(storageConfig(env)),
    languages: LANGUAGES,
    spoken: SPOKEN,
  };
}

export default handler({
  methods: ["GET"],
  limit: 60,
  run: async function status() {
    return { ...serviceStatus(), limits: await limitsReady() };
  },
});
