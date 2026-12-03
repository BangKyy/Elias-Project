-- Starts the source jobs on time (docs/MVP.md, Job triggers). GitHub's own
-- scheduler started them up to 20 hours late and, from 2 Dec 2026 15:59 UTC,
-- skipped every slot for most of a day, while runs started by hand always went
-- through. So pg_cron, which runs inside this database on the minute, starts
-- each workflow through GitHub's workflow_dispatch API with scheduled=true;
-- the workflows then behave exactly as their old schedule did (each respects
-- its SOURCE_*_ENABLED flag, never a dry run). The workflows keep no
-- schedule of their own, so nothing runs twice; "Run workflow" by hand still
-- works as before.
--
-- The GitHub token lives in Supabase Vault as `github_actions_dispatch_token`:
-- a fine-grained token for BangKyy/Elias-Project with Actions read and write
-- only, created and stored by the product owner, never in this repository or a
-- log. Without it a trigger only logs "no token in vault".
--
-- Every trigger is logged in job_trigger.dispatch_log; job_trigger.dispatch_status
-- adds GitHub's answer (204 means the run was started) while pg_net still
-- holds it (about 6 hours). Log rows older than 30 days are deleted daily.
-- Server only: nothing here is exposed to the API.

create extension if not exists pg_net;

create schema job_trigger;
revoke all on schema job_trigger from public, anon, authenticated;

create table job_trigger.dispatch_log (
  id bigint generated always as identity primary key,
  -- The workflow file, e.g. football-refresh.yml
  workflow text not null,
  requested_at timestamptz not null default now(),
  -- pg_net's request id, to find GitHub's answer in net._http_response
  request_id bigint,
  -- Why no request was sent
  error text
);

alter table job_trigger.dispatch_log enable row level security;
revoke all on job_trigger.dispatch_log from public, anon, authenticated;

-- Asks GitHub to start one workflow on main with scheduled=true. Reads the
-- token from Vault at call time; never logs it, the URL's headers or the body.
create function job_trigger.dispatch(p_workflow text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
  v_request bigint;
begin
  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'github_actions_dispatch_token'
  limit 1;

  if v_token is null or btrim(v_token) = '' then
    insert into job_trigger.dispatch_log (workflow, error) values (p_workflow, 'no token in vault');
    return;
  end if;

  select net.http_post(
    url := 'https://api.github.com/repos/BangKyy/Elias-Project/actions/workflows/' || p_workflow || '/dispatches',
    body := jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object('scheduled', 'true')),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || btrim(v_token),
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'elias-job-trigger',
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 10000
  ) into v_request;

  insert into job_trigger.dispatch_log (workflow, request_id) values (p_workflow, v_request);
end;
$$;

revoke execute on function job_trigger.dispatch(text) from public, anon, authenticated;

-- Each trigger with GitHub's answer: status 204 means the run was started;
-- 401 or 403 a missing, expired or too narrow token; 404 a wrong workflow name
-- or a token without access to the repository; 422 an unknown input
create view job_trigger.dispatch_status as
  select l.id, l.workflow, l.requested_at, l.error,
         r.status_code, r.timed_out, r.error_msg,
         case when r.status_code >= 300 then left(r.content, 300) end as github_message
  from job_trigger.dispatch_log l
  left join net._http_response r on r.id = l.request_id;

revoke all on job_trigger.dispatch_status from public, anon, authenticated;

-- The schedules, in UTC (pg_cron's clock); the same slots the workflows had
select cron.schedule('trigger-football-refresh', '17 12 * * *', $$select job_trigger.dispatch('football-refresh.yml')$$);       -- 19:17 WIB daily
select cron.schedule('trigger-steam-snapshot', '0 13 * * *', $$select job_trigger.dispatch('steam-snapshot.yml')$$);           -- 20:00 WIB daily
select cron.schedule('trigger-hn-snapshot', '0 */6 * * *', $$select job_trigger.dispatch('hn-snapshot.yml')$$);                -- 01:00, 07:00, 13:00, 19:00 WIB
select cron.schedule('trigger-openalex-refresh', '0 21 * * *', $$select job_trigger.dispatch('openalex-refresh.yml')$$);       -- 04:00 WIB daily
select cron.schedule('trigger-openlibrary-availability', '23 22 * * *', $$select job_trigger.dispatch('openlibrary-availability.yml')$$); -- 05:23 WIB daily
select cron.schedule('trigger-openlibrary-trend', '41 23 * * *', $$select job_trigger.dispatch('openlibrary-trend.yml')$$);    -- 06:41 WIB daily
select cron.schedule('trigger-off-refresh', '0 20 1 * *', $$select job_trigger.dispatch('off-refresh.yml')$$);                 -- 03:00 WIB on the 2nd of each month
select cron.schedule('trigger-pinterest-token-refresh', '0 1 * * 1', $$select job_trigger.dispatch('pinterest-token-refresh.yml')$$); -- Mondays 08:00 WIB
select cron.schedule('purge-old-job-triggers', '25 17 * * *', $$delete from job_trigger.dispatch_log where requested_at < now() - interval '30 days'$$);
