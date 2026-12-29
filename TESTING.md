# Test report (29 December 2026)

Run locally: PostgreSQL 16, one CPU, production build of the app. Google Fonts was unreachable, so fonts were stubbed in a throwaway copy. Moderation used a mock API.

| Item | Result | Evidence |
|---|---|---|
| 25 unit and database tests | PASS | `npm test` with TEST_DATABASE_URL |
| Both migrations, legacy rows and statuses unchanged, re-runnable | PASS | local PostgreSQL, not your Supabase |
| Interrupted job: lease, reclaim, stale worker ignored, quarantine after 5 | PASS | database test |
| App killed mid-moderation, recovered by pg_cron + pg_net only | PASS | tests/recovery.mjs: approved 177 s after the kill (attempt 2) |
| 429 / bad key keep the note queued | PASS | unit test |
| Production build | PASS | fonts stubbed |
| Posting, verdicts, wall, admin login and lockout, rate limit | PASS | tests/e2e.mjs in Chromium |
| 50 simultaneous duplicates | PASS | 1 stored |
| 1,000 simultaneous submissions through the app | PASS | 0 HTTP errors, 300 stored (the cap), rest refused, 9.1 s |
| 10,000 submissions, database layer only | PASS | 0 errors, 300 stored, 3.5 s |
| Moderation throughput, 200 ms mock, 8 workers | 39 notes/s | not OpenAI speed |
| Read load, 100 / 1,000 / 10,000 simultaneous requests | 0 errors | p95 at 10,000: 8.3 to 14.0 s. Slow. |
| Vercel limits | CHECKED IN DOCS | Hobby Fluid: 300 s default and max (vercel.com/docs/functions/configuring-functions/duration). Not observed on your project |
| `after()` and time limits on Vercel | NOT TESTED | needs a deployment |
| Supabase Cron, Vault, network to Vercel | NOT TESTED | Vault was a stand-in table |
| Real OpenAI API | NOT TESTED | needs your key |
| Your Supabase data | NOT TESTED | use supabase/verify.sql |
| GitHub Actions workflow | NOT TESTED | same commands run locally; recovery test is not in it (needs the extensions) |
| 10,000-user capacity | NOT DEMONSTRATED | |

## Retry behaviour
A claimed note is leased for 2 minutes. If the worker dies, it becomes due again and the next minute's cron call takes it, normally within about 3 minutes. Failures back off 1 min, 5 min, 30 min, 2 h, then quarantine. Rate limits and bad keys wait 15 minutes (or the provider's Retry-After) without using an attempt.
Retries depend on `supabase/cron.sql` being set up. Without it only new posts and the daily Vercel cron move the queue.
