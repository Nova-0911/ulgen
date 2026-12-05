-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Where each symbol's 1 s archive has been continuous since: bars before a gap (the
-- collector down longer than its resume window, or a hole too large to fill) are not
-- served as chart history, because the chart would show the gap as a quiet market.
CREATE TABLE archive_coverage (
  symbol       text        PRIMARY KEY,
  covered_from timestamptz NOT NULL
);
