import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runModeration, store } from "@/lib/moderation/run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Retries the moderation queue. Closed unless CRON_SECRET is set and matches. */
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  const sent = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (!secret || sent.length !== want.length || !timingSafeEqual(sent, want)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const stopAt = Date.now() + 45_000;
  const total = { approved: 0, rejected: 0, quarantined: 0, retry: 0, deferred: 0 };
  while (Date.now() < stopAt) {
    const tally = await runModeration(10, stopAt - Date.now());
    for (const k of Object.keys(total)) total[k] += tally[k];
    if (tally.deferred || Object.values(tally).every((n) => n === 0)) break;
  }
  await store.prune();
  return NextResponse.json(total);
}
