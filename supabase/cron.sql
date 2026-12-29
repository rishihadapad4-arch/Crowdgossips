-- Retries the moderation queue every minute. Run once in the Supabase SQL Editor,
-- AFTER the new code is live. First store your two values (edit, run once):
--   select vault.create_secret('https://YOUR-APP.vercel.app', 'site_url');   -- no trailing slash
--   select vault.create_secret('YOUR_CRON_SECRET', 'cron_secret');           -- same as in Vercel
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Calls the app only when a note is due, so an idle site uses no function time.
select cron.schedule('gridlore-moderation', '* * * * *', $$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'site_url') || '/api/cron/moderate',
    headers := jsonb_build_object('Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    timeout_milliseconds := 70000)
  where exists (select 1 from public.confessions where status = 'pending' and next_attempt_at <= now())
$$);

-- Keeps the run history small.
select cron.schedule('gridlore-cron-history', '23 4 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '3 days' $$);

-- Check it: select * from cron.job_run_details order by start_time desc limit 5;
--           select status_code, error_msg from net._http_response order by created desc limit 5;
-- Stop it:  select cron.unschedule('gridlore-moderation');
