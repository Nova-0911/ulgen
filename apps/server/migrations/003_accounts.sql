-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Accounts: one per Telegram user. A session token is random; only its SHA-256 is stored.
CREATE TABLE users (
  id          bigserial   PRIMARY KEY,
  telegram_id bigint      UNIQUE,
  name        text        NOT NULL,
  username    text,
  photo_url   text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash  bytea       PRIMARY KEY,
  user_id     bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);
