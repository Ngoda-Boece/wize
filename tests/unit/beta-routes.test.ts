import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getRepository = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/viewer", () => ({
  getViewer: async () => ({ id: "11111111-1111-4111-8111-111111111111", email: null, kind: "supabase", invited: false }),
}));
vi.mock("@/lib/data", () => ({ getRepository }));

import { POST as chat } from "@/app/api/chat/route";
import { POST as summary } from "@/app/api/conversations/[id]/summary/route";
import { chatRequest } from "./helpers";

const ID = "8f0b6a3e-2f7c-4a8e-9d55-3f1b2c4d5e6f";

describe("closed beta: an account without an invitation", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv("WIZE_AI_PROVIDER", "gateway");
    vi.stubEnv("GATEWAY_URL", "https://gateway.example.dev");
    vi.stubEnv("GATEWAY_APP_KEY", "app-key");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    ["chat", () => chat(chatRequest({ conversationId: ID, message: "Q", clientMessageId: "q" }))],
    ["summary", () => summary(chatRequest({}), { params: Promise.resolve({ id: ID }) })],
  ])("gets a 403 from %s, without any AI call or stored data", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("not_invited");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getRepository).not.toHaveBeenCalled();
  });
});
