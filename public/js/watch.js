const WAIT = 30_000; // a player can stall without an error

// Finds the video a watch link names. Null when the address isn't a watch link.
export function parseLink(hash) {
  const m = /^#([0-9a-f-]{36})\.(\d+\.[\w-]+)$/.exec(hash);
  return m ? `v=${m[1]}&t=${encodeURIComponent(m[2])}` : null;
}

// Plays the video a watch link names, or says plainly why it can't.
export async function watch({ hash, player, note, fetchImpl = fetch, wait = WAIT }) {
  const query = parseLink(hash);
  let timer;
  const stop = (text) => {
    clearTimeout(timer);
    player.hidden = true;
    note.textContent = text;
  };
  if (!query) return stop("This link isn't complete. Ask for it again.");
  const res = await fetchImpl(`/api/watch?${query}`).catch(() => null);
  if (!res) return stop("The video couldn't load. Check your connection and refresh.");
  const info = await res.json().catch(() => ({}));
  if (!res.ok) return stop(res.status < 500 && info.error ? info.error : "The video isn't available right now. Try again later.");
  const failed = () => stop("The video couldn't be played. Refresh to try again.");
  player.addEventListener("error", failed);
  player.addEventListener("loadedmetadata", () => {
    clearTimeout(timer);
    player.hidden = false;
    note.textContent = `This link works until ${new Date(info.ends).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.`;
  });
  timer = setTimeout(failed, wait);
  player.src = info.video;
}

if (typeof document !== "undefined") {
  const start = () => watch({ hash: location.hash, player: document.getElementById("player"), note: document.getElementById("note") });
  addEventListener("hashchange", () => location.reload());
  start();
}
