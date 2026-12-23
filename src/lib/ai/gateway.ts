import "server-only";
import { z } from "zod";
import { summaryOutputSchema } from "./anthropic";
import { aiError, AiError, type ChatProvider, type ChatTurn, type StreamParams } from "./provider";

// AI Gateway: a separate Cloudflare Worker holds the provider keys, the quotas
// and the routing. Wize only knows its own app key, on the server side, and
// sends a task name instead of a model. Retries and fallbacks live in the
// gateway, so nothing here retries.

// The gateway refuses more than 40 messages and about 6,000 estimated input
// tokens (3 characters per token). These limits stay below that.
const MAX_MESSAGES = 38;
const MAX_INPUT_CHARS = 15_000;
const SUMMARY_TRANSCRIPT_MAX_CHARS = 12_000;
const REQUEST_TIMEOUT_MS = 60_000;

/** Keeps the end of the conversation within the gateway's input limits. */
export function fitTurns(system: string, turns: ChatTurn[]): ChatTurn[] {
  let budget = MAX_INPUT_CHARS - system.length;
  const kept: ChatTurn[] = [];
  for (let i = turns.length - 1; i >= 0 && kept.length < MAX_MESSAGES; i -= 1) {
    const turn = turns[i]!;
    if (turn.content.length > budget) {
      // The latest user message always goes through, shortened if necessary.
      if (kept.length === 0 && budget > 0) kept.unshift({ ...turn, content: turn.content.slice(-budget) });
      break;
    }
    budget -= turn.content.length;
    kept.unshift(turn);
  }
  while (kept[0]?.role === "assistant") kept.shift();
  return kept;
}

function errorFor(status: number, code: unknown): AiError {
  if (code === "quota_user" || code === "quota_app" || code === "quota_global") return aiError("quota");
  if (status === 429) return aiError("rate_limited");
  if (status === 503) return aiError("overloaded");
  if (status === 401 || status === 403) return aiError("config");
  return aiError("provider");
}

function mapError(err: unknown, signal?: AbortSignal): AiError {
  if (err instanceof AiError) return err;
  if (signal?.aborted) return aiError("aborted");
  if (err instanceof Error && err.name === "TimeoutError") return aiError("timeout");
  return aiError("provider");
}

export class GatewayProvider implements ChatProvider {
  readonly kind = "gateway" as const;

  constructor(
    private url: string,
    private appKey: string,
    private userId: string,
  ) {}

  private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const res = await fetch(`${this.url.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.appKey}` },
      body: JSON.stringify({ user: this.userId, data_class: "personal", ...body }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
      throw errorFor(res.status, data?.error?.code);
    }
    return res;
  }

  async streamReply({ system, messages, signal, onText }: StreamParams) {
    try {
      const res = await this.post(
        { task: "chat", stream: true, messages: [{ role: "system", content: system }, ...fitTurns(system, messages)] },
        signal,
      );
      if (!res.body) throw aiError("provider");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        // At the end, the last line may come without its line break.
        buffer += done ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const data = line.slice(6).trim();
          if (data === "[DONE]") {
            finished = true;
            continue;
          }
          const chunk = JSON.parse(data) as { error?: unknown; choices?: { delta?: { content?: unknown } }[] };
          if (chunk.error) throw aiError("provider");
          const content = chunk.choices?.[0]?.delta?.content;
          if (content !== undefined && content !== null && content !== "") onText(String(content));
        }
        if (done) break;
      }
      if (!finished) throw aiError("provider");
      return { stopReason: "end_turn" };
    } catch (err) {
      throw mapError(err, signal);
    }
  }

  async generateSummary({ system, transcript, signal }: { system: string; transcript: string; signal?: AbortSignal }) {
    const trimmed = transcript.length > SUMMARY_TRANSCRIPT_MAX_CHARS ? transcript.slice(-SUMMARY_TRANSCRIPT_MAX_CHARS) : transcript;
    try {
      const res = await this.post(
        {
          task: "summary",
          response_schema: summaryJsonSchema(),
          messages: [
            { role: "system", content: system },
            { role: "user", content: `<transcript>\n${trimmed}\n</transcript>` },
          ],
        },
        signal,
      );
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return JSON.parse(data.choices?.[0]?.message?.content ?? "") as unknown;
    } catch (err) {
      throw mapError(err, signal);
    }
  }
}

export function summaryJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(summaryOutputSchema) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}
