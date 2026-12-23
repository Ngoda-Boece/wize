// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/actions/app", () => ({}));

import { ChatWorkspace } from "@/components/chat/chat-workspace";
import type { ChatStreamEvent } from "@/lib/chat-protocol";
import type { Conversation, Message } from "@/lib/types";

const conversation: Conversation = {
  id: "c1", title: "Titre", subject: "Sujet", mode: "mentor", status: "active", objectiveId: null, createdAt: "", updatedAt: "",
};
const message = (id: string, role: Message["role"], content: string): Message => ({
  id, conversationId: "c1", role, content, status: "complete", mode: "mentor", createdAt: "",
});
const events = (...list: ChatStreamEvent[]) => new Response(list.map((e) => `${JSON.stringify(e)}\n`).join(""));
const fail = (status: number, code: string) => Response.json({ error: { code, message: `Erreur ${code}` } }, { status });
const history = [message("1", "user", "Bonjour"), message("2", "assistant", "Salut")];

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const sentBody = (call: number) => JSON.parse(fetchMock.mock.calls[call]![1].body as string);
const composer = () => screen.getByLabelText("Ton message") as HTMLTextAreaElement;
const open = (messages: Message[]) =>
  render(<ChatWorkspace conversation={conversation} initialMessages={messages} initialSummary={null} aiMode="gateway" />);
function sendText(text: string) {
  fireEvent.change(composer(), { target: { value: text } });
  fireEvent.keyDown(composer(), { key: "Enter" });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("chat: no message is lost", () => {
  it("offers a retry after a reload when the last message has no reply", async () => {
    open([message("1", "user", "Bonjour")]);
    fetchMock.mockResolvedValueOnce(events({ type: "start", userMessage: null, simulated: false }, { type: "done", message: history[1]! }));
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await screen.findByText("Salut");
    expect(sentBody(0)).toEqual({ conversationId: "c1", retry: true });
  });

  it("keeps what was typed while a send was failing, and reuses the key of the returned text", async () => {
    open(history);
    let answer: (r: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    sendText("Premier");
    fireEvent.change(composer(), { target: { value: "Suite" } });
    answer(fail(500, "storage"));
    await waitFor(() => expect(composer().value).toBe("Premier\n\nSuite"));

    fetchMock.mockResolvedValue(fail(500, "storage"));
    sendText("Autre");
    await waitFor(() => expect(composer().value).toBe("Autre"));
    sendText("Autre");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(sentBody(2).clientMessageId).toBe(sentBody(1).clientMessageId);
    expect(sentBody(1).clientMessageId).not.toBe(sentBody(0).clientMessageId);
  });

  it("gives the text back when the retry of an unsent message is refused", async () => {
    open(history);
    fetchMock.mockRejectedValueOnce(new TypeError("réseau"));
    sendText("Important");
    fetchMock.mockResolvedValueOnce(fail(429, "rate_limited"));
    fireEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(composer().value).toBe("Important"));
  });

  it("keeps an unsaved reply on screen", async () => {
    open(history);
    fetchMock.mockResolvedValueOnce(
      events(
        { type: "start", userMessage: message("3", "user", "Q"), simulated: false },
        { type: "delta", text: "Longue réponse" },
        { type: "error", code: "not_saved", message: "Pas enregistrée", retryable: true, partial: null },
      ),
    );
    sendText("Q");
    await screen.findAllByText("Pas enregistrée"); // alert and screen-reader status
    expect(screen.getByText("Longue réponse")).toBeTruthy();
  });

  it("still offers a retry when the previous generation is not finished", async () => {
    open([message("1", "user", "Bonjour")]);
    fetchMock.mockResolvedValueOnce(fail(409, "busy"));
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await screen.findByText("Erreur busy");
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeTruthy();
  });
});
