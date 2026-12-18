import { handler, readJson } from "../lib/server.js";
import { translateCues } from "../lib/translate.js";
import { cues, language } from "../lib/validate.js";

export async function runTranslate(body, deps = {}) {
  const target = language(body.target, "target language");
  const source = body.source && body.source !== "auto" ? language(body.source, "source language") : undefined;
  return { cues: await translateCues(cues(body.cues), target, { source, ...deps }) };
}

export default handler({
  methods: ["POST"],
  limit: 6,
  run: async function translate(req) {
    return runTranslate(await readJson(req));
  },
});
