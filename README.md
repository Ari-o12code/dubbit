# Dubbit

Upload a video and get it back with subtitles and a dubbed voice in another language.

Live app: https://dubbit.pinkbunny.app

| Step | Where it runs |
|---|---|
| Transcription | In the browser (Whisper base) |
| Translation | Kitani, SN132 |
| Dubbed voice | Chutes, SN64 (Kokoro) |
| Storage | Hippius, SN75 |
| Compressed copy | Vidaio, SN85 |

## How it works

1. The browser takes the audio out of the video and transcribes it with Whisper in a Web Worker. Dubbit can detect the spoken language or use the one you choose.
2. Kitani translates the subtitle lines. Lines are matched by number, and missing lines are asked for again.
3. Chutes voices each line, and the browser places it at the time the line was spoken.
4. If storage is on, the video is uploaded to Hippius and Vidaio makes a smaller AV1 copy.

A video that is already in the target language gets subtitles only.

## What you get

- The finished video, built in the browser with ffmpeg, with subtitles as a track or, for Latin and Cyrillic scripts, burned into the picture
- A player that switches between the original sound and the dub
- Subtitles as SRT, VTT and ASS
- The dubbed voice as WAV
- A compressed copy of the video

Subtitles come in 17 languages. The dubbed voice covers English, French, Spanish, Portuguese, Italian, Hindi, Japanese and Chinese. Igbo is a target language only, because Whisper can't transcribe it.

Videos can be up to 500 MB and 15 minutes. The compressed copy takes up to 10 minutes, and the finished video is built for files up to 300 MB.

## Run it locally

You need Node 20.12 or newer and a Kitani API key.

```
npm ci
cp .env.example .env
npm run build
npm run dev
```

Put your key in `KITANI_API_KEY` and a model id in `KITANI_MODEL` in `.env`, then open http://localhost:3000. That is enough for translated subtitles. Add the Chutes key for the dubbed voice.

`npm run build` bundles the speech worker and copies the ONNX Runtime and ffmpeg files into `public/`. The Whisper model downloads on first use and the browser caches it.

## Deploy

1. Import the repo in Vercel and add the names from `.env.example` as environment variables.
2. Run `db/limits.sql` in a Supabase project and set `DUBBIT_LIMITS_URL`, `DUBBIT_LIMITS_KEY` and `DUBBIT_SECRET`. Paid calls are refused until the daily caps work.
3. For storage and compression, create a Hippius bucket and a token that can read and write it. Put your own domain in `scripts/cors.json`. Set `HIPPIUS_SETUP_ACCESS_KEY_ID` and `HIPPIUS_SETUP_SECRET_ACCESS_KEY` to a master token for one deploy, which applies the CORS rules, then remove them.

## When a service fails

- **Voice:** a failed line is tried up to 3 times. If it still fails, the video comes back with subtitles and no dub.
- **Storage or compression:** the step is skipped and everything else is delivered.
- **Translation:** the run stops with a plain message, because the subtitles need it.

## Privacy and safety

- Speech is transcribed on the visitor's device. Only subtitle text goes to Kitani and Chutes.
- An uploaded video goes to a private bucket through a 15-minute signed link. It is deleted when the run ends, and a daily cleanup removes anything left behind.
- Signed tickets stop one visitor from reading, compressing or deleting another visitor's upload.
- Every paid call counts against a daily cap, per visitor and in total. If the counter can't be reached, the call is refused.
- API keys stay on the server, and calls from other sites are refused.

## Tests

```
npm test
```

## License

[MIT](LICENSE)
