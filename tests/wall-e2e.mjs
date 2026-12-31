/* Wall behaviour in a real browser. Needs a LOCAL database (it is wiped at the end),
   loaded with tests/wall-seed.sql BEFORE `npm run build` (the wall page is cached),
   and the built app on :3000. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import postgres from "postgres";

assert.match(process.env.DATABASE_URL, /localhost|127\.0\.0\.1/, "local database only");
const sql = postgres(process.env.DATABASE_URL, { max: 1 });
const BASE = "http://localhost:3000";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const pass = (t) => console.log(`PASS ${t}`);
const add = (title, status, mood, hoursAgo) => sql`
  INSERT INTO confessions (title, text, author, mood, status, "createdAt")
  VALUES (${title}, ${title + " body text for the wall"}, 'Anonymous', ${mood}, ${status}, now() - make_interval(hours => ${hoursAgo}::int))`;

/** Is a note with this text entirely inside the window and clear of the controls? */
const inView = (page, text) => page.evaluate((t) => [...document.querySelectorAll(".wall-item .gl-win")].some((el) => {
  if (!el.textContent.includes(t)) return false;
  const r = el.getBoundingClientRect();
  const top = document.querySelector(".gl-filters")?.getBoundingClientRect().bottom ?? 0;
  const bottom = document.querySelector(".gl-stepper").getBoundingClientRect().top;
  return r.left >= 0 && r.right <= innerWidth && r.top >= top && r.bottom <= bottom;
}), text);
const settle = (page) => page.waitForTimeout(1600);

try {
  for (const [width, height] of [[360, 640], [375, 812], [390, 844], [430, 932], [768, 1024], [740, 360], [1440, 900]]) {
    const phone = width < 800;
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${BASE}/read`);
    await page.waitForSelector(".wall-item");
    await settle(page);
    assert.ok(await inView(page, "Note12"), `newest not fully visible on load at ${width}x${height}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "horizontal overflow");
    for (const sel of [".gl-stepper", ".wall-dock"]) {
      const b = await page.locator(sel).boundingBox();
      assert.ok(b.x >= 0 && b.x + b.width <= width && b.y + b.height <= height, `${sel} off screen at ${width}`);
    }
    const sizes = await page.locator(".gl-stepper button").evaluateAll((els) => els.map((e) => Math.min(e.offsetWidth, e.offsetHeight)));
    assert.ok(sizes.every((s) => s >= 44), "small touch target");

    // Drag (real touch events on phones), then Latest brings the newest back.
    if (phone) {
      const cdp = await context.newCDPSession(page);
      const at = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      await at("touchStart", width - 40, height * 0.5);
      for (let i = 1; i <= 10; i++) await at("touchMove", width - 40 - i * (width / 14), height * 0.5 - i * 6);
      await at("touchEnd");
    } else {
      await page.mouse.move(900, 450); await page.mouse.down(); await page.mouse.move(200, 200, { steps: 12 }); await page.mouse.up();
    }
    await settle(page);
    assert.equal(await page.locator(".reader-sheet").count(), 0, "a drag opened a note");
    assert.equal(await page.evaluate(() => scrollY + scrollX), 0, "page scrolled while dragging");
    await page.getByRole("button", { name: "Latest Note" }).click();
    await settle(page);
    assert.ok(await inView(page, "Note12"), `Latest did not focus newest at ${width}`);

    await page.getByRole("button", { name: "Older note" }).click();
    await settle(page);
    assert.ok(await inView(page, "Note11"), "Older");
    await page.getByRole("button", { name: "Newer note" }).click();
    await settle(page);
    assert.ok(await inView(page, "Note12"), "Newer");

    // Category filter, then random inside it, then Latest clears the filter.
    await page.getByRole("button", { name: "Spill the tea" }).click();
    await settle(page);
    assert.ok(await inView(page, "Note11"), "filter shows newest of category");
    assert.equal(await page.getByRole("status").first().innerText(), "1/6");
    for (let i = 0; i < 4; i++) {
      await page.getByRole("button", { name: "⚄ Random" }).click();
      const text = await page.locator(".reader-sheet").innerText();
      assert.match(text, /Note(1|3|5|7|9|11) /, "random ignored the filter");
      await page.keyboard.press("Escape");
      await page.locator(".reader-sheet").waitFor({ state: "detached" });
    }
    await page.getByRole("button", { name: "Latest Note" }).click();
    await settle(page);
    assert.ok(await inView(page, "Note12"), "Latest after filter");

    await page.getByRole("button", { name: "Search the wall" }).click();
    await page.getByRole("textbox", { name: "Search the wall" }).fill("Note3 ");
    await page.getByRole("textbox", { name: "Search the wall" }).fill("Note3 body");
    await page.waitForTimeout(2500);
    assert.ok(await inView(page, "Note3 body"), "search did not fly to the match");
    const dock = await page.locator(".wall-dock").boundingBox();
    assert.ok(dock.x >= 0 && dock.x + dock.width <= width, "open search overflows");

    assert.doesNotMatch(await page.content(), /SECRET/);
    assert.deepEqual(errors, []);
    if (process.env.SHOTS) {
      await page.reload(); await page.waitForSelector(".wall-item"); await settle(page);
      await page.screenshot({ path: `${process.env.SHOTS}/wall-${width}x${height}.png` });
    }
    pass(`${width}x${height}: initial view, drag, latest, older/newer, filter, random, search, layout`);
    await context.close();
  }

  const hidden = await sql`SELECT id FROM confessions WHERE status <> 'approved'`;
  for (const { id } of hidden) assert.equal((await fetch(`${BASE}/api/confessions?id=${id}`)).status, 404);
  for (const path of ["/", "/read", "/api/confessions?limit=100", "/api/confessions?search=SECRET"]) {
    assert.doesNotMatch((await (await fetch(BASE + path)).text()).replace(/"search=SECRET"/g, ""), /SECRET(PENDING|QUARANTINE|REJECTED)/, path);
  }
  pass("pending, quarantined and rejected notes are not reachable");

  // A note approved after the page was built is found by the button.
  const page = await browser.newPage();
  await page.goto(`${BASE}/read`);
  await page.waitForSelector(".wall-item");
  await add("JUSTAPPROVED", "approved", "story", 0);
  await page.getByRole("button", { name: "Latest Note" }).click();
  await settle(page);
  assert.ok(await inView(page, "JUSTAPPROVED"), "newly approved note not found");
  pass("Latest finds a note approved after page load");

  await sql`TRUNCATE confessions`;
  const empty = await browser.newPage({ viewport: { width: 360, height: 640 } });
  await empty.route("**/api/confessions?limit=1", (r) => r.fulfill({ json: { data: [] } }));
  await empty.goto(`${BASE}/read`);
  if (await empty.locator(".wall-empty").count()) {
    await empty.getByRole("button", { name: "Latest Note" }).click();
    await empty.getByText("No notes yet").waitFor();
    pass("empty wall handled");
  } else console.log("SKIP empty wall (page still cached)");
} finally {
  await browser.close();
  await sql.end();
}
