const ISO3 = {
  en: "eng", fr: "fra", es: "spa", pt: "por", de: "deu", it: "ita", ar: "ara", hi: "hin", zh: "zho",
  ja: "jpn", ko: "kor", sw: "swa", yo: "yor", ha: "hau", ig: "ibo", tr: "tur", ru: "rus",
};

// The bundled font only draws Latin and Cyrillic letters. Anything else would burn in as boxes.
const UNDRAWABLE = /[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Common}\p{Script=Inherited}]/u;

export function canBurn(cues) {
  return !cues.some((c) => UNDRAWABLE.test(c.text));
}

// ffmpeg arguments for the finished video. Soft subtitles copy the picture, so they are fast;
// burned-in subtitles re-encode it. track: false leaves the subtitles out.
export function muxPlan({ ext, lang, dub = false, burn = false, reencode = false, track = true }) {
  const webm = ext === "webm" && !burn && !reencode;
  const output = webm ? "out.webm" : "out.mp4";
  const soft = !burn && track;
  const subs = burn ? "subs.ass" : !soft ? null : webm ? "subs.vtt" : "subs.srt";
  const args = ["-i", `in.${ext}`];
  if (dub) args.push("-i", "dub.wav");
  if (soft) args.push("-i", subs);
  args.push("-map", "0:v:0", "-map", dub ? "1:a:0" : "0:a:0?");
  if (soft) args.push("-map", `${dub ? 2 : 1}:s:0`);
  if (burn) {
    args.push("-vf", `ass=${subs}:fontsdir=/fonts`);
    args.push("-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p");
  } else if (reencode) {
    args.push("-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p");
  } else {
    args.push("-c:v", "copy");
  }
  if (webm) args.push("-c:a", "libopus", "-b:a", "128k");
  else args.push("-c:a", "aac", "-b:a", "160k");
  if (soft) args.push("-c:s", webm ? "webvtt" : "mov_text");
  if (soft) args.push("-metadata:s:s:0", `language=${ISO3[lang] || "und"}`);
  if (dub) args.push("-shortest");
  if (!webm) args.push("-movflags", "+faststart");
  args.push(output);
  return { args, subs, output, type: webm ? "video/webm" : "video/mp4" };
}
