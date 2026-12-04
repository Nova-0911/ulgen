-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The 1 s bar archive, built from trades by the same aggregator as the browser
-- (packages/core). Times are bar open times. No rows for seconds without trades.
CREATE TABLE bars_1s (
  symbol      text             NOT NULL,
  time        timestamptz      NOT NULL,
  open        double precision NOT NULL,
  high        double precision NOT NULL,
  low         double precision NOT NULL,
  close       double precision NOT NULL,
  volume      double precision NOT NULL,
  buy_volume  double precision NOT NULL,
  sell_volume double precision NOT NULL,
  trades      integer          NOT NULL,
  PRIMARY KEY (symbol, time)
);

SELECT create_hypertable('bars_1s', by_range('time', INTERVAL '1 day'));

-- Chunks older than two days are compressed (late corrections land well before that);
-- bars older than 30 days are dropped.
ALTER TABLE bars_1s SET (timescaledb.compress, timescaledb.compress_segmentby = 'symbol', timescaledb.compress_orderby = 'time');
SELECT add_compression_policy('bars_1s', INTERVAL '2 days');
SELECT add_retention_policy('bars_1s', INTERVAL '30 days');
