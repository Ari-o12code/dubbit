import { HttpError } from "./server.js";

export const LANGUAGES = {
  en: "English", fr: "French", es: "Spanish", pt: "Portuguese", de: "German", it: "Italian",
  ar: "Arabic", hi: "Hindi", zh: "Chinese (Simplified)", ja: "Japanese", ko: "Korean",
  sw: "Swahili", yo: "Yoruba", ha: "Hausa", ig: "Igbo", tr: "Turkish", ru: "Russian",
};

// Whisper can't transcribe Igbo, so it is only offered as a target.
export const SPOKEN = Object.keys(LANGUAGES).filter((code) => code !== "ig");

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
export const MAX_CUES = 400;

export function language(code, field = "language") {
  if (!Object.hasOwn(LANGUAGES, code)) throw new HttpError(400, `unsupported ${field}`);
  return LANGUAGES[code];
}

export function spokenLanguage(code) {
  if (!SPOKEN.includes(code)) throw new HttpError(400, "unsupported source language");
  return LANGUAGES[code];
}

export function cues(list) {
  if (!Array.isArray(list) || list.length === 0) throw new HttpError(400, "no subtitles to translate");
  if (list.length > MAX_CUES) throw new HttpError(413, "too many subtitle lines");
  return list.map((c) => {
    const start = Number(c?.start);
    const end = Number(c?.end);
    const text = String(c?.text ?? "").slice(0, 300);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new HttpError(400, "bad subtitle timing");
    return { start, end, text };
  });
}
