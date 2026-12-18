const OUT_RATE = 24000;
const BED_LEVEL = 0.18;

export async function decodeClip(bytes) {
  const ctx = new OfflineAudioContext(1, 1, OUT_RATE);
  return ctx.decodeAudioData(bytes);
}

export async function renderDub({ duration, plan, clips, bed, bedRate }) {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * OUT_RATE), OUT_RATE);
  if (bed) {
    const buf = ctx.createBuffer(1, bed.length, bedRate);
    buf.copyToChannel(bed, 0);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = BED_LEVEL;
    src.buffer = buf;
    src.connect(gain).connect(ctx.destination);
    src.start(0);
  }
  plan.forEach((p, i) => {
    if (!clips[i]) return;
    const src = ctx.createBufferSource();
    src.buffer = clips[i];
    src.playbackRate.value = p.rate;
    src.connect(ctx.destination);
    src.start(p.start);
  });
  const out = await ctx.startRendering();
  return { samples: out.getChannelData(0), rate: OUT_RATE };
}
