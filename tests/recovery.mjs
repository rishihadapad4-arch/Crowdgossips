/* Kills the running app mid-moderation, then lets ONLY pg_cron + pg_net recover it.
   Needs a built app, and local Postgres preloading pg_cron and pg_net. Takes ~3 minutes. */
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { createStore } from "../src/lib/moderation/store.js";

assert.match(process.env.DATABASE_URL, /localhost|127\.0\.0\.1/, "local database only");
const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const log = (text) => console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${text}`);

let hang = true, calls = 0;
const mock = http.createServer((req, res) => {
  calls += 1;
  if (hang) return;
  const scores = Object.fromEntries(["sexual/minors", "harassment/threatening", "hate/threatening", "hate", "harassment", "sexual", "illicit/violent"].map((k) => [k, 0]));
  res.end(JSON.stringify({ results: [{ flagged: false, category_scores: scores }] }));
});
await new Promise((r) => mock.listen(4010, r));
let app;
async function startApp() {
  app = spawn("node_modules/.bin/next", ["start"], { detached: true, stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    if (await fetch("http://localhost:3000/about").then((r) => r.ok, () => false)) return;
    await sleep(500);
  }
  throw new Error("app did not start");
}
const killApp = () => process.kill(-app.pid, "SIGKILL");
const note = async () => (await sql`SELECT status, attempts, extract(epoch FROM next_attempt_at - now())::int AS due_in FROM confessions`)[0];

try {
  await sql`TRUNCATE confessions, rate_limits`;
  await sql`CREATE SCHEMA IF NOT EXISTS vault`; // stand-in for Supabase Vault
  await sql`CREATE TABLE IF NOT EXISTS vault.decrypted_secrets (name text, decrypted_secret text)`;
  await sql`TRUNCATE vault.decrypted_secrets`;
  await sql`INSERT INTO vault.decrypted_secrets VALUES ('site_url', 'http://localhost:3000'), ('cron_secret', ${process.env.CRON_SECRET})`;

  await startApp();
  await createStore(sql).insert({ title: "t", text: "interrupted note", author: "a", mood: "thought", ipHash: null, contentHash: null, key: null });
  fetch("http://localhost:3000/api/cron/moderate", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }).catch(() => {});
  while (calls === 0) await sleep(100);
  killApp();
  const killed = await note();
  log(`app killed mid-job: status=${killed.status} attempts=${killed.attempts} due_in=${killed.due_in}s`);
  assert.equal(killed.status, "pending");
  assert.ok(killed.due_in > 60);

  hang = false;
  await sql.unsafe(await readFile("supabase/cron.sql", "utf8")).simple();
  await startApp();
  log("app restarted; test makes no further moderation calls");
  let row;
  while ((row = await note()).status === "pending" && Date.now() - started < 230_000) await sleep(2000);
  log(`status=${row.status} attempts=${row.attempts}`);
  assert.deepEqual([row.status, row.attempts], ["approved", 2]);
  await sleep(2000);
  const [response] = await sql`SELECT status_code FROM net._http_response ORDER BY created DESC LIMIT 1`;
  assert.equal(response.status_code, 200);
  log("PASS recovered by pg_cron + pg_net alone");
} finally {
  await sql`SELECT cron.unschedule(jobname) FROM cron.job`.catch(() => {});
  if (app) try { killApp(); } catch {}
  mock.close();
  await sql.end();
}
