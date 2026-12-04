-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Price alerts evaluated on the server, and what they did. A deleted alert stays as a
-- tombstone so a device that still has it learns of the deletion.
CREATE TABLE alerts (
  user_id    bigint  NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id         text    NOT NULL,
  rule       jsonb   NOT NULL,
  -- Epoch ms of the last change: the newest version wins.
  updated_at bigint  NOT NULL,
  deleted    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE alert_log (
  id        bigserial        PRIMARY KEY,
  user_id   bigint           NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  alert_id  text             NOT NULL,
  symbol    text             NOT NULL,
  text      text             NOT NULL,
  price     double precision NOT NULL,
  fired_at  timestamptz      NOT NULL DEFAULT now(),
  -- pending | sent | blocked (the user stopped the bot) | failed | none (no Telegram)
  delivery  text             NOT NULL DEFAULT 'pending'
);
CREATE INDEX alert_log_user ON alert_log (user_id, fired_at DESC);

-- Set when Telegram refuses to deliver (the user blocked the bot); cleared by a new login.
ALTER TABLE users ADD COLUMN notify_blocked boolean NOT NULL DEFAULT false;
