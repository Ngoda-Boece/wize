const SUPABASE_TIMEOUT_MS = 10_000;

/** fetch with a deadline: a stalled Supabase must produce an error, not a page that hangs. */
export function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit, timeoutMs = SUPABASE_TIMEOUT_MS): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
}
