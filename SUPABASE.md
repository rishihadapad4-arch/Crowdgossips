# Run GRID LORE on Supabase

1. Create a Supabase project. Copy the Transaction pooler string from Connect.
2. Copy `.env.example` to `.env.local`. Set `DATABASE_URL`, `IP_SALT`, `ADMIN_USER`, `ADMIN_PASSWORD`.
   Percent-encode special characters in the database password.
3. Run `npm install` (not `npm ci`: the lockfile predates the driver change), then `npm run build` and `npm start`.
4. The table is created on first use. Submit a note, approve it at `/admin`, check `/read`.

On your host (for example Vercel), add the same environment variables and redeploy.

Existing notes do not move by themselves. Export the `confessions` table from the old
database and import it, then reset the id sequence:

    SELECT setval(pg_get_serial_sequence('confessions','id'), (SELECT MAX(id) FROM confessions));
