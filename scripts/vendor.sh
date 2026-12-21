#!/bin/sh
# Builds the speech worker and copies the runtime files, ffmpeg and the subtitle font from the pinned packages.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
mods="$root/node_modules"
[ -d "$mods/@huggingface/transformers" ] || { echo "run npm ci first" >&2; exit 1; }
"$mods/.bin/esbuild" "$root/src/asr-worker.js" --bundle --format=esm --platform=browser \
  --external:sharp --external:onnxruntime-node --outfile="$root/public/js/asr-worker.js" --log-level=warning
mkdir -p "$root/public/ort" "$root/public/ffmpeg" "$root/public/fonts"
ort="$mods/onnxruntime-web/dist"
[ -d "$ort" ] || ort="$mods/@huggingface/transformers/node_modules/onnxruntime-web/dist"
cp "$ort/ort-wasm-simd-threaded.asyncify.mjs" "$ort/ort-wasm-simd-threaded.asyncify.wasm" "$root/public/ort/"
cp "$mods/@ffmpeg/core/dist/esm/ffmpeg-core.js" "$mods/@ffmpeg/core/dist/esm/ffmpeg-core.wasm" "$root/public/ffmpeg/"
cp "$mods/@expo-google-fonts/montserrat/600SemiBold/Montserrat_600SemiBold.ttf" "$root/public/fonts/Montserrat-SemiBold.ttf"
