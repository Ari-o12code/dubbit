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
- The finished video, built in the browser with ffmpeg: subtitles as a track (fast, the picture is copied) or burned into the picture (slower), with the sound the player switch is set to
- The dubbed voice as WAV: the translated voice alone, without the original sound
- A preview player with a switch between the original sound and the dubbed voice, kept in sync with the video
- A compressed copy of the video from Vidaio

## Setup

1. Copy `.env.example` to `.env` and fill in the keys. In Vercel, set the same names under Project Settings > Environment Variables.
2. Hippius storage (optional). In the Hippius console, under Object Storage, create a master token, then a bucket, then a sub token with Object Read & Write on that bucket. In Vercel, set `HIPPIUS_BUCKET` and put the sub token in `HIPPIUS_ACCESS_KEY_ID` and `HIPPIUS_SECRET_ACCESS_KEY`. For the first deploy, also put the master token in `HIPPIUS_SETUP_ACCESS_KEY_ID` and `HIPPIUS_SETUP_SECRET_ACCESS_KEY`. Each deploy then creates the bucket if it is missing, applies `scripts/cors.json` and reads it back; the build log shows a line that starts with `Hippius:`. After a deploy that shows `CORS confirmed`, you can delete the two setup variables.

3. In Vercel, add `dubbit.pinkbunny.app` under Project Settings > Domains. The pinkbunny.app zone already uses Vercel DNS on the same account, so no DNS record is needed.

4. Run locally:

   ```
   npm run dev
   ```

## When a service is unavailable

Chutes and Hippius run on prepaid credit. Kitani and Vidaio run on the owner's API keys. Each of the four also has a daily cap, per visitor and in total. When a service is out of credit, reaches a cap or is switched off, Dubbit does this:

- **Voice (Chutes SN64):** the voice step is skipped. The visitor still gets the subtitles, the player and the video download, with no dubbed track. If any line fails, the whole voice is skipped, so a half-dubbed video is never delivered.
- **Storage (Hippius SN75):** the upload step is skipped. Compression is skipped too, because Vidaio reads the video from storage.
- **Compression (Vidaio SN85):** the compressed copy is skipped. Everything else is delivered.
- **Translation (Kitani SN132):** the run stops with a plain message, because the subtitles need the translation.

Visitors see a plain message such as "The dubbed voice isn't available right now." A visitor over their own daily cap is asked to come back tomorrow. The server log keeps only the service name and the status code.

The caps and an off switch for each service are in the `dubbit.services` table of the Supabase project in `DUBBIT_LIMITS_URL` (`db/limits.sql` creates it). Set `enabled` to false to switch a service off at once. If the counter can't be reached, paid calls are refused.

## Privacy and safety

- Speech is transcribed in the browser. Only subtitle text goes to Kitani and Chutes.
- Uploads go to a private bucket through a 15-minute signed link. The page deletes the upload when its run ends, and `/api/cleanup` (daily cron, plus a check on new uploads) removes anything older than 2 hours.
- Each upload and compression job comes with a signed ticket, so one visitor can't start, read or delete another visitor's job.
- Paid calls are counted against daily caps, keyed by an HMAC of the visitor's IP address, never the address itself.
- API calls from other sites are refused. Visitors see plain messages; the real cause is logged with the service and status code only.
- Dependencies are pinned in `package-lock.json` and installed with `npm ci`.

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
