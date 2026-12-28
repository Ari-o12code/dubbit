// Tells an open tab when a newer Dubbit is live. Never reloads by itself.
export function createUpdateCheck({ fetchVersion, busy, onChange }) {
  let mine = null;
  let newer = false;
  let shown = false;
  const refresh = () => {
    const show = newer && !busy();
    if (show !== shown) onChange((shown = show));
  };
  async function check() {
    let v;
    try {
      v = await fetchVersion();
    } catch {
      return;
    }
    if (typeof v !== "string" || !v) return;
    if (mine === null) mine = v;
    else if (v !== mine) newer = true;
    refresh();
  }
  return { check, refresh, get shown() { return shown; } };
}

const KEEP = "dubbit:choices";
const KEEP_FOR = 10 * 60_000;

// Choices survive one Refresh, for ten minutes.
export function saveChoices(store, choices, now = Date.now()) {
  try { store.setItem(KEEP, JSON.stringify({ at: now, choices })); } catch {}
}

export function takeChoices(store, now = Date.now()) {
  try {
    const raw = store.getItem(KEEP);
    store.removeItem(KEEP);
    const saved = raw && JSON.parse(raw);
    return saved && now - saved.at <= KEEP_FOR ? saved.choices : null;
  } catch {
    return null;
  }
}
