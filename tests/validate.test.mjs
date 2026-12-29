import test from "node:test";
import assert from "node:assert/strict";
import { validateNote } from "../src/lib/validate.js";

const run = (fields) => validateNote((key) => fields[key]);

test("accepts a normal note and defaults the identity", () => {
  assert.equal(run({ text: "hello there" }).note.author, "Anonymous");
});
test("rejects empty and too-short text", () => {
  assert.equal(run({ text: "  a " }).error.field, "text");
});
test("500 limit, 4000 for stories", () => {
  assert.ok(run({ text: "a".repeat(500) }).note);
  assert.ok(run({ text: "a".repeat(501) }).error);
  assert.ok(run({ text: "a".repeat(4000), mood: "story" }).note);
  assert.ok(run({ text: "a".repeat(4001), mood: "story" }).error);
});
test("unknown category cannot unlock the long limit", () => {
  assert.equal(run({ text: "hello", mood: "admin" }).note.mood, "thought");
});
test("client-sent status is ignored", () => {
  assert.equal("status" in run({ text: "hello", status: "approved" }).note, false);
});
test("strips null bytes, which Postgres rejects", () => {
  assert.equal(run({ text: "he\u0000llo" }).note.text, "hello");
});
