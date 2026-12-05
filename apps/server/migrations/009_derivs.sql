-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Derivatives data from several venues (packages/exchanges/src/derivs), collected by
-- the server around the clock. Symbols are our canonical ones (Binance names); venue
-- codes are VENUE_CODE (1 binance, 2 bybit, 3 okx, 4 bitget, 5 hyperliquid).

-- One reading per venue, symbol and minute. Open interest is one side, in the
-- canonical symbol's units. Backfilled history (hourly, open interest only) leaves the
-- funding columns empty, and its USD value too unless the venue gave one.
CREATE TABLE derivs_snap (
  venue     smallint         NOT NULL,
  symbol    text             NOT NULL,
  time      timestamptz      NOT NULL,
  oi_base   double precision NOT NULL,
  oi_usd    double precision,
  mark      double precision,
  funding   double precision,
  funding_h real,
  PRIMARY KEY (venue, symbol, time)
);

SELECT create_hypertable('derivs_snap', by_range('time', INTERVAL '1 day'));
ALTER TABLE derivs_snap SET (timescaledb.compress, timescaledb.compress_segmentby = 'symbol, venue', timescaledb.compress_orderby = 'time');
SELECT add_compression_policy('derivs_snap', INTERVAL '2 days');
SELECT add_retention_policy('derivs_snap', INTERVAL '90 days');

-- Hourly readings (the last of each hour), kept after the minutes are dropped.
CREATE MATERIALIZED VIEW derivs_1h WITH (timescaledb.continuous) AS
SELECT venue,
       symbol,
       time_bucket(INTERVAL '1 hour', time) AS time,
       last(oi_base, time)   AS oi_base,
       last(oi_usd, time)    AS oi_usd,
       last(mark, time)      AS mark,
       last(funding, time)   AS funding,
       last(funding_h, time) AS funding_h
FROM derivs_snap
GROUP BY venue, symbol, time_bucket(INTERVAL '1 hour', time)
WITH NO DATA;

-- Real-time: queries add the hours not materialized yet from the minutes.
ALTER MATERIALIZED VIEW derivs_1h SET (timescaledb.materialized_only = false);
SELECT add_continuous_aggregate_policy('derivs_1h', start_offset => INTERVAL '35 days', end_offset => INTERVAL '1 hour', schedule_interval => INTERVAL '30 minutes');

-- Forced orders. `side` is the side that was closed: 1 long, 2 short. The unique key
-- drops the rows OKX replays on every subscribe.
CREATE TABLE liquidations (
  venue  smallint         NOT NULL,
  symbol text             NOT NULL,
  time   timestamptz      NOT NULL,
  side   smallint         NOT NULL,
  price  double precision NOT NULL,
  qty    double precision NOT NULL,
  usd    double precision NOT NULL,
  UNIQUE (venue, symbol, time, side, price, qty)
);

SELECT create_hypertable('liquidations', by_range('time', INTERVAL '1 day'));
CREATE INDEX liquidations_symbol_time ON liquidations (symbol, time DESC);
ALTER TABLE liquidations SET (timescaledb.compress, timescaledb.compress_segmentby = 'symbol', timescaledb.compress_orderby = 'time');
SELECT add_compression_policy('liquidations', INTERVAL '7 days');
SELECT add_retention_policy('liquidations', INTERVAL '90 days');
