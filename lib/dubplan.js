const MAX_RATE = 1.35;
const GAP = 0.05;

export function planDub(cues, clipDurations, duration = Infinity) {
  if (cues.length !== clipDurations.length) throw new Error("each cue needs one clip");
  return cues.map((c, i) => {
    const nextStart = i + 1 < cues.length ? cues[i + 1].start : duration;
    const room = Math.max(0.1, Math.min(nextStart, duration) - c.start - GAP);
    const clip = clipDurations[i];
    const rate = clip <= room ? 1 : Math.min(MAX_RATE, clip / room);
    const playLength = clip / rate;
    return {
      start: c.start,
      rate: Math.round(rate * 1000) / 1000,
      end: Math.round((c.start + playLength) * 1000) / 1000,
      overflow: playLength > room + 1e-6,
    };
  });
}
