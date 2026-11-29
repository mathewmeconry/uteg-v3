/** On a network that drops everything the check would wait forever, and with it the reconnect. */
const TIMEOUT_MS = 5_000;

/** A failing loader would replace the page, and what was typed on it, with the error page. */
export async function isServerReachable() {
  try {
    const response = await fetch('/healthz', {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}
