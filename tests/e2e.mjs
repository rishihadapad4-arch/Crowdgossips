/* Drives the BUILT app against a local Postgres, with a mock moderation API.
   Needs: the app on :3000, Playwright, and the env in .github/workflows/test.yml. */
import assert from "node:assert/strict";
import http from "node:http";
import { chromium } from "playwright";
import postgres from "postgres";

const BASE = "http://localhost:3000";
const { DATABASE_URL, ADMIN_USER, ADMIN_PASSWORD, CRON_SECRET } = process.env;
assert.match(DATABASE_URL, /localhost|127\.0\.0\.1/, "local database only");
const sql = postgres(DATABASE_URL, { max: 2 });

const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const { input } = JSON.parse(body);
    if (input.includes("OUTAGE")) return res.writeHead(500).end();
    const scores = Object.fromEntries(["sexual/minors", "harassment/threatening", "hate/threatening", "hate", "harassment", "sexual", "illicit/violent"].map((k) => [k, 0]));
    if (input.includes("THREAT")) scores["harassment/threatening"] = 0.99;
    if (input.includes("UNSURE")) scores.harassment = 0.5;
    res.end(JSON.stringify({ results: [{ flagged: false, category_scores: scores }] }));
  });
});
await new Promise((r) => mock.listen(4010, r));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
let ip = 0;
const open = async (path, address = `10.0.0.${++ip}`) => {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": address }, viewport: { width: 375, height: 740 } });
  const page = await context.newPage();
  await page.goto(BASE + path);
  await page.waitForLoadState("networkidle");
  return page;
};
const until = async (check, label) => {
  for (let i = 0; i < 60; i++) {
    if (await check()) return console.log(`PASS ${label}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`FAIL ${label}`);
};
const statusOf = async (text) => (await sql`SELECT status, attempts FROM confessions WHERE text = ${text}`)[0];
const isPublic = async (text) => (await (await fetch(`${BASE}/api/confessions?search=${encodeURIComponent(text)}`)).json()).total > 0;
let captured;
async function submit(text, address) {
  const page = await open("/write", address);
  page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) captured = r; });
  await page.fill("#text", text);
  await page.getByRole("button", { name: "Send note" }).click();
  await page.getByText(/Received\.|You've posted a few/).first().waitFor();
  return page;
}

try {
  await submit("a perfectly calm note");
  await until(async () => (await statusOf("a perfectly calm note"))?.status === "approved", "safe note auto-approved");
  await until(() => isPublic("a perfectly calm note"), "approved note in public API");
  await until(async () => (await (await fetch(`${BASE}/read`)).text()).includes("a perfectly calm note"), "approved note on the wall page (cache invalidated)");
  for (const [text, status] of [["THREAT sample note", "rejected"], ["UNSURE sample note", "quarantined"]]) {
    await submit(text);
    await until(async () => (await statusOf(text))?.status === status, `${status} verdict stored`);
    assert.equal(await isPublic(text), false);
  }
  await submit("OUTAGE sample note");
  await until(async () => (await statusOf("OUTAGE sample note"))?.attempts >= 1, "outage attempted");
  assert.equal((await statusOf("OUTAGE sample note")).status, "pending");
  assert.equal(await isPublic("OUTAGE sample note"), false);
  console.log("PASS outage leaves the note unpublished");

  for (let i = 0; i < 6; i++) await submit(`limit check number ${i}`, "10.9.9.9");
  assert.equal(await statusOf("limit check number 5"), undefined);
  console.log("PASS sixth post from one address refused");

  assert.equal((await fetch(`${BASE}/api/admin/notes`)).status, 401);
  assert.equal((await fetch(`${BASE}/api/cron/moderate`)).status, 401);
  assert.equal((await fetch(`${BASE}/api/cron/moderate`, { headers: { authorization: `Bearer ${CRON_SECRET}` } })).status, 200);
  console.log("PASS admin API and cron reject anonymous calls");

  const signIn = async (page, password) => {
    await page.fill("#user", ADMIN_USER);
    await page.fill("#password", password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("button", { name: "Sign in" }).or(page.getByText("Waiting").first()).first().waitFor();
    await page.waitForTimeout(1200);
  };
  const attacker = await open("/admin", "10.8.8.8");
  for (let i = 0; i < 5; i++) await signIn(attacker, "wrong");
  await signIn(attacker, ADMIN_PASSWORD);
  await attacker.getByText("Too many attempts").waitFor();
  console.log("PASS login locked after five attempts");
  const admin = await open("/admin");
  await signIn(admin, ADMIN_PASSWORD);
  await admin.getByText("UNSURE sample note").first().waitFor();
  console.log("PASS admin signs in and sees quarantined note");

  // Replay the real server action to test simultaneous submissions.
  await sql`DELETE FROM rate_limits`;
  const headers = await captured.allHeaders();
  for (const name of Object.keys(headers)) if (name.startsWith(":") || ["host", "content-length", "connection"].includes(name)) delete headers[name];
  const body = captured.postDataBuffer().toString();
  const oldKey = body.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)[0];
  const count = async () => (await sql`SELECT COUNT(*)::int AS n FROM confessions`)[0].n;
  async function burst(n, unique, label) {
    const before = await count();
    const started = performance.now();
    const key = crypto.randomUUID();
    const results = await Promise.all(Array.from({ length: n }, (_, i) =>
      fetch(`${BASE}/write`, { method: "POST", body: body.replace(oldKey, unique ? crypto.randomUUID() : key),
        headers: { ...headers, "x-real-ip": `172.${unique ? 16 : 17}.${i >> 8}.${i & 255}` } })
        .then(async (r) => { await r.arrayBuffer(); return r.ok; }, () => false)));
    const stored = (await count()) - before;
    console.log(`SUBMIT ${label} attempts=${n} http_errors=${results.filter((ok) => !ok).length} stored=${stored} seconds=${((performance.now() - started) / 1000).toFixed(1)}`);
    return stored;
  }
  assert.equal(await burst(50, false, "same-key"), 1);
  console.log("PASS simultaneous duplicates stored once");
  await sql`DELETE FROM rate_limits`;
  const stored = await burst(Number(process.env.SUBMITS ?? 1000), true, "unique");
  assert.ok(stored > 0 && stored <= 600, "global cap (300 a minute) not enforced");
} finally {
  await browser.close();
  await sql.end();
  mock.close();
}
