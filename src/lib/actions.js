"use server";

import { after } from "next/server";
import { validateNote } from "./validate";
import { CRISIS } from "./moderation/policy.js";
import { runModeration, store } from "./moderation/run";
import { clientHash, sha256 } from "./request";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message, field) {
  return { ok: false, message, field: field ?? null, id: null };
}

export async function submitConfession(_prevState, formData) {
  // Bots fill every field they can see; humans never see this one.
  if (String(formData.get("website") ?? "").trim()) {
    return fail("Something went wrong. Please try again.");
  }

  const { note: input, error } = validateNote((key) => formData.get(key));
  if (error) return fail(error.message, error.field);
  const { text, author, mood } = input;
  const title = input.title || firstLineOf(text);
  const rawKey = String(formData.get("submissionKey") ?? "");
  const key = UUID.test(rawKey) ? rawKey : null;

  try {
    const ipHash = await clientHash();
    // Fails closed: if these checks throw, nothing is written.
    if (!(await store.allow(`post:${ipHash}`, 5, 600))) {
      return fail("You've posted a few already. Try again in ten minutes.");
    }
    if (!(await store.allow("post:all", 300, 60))) {
      return fail("The grid is very busy. Please try again in a minute.");
    }
    const contentHash = sha256(text.toLowerCase().replace(/\s+/g, " "));
    const note = await store.insert({ title, text, author, mood, ipHash, contentHash, key });
    after(() => runModeration(3, 20_000).catch((e) => console.error("Moderation run failed:", e.message)));
    const support = CRISIS.test(text)
      ? " If you are in danger or thinking of ending your life, please contact local emergency services or a crisis line now, or tell someone you trust."
      : "";
    return { ok: true, message: `Received. It appears once it passes moderation.${support}`, field: null, id: note?.id ?? null };
  } catch (error) {
    console.error("submitConfession failed:", error.message);
    return fail("The grid couldn't take it. Try again in a moment.");
  }
}

function firstLineOf(text) {
  const line = text.split("\n").find((l) => l.trim().length > 0) ?? text;
  const clean = line.trim().replace(/\s+/g, " ");
  if (clean.length <= 52) return clean;
  const cut = clean.slice(0, 52);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
