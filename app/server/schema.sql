-- Bloques — esquema PostgreSQL (idempotente)
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  color         text NOT NULL DEFAULT '#2a78d6',
  ics_token     text NOT NULL DEFAULT encode(gen_random_bytes(18), 'hex'),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  prefix     text NOT NULL,
  last_used  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  icon       text DEFAULT '🧱',
  settings   jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Roles de workspace: owner | admin | member | guest
CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','guest')),
  joined_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS teamspaces (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          text NOT NULL,
  icon          text DEFAULT '👥',
  -- nivel por defecto para miembros del workspace que no son miembros del teamspace (NULL = cerrado)
  default_level text CHECK (default_level IN ('full','edit','comment','view')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS teamspace_members (
  teamspace_id uuid NOT NULL REFERENCES teamspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level        text NOT NULL DEFAULT 'edit' CHECK (level IN ('full','edit','comment','view')),
  PRIMARY KEY (teamspace_id, user_id)
);

-- Páginas: documentos, bases de datos (is_database) y filas de BD (database_id)
CREATE TABLE IF NOT EXISTS pages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  teamspace_id   uuid REFERENCES teamspaces(id) ON DELETE SET NULL,
  parent_id      uuid REFERENCES pages(id) ON DELETE CASCADE,
  database_id    uuid REFERENCES pages(id) ON DELETE CASCADE,
  is_private     boolean NOT NULL DEFAULT false,
  title          text NOT NULL DEFAULT '',
  icon           text,
  cover          text,
  props          jsonb NOT NULL DEFAULT '{}',
  is_database    boolean NOT NULL DEFAULT false,
  is_inline      boolean NOT NULL DEFAULT false,
  db_schema      jsonb,
  position       double precision NOT NULL DEFAULT 0,
  -- Wiki / verificación
  is_wiki        boolean NOT NULL DEFAULT false,
  wiki_owner     uuid REFERENCES users(id) ON DELETE SET NULL,
  verified_until timestamptz,
  -- Publicación web
  published      boolean NOT NULL DEFAULT false,
  publish_slug   text UNIQUE,
  publish_config jsonb NOT NULL DEFAULT '{}',
  public_access  text CHECK (public_access IN ('edit','comment','view')),
  -- Auditoría
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  search_text    text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS pages_ws_idx       ON pages(workspace_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS pages_parent_idx   ON pages(parent_id);
CREATE INDEX IF NOT EXISTS pages_db_idx       ON pages(database_id);
CREATE INDEX IF NOT EXISTS pages_search_idx   ON pages USING gin (to_tsvector('simple', title || ' ' || search_text));
CREATE INDEX IF NOT EXISTS pages_title_trgm   ON pages USING gin (title gin_trgm_ops);

-- Bloques: árbol ordenable dentro de una página (parent_id para anidamiento, columnas, toggles, sincronizados)
CREATE TABLE IF NOT EXISTS blocks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id    uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  parent_id  uuid REFERENCES blocks(id) ON DELETE CASCADE,
  type       text NOT NULL DEFAULT 'paragraph',
  content    jsonb NOT NULL DEFAULT '{}',
  position   double precision NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS blocks_page_idx   ON blocks(page_id, position);
CREATE INDEX IF NOT EXISTS blocks_parent_idx ON blocks(parent_id);
CREATE INDEX IF NOT EXISTS blocks_synced_idx ON blocks((content->>'source')) WHERE type = 'synced';

-- Vistas de base de datos (table, board, timeline, calendar, gallery, list, chart, form)
CREATE TABLE IF NOT EXISTS views (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  database_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  name        text NOT NULL,
  type        text NOT NULL,
  config      jsonb NOT NULL DEFAULT '{}',
  position    double precision NOT NULL DEFAULT 0,
  share_token text UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS db_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  database_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  name        text NOT NULL,
  title       text NOT NULL DEFAULT '',
  icon        text,
  props       jsonb NOT NULL DEFAULT '{}',
  blocks      jsonb NOT NULL DEFAULT '[]',
  is_default  boolean NOT NULL DEFAULT false,
  recurrence  jsonb,              -- {freq: daily|weekly|monthly, interval, next_run}
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS automations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  database_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  name        text NOT NULL,
  enabled     boolean NOT NULL DEFAULT true,
  trigger     jsonb NOT NULL,     -- {type: page_added|prop_changed, prop, to}
  actions     jsonb NOT NULL,     -- [{type: set_prop|notify|slack|webhook|add_page, ...}]
  run_count   integer NOT NULL DEFAULT 0,
  last_run    timestamptz,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sprints (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  database_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  name        text NOT NULL,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  status      text NOT NULL DEFAULT 'future' CHECK (status IN ('past','current','future')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id    uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  block_id   uuid REFERENCES blocks(id) ON DELETE CASCADE,
  parent_id  uuid REFERENCES comments(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  body       text NOT NULL,
  resolved   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at  timestamptz
);
CREATE INDEX IF NOT EXISTS comments_page_idx ON comments(page_id);

-- Permisos explícitos por página (heredados por subpáginas y filas)
CREATE TABLE IF NOT EXISTS page_permissions (
  page_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level   text NOT NULL CHECK (level IN ('full','edit','comment','view')),
  PRIMARY KEY (page_id, user_id)
);

CREATE TABLE IF NOT EXISTS page_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id    uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  snapshot   jsonb NOT NULL,
  reason     text NOT NULL DEFAULT 'auto',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS versions_page_idx ON page_versions(page_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  message    text NOT NULL,
  page_id    uuid REFERENCES pages(id) ON DELETE CASCADE,
  read       boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notif_user_idx ON notifications(user_id, read, created_at DESC);

-- Recordatorios (menciones @fecha y propiedades de fecha con aviso)
CREATE TABLE IF NOT EXISTS reminders (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id   uuid REFERENCES pages(id) ON DELETE CASCADE,
  source    text NOT NULL,          -- "prop:<propId>" o "block:<blockId>"
  remind_at timestamptz NOT NULL,
  message   text NOT NULL,
  sent      boolean NOT NULL DEFAULT false,
  UNIQUE (page_id, source, user_id)
);

CREATE TABLE IF NOT EXISTS uploads (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename   text NOT NULL,
  mime       text NOT NULL,
  size       bigint NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS link_cache (
  url        text PRIMARY KEY,
  data       jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS site_views (
  id        bigserial PRIMARY KEY,
  page_id   uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  path      text NOT NULL,
  referrer  text,
  ts        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_views_idx ON site_views(page_id, ts);

-- Correo
CREATE TABLE IF NOT EXISTS mail_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder       text NOT NULL DEFAULT 'INBOX',
  uid          text,
  message_id   text,
  from_addr    text,
  to_addr      text,
  subject      text,
  date         timestamptz,
  body_text    text,
  body_html    text,
  labels       text[] NOT NULL DEFAULT '{}',
  seen         boolean NOT NULL DEFAULT false,
  linked_page  uuid REFERENCES pages(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, folder, uid)
);
CREATE TABLE IF NOT EXISTS mail_rules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_field  text NOT NULL DEFAULT 'any',  -- any|from|subject
  pattern      text NOT NULL,
  label        text NOT NULL
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id  uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  position double precision NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, page_id)
);

CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());

-- Iconos propios (SVG) en lugar de emojis por defecto
ALTER TABLE workspaces ALTER COLUMN icon SET DEFAULT 'i:blocks:blue';
ALTER TABLE teamspaces ALTER COLUMN icon SET DEFAULT 'i:users:gray';
UPDATE workspaces SET icon = 'i:blocks:blue' WHERE icon = '🧱';
UPDATE teamspaces SET icon = 'i:users:gray' WHERE icon = '👥';

-- Fuentes: por página y preferencias de cada cuenta (fuente de la app, tamaño del texto)
ALTER TABLE pages ADD COLUMN IF NOT EXISTS font text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS prefs jsonb NOT NULL DEFAULT '{}';

-- Fuente propia del título de la página (el título es texto plano)
ALTER TABLE pages ADD COLUMN IF NOT EXISTS title_font text;

-- Posición vertical de la portada (0 = arriba, 100 = abajo; NULL = centrada)
ALTER TABLE pages ADD COLUMN IF NOT EXISTS cover_pos real;

-- Ancho de la página: NULL (el predeterminado del usuario), 'normal', 'wide' o 'full'
ALTER TABLE pages ADD COLUMN IF NOT EXISTS page_width text;

-- Cuenta de correo de cada usuario (configurada desde la web). La contraseña se guarda cifrada (AES-256-GCM)
CREATE TABLE IF NOT EXISTS mail_accounts (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email       text NOT NULL,
  imap_host   text NOT NULL,
  imap_port   integer NOT NULL DEFAULT 993,
  smtp_host   text,
  smtp_port   integer NOT NULL DEFAULT 465,
  username    text NOT NULL,
  password_enc text NOT NULL,
  labels      text[],
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ───────── Sincronización con Google Calendar (aditiva; no toca pages) ─────────
-- Cuenta de Google de cada usuario. Los tokens van CIFRADOS (AES-256-GCM, clave derivada de SESSION_SECRET
-- o de GCAL_TOKEN_KEY; ver lib/secrets.js) para que ni un volcado de la BD ni una copia de seguridad los expongan en claro.
CREATE TABLE IF NOT EXISTS gcal_accounts (
  user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  google_email       text,
  calendar_id        text NOT NULL DEFAULT 'primary',
  refresh_token_enc  text,
  access_token_enc   text,
  token_expiry       timestamptz,
  scope              text,
  sync_token         text,
  last_sync          timestamptz,
  last_error         text,
  status             text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('disconnected','connected','error')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- Qué base de datos de Kerno y qué propiedad de fecha se sincronizan (una elección por usuario y workspace)
CREATE TABLE IF NOT EXISTS gcal_config (
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  database_id   uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  date_prop_id  text NOT NULL,
  enabled       boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, workspace_id)
);

-- Enlace fila de Kerno ↔ evento de Google
CREATE TABLE IF NOT EXISTS gcal_links (
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id              uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  google_event_id      text NOT NULL,
  etag                 text,
  google_updated       timestamptz,
  kerno_updated_synced timestamptz,
  deleted              boolean NOT NULL DEFAULT false,
  last_synced          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, page_id),
  UNIQUE (user_id, google_event_id)
);
CREATE INDEX IF NOT EXISTS gcal_links_page_idx ON gcal_links(page_id);
