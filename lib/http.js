export class UpstreamError extends Error {
  constructor(service, status, message) {
    super(message || `${service} request failed`);
    this.service = service;
    this.status = status;
  }
}

const MESSAGES = {
  401: "rejected the API key",
  403: "refused the request",
  402: "needs a balance top-up",
  429: "is rate limiting requests",
};

export async function request(service, url, init = {}, { timeoutMs = 60000, fetchImpl = fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: ctrl.signal });
    if (!res.ok) {
      const reason = MESSAGES[res.status] || `returned ${res.status}`;
      throw new UpstreamError(service, res.status, `${service} ${reason}`);
    }
    return res;
  } catch (err) {
    if (err instanceof UpstreamError) throw err;
    if (err.name === "AbortError") throw new UpstreamError(service, 504, `${service} timed out`);
    throw new UpstreamError(service, 502, `${service} could not be reached`);
  } finally {
    clearTimeout(timer);
  }
}
