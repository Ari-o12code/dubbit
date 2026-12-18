import { handler } from "../lib/server.js";
import { storageConfig, isStorageConfigured } from "../lib/storage.js";
import { kitaniConfig } from "../lib/translate.js";
import { sorenConfig } from "../lib/tts.js";
import { vidaioConfig } from "../lib/vidaio.js";
import { LANGUAGES } from "../lib/validate.js";

export function serviceStatus(env = process.env) {
  const k = kitaniConfig(env);
  const s = sorenConfig(env);
  return {
    storage: isStorageConfigured(storageConfig(env)),
    translate: Boolean(k.apiKey && k.model),
    speech: Boolean(s.baseUrl && s.apiKey),
    compress: Boolean(vidaioConfig(env).apiKey) && isStorageConfigured(storageConfig(env)),
    languages: LANGUAGES,
  };
}

export default handler({
  methods: ["GET"],
  limit: 60,
  run: async function status() {
    return serviceStatus();
  },
});
