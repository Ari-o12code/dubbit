// Plays either the original sound or the dub, never both. The video's own
// volume and mute controls act on whichever sound is chosen.
export function createSound(video, dub) {
  let mode = "dub";
  let gain = null;
  let context = null;

  const dubOn = () => mode === "dub" && Boolean(dub.getAttribute("src"));

  // Sends the video's sound through a gain node so it can be silenced without touching its mute control.
  function attach(ctx) {
    if (gain || !ctx || ctx.state !== "running") return;
    try {
      const src = ctx.createMediaElementSource(video);
      gain = ctx.createGain();
      src.connect(gain).connect(ctx.destination);
      context = ctx;
      video.muted = false;
    } catch {
      gain = null;
    }
  }

  function align() {
    if (dubOn() && Math.abs(dub.currentTime - video.currentTime) > 0.15) dub.currentTime = video.currentTime;
  }

  function apply() {
    dub.volume = video.volume;
    if (gain) {
      gain.gain.value = dubOn() ? 0 : 1;
      dub.muted = video.muted;
    } else {
      dub.muted = false;
      const want = dubOn();
      if (video.muted !== want) video.muted = want;
    }
  }

  function follow() {
    if (context && context.state !== "running") context.resume?.().catch?.(() => {});
    apply();
    if (dubOn() && !video.paused) {
      align();
      dub.play()?.catch?.(() => {});
    } else {
      dub.pause();
    }
  }

  video.onplay = follow;
  video.onpause = () => dub.pause();
  video.onseeked = align;
  video.ontimeupdate = align;
  video.onratechange = () => { dub.playbackRate = video.playbackRate; };
  video.onvolumechange = apply;

  return {
    attach,
    get routed() { return Boolean(gain); },
    setMode(next) {
      mode = next === "original" ? "original" : "dub";
      follow();
    },
  };
}
