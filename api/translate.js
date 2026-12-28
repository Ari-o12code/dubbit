import { handler, readJson } from "../lib/server.js";
import { translateCues } from "../lib/translate.js";
import { cues, language, spokenLanguage } from "../lib/validate.js";
import { charge } from "../lib/guard.js";

export async function runTranslate(body, deps = {}) {
  const target = language(body.target, "target language");
  const source = body.source && body.source !== "auto" ? spokenLanguage(body.source) : undefined;
  const list = cues(body.cues);
  const { before, ...rest } = deps;
  if (before) await before(Math.ceil(list.length / 40));
  return { cues: await translateCues(list, target, { source, ...rest }) };
}

export default handler({
  methods: ["POST"],
  limit: 6,
  run: async function translate(req) {
    const spend = (n) => charge("translate", req, n);
    return runTranslate(await readJson(req), { before: spend, spend });
  },
});
