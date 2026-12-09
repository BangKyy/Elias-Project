-- The scheduled daily cycle (docs/MVP.md, Scheduled daily cycle). Until now
-- the day's trends were built by the first visitor of the WIB day, so a day
-- nobody visited had no trends at all (5 and 8 Dec 2026), and a missed day
-- can't be built later: the charts, searches and news it reads are live.
-- pg_cron now asks Elias to build the day at 05:00 WIB, after the 04:30
-- source jobs, and again at 06:00 WIB in case the first try failed; a call
-- that finds the day already stored does nothing. The first visit still
-- builds the day if both calls failed.
--
-- The route checks a bearer secret. It is generated here, inside the
-- database, and kept in Vault as `elias_cron_secret`; the product owner
-- copies it from the Supabase dashboard into Vercel Production as
-- CRON_SECRET. It never appears in this repository, a log or a chat. Until
-- Vercel has it, the route answers 503 and nothing is built.
--
-- Each call is logged in job_trigger.dispatch_log as workflow 'warm-cycle';
-- job_trigger.dispatch_status shows Elias's answer (202 means the build
-- started) while pg_net holds it.

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'elias_cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'elias_cron_secret',
      'Bearer secret for https://elias-demo.vercel.app/api/cron/warm-cycle; the same value is CRON_SECRET in Vercel Production'
    );
  end if;
end;
$$;

-- Asks the production deployment to build today's cycle. Reads the secret
-- from Vault at call time; never logs it or the headers. The URL is the
-- production domain (APP_BASE_URL), which the route's generation gate requires.
create function job_trigger.warm_cycle()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v_request bigint;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'elias_cron_secret'
  limit 1;

  if v_secret is null or btrim(v_secret) = '' then
    insert into job_trigger.dispatch_log (workflow, error) values ('warm-cycle', 'no secret in vault');
    return;
  end if;

  select net.http_post(
    url := 'https://elias-demo.vercel.app/api/cron/warm-cycle',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || btrim(v_secret),
      'User-Agent', 'elias-job-trigger',
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 15000
  ) into v_request;

  insert into job_trigger.dispatch_log (workflow, request_id) values ('warm-cycle', v_request);
end;
$$;

revoke execute on function job_trigger.warm_cycle() from public, anon, authenticated;

-- 05:00 WIB (22:00 UTC), after the 04:30 source jobs; 06:00 WIB as the retry
select cron.schedule('warm-cycle', '0 22 * * *', $$select job_trigger.warm_cycle()$$);
select cron.schedule('warm-cycle-retry', '0 23 * * *', $$select job_trigger.warm_cycle()$$);
