import { PlainError } from "./flow.js";

// Loads the finished example that ships with the page. No service is called.
export async function loadSample(fetchImpl = fetch) {
  const get = async (name) => {
    const res = await fetchImpl(`/sample/${name}`).catch(() => null);
    if (!res?.ok) throw new PlainError("The finished example couldn't be loaded. Try again.");
    return res;
  };
  const [info, video, dub] = await Promise.all([get("sample.json"), get("sample.mp4"), get("dub.wav")]);
  const { cues, from, to, size, made } = await info.json();
  return {
    file: new File([await video.arrayBuffer()], "dubbit-example.mp4", { type: "video/mp4" }),
    dubWav: await dub.arrayBuffer(),
    cues, from, to, size, made,
  };
}
