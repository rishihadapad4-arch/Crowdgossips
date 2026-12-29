import { judge, localRules } from "./policy.js";

export const MAX_ATTEMPTS = 5;
const BACKOFF_SECONDS = [60, 300, 1800, 7200];

export async function moderateOne(note, { store, provider }) {
  const text = [note.title, note.author, note.text].join("\n");
  // A worker that was killed mid-note leaves it to be claimed again.
  if (note.attempts > MAX_ATTEMPTS) {
    await store.finish(note, { status: "quarantined", reason: "moderation failed", meta: {} });
    return "quarantined";
  }
  try {
    let verdict = (await store.isDuplicate(note)) ? { status: "rejected", reason: "repeated submission" } : localRules(text);
    let meta = { source: "rules" };
    if (!verdict) {
      const result = await provider.classify(text);
      verdict = judge(result);
      meta = { source: provider.name, scores: result.scores };
    }
    await store.finish(note, { ...verdict, meta });
    return verdict.status;
  } catch (error) {
    // Rate limit or bad key is not the note's fault: keep its attempts.
    if ([401, 403, 429].includes(error.status)) {
      await store.defer(note, Math.min(Math.max(error.retryAfter ?? 900, 60), 86400));
      return "deferred";
    }
    if (note.attempts >= MAX_ATTEMPTS) {
      await store.finish(note, { status: "quarantined", reason: "moderation failed", meta: { error: error.message } });
      return "quarantined";
    }
    await store.retry(note, BACKOFF_SECONDS[note.attempts - 1] ?? 7200);
    return "retry";
  }
}

/** Longest one note can take: the provider timeout plus database calls. */
export const NOTE_BUDGET_MS = 10_000;

/** Works through due notes, never starting one it may not have time to finish. */
export async function processQueue({ store, provider, limit = 5, deadline = Infinity, now = Date.now }) {
  const tally = { approved: 0, rejected: 0, quarantined: 0, retry: 0, deferred: 0 };
  if (!provider) return tally;
  for (let i = 0; i < limit && now() + NOTE_BUDGET_MS <= deadline; i += 1) {
    const note = await store.claim();
    if (!note) break;
    const outcome = await moderateOne(note, { store, provider });
    tally[outcome] += 1;
    if (outcome === "deferred") break;
  }
  return tally;
}
