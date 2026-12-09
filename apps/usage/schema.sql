-- Offivelle usage counts: one row per install per day. No IP, cookie or user agent.
CREATE TABLE IF NOT EXISTS pings (
  id TEXT NOT NULL,
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  app TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  brains TEXT NOT NULL,
  agents TEXT NOT NULL,
  jobs TEXT NOT NULL,
  PRIMARY KEY (id, day)
);
CREATE INDEX IF NOT EXISTS pings_day ON pings (day);

-- Problem reports and ideas an owner chose to send (they saw every character first).
-- No IP, cookie or user agent; no install id either: a report can't be tied to usage counts.
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  version TEXT NOT NULL,
  os TEXT NOT NULL,
  message TEXT NOT NULL,
  details TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_day ON reports (day);
