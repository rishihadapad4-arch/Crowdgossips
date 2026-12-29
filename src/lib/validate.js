import { isMood } from "./moods.js";

/** Pure server-side validation of a submitted note. */
export function validateNote(get) {
  const clean = (key) => String(get(key) ?? "").replace(/\u0000/g, "").replace(/\r\n/g, "\n").trim();
  const text = clean("text");
  const title = clean("title");
  const author = clean("author");
  const mood = isMood(clean("mood")) ? clean("mood") : "thought";
  const max = mood === "story" ? 4000 : 500;
  const fail = (message, field) => ({ error: { message, field } });

  if (text.length < 4) return fail("Write at least a few characters.", "text");
  if (text.length > max) return fail(`That's ${text.length} characters. The limit is ${max}.`, "text");
  if (title.length > 90) return fail("Keep the title under 90 characters.", "title");
  if (author.length > 40) return fail("Keep the pseudonym under 40 characters.", "author");
  return { note: { text, title, author: author || "Anonymous", mood } };
}
