# Kerno

Self-hosted workspace in the spirit of Notion: block-based documents, relational databases with multiple views, wikis, comments, version history and real-time collaboration. Everything is stored in your own PostgreSQL database, so every device that opens the web app sees the same workspace.

> The user interface is in Spanish. The code is documented mostly in Spanish.

[Versión en español](README.es.md)

![Kerno block editor with columns, callouts, tables and to-dos](docs/screenshots/editor.png)

| | |
|---|---|
| ![Database board view grouped by status](docs/screenshots/database-board.png) | ![Database calendar view](docs/screenshots/database-calendar.png) |
| ![Database table view](docs/screenshots/database-table.png) | ![Mobile layout](docs/screenshots/mobile.png) |

## Features

- **Block editor**: text, headings, to-dos, toggles, callouts, quotes, code with syntax highlighting (highlight.js), math (KaTeX), tables, columns, images and files, embeds (YouTube, Vimeo, Figma, Loom, Spotify, Google Maps/Docs/Drive, CodePen, GitHub gists...), link previews, slash menu, drag and drop, Markdown shortcuts, page icons and covers, 30+ self-hosted fonts.
- **Relational databases**: properties of type text, number, select, multi-select, status, date, person, files, checkbox, URL, relation, rollup, formula, unique ID, created/edited time and more. Views: table, board, list, gallery, calendar, timeline, chart and form, each with its own filters, sorts and grouping. Row templates, sprints and database automations (set a property, notify, call a Slack or generic webhook).
- **Workspaces and teamspaces** with roles (owner, admin, member, guest), per-page permissions, private pages, favourites and trash.
- **Collaboration**: real-time updates over WebSockets, comments, mentions, notifications and reminders.
- **Version history** with automatic snapshots and restore.
- **Import / export**: Notion export (ZIP/HTML) and Notion API, Markdown, CSV, HTML; export pages or whole workspaces to Markdown, HTML, CSV or PDF (print).
- **Published sites**: publish a page as a public website, optionally on a custom domain, with a sitemap and simple analytics.
- **Calendar feed (ICS)** per user, ICS import, and the groundwork for Google Calendar sync (choose which database/date property to sync).
- **Mail (optional)**: per-user IMAP/SMTP account, rules, AI labels, turn an e-mail into a page.
- **AI (optional)**: write/ask/generate a database and auto-fill properties with Anthropic Claude or a local Ollama model; without either, a local mode without an LLM.
- **REST API** with personal tokens (`Authorization: Bearer ...`) for n8n, Zapier, Make or a web clipper; installable PWA with a share target.
- **Cover search** on Unsplash (with a free key) or Openverse / Wikimedia Commons (no key).

## Quick start with Docker

Requirements: Docker with Compose v2.

```bash
git clone https://github.com/Raulman08/kerno-self-hosted-workspace.git
cd kerno-self-hosted-workspace
cp .env.example .env
# Edit .env: set PGPASSWORD and SESSION_SECRET at least, e.g.
#   PGPASSWORD=$(openssl rand -hex 24)   SESSION_SECRET=$(openssl rand -hex 32)
docker compose up -d --build
```

Open <http://127.0.0.1:8095> (or the address/port you configured) and create the first account: **the first user to sign up becomes the owner**. After that, sign-up is closed unless `ALLOW_SIGNUP=true`; invite other people from the workspace settings.

The database schema is created and migrated automatically at startup.

To update: `git pull && docker compose up -d --build`. Your data lives in the Docker volumes `kerno_pgdata` and `kerno_uploads` and is kept.

## Running without Docker

Requirements: Node.js 22 or newer and PostgreSQL 14+ (16 recommended).

```bash
createuser -P kerno && createdb -O kerno kerno      # as the postgres user
cp .env.example .env                                # set PGPASSWORD, SESSION_SECRET...
cd app
npm ci --omit=dev
mkdir -p ../data/uploads
PGHOST=127.0.0.1 UPLOAD_DIR="$PWD/../data/uploads" PORT=8095 \
  node --env-file=../.env server/index.js
```

The server listens on all interfaces of the given `PORT`; put it behind a reverse proxy or a firewall.

## Configuration

All settings are environment variables, documented in [`.env.example`](.env.example).

