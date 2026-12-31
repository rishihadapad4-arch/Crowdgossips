import test from "node:test";
import assert from "node:assert/strict";
import { checkApproved } from "../src/lib/reconcile.js";

const ids = Array.from({ length: 1201 }, (_, i) => i + 1);
const down = new Set([1, 500, 501, 1000, 1201]);

/** A fake API. `fail` picks, per batch, how that request goes wrong. */
function api(fail = () => null) {
  const sizes = [];
  const fetcher = async (url) => {
    const batch = url.split("ids=")[1].split(",").map(Number);
    const mode = fail(batch);
    sizes.push(batch.length);
    if (mode === "network") throw new TypeError("offline");
    if (mode === "500") return { ok: false, json: async () => ({ approved: [] }) };
    if (mode === "badjson") return { ok: true, json: async () => JSON.parse("<") };
    if (mode === "shape") return { ok: true, json: async () => ({ error: "x" }) };
    return { ok: true, json: async () => ({ approved: batch.slice(0, 500).filter((id) => !down.has(id)) }) };
  };
  return { fetcher, sizes };
}

test("more than 500 ids go in batches and only unapproved ones are gone", async () => {
  const { fetcher, sizes } = api();
  const result = await checkApproved(ids, fetcher);
  assert.deepEqual(sizes.sort((a, b) => b - a), [500, 500, 201]);
  assert.deepEqual([...result.gone].sort((a, b) => a - b), [...down]);
  assert.equal(result.approved.size, 1196);
});
for (const mode of ["network", "500", "badjson", "shape"]) {
  test(`a batch failing with ${mode} removes none of its notes`, async () => {
    const result = await checkApproved(ids, api((batch) => (batch[0] === 501 ? mode : null)).fetcher);
    assert.equal(result.failed, 1);
    assert.deepEqual([...result.gone].sort((a, b) => a - b), [1, 500, 1201]);
    assert.ok(!result.approved.has(600) && !result.gone.has(600));
  });
}
test("every batch failing changes nothing; no ids means no requests", async () => {
  const all = await checkApproved(ids, api(() => "network").fetcher);
  assert.deepEqual([all.gone.size, all.approved.size, all.failed], [0, 0, 3]);
  const none = api();
  await checkApproved([], none.fetcher);
  assert.equal(none.sizes.length, 0);
});
