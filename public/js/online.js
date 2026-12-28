import { PlainError } from "./flow.js";

const POLL = 5000;
const CHECKS = 180;

// Sends a finished MP4 to Hippius with a signed link.
export function putOnline(blob, { api, onProgress = () => {} }) {
  return api("/api/upload", { size: blob.size }).then((r) => r.json()).then((target) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", target.putUrl);
    xhr.setRequestHeader("content-type", "video/mp4");
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    const down = () => reject(new PlainError("Online storage isn't available right now."));
    xhr.onload = () => (xhr.status < 300 ? resolve(target) : down());
    xhr.onerror = down;
    xhr.send(blob);
  }));
}

// Waits for Vidaio's smaller copy. If the checks fail or take too long, asks for the video as it is.
export async function getLink({ key, ticket }, { api, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const plain = async () => (await api("/api/compress", { key, ticket, plain: true })).json();
  const first = await (await api("/api/compress", { key, ticket })).json();
  if (first.done) return first;
  let failed = 0;
  for (let i = 0; i < CHECKS && failed < 3; i++) {
    await sleep(POLL);
    try {
      const st = await (await api(`/api/compress?id=${encodeURIComponent(first.id)}&ticket=${encodeURIComponent(first.ticket)}`)).json();
      failed = 0;
      if (st.done) return st;
    } catch {
      failed++;
    }
  }
  return plain();
}