| Variable | Default | Description |
|---|---|---|
| `KERNO_BIND` | `127.0.0.1` | Host address the port is published on (Compose). Use a VPN address or `0.0.0.0` only on trusted networks. |
| `APP_PORT` | `8095` | Host port (Compose). |
| `PUBLIC_URL` | empty | Public base URL, used in links from automations, published sites and sitemaps. |
| `APP_HOST` | empty | Host name of the app itself; other `Host` headers are treated as custom domains of published sites. |
| `KERNO_TZ` | `Europe/Madrid` | Time zone for dates with a time. |
| `PGUSER` / `PGPASSWORD` / `PGDATABASE` | `kerno` / – / `kerno` | PostgreSQL credentials (the Compose file creates the database with them). `PGHOST`/`PGPORT` for external databases. |
| `SESSION_SECRET` | – (required) | ≥ 32 characters. Signs session cookies and derives the keys that encrypt stored mail passwords and Google tokens. Do not change it once in use. |
| `GCAL_TOKEN_KEY` | `SESSION_SECRET` | Optional separate key for Google tokens. |
| `COOKIE_SECURE` | `false` | `true` when served over HTTPS. |
| `ALLOW_SIGNUP` | `false` | Keep sign-up open after the first user. |
| `VERSION_RETENTION_DAYS` / `VERSION_INTERVAL_MIN` | `0` / `10` | Version history retention (0 = forever) and snapshot interval. |
| `MAX_UPLOAD_MB` / `MAX_IMPORT_MB` | `50` / `500` | Upload and import size limits. |
| `ANTHROPIC_API_KEY`, `AI_MODEL` | empty | Enable AI features with Anthropic Claude. |
| `OLLAMA_URL`, `OLLAMA_MODEL` | empty / `qwen3:8b` | Use a local Ollama model instead. |
| `MAIL_*` | empty | Optional server-wide mail account for the user whose e-mail is `MAIL_OWNER` (each user can also set their own in Settings). |
| `UNSPLASH_ACCESS_KEY` | empty | Cover search on Unsplash. |

For anything more specific (container names, extra networks, reverse-proxy labels, existing volumes), create a `docker-compose.override.yml`; it is ignored by git.

## Data and backups

- PostgreSQL database (volume `kerno_pgdata`): users, workspaces, pages, blocks, databases, comments, history...
- Uploaded files (volume `kerno_uploads`, mounted at `/data/uploads`).

Backup script (database with `pg_dump -Fc` plus a tar of the uploads; keeps 14 days):

```bash
bash deploy/backup.sh                          # -> ./backups/db_YYYY-MM-DD_HHMM.dump + uploads_....tgz
BACKUP_DIR=/path/to/dir KEEP_DAYS=30 bash deploy/backup.sh
```

Restore:

```bash
docker compose up -d db
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < backups/db_XXXX.dump
docker compose up -d app
docker compose exec -T app sh -c 'tar xzf - -C /data/uploads' < backups/uploads_XXXX.tgz
```

Keep `SESSION_SECRET` with your backups: without it, stored mail passwords and Google tokens cannot be decrypted.

## Security

- **Authentication**: e-mail + password accounts (passwords hashed with scrypt), signed HTTP-only session cookies (30 days, `SameSite=Lax`, `Secure` when `COOKIE_SECURE=true`), multiple accounts per browser, and revocable personal API tokens (only their hash is stored).
- **Authorization**: every API route requires a session or token; workspace roles and per-page permissions are checked on the server.
- **CSRF**: cookie-authenticated write requests must come from the same origin.
- **Secrets at rest**: mail passwords and Google tokens are encrypted in the database (AES-256-GCM).
- **Network**: by default the port is published on `127.0.0.1` only and the database has no published port. Server-side fetches (link previews, covers, automation webhooks) refuse private and loopback addresses.
- **Exposure**: if you publish Kerno on the internet, put it behind a reverse proxy with HTTPS, set `COOKIE_SECURE=true` and keep `ALLOW_SIGNUP=false`. There is no built-in rate limiting of login attempts, so consider adding it in the proxy (or keep Kerno on a VPN such as Tailscale/WireGuard).

Outbound connections, only when the related feature is used: Anthropic or your Ollama server (AI), your mail server, Unsplash / Openverse / Wikimedia Commons (covers), the Notion API (import), and the sites you paste links of (previews, embeds).

## Architecture

Node.js 22 + Express, PostgreSQL 16 (`pg`), WebSockets (`ws`). The front-end is plain JavaScript (no build step) served by the same process.

| Path | Contents |
|---|---|
| `app/server/index.js` | HTTP server, static files, CSRF check, versioned client assets |
| `app/server/db.js`, `app/server/schema.sql` | Connection pool, schema and migrations (applied at startup) |
| `app/server/routes/` | REST API: `auth`, `pages`, `databases`, `io` (import/export), `ai`, `mail`, `gcal`, `sites` (published sites, ICS feed) |
| `app/server/lib/` | Auth, permissions, real-time, scheduler (reminders, automations, version pruning), importers (Notion, Markdown, CSV), renderer, AI, encryption, time zones |
| `app/shared/` | Code shared by server and browser (block model, embeds, fonts, icons) |
| `app/public/` | Web client (editor, databases, history, PWA manifest and service worker) |
| `app/test/` | Unit tests (`node:test`) |
| `app/tools/` | Developer scripts (icon library generation) |
| `deploy/backup.sh` | Backup |

## Tests

```bash
cd app
npm ci
npm test        # node --test: time zones, encryption, Google Calendar mapping
```

## Limitations

- UI in Spanish only.
- Real-time collaboration propagates changes between open clients but is not a CRDT: simultaneous edits to the *same* block resolve as last-write-wins.
- Google Calendar sync is only partly implemented (database/property selection); there is no OAuth flow yet. Use the ICS feed meanwhile.
- No built-in login rate limiting or two-factor authentication.
- Single instance: real-time events are kept in process memory, so it does not scale horizontally as is.

## License

[MIT](LICENSE)
