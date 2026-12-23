import "server-only";
import { z } from "zod";
import { summaryOutputSchema } from "./anthropic";
import { aiError, AiError, type ChatProvider, type StreamParams } from "./provider";

// Local model served by Ollama (http://localhost:11434), e.g. Qwen.
// Uses Ollama's native /api/chat API rather than its Anthropic-compatible
// endpoint because the native API supports `think: false` (Qwen otherwise
// "reasons" for minutes on a CPU) and enforces a JSON schema for summaries.

// A local model has a much smaller context window than Claude (32k tokens for
// qwen3.5-pi): keep only the end of long transcripts.
const LOCAL_TRANSCRIPT_MAX_CHARS = 40_000;
// CPU inference is slow; allow long generations but never hang forever.
const REQUEST_TIMEOUT_MS = 10 * 60_000;

type OllamaChunk = { message?: { content?: string }; done?: boolean; done_reason?: string; error?: string };

function mapError(err: unknown, signal?: AbortSignal): AiError {
  if (err instanceof AiError) return err;
  if (signal?.aborted) return aiError("aborted");
  if (err instanceof Error && err.name === "TimeoutError") return aiError("timeout");
  return aiError("provider");
}

export class OllamaProvider implements ChatProvider {
  readonly kind = "ollama" as const;

  constructor(
    private baseUrl: string,
    private model: string,
  ) {}

  private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: this.model, think: false, keep_alive: "30m", ...body }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (res.status === 404) throw aiError("config"); // model not pulled
    if (!res.ok || !res.body) throw aiError(res.status === 503 ? "overloaded" : "provider");
    return res;
  }

  async streamReply({ system, messages, signal, onText }: StreamParams) {
    try {
      const res = await this.post(
        { stream: true, messages: [{ role: "system", content: system }, ...messages], options: { num_predict: 2048 } },
        signal,
      );
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let stopReason: string | null = null;
      for (;;) {
        const { value, done } = await reader.read();
        buffer += done ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const chunk = JSON.parse(line) as OllamaChunk;
          if (chunk.error) throw aiError("provider");
          if (chunk.message?.content) onText(chunk.message.content);
          if (chunk.done) stopReason = chunk.done_reason === "length" ? "max_tokens" : "end_turn";
        }
        if (done) break;
      }
      // Without the final event the reply was cut: it must not be stored as complete.
      if (!stopReason) throw aiError("provider");
      return { stopReason };
    } catch (err) {
      throw mapError(err, signal);
    }
  }

  async generateSummary({ system, transcript, signal }: { system: string; transcript: string; signal?: AbortSignal }) {
    const trimmed = transcript.length > LOCAL_TRANSCRIPT_MAX_CHARS ? transcript.slice(-LOCAL_TRANSCRIPT_MAX_CHARS) : transcript;
    try {
      const res = await this.post(
        {
          stream: false,
          format: z.toJSONSchema(summaryOutputSchema),
          options: { temperature: 0.2, num_predict: 4096 },
          messages: [
            { role: "system", content: system },
            { role: "user", content: `<transcript>\n${trimmed}\n</transcript>` },
          ],
        },
        signal,
      );
      const data = (await res.json()) as OllamaChunk;
      const text = (data.message?.content ?? "").replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "");
      return JSON.parse(text) as unknown;
    } catch (err) {
      throw mapError(err, signal);
    }
  }
}
