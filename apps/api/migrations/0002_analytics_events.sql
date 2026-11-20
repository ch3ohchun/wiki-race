-- Growth / funnel analytics events (PRD §5.3). Anonymous-friendly: no FKs, so
-- pre-session and referral events can be recorded. referral_id links a chain.
CREATE TABLE analytics_events (
  id           TEXT PRIMARY KEY,
  event_type   TEXT NOT NULL,
  session_id   TEXT,
  referral_id  TEXT,
  properties   TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_analytics_type ON analytics_events(event_type);
CREATE INDEX idx_analytics_referral ON analytics_events(referral_id);
CREATE INDEX idx_analytics_created ON analytics_events(created_at);
