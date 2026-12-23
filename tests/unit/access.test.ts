import { afterEach, describe, expect, it, vi } from "vitest";
import { canUseAi } from "@/lib/auth/access";
import { aiConfig } from "@/lib/env";

afterEach(() => {
  vi.unstubAllEnvs();
});

function gatewayEnv() {
  vi.stubEnv("WIZE_AI_PROVIDER", "gateway");
  vi.stubEnv("GATEWAY_URL", "https://gateway.example.dev");
  vi.stubEnv("GATEWAY_APP_KEY", "app-key");
}

describe("closed beta access", () => {
  it("refuses a real account without an invitation", () => {
    gatewayEnv();
    expect(canUseAi({ kind: "supabase", invited: false })).toBe(false);
  });

  it("accepts an invited account", () => {
    gatewayEnv();
    expect(canUseAi({ kind: "supabase", invited: true })).toBe(true);
  });

  it("does not require an invitation with the other providers", () => {
    vi.stubEnv("WIZE_AI_PROVIDER", "");
    expect(canUseAi({ kind: "supabase", invited: false })).toBe(true);
  });

  it("does not fall back to the paid provider when the provider name is misspelled", () => {
    vi.stubEnv("WIZE_AI_PROVIDER", "Gateway");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    expect(aiConfig()).toEqual({ kind: "unconfigured" });
    vi.stubEnv("WIZE_AI_PROVIDER", "anthropic");
    expect(aiConfig().kind).toBe("anthropic");
  });

  it("never exposes the gateway to a public production demo", () => {
    gatewayEnv();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect(aiConfig()).toEqual({ kind: "unconfigured" });
  });

  it("keeps the gateway active in production with Supabase", () => {
    gatewayEnv();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://projet.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    expect(aiConfig().kind).toBe("gateway");
  });
});
