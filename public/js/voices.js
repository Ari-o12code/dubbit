// Kokoro voices on Chutes AudioDojo, by subtitle language.
export const VOICES = {
  en: { female: "af_heart", male: "am_michael" },
  fr: { female: "ff_siwis" },
  es: { female: "ef_dora", male: "em_alex" },
  pt: { female: "pf_dora", male: "pm_alex" },
  it: { female: "if_sara", male: "im_nicola" },
  hi: { female: "hf_alpha", male: "hm_omega" },
  ja: { female: "jf_alpha", male: "jm_kumo" },
  zh: { female: "zf_xiaobei", male: "zm_yunjian" },
};

export function voiceFor(lang, gender = "female") {
  const set = VOICES[lang];
  return set ? set[gender] || set.female : null;
}
