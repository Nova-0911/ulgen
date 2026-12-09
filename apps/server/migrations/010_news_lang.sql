-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Each headline's language: the Turkish pages show Turkish headlines, the English ones English.
ALTER TABLE news ADD COLUMN lang text NOT NULL DEFAULT 'tr';
CREATE INDEX news_lang_published ON news (lang, published_at DESC);
