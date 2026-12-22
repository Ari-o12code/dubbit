import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceChoice } from "../public/js/voices.js";

test("only the voices a language has are offered", () => {
  assert.deepEqual(voiceChoice("fr", "male"), { options: ["female"], value: "female" });
  assert.deepEqual(voiceChoice("es", "male"), { options: ["female", "male"], value: "male" });
  assert.deepEqual(voiceChoice("en", "female"), { options: ["female", "male"], value: "female" });
  assert.deepEqual(voiceChoice("de", "male"), { options: [], value: null });
});
