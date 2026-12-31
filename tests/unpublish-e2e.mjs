/* Unpublished and deleted notes must disappear at once, through the real admin UI.
   Needs the built app on :3000, a LOCAL database and the admin env vars. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import postgres from "postgres";
import { checkApproved } from "../src/lib/reconcile.js";

const { DATABASE_URL, ADMIN_USER, ADMIN_PASSWORD } = process.env;
assert.match(DATABASE_URL, /localhost|127\.0\.0\.1/, "local database only");
const sql = postgres(DATABASE_URL, { max: 1 });
const BASE = "http://localhost:3000";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const api = async (query) => {
  const res = await fetch(`${BASE}/api/confessions${query}`);
  const cache = res.headers.get("cache-control") ?? "";
  assert.match(cache, /no-store/, `${query} (${res.status}) is cacheable: ${cache}`);
  assert.doesNotMatch(cache, /s-maxage|stale-while-revalidate|public/, cache);
  return { status: res.status, body: await res.text() };
};
const html = async (path) => (await fetch(BASE + path)).text();
const add = async (title) => (await sql`
  INSERT INTO confessions (title, text, mood, status, "createdAt")
  VALUES (${title}, ${title + " body"}, 'tea', 'approved', now() + interval '1 minute' * ${title.endsWith("B") ? 2 : 1})
  RETURNING id`)[0].id;

try {
  await sql`DELETE FROM rate_limits`;
  await sql`DELETE FROM confessions WHERE title LIKE 'STALE%'`;
  const down = await add("STALE-A");
  const gone = await add("STALE-B");

  const admin = await (await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "10.7.7.7" } })).newPage();
  await admin.goto(`${BASE}/admin`);
  await admin.fill("#user", ADMIN_USER);
  await admin.fill("#password", ADMIN_PASSWORD);
  await admin.getByRole("button", { name: "Sign in" }).click();
  await admin.getByRole("button", { name: "Rebuild wall" }).click();
  await admin.waitForTimeout(1500);

  // Visit everything first, so any cache is warm.
  for (const id of [down, gone]) assert.equal((await api(`?id=${id}`)).status, 200);
  for (const query of ["?limit=1", "?limit=100", "?search=STALE"]) assert.match((await api(query)).body, /STALE-/);
  for (const path of ["/", "/read"]) assert.match(await html(path), /STALE-B/, path);
  const visitor = await browser.newPage();
  await visitor.goto(`${BASE}/read`);
  await visitor.waitForSelector(".wall-item");

  await admin.goto(`${BASE}/admin?view=wall`);
  const card = (title) => admin.locator("li").filter({ hasText: `${title} body` });
  await card("STALE-B").getByRole("button", { name: "Delete", exact: true }).click();
  await card("STALE-B").getByRole("button", { name: "Delete for good" }).click();
  await card("STALE-B").waitFor({ state: "detached" });
  await card("STALE-A").getByRole("button", { name: "Take it down" }).click();
  await card("STALE-A").waitFor({ state: "detached" });

  for (const id of [down, gone]) assert.equal((await api(`?id=${id}`)).status, 404);
  for (const query of ["?limit=1", "?limit=100", "?search=STALE"]) assert.doesNotMatch((await api(query)).body, /STALE-/);
  for (const path of ["/", "/read", `/read?note=${down}`]) assert.doesNotMatch(await html(path), /STALE-/, path);
  console.log("PASS unpublished and deleted notes leave the API and pages immediately");

  // A tab opened before the removal must not be sent to the removed note.
  await visitor.getByRole("button", { name: "Latest Note" }).click();
  await visitor.waitForTimeout(1800);
  assert.doesNotMatch((await visitor.locator(".wall-item").allInnerTexts()).join(), /STALE-/);
  console.log("PASS Latest drops removed notes from an already open wall");

  // An OLDER note is taken down while a newer approved note remains.
  await sql`DELETE FROM confessions WHERE title LIKE 'STALE%'`;
  await add("STALE-KEEP");
  const [{ id: old }] = await sql`
    INSERT INTO confessions (title, text, mood, status, "createdAt")
    VALUES ('STALE-OLD', 'STALE-OLD body', 'tea', 'approved', now() - interval '30 days') RETURNING id`;
  await admin.goto(`${BASE}/admin`);
  await admin.getByRole("button", { name: "Rebuild wall" }).click();
  await admin.waitForTimeout(1500);

  const open = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
  await open.goto(`${BASE}/read`);
  await open.waitForSelector(".wall-item");
  const latest = async () => {
    await open.getByRole("button", { name: "Latest Note" }).click();
    await open.waitForTimeout(1800);
  };
  /** World position of every rendered card, keyed by its note text. */
  const cards = () => open.locator(".wall-item").evaluateAll((els) => Object.fromEntries(els.map((e) => {
    const at = ["left", "top", "transform", "width"].map((p) => e.style.getPropertyValue(p)).join("|");
    return [`${e.querySelector(".gl-text").textContent}@${at}`, at];
  })));
  await latest();
  const before = await cards();
  assert.ok(Object.keys(before).some((k) => k.startsWith("STALE-OLD body@")), "older note was never on the wall");
  assert.ok(Object.values(before).every((v) => v.replaceAll("|", "")), "no positions captured");

  await admin.goto(`${BASE}/admin?view=wall`);
  await card("STALE-OLD").getByRole("button", { name: "Take it down" }).click();
  await card("STALE-OLD").waitFor({ state: "detached" });

  await latest();
  const after = await cards();
  assert.ok(!Object.keys(after).some((k) => k.startsWith("STALE-OLD body@")), "older removed note still on the wall");
  const expected = Object.keys(before).filter((k) => !k.startsWith("STALE-OLD body@")).sort();
  assert.deepEqual(Object.keys(after).sort(), expected, "remaining cards moved or vanished");
  console.log(`PASS older note removed from an open wall; ${expected.length} other cards unmoved`);

  assert.deepEqual(JSON.parse((await api(`?ids=${old}`)).body), { approved: [] });

  // Approved again: Latest brings it back where it was.
  await sql`UPDATE confessions SET status = 'approved' WHERE id = ${old}`;
  await latest();
  assert.deepEqual(Object.keys(await cards()).sort(), Object.keys(before).sort());
  console.log("PASS re-approved note returns to its place");

  // Network failure: nothing may be removed. It goes once the check gets through.
  await admin.goto(`${BASE}/admin?view=wall`);
  await card("STALE-OLD").getByRole("button", { name: "Take it down" }).click();
  await card("STALE-OLD").waitFor({ state: "detached" });
  const hasOld = async () => Object.keys(await cards()).some((k) => k.startsWith("STALE-OLD body@"));
  for (const fail of [(route) => route.abort(), (route) => route.fulfill({ status: 503, body: "{}" })]) {
    await open.route("**/api/confessions?ids=*", fail);
    await latest();
    assert.ok(await hasOld(), "a failed check removed a note");
    await open.unroute("**/api/confessions?ids=*");
  }
  await latest();
  assert.equal(await hasOld(), false);
  console.log("PASS failed checks remove nothing; the next good check does");

  // Race: a note is taken down after ?limit=1 returns it, before the approval check.
  const publish = async (title, hours) => (await sql`
    INSERT INTO confessions (title, text, mood, status, "createdAt")
    VALUES (${title}, ${title + " body"}, 'tea', 'approved', now() + make_interval(hours => ${hours}::int)) RETURNING id`)[0].id;
  const unpublish = (id) => sql`UPDATE confessions SET status = 'pending' WHERE id = ${id}`;
  const onWall = async (title) => Object.keys(await cards()).some((k) => k.startsWith(`${title} body@`));
  const afterNewest = (act) => open.route("**/api/confessions?limit=1", async (route) => {
    const response = await route.fetch();
    await act();
    await route.fulfill({ response });
  });
  const clear = () => open.unroute("**/api/confessions?limit=1");

  const racing = await publish("STALE-RACE", 1);
  await afterNewest(() => unpublish(racing));
  await latest();
  assert.equal(await onWall("STALE-RACE"), false, "a note unpublished mid-request was added");
  assert.ok(await onWall("STALE-KEEP"), "a valid note was lost");
  await clear();

  // Same race for a note that is already on the wall.
  await sql`UPDATE confessions SET status = 'approved' WHERE id = ${racing}`;
  await latest();
  assert.ok(await onWall("STALE-RACE"));
  await afterNewest(() => unpublish(racing));
  await latest();
  assert.equal(await onWall("STALE-RACE"), false, "a loaded note unpublished mid-request stayed");
  await clear();
  console.log("PASS a note unpublished between the two requests is never shown");

  // Approval can't be confirmed: the new note is not introduced, loaded ones stay.
  await publish("STALE-UNSURE", 2);
  await open.route("**/api/confessions?ids=*", (route) => route.abort());
  await latest();
  assert.equal(await onWall("STALE-UNSURE"), false, "an unconfirmed note was added");
  assert.ok(await onWall("STALE-KEEP"));
  await open.unroute("**/api/confessions?ids=*");
  await latest();
  assert.ok(await onWall("STALE-UNSURE"));
  console.log("PASS an unconfirmed new note waits for a successful check");

  // Two presses overlap: the slow, older answer must not undo the newer one.
  const slow = await publish("STALE-SLOW", 3);
  await latest();
  let release, held;
  const holding = new Promise((r) => (held = r));
  await open.route("**/api/confessions?ids=*", async (route) => {
    const response = await route.fetch(); // answered while still approved
    await new Promise((r) => ((release = r), held()));
    await route.fulfill({ response });
  }, { times: 1 });
  await open.getByRole("button", { name: "Latest Note" }).click();
  await holding;
  await unpublish(slow);
  await latest();
  release();
  await open.waitForTimeout(1800);
  assert.equal(await onWall("STALE-SLOW"), false, "a stale response brought a removed note back");
  console.log("PASS a late older response is ignored");

  // More than 500 ids against the real API.
  const rows = await sql`
    INSERT INTO confessions (title, text, mood, status)
    SELECT 'STALE-BULK', 'STALE-BULK ' || i, 'tea', 'approved' FROM generate_series(1, 1201) i RETURNING id`;
  const ids = rows.map((r) => r.id);
  const pulled = [ids[0], ids[499], ids[500], ids[1000], ids[1200]];
  await sql`UPDATE confessions SET status = 'pending' WHERE id IN ${sql(pulled)}`;
  let requests = 0;
  const result = await checkApproved(ids, (url, options) => ((requests += 1), fetch(BASE + url, options)));
  assert.deepEqual([requests, result.failed, result.approved.size], [3, 0, 1196]);
  assert.deepEqual([...result.gone].sort((a, b) => a - b), [...pulled].sort((a, b) => a - b));
  console.log("PASS 1,201 ids checked in 3 batches against the running API");
} finally {
  await sql`DELETE FROM confessions WHERE title LIKE 'STALE%'`;
  await browser.close();
  await sql.end();
}
