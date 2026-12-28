export const GENERIC = "Something went wrong. Please try again.";

// An error whose message was written for the visitor.
export class PlainError extends Error {
  constructor(message, { retry = false } = {}) {
    super(message);
    this.retry = retry;
  }
}

// Only messages written for visitors are shown. Anything else goes to the console.
export function plainMessage(err, fallback = GENERIC) {
  if (err instanceof PlainError && err.message) return err.message;
  console.error(err);
  return fallback;
}

// Runs an optional step. A failure marks it skipped with a plain reason instead of ending the run.
export async function optional(s, work) {
  try {
    return { ok: true, value: await work() };
  } catch (err) {
    s.skip(plainMessage(err, "This step isn't available right now."));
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

// Runs work up to `tries` times with a pause between, and throws the last error if every try fails.
// when(err) says whether an error is worth another try.
export async function retry(work, { tries = 3, wait = 1500, when = () => true, onRetry = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      return await work(i);
    } catch (err) {
      last = err;
      if (!when(err)) break;
      if (i < tries) {
        onRetry(i + 1, tries, err);
        await sleep(wait);
      }
    }
  }
  throw last;
}
