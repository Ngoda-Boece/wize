/**
 * Server-side failure log. Only a code or an error class is written: raw
 * messages may quote conversation content (JSON.parse errors do), and the
 * README promises that logs never contain it.
 */
export function logFailure(scope: string, err: unknown): void {
  const code = (err as { code?: unknown } | null)?.code;
  const detail = typeof code === "string" ? code : err instanceof Error ? err.name : "unknown";
  console.error(`[wize] ${scope}: ${detail}`);
}
