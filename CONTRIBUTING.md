# Contributing

Issues and pull requests are welcome.

1. Use Node.js 22+ and run `npm ci` inside `app/`.
2. Develop against a separate, throw-away database (for example `docker compose -p kerno-dev up -d` with its own `.env`), never against real data.
3. Before opening a PR, make sure `npm test` passes in `app/` and that `docker compose build` works.
4. The front-end has no build step: keep it plain JavaScript and share logic through `app/shared/` when the server needs it too.
5. Schema changes go in `app/server/schema.sql` and must be idempotent (they run at every startup).
6. Never commit real data, database dumps, `.env` files, credentials or personal addresses.

Security issues: please open a private security advisory on GitHub instead of a public issue.
