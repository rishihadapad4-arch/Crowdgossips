/** All queue and rate-limit SQL. Takes the client so tests can pass their own. */
export function createStore(sql) {
  return {
    /* SKIP LOCKED gives each worker a different row; the 2 minute lease
       returns it to the queue if that worker dies. */
    async claim() {
      const [row] = await sql`
        UPDATE confessions SET attempts = attempts + 1, next_attempt_at = now() + interval '2 minutes'
        WHERE id = (
          SELECT id FROM confessions
          WHERE status = 'pending' AND next_attempt_at <= now()
          ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        RETURNING id, title, text, author, attempts, content_hash`;
      return row ?? null;
    },
    async isDuplicate(note) {
      if (!note.content_hash) return false;
      const [row] = await sql`
        SELECT 1 AS found FROM confessions
        WHERE content_hash = ${note.content_hash} AND id < ${note.id}
          AND "createdAt" > now() - interval '1 day' LIMIT 1`;
      return Boolean(row);
    },
    /* The status and attempts guards stop a stale worker overriding an admin. */
    async finish(note, { status, reason, meta }) {
      await sql`
        UPDATE confessions SET status = ${status}, moderation_reason = ${reason},
          moderation_meta = ${JSON.stringify(meta)}::text::jsonb, moderated_at = now(), next_attempt_at = NULL
        WHERE id = ${note.id} AND status = 'pending' AND attempts = ${note.attempts}`;
    },
    async retry(note, seconds) {
      await sql`
        UPDATE confessions SET next_attempt_at = now() + make_interval(secs => ${seconds}::int)
        WHERE id = ${note.id} AND status = 'pending' AND attempts = ${note.attempts}`;
    },
    async defer(note, seconds) {
      await sql`
        UPDATE confessions SET attempts = attempts - 1,
          next_attempt_at = now() + make_interval(secs => ${seconds}::int)
        WHERE id = ${note.id} AND status = 'pending' AND attempts = ${note.attempts}`;
    },
    /* One atomic upsert per attempt. Errors propagate, so callers fail closed. */
    async allow(key, max, seconds) {
      const [row] = await sql`
        INSERT INTO rate_limits AS r (key, window_start, hits)
        VALUES (${key}, to_timestamp(floor(extract(epoch FROM now()) / ${seconds}::int) * ${seconds}::int), 1)
        ON CONFLICT (key, window_start) DO UPDATE SET hits = r.hits + 1
        RETURNING hits`;
      return row.hits <= max;
    },
    async prune() {
      await sql`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`;
    },
    async insert({ title, text, author, mood, ipHash, contentHash, key }) {
      const [row] = await sql`
        INSERT INTO confessions (title, text, author, mood, ip_hash, status, content_hash, submission_key, next_attempt_at)
        VALUES (${title}, ${text}, ${author}, ${mood}, ${ipHash}, 'pending', ${contentHash}, ${key}, now())
        ON CONFLICT (submission_key) DO NOTHING
        RETURNING id`;
      return row ?? null; // null: this exact submission already arrived
    },
  };
}
