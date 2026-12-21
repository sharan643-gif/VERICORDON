# Contributing

1. Fork the repository and create a feature branch.
2. Install dependencies with `npm install` (Node.js >= 22.5).
3. Keep changes scoped and follow the existing TypeScript and code conventions.
4. Run the checks that cover your change:
   - `npm run typecheck`
   - `npm run test:unit`
   - `npm run test:integration` (needs OPA; local Anvil for the on-chain test)
   - `npm run test:security`
   - `npm run test:e2e` (needs Chrome)
   - `npm run contracts:test` when contracts change
5. Never weaken tests, skip failing tests or hardcode dashboard data.
6. Never log or commit secrets, private keys, `.env` files or `data/` artefacts.
7. Update README or docs when you change behaviour, commands or configuration.
8. Describe what you tested in the pull request. If you could not test something, say so.

Report security issues privately as described in [SECURITY.md](SECURITY.md). Do not open a
public issue with exploit details.
