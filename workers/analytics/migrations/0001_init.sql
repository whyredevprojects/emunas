-- emunas-analytics D1 (binding DB). Daily salts for the visitor hash, and the daily rollup of
-- Analytics Engine (which keeps 3 months) kept indefinitely. Written by src/visitor.ts and
-- src/rollup.ts; the statements are in src/sql.ts. No IP, user agent or per-person id is stored.

-- One random 32-byte salt per UTC day. The rollup cron deletes days before yesterday.
CREATE TABLE salts (
  day TEXT PRIMARY KEY NOT NULL,
  salt BLOB NOT NULL
);

-- Days the rollup has written (a missing day in the last 7 is backfilled).
CREATE TABLE rollup_days (
  day TEXT PRIMARY KEY NOT NULL,
  rolled_at TEXT NOT NULL
);

-- Per site and UTC day. pageviews and visitors are Counterscale's (metricsDataset; visitors is its
-- cache-daily newVisitor count). visits = `visit` events; visits_first_* = sums of their d/w/m
-- flags (daily, weekly, monthly uniques of the site). vh_visitors = distinct daily visitor hashes.
CREATE TABLE daily_site (
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  pageviews INTEGER NOT NULL,
  visitors INTEGER NOT NULL,
  visits INTEGER NOT NULL,
  visits_first_day INTEGER NOT NULL,
  visits_first_week INTEGER NOT NULL,
  visits_first_month INTEGER NOT NULL,
  vh_visitors INTEGER NOT NULL,
  PRIMARY KEY (day, site)
);

-- Distinct daily visitor hashes across all three sites.
CREATE TABLE daily_total (
  day TEXT PRIMARY KEY NOT NULL,
  vh_visitors INTEGER NOT NULL
);

-- `since` distribution of `visit` events (first | today | 1d | 2-7d | 8-30d | 31d+).
CREATE TABLE daily_since (
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  since TEXT NOT NULL,
  visits INTEGER NOT NULL,
  PRIMARY KEY (day, site, since)
);

-- Custom event counts by name.
CREATE TABLE daily_events (
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  name TEXT NOT NULL,
  events INTEGER NOT NULL,
  PRIMARY KEY (day, site, name)
);
