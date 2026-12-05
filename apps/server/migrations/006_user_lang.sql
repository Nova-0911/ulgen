-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The language of a user's Telegram alerts: the interface language their browser reports.
ALTER TABLE users ADD COLUMN lang text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'tr'));
