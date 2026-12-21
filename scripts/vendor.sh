#!/bin/sh
# Builds the speech worker and copies the runtime files, ffmpeg and the subtitle font.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
npm init -y >/dev/null
npm install --ignore-scripts --loglevel=error --no-audit --no-fund @huggingface/transformers@4.3.2 esbuild@0.25 \
  @ffmpeg/core@0.12.10 @expo-google-fonts/montserrat@0.4.2 >/dev/null
NODE_PATH="$tmp/node_modules" npx esbuild "$root/src/asr-worker.js" --bundle --format=esm --platform=browser \
  --external:sharp --external:onnxruntime-node --outfile="$root/public/js/asr-worker.js" --log-level=warning
mkdir -p "$root/public/ort"
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs \
   node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm "$root/public/ort/"
mkdir -p "$root/public/ffmpeg"
cp node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm "$root/public/ffmpeg/"
cp node_modules/@expo-google-fonts/montserrat/600SemiBold/Montserrat_600SemiBold.ttf "$root/public/fonts/Montserrat-SemiBold.ttf"
