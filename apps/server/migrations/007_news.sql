-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Headlines from licensed news sources: title, time and a link back only, never article text.
CREATE TABLE news (
  id text PRIMARY KEY,                -- hash of the url
  source text NOT NULL,
  title text NOT NULL,
  url text NOT NULL,
  published_at timestamptz NOT NULL,
  symbols text[] NOT NULL DEFAULT '{}',
  fetched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX news_published ON news (published_at DESC);
CREATE INDEX news_symbols ON news USING gin (symbols);
