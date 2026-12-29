-- Additive and safe to re-run. Deletes and rewrites no rows.
BEGIN;
CREATE TABLE IF NOT EXISTS confessions (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255),
  text TEXT NOT NULL,
  author VARCHAR(100) NOT NULL DEFAULT 'Anonymous',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE confessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS mood VARCHAR(16) NOT NULL DEFAULT 'unspoken';
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS ip_hash CHAR(64);
-- Rows that predate this column stay public; new rows start as pending.
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS status VARCHAR(12) NOT NULL DEFAULT 'approved';
ALTER TABLE confessions ALTER COLUMN status SET DEFAULT 'pending';
ALTER TABLE confessions ALTER COLUMN title DROP NOT NULL;
CREATE INDEX IF NOT EXISTS confessions_rate_idx ON confessions (ip_hash, "createdAt" DESC);
CREATE INDEX IF NOT EXISTS confessions_status_idx ON confessions (status, "createdAt" DESC);
COMMIT;
