import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleChatRequest } from "@/lib/chat-handler";
import type { DemoRepository } from "@/lib/data/demo-repository";
import { chatRequest, deps, FakeProvider, newUser, readEvents } from "./helpers";

async function setup() {
  const user = newUser();
  const conversation = await user.repo.createConversation({ title: "T", subject: "S", mode: "mentor", objectiveId: null });
  return { user, conversation };
}

/** Makes the first `times` writes of an assistant reply fail, before or after storing it. */
function failReplyWrites(repo: DemoRepository, times: number, stored = false) {
  const original = repo.addMessage.bind(repo);
  let left = times;
  repo.addMessage = async (input) => {
    if (input.role !== "assistant" || left === 0) return original(input);
    left -= 1;
    if (stored) await original(input);
    throw new Error("connexion perdue");
  };
}

const send = (conversationId: string) => chatRequest({ conversationId, message: "Q", clientMessageId: "q" });

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("POST /api/chat — database failures", () => {
  it("retries saving a generated reply", async () => {
    const { user, conversation } = await setup();
    failReplyWrites(user.repo, 1);
    const events = await readEvents(await handleChatRequest(send(conversation.id), deps(user, new FakeProvider())));
    expect(events.at(-1)).toMatchObject({ type: "done", message: { content: "Bonjour toi." } });
    expect(await user.repo.countMessages(conversation.id)).toBe(2);
  });

  it("does not duplicate a reply that was stored although the write reported an error", async () => {
    const { user, conversation } = await setup();
    failReplyWrites(user.repo, 1, true);
    const events = await readEvents(await handleChatRequest(send(conversation.id), deps(user, new FakeProvider())));
    expect(events.at(-1)).toMatchObject({ type: "done", message: { content: "Bonjour toi." } });
    expect(await user.repo.countMessages(conversation.id)).toBe(2);
  });

  it("says that the reply was not saved, and logs no message content", async () => {
    const { user, conversation } = await setup();
    failReplyWrites(user.repo, 99);
    const events = await readEvents(await handleChatRequest(send(conversation.id), deps(user, new FakeProvider())));
    expect(events.at(-1)).toMatchObject({ type: "error", code: "not_saved", retryable: true, partial: null });
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain("Bonjour");
  });

  it("does not report a stored message as lost when only the history date fails", async () => {
    const { user, conversation } = await setup();
    user.repo.touchConversation = async () => {
      throw new Error("délai dépassé");
    };
    const res = await handleChatRequest(send(conversation.id), deps(user, new FakeProvider()));
    expect(res.status).toBe(200);
    expect((await readEvents(res)).at(-1)).toMatchObject({ type: "done" });
  });

});
