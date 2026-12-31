# Development batch 01 (29 December 2026)

Base: rishihadapad4-arch/Crowdgossips, main, commit 393ca7e.

## CI fixes (31 December 2026)
The two lint errors GitHub Actions reported come from main at e790062, which has the new test.yml but the old source. The source fixes are in this ZIP (first made in batch 01).
- `src/app/admin/desk-list.js`: the ref is updated in an effect, not during render.
- `src/components/compose.js`: no effect or state for the request key. A new form sets it once; retries reuse it; "Write another" mounts a new form with a new key.
- New in this pass: `tests/compose-e2e.mjs` (key lifecycle), a workflow step for it, and a log step that no longer fails when `server.log` is missing.
- Files changed in this pass: `.github/workflows/test.yml`, `tests/compose-e2e.mjs`, `CHANGELOG.md`.
- Results: lint PASS; 34 of 34 tests PASS; build PASS (fonts from npm); wall, unpublish, write-form, end-to-end and empty-wall browser tests PASS. GitHub Actions itself NOT TESTED.

## Review correction 4: Latest Note race
- A note taken down between the newest-note request and the approval check could be re-added. The check now runs after that request and includes its id; a new note joins only when listed as approved.
- A late reply from an earlier, overlapping press is now ignored.
- Cost: the two requests run one after the other, so Latest takes one extra round trip.
- Modified: `src/components/wall/wall.js`, `tests/unpublish-e2e.mjs`.
- Results: lint PASS; 34 of 34 tests PASS; production build PASS (fonts from npm); wall, unpublish, end-to-end and empty-wall browser tests PASS. The race test failed before the fix.
- In the end-to-end run, the 1,000-submission burst stored 600: it crossed a one-minute boundary, and the cap is 300 per clock minute.
- Limits: a note taken down after the check answers stays until the next press. If the newest note is rejected by the check, Latest goes to the newest loaded note, not the server's next newest. NOT TESTED: GitHub Actions, Vercel, Supabase, real devices, a wall holding over 500 notes.

## Review correction 3
- Latest Note checks loaded ids in batches of 500 (new `src/lib/reconcile.js`). Before, ids past the first 500 would have been treated as removed.
- A failed or malformed batch changes nothing for its notes. The newest-note request can also fail without blocking the checks.
- README feature table no longer claims `stale-while-revalidate` for `/api/confessions`. The header of that name in `next.config.mjs` is for static artwork and is unchanged.
- Added `src/lib/reconcile.js`, `tests/reconcile.test.mjs`; modified `wall.js`, `README.md`, `tests/unpublish-e2e.mjs`.
- Results: lint PASS; 34 of 34 tests PASS; production build PASS (fonts from npm); wall, unpublish, end-to-end and empty-wall browser tests PASS.
- Covered: 1,201 ids in the function and against the running API; aborted and 503 requests in the browser. NOT TESTED: the wall UI holding more than 500 notes (a page loads 240, so it takes hundreds of new arrivals in one tab).

## Review correction 2
- Latest Note now checks every loaded note with `/api/confessions?ids=` and removes all that are no longer approved, including older ones. Before, it only caught notes newer than the newest.
- Removed notes leave a gap; other cards keep their positions until reload. A re-approved note returns on the next press. A brand-new note still re-arranges the grid.
- Notes found by earlier presses are no longer dropped when a newer one arrives.
- Regression test added to `tests/unpublish-e2e.mjs` (older note taken down, newer one remains); it failed before the fix.
- README documents the no-store API.
- Also modified: `src/lib/confessions.js`.

## Review corrections
- Test workflow moved from `ci/test.yml` to `.github/workflows/test.yml`; runs on pushes to main, pull requests and by hand. `extract.yml` is unchanged.
- `/api/confessions` now sends `private, no-store, max-age=0` on every response (list, search, single note, 404, 503). It was cacheable at the edge for 60 s plus 300 s stale. Every API request now reaches the database.
- New regression test `tests/unpublish-e2e.mjs`: admin Take down and Delete, then API, pages and Latest. It failed on the previous code and passes now.

## Changes
- **Latest Note** button: asks the public API (approved only) for the newest note, clears filters and search, and flies to it. "Latest" means newest by submission time.
- Older / newer buttons with a position counter, and Open. The current note is outlined.
- The wall opens centred on the newest note. Phones get a tighter one-note-wide grid with larger text and no idle drift.
- Random now picks within the selected category.
- Phone layout: 44 px controls, safe-area spacing, 16 px search text (avoids iOS focus zoom), side-by-side bars in landscape, dark bottom fade, no half-cut lines on cards.
- Fixed (existing bug): the wall re-centred on any state change, such as typing a search or opening a note.
- Fixed (existing lint errors): compose.js submission key, desk-list.js ref write.

## Files
Modified: src/components/wall/wall.js, src/lib/wall-layout.js, src/app/grid.css, src/components/compose.js, src/app/admin/desk-list.js, src/app/api/confessions/route.js, README.md
Added: .github/workflows/test.yml (moved from ci/test.yml, which is removed), tests/unpublish-e2e.mjs, tests/wall-layout.test.mjs, tests/wall-e2e.mjs, tests/wall-seed.sql, CHANGELOG.md

## Results (local: PostgreSQL 16, Chromium, mock moderation)
| Check | Result |
|---|---|
| npm run lint | PASS |
| npm test (34 tests, with TEST_DATABASE_URL) | PASS |
| npm run build | PASS, with Google Fonts swapped for the same fonts from npm (Google was unreachable) |
| tests/wall-e2e.mjs: 360x640, 375x812, 390x844, 430x932, 768x1024, 740x360, 1440x900 | PASS |
| Unpublished notes absent from pages, search and API | PASS |
| Note approved after page load found by Latest | PASS |
| Empty wall (built with an empty database) | PASS (separate run) |
| tests/unpublish-e2e.mjs | PASS |
| tests/e2e.mjs (posting, moderation, admin, 1,000 submissions) | PASS |
| API read load, 100 and 1,000 requests (uncached) | 0 errors, p95 235 ms and 1,966 ms on one CPU |
| Real iPhone or Android device, Safari | NOT TESTED (Chromium emulation only) |
| Vercel, your Supabase, real OpenAI | NOT TESTED |
| GitHub Actions workflow | NOT TESTED (YAML parses; its main commands were run locally) |

## Limitations
- The wall, its search and the older/newer buttons cover the newest 240 notes.
- A tab already open drops removed notes when Latest is pressed, not before.
- Removing a note directly in Supabase, not through /admin, can leave it on cached pages for about 5 minutes (use "Rebuild wall"). The API reflects it at once.
- A note approved late keeps its submission time, so it is not treated as newest if newer ones exist.
- Screen-reader and keyboard use of the new buttons was not audited.

## Manual actions
Add `.github/workflows/test.yml` to the target branch by hand BEFORE running the extract workflow: GitHub rejects workflow changes pushed with the Actions token. If `ci/test.yml` exists in the repo, delete it (extraction does not remove files).
No new environment variables, dependencies or database changes. Earlier setup (migrations, supabase/cron.sql) is unchanged.
