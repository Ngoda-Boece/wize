import "server-only";
import { aiConfig } from "@/lib/env";
import type { Mode } from "@/lib/types";
import { AnthropicProvider } from "./anthropic";
import { MockProvider } from "./mock";
import { OllamaProvider } from "./ollama";
import { aiError, type ChatProvider } from "./provider";

/** Returns the configured provider, or throws an AiError("config") when none is available. */
export function getChatProvider(session: { mode: Mode; subject: string }): ChatProvider {
  const config = aiConfig();
  if (config.kind === "anthropic") {
    return new AnthropicProvider(config.apiKey, config.model, config.effort, config.refusalFallback);
  }
  if (config.kind === "ollama") return new OllamaProvider(config.baseUrl, config.model);
  if (config.kind === "mock") return new MockProvider(session.mode, session.subject);
  throw aiError("config");
}

export function aiStatus(): "anthropic" | "ollama" | "mock" | "unconfigured" {
  return aiConfig().kind;
}

/** Name of the local model, for display ("qwen3.5-pi"), or null when not using Ollama. */
export function localModelName(): string | null {
  const config = aiConfig();
  return config.kind === "ollama" ? config.model : null;
}
