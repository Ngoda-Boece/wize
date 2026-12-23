// Central place to read configuration. Nothing here throws at import time so a
// missing secret never takes down the marketing pages.

export function supabaseConfig(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? { url, key } : null;
}

/**
 * Demo mode = Supabase is not configured. The app then runs with a single
 * in-memory demo account so the interface can be explored without any paid
 * service. Demo data lives in server memory and is lost on restart.
 */
export function isDemoMode(): boolean {
  return supabaseConfig() === null;
}

export function supabaseSecretKey(): string | null {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || null;
}

export const DEFAULT_MODEL = "claude-opus-5-5";

export type AiConfig =
  | { kind: "anthropic"; apiKey: string; model: string; effort: "low" | "medium" | "high"; refusalFallback: boolean }
  | { kind: "ollama"; baseUrl: string; model: string }
  | { kind: "gateway"; url: string; appKey: string }
  | { kind: "mock" }
  | { kind: "unconfigured" };

export const DEFAULT_OLLAMA_MODEL = "qwen3.5-pi";

/** Local browser tests only: a Vercel deployment can never satisfy this. */
function allowLocalGatewayDemo(): boolean {
  return process.env.WIZE_LOCAL_GATEWAY_DEMO === "1" && !process.env.VERCEL;
}

/** The app key travels in a header, so anything but a local address must use https. */
function isSafeGatewayUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" || (protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}

/**
 * Resolves which AI backend serves chat requests.
 *
 * Simulated replies are only ever used in demo mode or when explicitly
 * requested in development. A production deployment without an API key gets
 * "unconfigured" (a clear error), never silent fake answers.
 */
export function aiConfig(): AiConfig {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const forceMock = process.env.WIZE_MOCK_AI === "1" && process.env.NODE_ENV !== "production";
  // Local AI (Ollama) when explicitly selected: nothing leaves the machine.
  if (process.env.WIZE_AI_PROVIDER === "ollama" && !forceMock) {
    return {
      kind: "ollama",
      baseUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
      model: process.env.OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL,
    };
  }
  // Shared AI gateway when explicitly selected. An incomplete setup is reported
  // as unconfigured: it must never fall through to the paid provider below.
  if (process.env.WIZE_AI_PROVIDER === "gateway" && !forceMock) {
    const url = process.env.GATEWAY_URL ?? "";
    const appKey = process.env.GATEWAY_APP_KEY;
    // Demo mode has no accounts: online, it would give anyone free access to the AI quotas.
    if (isDemoMode() && process.env.NODE_ENV === "production" && !allowLocalGatewayDemo()) return { kind: "unconfigured" };
    return appKey && isSafeGatewayUrl(url) ? { kind: "gateway", url, appKey } : { kind: "unconfigured" };
  }
  // A typo in the provider name must not silently select the paid provider.
  const provider = process.env.WIZE_AI_PROVIDER;
  if (provider && provider !== "anthropic" && !forceMock) return { kind: "unconfigured" };
  if (apiKey && !forceMock) {
    const effort = process.env.ANTHROPIC_EFFORT;
    return {
      kind: "anthropic",
      apiKey,
      model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
      effort: effort === "low" || effort === "high" ? effort : "medium",
      refusalFallback: process.env.ANTHROPIC_REFUSAL_FALLBACK !== "off",
    };
  }
  if (forceMock || isDemoMode()) return { kind: "mock" };
  return { kind: "unconfigured" };
}

export function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}
