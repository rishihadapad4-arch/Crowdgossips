import { revalidateTag } from "next/cache";
import { sql } from "../db";
import { WALL_TAG } from "../confessions";
import { createStore } from "./store.js";
import { processQueue } from "./pipeline.js";
import { providerFromEnv } from "./provider.js";

export const store = createStore(sql);

export async function runModeration(limit, budgetMs) {
  const deadline = Date.now() + budgetMs;
  const tally = await processQueue({ store, provider: providerFromEnv(), limit, deadline });
  if (tally.approved) revalidateTag(WALL_TAG, { expire: 0 });
  return tally;
}
