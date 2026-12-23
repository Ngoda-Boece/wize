<p align="right"><sub><a href="./README.fr.md">Lire en français</a></sub></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.svg">
  <img src="./docs/assets/banner-light.svg" alt="Wize: a thinking partner powered by Claude. Next.js 16 and Supabase, every table locked by row-level security, runs in demo mode with no key." width="100%">
</picture>

<p align="center">
  <a href="https://github.com/Ngoda-Boece/wize/actions/workflows/ci.yml"><img src="https://github.com/Ngoda-Boece/wize/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Next.js-16-000" alt="Next.js 16">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0"></a>
</p>

**Wize is a thinking partner powered by Claude.** It helps you explore a topic, clarify your ideas, test your assumptions and keep track of what you actually learned. Instead of handing out answers, it asks the next good question, in one of four modes: Socratic, mentor, sparring partner or laboratory. Built by [Ngoda Boece](https://ngodaboece.com/en/).

It runs with **no configuration at all**: without keys, it starts in a demo mode with simulated answers, clearly labelled as such. Add Supabase for real accounts, then an Anthropic key (or a local model through Ollama) for real conversations.

<img src="docs/assets/demo.gif" alt="Wize in demo mode: entering the demo, a short onboarding, starting a Socratic session on 'How does persuasion work?', a simulated answer asking for the user's own intuition, the user's reply, and a follow-up question. Every answer is labelled 'Réponse simulée (mode démo)'." width="100%">

<sub>Recorded in demo mode: answers are simulated and labelled so on screen. The interface is in French.</sub>

## Quick start

Node 22+.

```bash
git clone https://github.com/Ngoda-Boece/wize && cd wize
npm ci
npm run dev            # http://localhost:3000, demo mode, nothing to configure
```

| Configuration | Behaviour |
|---|---|
| Nothing | **Demo mode**: an isolated space per visitor (httpOnly cookie), data **in memory**, **simulated** answers labelled as such |
| Supabase only | Real accounts and persistence; the chat says "AI service not configured" (no simulated answers in production) |
| Supabase + Anthropic | Full mode |
| Supabase + `WIZE_AI_PROVIDER=gateway` | Closed beta: answers go through an AI gateway, with no provider key in Wize ([setup, in French](README.fr.md#configurer-le-gateway)) |
| `WIZE_AI_PROVIDER=ollama` | A local model (Qwen by default) instead of Claude: nothing leaves the machine |

A banner in the app always says whether data is temporary and whether answers are simulated. Setup of Supabase (one migration) and Anthropic is described step by step in [README.fr.md](README.fr.md#configurer-supabase); every variable is commented in [`.env.example`](.env.example).

## What makes it solid

**Security is checked on the server, every time.** Authentication is verified in every private page, Server Action and API route (the proxy is only an early redirect). `user_id` always comes from the session. The data layer is scoped to the user, and **row-level security is on for all 5 tables**, each policy comparing to `auth.uid()`. Messages can only be added to the user's own conversations and are immutable. JSON routes check `Origin`; Markdown is rendered without raw HTML or `javascript:` URLs; post-login redirects are restricted to relative paths.

**The prompt is built on the server.** The client sends only a conversation id and a message; the mode comes from the database. User context (topic, profile if personalisation is on, objective) is wrapped in `<user_context>` and neutralised before it reaches the model.

**Streaming survives the real world.**

1. The user's message is saved **before** calling Claude, with a client-generated idempotency key: a double send returns `409 duplicate`, never a duplicate.
2. If the stream is interrupted after some text (Stop button, network, provider error), the answer is saved as `partial` and shown as interrupted.
3. If it fails with no text, nothing is saved; "Retry" regenerates the answer to the last user message.
4. If the database fails while a reply is being saved, the write is retried with the same key; if it still fails, the reply stays on screen with a clear warning.
5. If the client does not know whether its send arrived, it resends with the same key and switches to retry automatically.
6. One generation at a time per conversation; 20 messages per minute per user.

Provider errors become neutral messages: no stack trace, key or raw error reaches the browser, and logs never contain message content.

## Evidence

- **103 unit tests** (Vitest): access (401, cross-origin 403, 404 on someone else's conversation), validation, the full chat flow and persistence, server-side modes, idempotency, provider failure and retry without duplicates, partial answers, concurrency lock, data isolation, cascading deletes, safe Markdown, provider error mapping, closed-beta access, recovery when the database fails.
- **End-to-end tests** (Playwright, desktop + mobile) in demo mode: onboarding, session, streaming, reload, mode switch, summary, progress, access refused to another user, history, settings, no horizontal overflow.
- Lint, typecheck and build. All of it runs in CI.

The real Supabase path and real Claude calls have **not** been tested end to end (no credentials in CI). They are covered by unit tests of the surrounding code and need a manual check once keys are set.

## Architecture

```mermaid
flowchart LR
    B[Browser] -->|id + message only| R["/api/chat<br/>auth, Origin, size, rate limit"]
    R --> S[Session service<br/>server-side prompt<br/>4 modes + user context]
    S --> P{Provider}
    P -->|ANTHROPIC_API_KEY| C[Claude]
    P -->|WIZE_AI_PROVIDER=ollama| O[Local model]
    P -->|demo| M[Labelled simulation]
    R -->|NDJSON stream| B
    S --> D[(Supabase Postgres<br/>RLS on every table)]
```

Next.js 16 (App Router, Server Components, Server Actions, `proxy.ts`), React 19, strict TypeScript, Tailwind CSS 4, Supabase (`@supabase/ssr`), Anthropic TypeScript SDK, Zod.

## Limits

- Demo mode keeps data in one server process's memory: lost on restart, not shared between instances.
- Rate limiting and the generation lock are in memory, per instance; several instances would need Redis or Postgres.
- Assistant messages are written with the user's session, so through the Supabase API a user could insert fake "assistant" messages into **their own** conversations (no impact on others). Writing them with the server secret key would close that.
- Beyond 40 messages, only the most recent ones and the saved summary are sent to the model.
- Interface in French only (labels centralised in `src/lib/labels.ts`). Legal pages are drafts, not reviewed by a lawyer.

## FAQ

**Do I need an API key to try it?** No. `npm run dev` starts in demo mode with simulated, labelled answers.

**Can it run fully offline?** Yes for the AI part: set `WIZE_AI_PROVIDER=ollama` and conversations go to a local model. Accounts still need Supabase, or stay in demo mode.

**Why not just use a chat app?** Wize is built for learning: it keeps objectives, summaries and progress per session, and its modes are designed to make you reason rather than to answer for you.

## License

[Apache-2.0](./LICENSE). GitHub's "Cite this repository" button uses [`CITATION.cff`](./CITATION.cff).

Built by [Ngoda Boece](https://ngodaboece.com/en/), AI & data student in Paris.
