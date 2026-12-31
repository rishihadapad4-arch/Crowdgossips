/* Request-key lifecycle of the write form. Needs the built app on :3000 and a LOCAL database. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import postgres from "postgres";

assert.match(process.env.DATABASE_URL, /localhost|127\.0\.0\.1/, "local database only");
const sql = postgres(process.env.DATABASE_URL, { max: 1 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const stored = async () => (await sql`SELECT COUNT(*)::int AS n FROM confessions WHERE text LIKE 'KEYTEST%'`)[0].n;

try {
  await sql`DELETE FROM rate_limits`;
  await sql`DELETE FROM confessions WHERE text LIKE 'KEYTEST%'`;
  const context = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "10.6.6.6" } });
  const page = await context.newPage();
  const errors = [];
  const keys = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.method() !== "POST" || !r.headers()["next-action"]) return;
    keys.push(r.postDataBuffer().toString().match(/submissionKey"\r\n\r\n([^\r]*)/)?.[1]);
  });
  await page.goto("http://localhost:3000/write");
  await page.waitForLoadState("networkidle");
  const send = page.getByRole("button", { name: "Send note" });

  // A refused attempt, then a retry: same key, fields kept.
  await sql`INSERT INTO rate_limits (key, window_start, hits)
    VALUES ('post:all', to_timestamp(floor(extract(epoch FROM now()) / 60) * 60), 100000),
           ('post:all', to_timestamp(floor(extract(epoch FROM now()) / 60) * 60 + 60), 100000)`;
  await page.fill("#text", "KEYTEST first");
  for (let i = 0; i < 2; i++) {
    await send.click();
    await page.getByText("very busy").waitFor();
    await send.waitFor();
  }
  assert.equal(await page.inputValue("#text"), "KEYTEST first");
  await sql`DELETE FROM rate_limits`;
  await send.dblclick(); // a double submission
  await page.getByRole("button", { name: "Write another" }).waitFor();
  await page.waitForTimeout(1000);
  assert.match(keys[0], /^[0-9a-f-]{36}$/);
  assert.equal(new Set(keys).size, 1, `retries changed the key: ${keys}`);
  assert.equal(await stored(), 1);
  console.log(`PASS ${keys.length} attempts, one key, one stored note`);

  await page.getByRole("button", { name: "Write another" }).click();
  await page.fill("#text", "KEYTEST second");
  await send.click();
  await page.getByRole("button", { name: "Write another" }).waitFor();
  assert.notEqual(keys.at(-1), keys[0]);
  assert.equal(await stored(), 2);
  assert.deepEqual(errors, []);
  console.log("PASS a new note gets a new key");
} finally {
  await sql`DELETE FROM confessions WHERE text LIKE 'KEYTEST%'`;
  await sql`DELETE FROM rate_limits`;
  await browser.close();
  await sql.end();
}
