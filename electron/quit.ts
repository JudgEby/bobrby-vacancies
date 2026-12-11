/**
 * Whether a crawl is in progress, asked over HTTP so the main process needs no
 * IPC channel and no preload script.
 *
 * The answer decides only one thing: whether closing the window needs a
 * confirmation. Every failure — the server already stopped, a timeout, a
 * non-200 answer — is treated as "nothing is running", because a quit dialog
 * must never trap the user behind a broken server.
 */
export async function crawlRunning(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(`${baseUrl}/api/sync/status`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return false;

    const body = (await response.json()) as { current?: unknown };
    return body.current !== null && body.current !== undefined;
  } catch {
    return false;
  }
}
