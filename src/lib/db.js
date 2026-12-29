import postgres from "postgres";

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is missing. Copy .env.example to .env.local and paste your Supabase transaction pooler string."
  );
}

/*
  Tagged-template SQL client for Supabase. `prepare: false` is required by the
  transaction pooler (port 6543). Kept on globalThis so hot reloads don't open
  a new pool each time.
*/
const CLIENT_KEY = Symbol.for("tins.sql");
export const sql = (globalThis[CLIENT_KEY] ??= postgres(process.env.DATABASE_URL, {
  prepare: false,
  ssl: process.env.DATABASE_SSL === "disable" ? false : "require",
  max: 1,
  idle_timeout: 20,
  connect_timeout: 10,
}));

// Schema lives in supabase/migrations. The app never changes it at runtime.
