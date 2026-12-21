# Dubbit

Upload a video. Get subtitles and a dubbed voice in another language.

Each step runs on a different Bittensor subnet:

| Step | Where it runs |
|---|---|
| Transcription | In the browser (Whisper base, word timestamps) |
| Translation | Kitani, SN132 |
| Dubbed voice | Chutes, SN64 (Kokoro on AudioDojo) |
| Storage | Hippius, SN75 |
| Compressed copy | Vidaio, SN85 |

## How it handles large videos

- The browser pulls out the audio and converts it to 16 kHz mono. Only this audio goes to transcription. A 300 MB video becomes about 2 MB of audio per minute.
- Transcription runs in a Web Worker, in windows of up to 28 seconds cut at quiet points. The page shows progress for each window.
- The upload to Hippius and the Vidaio compression run at the same time as transcription.
- Vidaio returns a compressed AV1 copy for sharing. Vidaio accepts up to 10 minutes of video, or about 6 minutes at 1080p 30 fps.

Limits: 500 MB and 15 minutes per video.

## Outputs

- The person picks what to run: translated subtitles always, plus a dubbed voice, online storage and a compressed copy when those services are set up. Each subnet's tag lights up while it works.
- Subtitles as SRT, VTT and ASS (for burn-in)
- The finished video, built in the browser with ffmpeg: subtitles as a track (fast, the picture is copied) or burned into the picture (slower), with the dub when there is one
- The dubbed voice as WAV, with the original audio kept low underneath
- A preview player that plays the dub in sync with the video
- A compressed copy of the video from Vidaio

## Setup

1. Copy `.env.example` to `.env` and fill in the keys. In Vercel, set the same names under Project Settings > Environment Variables.
2. Create a Hippius bucket. Set its CORS rules so the browser can upload. `scripts/cors.json` allows `https://dubbit.pinkbunny.app` and `http://localhost:3000`. Run:

   ```
   aws s3api put-bucket-cors --bucket YOUR-BUCKET \
     --cors-configuration file://scripts/cors.json \
     --endpoint-url https://s3.hippius.com --region decentralized
   ```

3. In Vercel, add `dubbit.pinkbunny.app` under Project Settings > Domains. The pinkbunny.app zone already uses Vercel DNS on the same account, so no DNS record is needed.

4. Run locally:

   ```
   npm run dev
   ```

## Speech model files

The browser worker `public/js/asr-worker.js` is built from `src/asr-worker.js` with Transformers.js 4.3.2, and the ONNX Runtime files it loads are copied to `public/ort/`. Vercel runs this step on each deploy through `npm run build`. Run it once before local development:

```
npm run build
```

The Whisper model downloads from Hugging Face on first use, and the browser caches it.

## Tests

```
npm test
```
