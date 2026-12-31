<div align="center">

# GRID LORE, by CrowdGrid

**The internet has a lot to say.**

No accounts. Leave a note, find a story, drag through everybody else's.

[Next.js 16](https://nextjs.org) · [React 19](https://react.dev) · [Supabase Postgres](https://supabase.com) · [Tailwind CSS 4](https://tailwindcss.com)

</div>

---

## The wall

`/read` is not a scrolling list. It is an **infinite plane of paper** you drag
through in any direction.

- **Drag anywhere** to move. Let go and it carries, then settles.
- **Scroll or trackpad-swipe** to pan; **arrow keys** work too.
- **`/`** to search. Everything that doesn't match dims away, the wall flies to
  the first match on its own, and `‹` `›` (or `Enter`) step through the rest.
- There is **no zoom**. The scale is derived from the viewport once and left
  alone, which keeps the type crisp and the whole plane on the compositor.
- Leave it alone for a few seconds and it **drifts by itself**, like weather.
- Everything **fades with distance** — near the edges of your attention, paper
  dissolves back into the page.

Under it: one `requestAnimationFrame` loop that writes three transforms a frame,
per-note culling that only re-renders when the camera has actually travelled,
three parallax depth bands, and a deterministic scatter seeded from the note ids
so the layout is identical on the server and in every browser.

Nothing about it is a library. It's `src/lib/wall-layout.js` and
`src/components/wall/wall.js`.

## Running it

```bash
npm install
```

Copy `.env.example` to `.env.local` and fill it in:

```
DATABASE_URL="postgresql://postgres.PROJECT_REF:PASSWORD@POOLER_HOST:6543/postgres"
IP_SALT="any-long-random-string"
ADMIN_USER="admin"
ADMIN_PASSWORD="something-long"
```

Then:

```bash
npm run dev
```

Before the first run, apply `supabase/migrations/001_core.sql` then `002_moderation.sql`. The app never creates tables itself.
To start with something on the wall instead of an empty room:

```bash
npm run seed
```

It adds ninety confessions written for the project, already approved so they go
straight onto the wall. Running it again only inserts what is missing, so it is
safe to re-run after adding to `scripts/`. `npm run seed:clear` removes only the
seeded rows and never touches anything a real person wrote.

## Public API

`/api/confessions` returns approved notes only: a list (`limit`, `offset`, `search`), one note (`id`), or which of up to 500 ids are still approved (`ids`; the wall sends larger sets in batches of 500, and a failed batch removes nothing). Every response is `private, no-store, max-age=0`, so nothing is served from a browser or edge cache and every request reaches the database.

The `/` and `/read` pages are cached separately for up to 5 minutes. `/admin` actions and automated approvals clear that cache at once. After editing the database directly, use **Rebuild wall**. An open wall removes taken-down notes when **Latest Note** is pressed.

## Moderation

Every note is stored as `pending`. Local rules and then OpenAI's moderation API approve it, reject it, or quarantine it for you. Without `OPENAI_API_KEY`, or while the API is failing, notes stay unpublished. **Waiting** in `/admin` lists every unapproved note with its reason.

The queue runs after each submission, on a daily Vercel cron, and every minute (only when a note is due) through Supabase Cron, set up by `supabase/cron.sql`.

**`/admin`** is the desk. Sign in with `ADMIN_USER` / `ADMIN_PASSWORD` and you
get two lists — **Waiting** and **On the wall** — with the full text of each
note and three actions: put it on the wall, take it back down, or delete it for
good (behind a confirm). Every change invalidates the wall cache immediately,
so approving a note puts it up on the next page load.

Both lists are a **grid** that loads eighteen at a time and pulls the next page
as you reach the bottom, with shimmering placeholders while a page is in
flight. Fetched pages are held in memory and keyed to a generation counter, so
flipping between the two tabs is instant and the cache is dropped the moment
anything underneath changes.

The desk **updates itself**. An open tab polls a counts-only endpoint every six
seconds and pulls fresh rows only when the numbers actually move — in place,
without a page reload, so nobody loses their scroll position. If you are
scrolled down it offers the new arrival instead of moving things under your
cursor. A dot beside the heading shows the heartbeat is alive.

Both lists are **searchable** across title, body and signature, server-side and
reflected in the URL. **Rebuild wall** forces the wall cache to be rebuilt —
only needed if the database was changed from outside the app.

The session is a signed, http-only cookie that lasts 12 hours. It carries no
privileges of its own: every action re-checks the session server-side before
touching a row. Changing `ADMIN_PASSWORD` invalidates every existing session.

## Deploying

Do not merge to your live branch until the test workflow is green.

1. In Supabase, back up `confessions`. Run `supabase/verify.sql` and keep the result.
2. On GitHub, create a branch named `gridlore-test` from `main`.
3. On that branch, **first** add `.github/workflows/test.yml` by hand (copy it from the ZIP) and commit it. GitHub does not let the extract workflow create or change workflow files, so its push would be rejected otherwise.
4. Upload `GridLore-Supabase-Ready.zip` to the top level of that branch and run **Actions > Extract GridLore ZIP** on it. Then open a pull request into `main`: that runs the tests, using a temporary database and a mock moderation API.
5. When green, run `001_core.sql` then `002_moderation.sql` in Supabase, and `verify.sql` again. Results must match (unless notes arrived in between). The old live code keeps working after the migrations.
6. In Vercel set `DATABASE_URL` (transaction pooler), `IP_SALT`, `ADMIN_USER`, `ADMIN_PASSWORD` (long), `OPENAI_API_KEY`, `CRON_SECRET`. Do not set `OPENAI_BASE_URL` or `DATABASE_SSL`.
7. Merge into your live branch, then post one harmless note and check it appears.
8. **Required for retries:** follow the comments in `supabase/cron.sql` in the Supabase SQL Editor. Use your production URL (preview URLs can be login-protected). Then run the two "Check it" queries: a `200` status after a note is due means it works.

Function time limits used: 30 s for posting, 60 s for the retry route. Vercel Hobby with Fluid compute allows up to 300 s.

Vercel previews of the test branch may use your live database if the variables are shared with Preview.

Optionally set `NEXT_PUBLIC_SITE_URL` to your final domain (`https://example.com`)
so canonical URLs, the sitemap and social cards point at the right place. On
Vercel it is genuinely optional — the deployment domain is picked up on its own —
and anything that isn't a real URL is ignored with a warning rather than failing
the build.

## How it's built

| | |
|---|---|
| **Pages** | `/` home, `/read` the wall, `/write` compose, `/about` the only page that scrolls, `/admin` the moderation desk |
| **Data** | One `confessions` table on Supabase, reached with `postgres` through the transaction pooler |
| **Reads** | Server Components + `unstable_cache`, tagged `wall`, revalidated every 5 minutes |
| **Writes** | A React Server Action, then background moderation |
| **Moderation** | Automated, with quarantine for review at `/admin` |
| **Admin auth** | A single account from the environment, held in an HMAC-signed http-only cookie; no user table, no dependency |
| **Invalidation** | `revalidateTag("wall")` on every new confession, so the wall is rebuilt exactly when it changes and never otherwise |
| **Public API** | `GET /api/confessions?limit=&offset=&search=`, `private, no-store` (never cached) |
| **Abuse** | A honeypot field, length limits, and a fail-closed rate limits keyed on a salted hash of the IP |
| **Type** | Press Start 2P, Space Mono, Inter — self-hosted through `next/font` |
| **Art** | Grain, glow and every icon are SVG drawn in-repo; the pressed flowers are original artwork served through `next/image` |

### Privacy

Confessions are stored with no account, no email and no readable IP. The only
thing kept alongside a note is `sha256(IP_SALT + ip)`, which exists solely so
one person can't flood the wall, and which cannot be turned back into an address.

## Project layout

```
src/
├── app/
│   ├── page.js            home
│   ├── read/page.js       the wall
│   ├── write/page.js      compose
│   ├── about/page.js      the one page that scrolls
│   ├── admin/             the moderation desk
│   ├── api/confessions/   public read API
│   └── *.css              design tokens, wall, forms
├── components/
│   ├── wall/              wall engine, pinned pieces, reader
│   ├── marks.js           every icon, drawn here as SVG
│   ├── atmosphere.js      film grain + slow lights
│   └── compose.js         the writing sheet
└── lib/
    ├── db.js              Supabase client
    ├── moderation/        rules, provider, queue
    ├── confessions.js     cached queries
    ├── actions.js         the server action that writes
    ├── auth.js            the signed admin session
    ├── admin-actions.js   approve, take down, delete
    └── wall-layout.js     the scatter, tiling and culling maths
```

---

<div align="center">

Made by **[Faris Tahoor](https://github.com/farixdev)**

*Some things are too heavy to keep inside forever.*

</div>
