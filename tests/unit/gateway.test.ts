import { afterEach, describe, expect, it, vi } from "vitest";
import { fitTurns, GatewayProvider, summaryJsonSchema } from "@/lib/ai/gateway";
import { getChatProvider } from "@/lib/ai";
import { AiError, type ChatTurn } from "@/lib/ai/provider";
import { aiConfig } from "@/lib/env";

const URL_ = "https://gateway.example.dev";

function sse(parts: string[], init: ResponseInit = { status: 200 }): Response {
  const stream = new ReadableStream({
    start(c) {
      for (const part of parts) c.enqueue(new TextEncoder().encode(part));
      c.close();
    },
  });
  return new Response(stream, init);
}

const delta = (content: unknown) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const provider = () => new GatewayProvider(`${URL_}/`, "app-key", "user-1");
const params = (onText: (d: string) => void, signal = new AbortController().signal) => ({
  system: "sys",
  messages: [{ role: "user", content: "salut" }] as ChatTurn[],
  signal,
  onText,
});

function reject(status: number, code: string): Response {
  return Response.json({ error: { code } }, { status });
}

async function errorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (err) {
    return err instanceof AiError ? err.code : "other";
  }
  return "none";
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("gateway configuration", () => {
  it("is selected explicitly and wins over an Anthropic key", () => {
    vi.stubEnv("WIZE_AI_PROVIDER", "gateway");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    vi.stubEnv("GATEWAY_URL", URL_);
    vi.stubEnv("GATEWAY_APP_KEY", "app-key");
    expect(aiConfig()).toEqual({ kind: "gateway", url: URL_, appKey: "app-key" });
  });

  it("never falls back to the paid provider when incomplete", () => {
    vi.stubEnv("WIZE_AI_PROVIDER", "gateway");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    vi.stubEnv("GATEWAY_URL", URL_);
    vi.stubEnv("GATEWAY_APP_KEY", "");
    expect(aiConfig()).toEqual({ kind: "unconfigured" });
  });

  it("refuses a plain http gateway outside localhost", () => {
    vi.stubEnv("WIZE_AI_PROVIDER", "gateway");
    vi.stubEnv("GATEWAY_URL", "http://gateway.example.dev");
    vi.stubEnv("GATEWAY_APP_KEY", "app-key");
    expect(aiConfig()).toEqual({ kind: "unconfigured" });
    vi.stubEnv("GATEWAY_URL", "http://127.0.0.1:8787");
    expect(aiConfig().kind).toBe("gateway");
  });

  it("builds a provider for the viewer", () => {
    vi.stubEnv("WIZE_AI_PROVIDER", "gateway");
    vi.stubEnv("GATEWAY_URL", URL_);
    vi.stubEnv("GATEWAY_APP_KEY", "app-key");
    expect(getChatProvider({ mode: "mentor", subject: "x" }, "user-1").kind).toBe("gateway");
  });
});

