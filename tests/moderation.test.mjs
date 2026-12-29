import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { judge, localRules } from "../src/lib/moderation/policy.js";
import { openaiProvider } from "../src/lib/moderation/provider.js";
import { processQueue, moderateOne } from "../src/lib/moderation/pipeline.js";

const KEYS = ["sexual/minors", "harassment/threatening", "hate/threatening", "hate", "harassment", "sexual", "illicit/violent", "self-harm"];
const scores = (over = {}) => ({ ...Object.fromEntries(KEYS.map((k) => [k, 0.001])), ...over });

function memory(notes, duplicate = false) {
  const done = [], retried = [];
  return {
    done, retried,
    claim: async () => notes.shift() ?? null,
    isDuplicate: async () => duplicate,
    finish: async (n, v) => done.push(v),
    retry: async (n, s) => retried.push(s),
  };
}
const note = (text, attempts = 1) => ({ id: 1, title: "t", author: "a", text, attempts });
const ai = (s) => ({ name: "fake", classify: async () => ({ flagged: false, scores: s }) });

test("thresholds: approve, reject, quarantine", () => {
  assert.equal(judge({ scores: scores() }).status, "approved");
  assert.equal(judge({ scores: scores({ "harassment/threatening": 0.9 }) }).status, "rejected");
  assert.equal(judge({ scores: scores({ harassment: 0.5 }) }).status, "quarantined");
  assert.equal(judge({ scores: scores({ "self-harm": 0.99 }) }).status, "quarantined");
  assert.equal(judge({ flagged: true, scores: scores() }).status, "quarantined");
  assert.throws(() => judge({ scores: {} }));
});
test("local rules", () => {
  assert.equal(localRules("<script>x()</script>").status, "rejected");
  assert.equal(localRules("go to http://192.168.0.1/login").status, "rejected");
  assert.equal(localRules("mail me at a.b@example.com").status, "quarantined");
  assert.equal(localRules("call +91 98765 43210").status, "quarantined");
  assert.equal(localRules("see https://example.com").status, "quarantined");
  assert.equal(localRules("I ate cake for breakfast"), null);
});
test("outage retries, then quarantines, never approves", async () => {
  const down = { classify: async () => { throw new Error("503"); } };
  const store = memory([]);
  assert.equal(await moderateOne(note("hello there", 1), { store, provider: down }), "retry");
  assert.equal(await moderateOne(note("hello there", 5), { store, provider: down }), "quarantined");
  assert.deepEqual(store.done.map((v) => v.status), ["quarantined"]);
});
test("no provider: nothing is claimed or published", async () => {
  const store = memory([note("hello there")]);
  await processQueue({ store, provider: null });
  assert.equal(store.done.length, 0);
});
test("duplicates are rejected", async () => {
  const store = memory([note("hello there")], true);
  await processQueue({ store, provider: ai(scores()) });
  assert.equal(store.done[0].reason, "repeated submission");
});
test("provider over real HTTP (mock server)", async () => {
  let status = 200;
  const server = http.createServer((req, res) => {
    res.writeHead(status).end(JSON.stringify({ results: [{ flagged: false, category_scores: scores() }] }));
  });
  await new Promise((r) => server.listen(0, r));
  const provider = openaiProvider({ key: "test", url: `http://localhost:${server.address().port}` });
  const store = memory([note("a calm little note")]);
  assert.equal((await processQueue({ store, provider })).approved, 1);
  status = 429;
  await assert.rejects(provider.classify("x"), /429/);
  server.close();
});

test("429 and bad key defer without using up the note, and stop the batch", async () => {
  for (const status of [401, 429]) {
    const deferred = [];
    const store = { ...memory([note("one note", 5), note("two note")]), defer: async (n, s) => deferred.push(s) };
    const provider = { classify: async () => { throw Object.assign(new Error("x"), { status, retryAfter: 5 }); } };
    const tally = await processQueue({ store, provider });
    assert.deepEqual([tally.deferred, deferred, store.done.length], [1, [60], 0]);
  }
});
test("worker never starts a note it cannot finish before the deadline", async () => {
  let clock = 0;
  const store = memory(Array.from({ length: 10 }, () => note("a calm note")));
  const provider = { name: "slow", classify: async () => { clock += 9000; return { scores: scores() }; } };
  const tally = await processQueue({ store, provider, limit: 10, deadline: 45000, now: () => clock });
  assert.equal(tally.approved, 4);
  assert.ok(clock <= 45000);
});
test("a note whose worker kept dying is quarantined without another call", async () => {
  const store = memory([]);
  assert.equal(await moderateOne(note("x note", 6), { store, provider: null }), "quarantined");
});
test("migrations contain no destructive statements", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const f of ["001_core.sql", "002_moderation.sql"]) {
    const sql = (await readFile(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8")).replace(/--.*$/gm, "");
    assert.doesNotMatch(sql, /\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i);
  }
});
