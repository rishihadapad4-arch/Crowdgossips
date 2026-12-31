-- Test fixtures only. Run against a disposable local database.
TRUNCATE confessions, rate_limits;
INSERT INTO confessions (title, text, author, mood, status, "createdAt")
SELECT 'Note' || i, 'Note' || i || ' body text for the wall', 'Anonymous',
  CASE WHEN i % 2 = 1 THEN 'tea' ELSE 'thought' END, 'approved', now() - make_interval(hours => 20 - i)
FROM generate_series(1, 12) i;
INSERT INTO confessions (title, text, mood, status) VALUES
  ('p', 'SECRETPENDING', 'tea', 'pending'),
  ('q', 'SECRETQUARANTINE', 'tea', 'quarantined'),
  ('r', 'SECRETREJECTED', 'tea', 'rejected');
