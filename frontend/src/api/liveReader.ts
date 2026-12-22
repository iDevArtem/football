// Only the configured HTTPS host can receive authenticated scoreboard reads.
export async function fetchWithLiveReader(
  primary: string,
  reader: string,
  path: string,
  options: RequestInit,
): Promise<Response> {
  if (
    /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(reader) &&
    (options.method || "GET") === "GET" &&
    /^\/games\/[a-f0-9]{24}\/live(?:\?.*)?$/i.test(path)
  ) {
    const pending = new AbortController();
    const cancel = () => pending.abort();
    if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    options.signal?.addEventListener("abort", cancel);
    const timer = setTimeout(cancel, 750);
    try {
      const response = await fetch(reader + path, {
        ...options, signal: pending.signal, redirect: "error",
      });
      // An expired clock needs a write. A denial of access must stay a denial.
      if (response.status !== 409 && response.status < 500) return response;
    } catch (error) {
      if (options.signal?.aborted) throw error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", cancel);
    }
  }
  return fetch(primary + path, options);
}
