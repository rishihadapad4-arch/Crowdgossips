/* Runs only against a disposable database: TEST_DATABASE_URL. It drops tables. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createStore } from "../src/lib/moderation/store.js";
import { processQueue, moderateOne } from "../src/lib/moderation/pipeline.js";

const url = process.env.TEST_DATABASE_URL;

test("database integration", { skip: !url && "TEST_DATABASE_URL not set" }, async (t) => {
  assert.match(url, /localhost|127\.0\.0\.1/, "refusing to run against a remote database");
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { prepare: false, max: 10, onnotice: () => {} });
  const store = createStore(sql);
  // Migrations contain BEGIN/COMMIT, which postgres.js only allows on one connection.
  const migrator = postgres(url, { max: 1, onnotice: () => {} });
  const run = async (f) => migrator.unsafe(await readFile(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8")).simple();
  try {
    const snapshot = () => sql`SELECT id, title, text, author, mood, status, "createdAt" FROM confessions ORDER BY id`;
    const fixture = await readFile(new URL("./fixtures/legacy-schema.sql", import.meta.url), "utf8");

    await t.test("original pre-moderation table: rows survive and stay public", async () => {
      await migrator`DROP TABLE IF EXISTS confessions, rate_limits`;
      await migrator`CREATE TABLE confessions (id SERIAL PRIMARY KEY, title VARCHAR(255) NOT NULL, text TEXT NOT NULL,
        author VARCHAR(100) NOT NULL DEFAULT 'Anonymous', "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now())`;
      await migrator`INSERT INTO confessions (title, text) VALUES ('a', 'very old note')`;
      await run("001_core.sql");
      await run("002_moderation.sql");
      assert.deepEqual((await snapshot()).map((r) => [r.text, r.status]), [["very old note", "approved"]]);
    });

    await t.test("live app schema: no row or status changes, re-runnable", async () => {
      await migrator`DROP TABLE IF EXISTS confessions, rate_limits`;
      await migrator.unsafe(fixture).simple();
      await migrator`INSERT INTO confessions (title, text, status) VALUES ('a', 'old approved', 'approved'), (NULL, 'old pending', 'pending')`;
      const before = await snapshot();
      for (const f of ["001_core.sql", "002_moderation.sql", "001_core.sql", "002_moderation.sql"]) await run(f);
      assert.deepEqual(await snapshot(), before);
      assert.equal(await store.claim(), null);
    });
    const base = { title: "t", author: "a", mood: "thought", ipHash: null, contentHash: null };
    await t.test("idempotent insert", async () => {
      const key = crypto.randomUUID();
      assert.ok(await store.insert({ ...base, text: "once", key }));
      assert.equal(await store.insert({ ...base, text: "once", key }), null);
    });
    await t.test("parallel workers never share a note", async () => {
      for (let i = 0; i < 20; i++) await store.insert({ ...base, text: `n${i}`, key: null });
      const got = (await Promise.all(Array.from({ length: 30 }, () => store.claim()))).filter(Boolean);
      assert.equal(new Set(got.map((n) => n.id)).size, got.length);
      await store.finish(got[0], { status: "approved", reason: "clear", meta: { source: "test" } });
      const [row] = await sql`SELECT status, moderation_meta->>'source' AS source FROM confessions WHERE id = ${got[0].id}`;
      assert.deepEqual([row.status, row.source], ["approved", "test"]);
    });
    await t.test("interrupted job returns after its lease; stale worker is ignored", async () => {
      await sql`DELETE FROM confessions`;
      await store.insert({ ...base, text: "lease", key: null });
      const first = await store.claim();
      assert.equal(await store.claim(), null);
      const expire = () => sql`UPDATE confessions SET next_attempt_at = now() - interval '1 second' WHERE id = ${first.id}`;
      await expire();
      const second = await store.claim();
      assert.equal(second.attempts, 2);
      await store.finish(first, { status: "approved", reason: "stale", meta: {} });
      const [row] = await sql`SELECT status FROM confessions WHERE id = ${first.id}`;
      assert.equal(row.status, "pending");
      await store.defer(second, 60);
      await expire();
      assert.equal((await store.claim()).attempts, 2);
      for (let i = 0; i < 4; i++) { await expire(); await store.claim(); }
      await expire();
      assert.equal(await moderateOne(await store.claim(), { store, provider: null }), "quarantined");
    });
    await t.test("rate limit is atomic", async () => {
      const results = await Promise.all(Array.from({ length: 50 }, () => store.allow("k", 5, 3600)));
      assert.equal(results.filter(Boolean).length, 5);
    });
    await t.test("10,000 simultaneous submissions at the database layer", async () => {
      const started = performance.now();
      const results = await Promise.allSettled(Array.from({ length: 10_000 }, async (_, i) =>
        (await store.allow("post:all-test", 300, 3600)) && store.insert({ ...base, text: `burst ${i}`, key: null })));
      const failed = results.filter((r) => r.status === "rejected").length;
      const stored = results.filter((r) => r.value).length;
      console.log(`BURST attempts=10000 stored=${stored} errors=${failed} seconds=${((performance.now() - started) / 1000).toFixed(1)}`);
      assert.equal(failed, 0);
      assert.equal(stored, 300);
    });
    await t.test("moderation queue drain with 8 workers, 200ms mock provider", async () => {
      await sql`DELETE FROM confessions`;
      for (let i = 0; i < 400; i++) await store.insert({ ...base, text: `drain ${i}`, key: null });
      const scores = Object.fromEntries(["sexual/minors", "harassment/threatening", "hate/threatening", "hate", "harassment", "sexual", "illicit/violent"].map((k) => [k, 0]));
      const provider = { name: "mock", classify: () => new Promise((r) => setTimeout(() => r({ scores }), 200)) };
      const started = performance.now();
      await Promise.all(Array.from({ length: 8 }, () => processQueue({ store, provider, limit: 400 })));
      const seconds = (performance.now() - started) / 1000;
      console.log(`DRAIN notes=400 workers=8 notes_per_second=${(400 / seconds).toFixed(1)}`);
      const [row] = await sql`SELECT COUNT(*)::int AS n FROM confessions WHERE status = 'approved' AND attempts = 1`;
      assert.equal(row.n, 400);
    });
  } finally {
    await migrator.end();
    await sql.end();
  }
});
