-- Engagement rollup (docs/sites/analytics.md "Engagement: what to watch instead of bounce"): did a
-- day's visitors listen, or go on to another site? Written by src/rollup.ts with the other daily
-- tables; counts only. Visitors are distinct daily visitor hashes (`vh`) of the site and day; no
-- hash, IP, user agent or per-person id is stored.

-- Per site and UTC day. play_visitors: visitors with a `play_start`. listen_seconds: seconds of
-- `listen` events (all rows). onward_*: visitors with an `outbound` event to the Library host,
-- the Analyze host, and to either of them (counted once).
CREATE TABLE daily_engagement (
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  play_visitors INTEGER NOT NULL,
  listen_seconds INTEGER NOT NULL,
  onward_library INTEGER NOT NULL,
  onward_analyze INTEGER NOT NULL,
  onward_visitors INTEGER NOT NULL,
  PRIMARY KEY (day, site)
);

-- Visitors who reached a `listen_milestone` (pct 25 | 50 | 75 | 90 of the duration listened).
CREATE TABLE daily_milestones (
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  pct INTEGER NOT NULL,
  visitors INTEGER NOT NULL,
  PRIMARY KEY (day, site, pct)
);

-- Landing pages: the path of each visitor's first `visit` of the day (d = 1), the top paths per
-- site and day by landings, the rest summed into path '(other)'. played / onward: those landings
-- whose visitor had a `play_start` / an `outbound` to Library or Analyze on that site that day.
CREATE TABLE daily_landing (
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  path TEXT NOT NULL,
  landings INTEGER NOT NULL,
  played INTEGER NOT NULL,
  onward INTEGER NOT NULL,
  PRIMARY KEY (day, site, path)
);
