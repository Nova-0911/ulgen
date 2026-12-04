-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Saved chart layouts of an account. A deleted layout stays as a tombstone so other
-- devices learn of the deletion.
CREATE TABLE layouts (
  user_id    bigint  NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id         text    NOT NULL,
  name       text    NOT NULL,
  -- Epoch ms of the last change: the newest version wins.
  updated_at bigint  NOT NULL,
  state      jsonb   NOT NULL,
  deleted    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, id)
);
