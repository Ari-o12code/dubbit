// Runs an optional step. A failure marks it skipped with a plain reason instead of ending the run.
export async function optional(s, work) {
  try {
    return { ok: true, value: await work() };
  } catch (err) {
    s.skip(err?.message || "This step isn't available right now.");
    return { ok: false };
  }
}

// Runs fn over items, n at a time. The first failure stops new work and is thrown,
// so a half-finished batch is never returned.
export async function inLanes(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  let failed = null;
  const lane = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i], i);
      } catch (err) {
        failed ??= err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, lane));
  if (failed) throw failed;
  return out;
}