describe("streaming", () => {
  it("sends a task and never a model, and keeps numeric fragments", async () => {
    const fetchMock = vi.fn(async () => sse([delta("Salle "), delta(1), delta(0), delta(5), "data: [DONE]\n\n"]));
    vi.stubGlobal("fetch", fetchMock);
    const out: string[] = [];
    const result = await provider().streamReply(params((d) => out.push(d)));
    expect(out.join("")).toBe("Salle 105");
    expect(result.stopReason).toBe("end_turn");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${URL_}/v1/chat/completions`);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer app-key");
    const sent = JSON.parse(init.body as string);
    expect(sent).toMatchObject({ task: "chat", user: "user-1", data_class: "personal", stream: true });
    expect(sent).not.toHaveProperty("model");
    expect(sent.messages[0]).toEqual({ role: "system", content: "sys" });
  });

  it("reassembles events split across network chunks", async () => {
    const event = delta("Bonjour");
    vi.stubGlobal("fetch", vi.fn(async () => sse([event.slice(0, 20), event.slice(20), "data: [DO", "NE]\n\n"])));
    const out: string[] = [];
    await provider().streamReply(params((d) => out.push(d)));
    expect(out.join("")).toBe("Bonjour");
  });

  it("keeps text already received when the gateway reports an interruption", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([delta("Début"), `data: ${JSON.stringify({ error: { code: "interrupted" } })}\n\n`])));
    const out: string[] = [];
    expect(await errorCode(() => provider().streamReply(params((d) => out.push(d))))).toBe("provider");
    expect(out).toEqual(["Début"]);
  });

  it("treats a stream cut without an end marker as an interruption", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([delta("Début")])));
    expect(await errorCode(() => provider().streamReply(params(() => undefined)))).toBe("provider");
  });

  it("does not retry on its own", async () => {
    const fetchMock = vi.fn(async () => reject(503, "unavailable"));
    vi.stubGlobal("fetch", fetchMock);
    await errorCode(() => provider().streamReply(params(() => undefined)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a stopped generation as aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("stop", "AbortError"); }));
    expect(await errorCode(() => provider().streamReply(params(() => undefined, controller.signal)))).toBe("aborted");
  });
});

describe("end of the stream", () => {
  it("accepts a [DONE] line without its line break", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([delta("Fin"), "data: [DONE]"])));
    let text = "";
    await provider().streamReply(params((d) => (text += d)));
    expect(text).toBe("Fin");
  });
});

describe("gateway errors", () => {
  it.each([
    [429, "quota_user", "quota"],
    [429, "quota_app", "quota"],
    [429, "quota_global", "quota"],
    [429, "rate_limited", "rate_limited"],
    [503, "disabled", "overloaded"],
    [503, "unavailable", "overloaded"],
    [401, "unauthorized", "config"],
    [403, "browser_not_allowed", "config"],
    [413, "input_too_long", "provider"],
  ])("maps %i %s to %s", async (status, code, expected) => {
    vi.stubGlobal("fetch", vi.fn(async () => reject(status, code)));
    expect(await errorCode(() => provider().streamReply(params(() => undefined)))).toBe(expected);
  });

  it("does not expose the app key in user messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reject(401, "unauthorized")));
    await provider().streamReply(params(() => undefined)).catch((err: AiError) => {
      expect(err.message).not.toContain("app-key");
    });
  });
});

describe("input limits", () => {
  it("keeps the latest turns, starts on a user turn and stays under the limits", () => {
    const turns: ChatTurn[] = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: `tour ${i} ${"x".repeat(900)}` }));
    const kept = fitTurns("s".repeat(3_500), turns);
    expect(kept.at(-1)).toEqual(turns.at(-1));
    expect(kept[0]?.role).toBe("user");
    expect(kept.reduce((sum, t) => sum + t.content.length, 3_500)).toBeLessThanOrEqual(15_000);
  });

  it("never sends more than 38 turns", () => {
    const turns: ChatTurn[] = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: "ok" }));
    expect(fitTurns("s", turns).length).toBeLessThanOrEqual(38);
  });

  it("shortens an oversized latest message instead of sending nothing", () => {
    const kept = fitTurns("s", [{ role: "user", content: `${"a".repeat(20_000)}FIN` }]);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.content.endsWith("FIN")).toBe(true);
    expect(kept[0]?.content.length).toBeLessThanOrEqual(15_000);
  });
});

describe("summary", () => {
  it("asks for the summary task with a schema the gateway accepts", async () => {
    const fetchMock = vi.fn(async () => Response.json({ choices: [{ message: { content: '{"title":"Bon"}' } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await provider().generateSummary({ system: "sys", transcript: `${"a".repeat(20_000)}FIN` });
    expect(result).toEqual({ title: "Bon" });
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent.task).toBe("summary");
    expect(sent).not.toHaveProperty("stream");
    expect(sent.messages[1].content.length).toBeLessThan(12_100);
    expect(sent.messages[1].content).toContain("FIN");
    expect(JSON.stringify(sent.response_schema).length).toBeLessThan(8_000);
    expect(sent.response_schema).not.toHaveProperty("$schema");
    expect(sent.response_schema.required).toContain("exercise");
    expect(sent.response_schema.additionalProperties).toBe(false);
  });

  it("describes every summary field", () => {
    expect(Object.keys(summaryJsonSchema().properties as object)).toHaveLength(12);
  });

  it("maps a malformed reply to a provider error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ choices: [{ message: { content: "pas du json" } }] })));
    expect(await errorCode(() => provider().generateSummary({ system: "s", transcript: "t" }))).toBe("provider");
  });
});
