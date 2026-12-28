import { inLanes, retry } from "./flow.js";

const LANES = 3;
const TRIES = 3;

// Voices every line. A line that fails is asked for again; each try is a new call,
// so the server counts it. If a line still fails, the whole voice is given up.
export async function voiceLines(cues, { speak, onLine = () => {}, tries = TRIES, sleep }) {
  let done = 0;
  return inLanes(cues, LANES, async (cue) => {
    const clip = await retry(() => speak(cue), { tries, when: (err) => Boolean(err?.retry), ...(sleep && { sleep }) });
    onLine(++done);
    return clip;
  });
}
