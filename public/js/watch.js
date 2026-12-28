// Finds the video a watch link names. Null when the address isn't a watch link.
export function parseLink(hash) {
  const m = /^#([0-9a-f-]{36})\.(\d+\.[\w-]+)$/.exec(hash);
  return m ? `v=${m[1]}&t=${encodeURIComponent(m[2])}` : null;
}

// Plays the video straight from Hippius, or through Dubbit if that fails.
export async function watch({ hash, player, note, fetchImpl = fetch }) {
  const query = parseLink(hash);
  const stop = (text) => {
    player.hidden = true;
    note.textContent = text;
  };
  if (!query) return stop("This link isn't complete. Ask for it again.");
  const res = await fetchImpl(`/api/watch?${query}`).catch(() => null);
  if (!res) return stop("The video couldn't load. Check your connection and refresh.");
  const info = await res.json().catch(() => ({}));
  if (!res.ok) return stop(res.status < 500 && info.error ? info.error : "The video isn't available right now. Try again later.");
  const sources = [info.direct, `/api/watch?${query}&part=1`];
  player.addEventListener("loadedmetadata", () => {
    player.hidden = false;
    note.textContent = `This link works until ${new Date(info.ends).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.`;
  });
  const next = () => {
    const src = sources.shift();
    if (src) player.src = src;
    else stop("The video couldn't be played. Refresh to try again.");
  };
  player.addEventListener("error", next);
  next();
}

if (typeof document !== "undefined") {
  const start = () => watch({ hash: location.hash, player: document.getElementById("player"), note: document.getElementById("note") });
  addEventListener("hashchange", () => location.reload());
  start();
}
