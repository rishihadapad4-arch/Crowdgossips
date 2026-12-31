import test from "node:test";
import assert from "node:assert/strict";
import { buildWallLayout } from "../src/lib/wall-layout.js";

const pieces = (n) => Array.from({ length: n }, (_, i) => ({ kind: "note", id: String(i + 1), data: { text: "x".repeat(i * 9) } }));

test("newest note is in the sharp middle layer", () => {
  assert.equal(buildWallLayout(pieces(40)).cells[0].depth, 1);
});
test("phone layout: one readable width, one layer, no overlapping cells", () => {
  const { cells } = buildWallLayout(pieces(30), { compact: true });
  assert.ok(cells.every((c) => c.width === 250 && c.depth === 1));
  for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) {
    assert.ok(Math.abs(a.x - b.x) >= 250 || Math.abs(a.y - b.y) >= 190, `${a.key} overlaps ${b.key}`);
  }
});
test("empty and single-note walls build", () => {
  assert.equal(buildWallLayout([]).cells.length, 0);
  assert.equal(buildWallLayout(pieces(1), { compact: true }).cells.length, 1);
});
