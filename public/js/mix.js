const OUT_RATE = 24000;

export async function decodeClip(bytes) {
  const ctx = new OfflineAudioContext(1, 1, OUT_RATE);
  return ctx.decodeAudioData(bytes);
}

// Places each voiced line at its time. The original audio is left out, so the dub is the voice alone.
export async function renderDub({ duration, plan, clips, Context = globalThis.OfflineAudioContext }) {
  const ctx = new Context(1, Math.ceil(duration * OUT_RATE), OUT_RATE);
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
