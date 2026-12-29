-- Additive and safe to re-run. No row is deleted or has its status changed.
BEGIN;
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS moderation_reason TEXT;
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS moderation_meta JSONB;
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ;
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0;
-- NULL for existing rows, so old pending notes stay with the admin.
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ;
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS content_hash CHAR(64);
ALTER TABLE confessions ADD COLUMN IF NOT EXISTS submission_key UUID;
CREATE UNIQUE INDEX IF NOT EXISTS confessions_submission_key ON confessions (submission_key);
CREATE INDEX IF NOT EXISTS confessions_queue_idx ON confessions (next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS confessions_hash_idx ON confessions (content_hash, "createdAt");
ALTER TABLE confessions DROP CONSTRAINT IF EXISTS confessions_status_check;
ALTER TABLE confessions ADD CONSTRAINT confessions_status_check
  CHECK (status IN ('pending','approved','quarantined','rejected')) NOT VALID;
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  hits INT NOT NULL,
  PRIMARY KEY (key, window_start)
);
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE confessions ENABLE ROW LEVEL SECURITY;
COMMIT;
