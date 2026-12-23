import { afterEach, describe, expect, it, vi } from "vitest";
import { aiConfig } from "@/lib/env";
import { OllamaProvider } from "@/lib/ai/ollama";

function ndjson(lines: object[]): Response {
  const body = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  // Split mid-line to exercise buffering across chunks.
  const mid = Math.floor(body.length / 2);
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(body.slice(0, mid)));
      c.enqueue(new TextEncoder().encode(body.slice(mid)));
      c.close();
    },
  });
  return new Response(stream, { status: 200 });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Ollama provider", () => {
  it("is selected by WIZE_AI_PROVIDER=ollama, even with an Anthropic key", () => {
    vi.stubEnv("WIZE_AI_PROVIDER", "ollama");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    vi.stubEnv("OLLAMA_MODEL", "qwen-test");
    expect(aiConfig()).toEqual({ kind: "ollama", baseUrl: "http://localhost:11434", model: "qwen-test" });
  });

  it("reports a reply cut before its final event instead of accepting it as complete", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ndjson([{ message: { content: "Bon" } }])));
    const run = new OllamaProvider("http://localhost:11434", "qwen-test").streamReply({
      system: "sys",
      messages: [{ role: "user", content: "salut" }],
      signal: new AbortController().signal,
      onText: () => undefined,
    });
    await expect(run).rejects.toMatchObject({ code: "provider" });
  });

  it("streams text deltas with thinking disabled", async () => {
    const fetchMock = vi.fn(async () =>
      ndjson([{ message: { content: "Bon" } }, { message: { content: "jour" } }, { done: true, done_reason: "stop" }]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OllamaProvider("http://localhost:11434", "qwen-test");
    const out: string[] = [];
    const result = await provider.streamReply({
      system: "sys",
      messages: [{ role: "user", content: "salut" }],
      signal: new AbortController().signal,
      onText: (d) => out.push(d),
    });
    expect(out.join("")).toBe("Bonjour");
    expect(result.stopReason).toBe("end_turn");
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent).toMatchObject({ model: "qwen-test", think: false, stream: true });
    expect(sent.messages[0]).toEqual({ role: "system", content: "sys" });
  });

  it("requests a JSON schema for summaries and parses the result", async () => {
    const fetchMock = vi.fn(async () => Response.json({ message: { content: '```json\n{"title":"T"}\n```' }, done: true }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OllamaProvider("http://localhost:11434", "qwen-test");
    await expect(provider.generateSummary({ system: "s", transcript: "x" })).resolves.toEqual({ title: "T" });
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent.format.type).toBe("object");
    expect(sent.format.required).toContain("takeaways");
  });

  it("maps a missing model to a config error and network failures to a safe error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("model not found", { status: 404 })));
    const provider = new OllamaProvider("http://localhost:11434", "absent");
    await expect(provider.generateSummary({ system: "s", transcript: "x" })).rejects.toMatchObject({ code: "config" });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed ECONNREFUSED 127.0.0.1"); }));
    await expect(provider.generateSummary({ system: "s", transcript: "x" })).rejects.toMatchObject({ code: "provider" });
  });
});
