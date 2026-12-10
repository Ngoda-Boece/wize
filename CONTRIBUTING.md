# Contributing

Open an issue before a large change.

```bash
npm ci
npm run lint && npm run typecheck && npm test
npm run build && npx playwright install chromium && npm run test:e2e   # demo mode
```

Rules: authentication is checked on the server in every page, action and route; `user_id` always comes from the session; any new table gets row-level security; simulated answers stay labelled as simulated.
