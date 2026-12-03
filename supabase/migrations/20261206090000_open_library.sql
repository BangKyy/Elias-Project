-- Open Library counts as context for Arts cards (docs/MVP.md, Open Library).
-- Never a card trigger, never a candidate source.
--
-- openlibrary_derived holds counts only, written by the two jobs in GitHub
-- Actions (scripts/openlibrary-job.mjs availability and trend):
--   topic_availability    how many works match a curated topic, in two scopes
--                         (global, and works with an Indonesian edition, "ind")
--   topic_trend_snapshot  per run, how many of those works show rising activity
--                         among Open Library users against their previous week,
--                         and how many are active today; calibration and the
--                         card line only, never charted or exported
--   run_log               one row per job run: requests, status counts, outcome
-- Never a title, author, ISBN, Open Library id (OLID), cover URL or description,
-- and nothing about a brand or a user (DM-5). Retention: snapshots older than
-- OPENLIBRARY_TREND_RETENTION_DAYS and run_log rows older than 90 days are
-- deleted by every trend run (public.openlibrary_cleanup);
-- public.openlibrary_purge_all() empties both count tables. Never joined with
-- another schema. Only the server reads or writes it, through the functions below.

create schema openlibrary_derived;
revoke all on schema openlibrary_derived from public, anon, authenticated;
grant usage on schema openlibrary_derived to service_role;

create table openlibrary_derived.topic_availability (
  topic_id text not null,
  scope text not null check (scope in ('global', 'ind')),
  -- The exact q sent, so a changed query is visible
  query text not null,
  n_all integer not null check (n_all >= 0),
  -- false when Open Library said the total is an estimate (numFoundExact)
  n_all_exact boolean not null default true,
  refreshed_at timestamptz not null,
  primary key (topic_id, scope)
);

create table openlibrary_derived.topic_trend_snapshot (
  captured_at timestamptz not null,
  topic_id text not null,
  scope text not null check (scope in ('global', 'ind')),
  n_rising integer not null check (n_rising >= 0),
  n_rising_exact boolean not null default true,
  n_active integer not null check (n_active >= 0),
  n_active_exact boolean not null default true,
  -- OPENLIBRARY_TREND_MIN_Z at capture, so calibration compares like with like
  z_min numeric not null,
  primary key (captured_at, topic_id, scope)
);

create table openlibrary_derived.run_log (
  id bigint generated always as identity primary key,
  job text not null check (job in ('availability', 'trend')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  -- HTTP responses received, retries included
  requests integer not null check (requests >= 0),
  -- { "200": 58, "503": 2 }: status codes only, never a URL, query or topic
  status_counts jsonb not null default '{}'::jsonb,
  outcome text not null check (outcome in ('ok', 'rate_limited', 'blocked', 'query_error', 'failed'))
);

create index topic_trend_snapshot_topic on openlibrary_derived.topic_trend_snapshot (topic_id, scope, captured_at desc);

comment on schema openlibrary_derived is 'Open Library counts per curated Arts topic. Server only, never joined with another schema.';

alter table openlibrary_derived.topic_availability enable row level security;
alter table openlibrary_derived.topic_trend_snapshot enable row level security;
alter table openlibrary_derived.run_log enable row level security;
revoke all on all tables in schema openlibrary_derived from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema openlibrary_derived to service_role;

-- Availability counts, one row per topic and scope, replaced on each refresh.
-- p_rows: [{ topic_id, scope, query, n_all, n_all_exact }]
create function public.openlibrary_upsert_availability(p_rows jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into openlibrary_derived.topic_availability (topic_id, scope, query, n_all, n_all_exact, refreshed_at)
    select r.topic_id, r.scope, r.query, r.n_all, r.n_all_exact, now()
    from jsonb_to_recordset(p_rows) as r (topic_id text, scope text, query text, n_all integer, n_all_exact boolean)
  on conflict (topic_id, scope) do update set
    query = excluded.query, n_all = excluded.n_all, n_all_exact = excluded.n_all_exact, refreshed_at = excluded.refreshed_at;
$$;

-- One trend run's rows, all with the run's captured_at.
-- p_rows: [{ captured_at, topic_id, scope, n_rising, n_rising_exact, n_active, n_active_exact, z_min }]
create function public.openlibrary_insert_trend(p_rows jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into openlibrary_derived.topic_trend_snapshot (captured_at, topic_id, scope, n_rising, n_rising_exact, n_active, n_active_exact, z_min)
    select r.captured_at, r.topic_id, r.scope, r.n_rising, r.n_rising_exact, r.n_active, r.n_active_exact, r.z_min
    from jsonb_to_recordset(p_rows) as r (captured_at timestamptz, topic_id text, scope text, n_rising integer, n_rising_exact boolean, n_active integer, n_active_exact boolean, z_min numeric);
$$;

-- One run's log row. p_row: { job, started_at, finished_at, requests, status_counts, outcome }
create function public.openlibrary_log_run(p_row jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into openlibrary_derived.run_log (job, started_at, finished_at, requests, status_counts, outcome)
    select r.job, r.started_at, r.finished_at, r.requests, coalesce(r.status_counts, '{}'::jsonb), r.outcome
    from jsonb_to_record(p_row) as r (job text, started_at timestamptz, finished_at timestamptz, requests integer, status_counts jsonb, outcome text);
$$;

-- Requests of all runs in the last 30 days, for the monthly volume alert
create function public.openlibrary_requests_30d()
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(requests), 0)::integer from openlibrary_derived.run_log where started_at > now() - interval '30 days';
$$;

-- For the cycle and the jobs' due checks: availability rows and the latest
-- snapshot per topic and scope, of these topics (all when p_topic_ids is null)
create function public.openlibrary_read(p_topic_ids text[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'availability', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.topic_id, a.scope)
      from openlibrary_derived.topic_availability a
      where p_topic_ids is null or a.topic_id = any (p_topic_ids)
    ), '[]'),
    'trend', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.topic_id, s.scope)
      from (
        select distinct on (t.topic_id, t.scope) t.*
        from openlibrary_derived.topic_trend_snapshot t
        where p_topic_ids is null or t.topic_id = any (p_topic_ids)
        order by t.topic_id, t.scope, t.captured_at desc
      ) s
    ), '[]')
  );
$$;

-- For scripts/ol-calibrate.ts, read-only: the snapshot rows of the last p_days days
create function public.openlibrary_calibration(p_days integer)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.captured_at, t.topic_id, t.scope), '[]')
  from openlibrary_derived.topic_trend_snapshot t
  where t.captured_at > now() - make_interval(days => greatest(p_days, 1));
$$;

-- Retention, run by every trend job: snapshots older than p_trend_days, run_log older than 90 days
create function public.openlibrary_cleanup(p_trend_days integer)
returns void
language sql
set search_path = ''
as $$
  delete from openlibrary_derived.topic_trend_snapshot where captured_at < now() - make_interval(days => greatest(p_trend_days, 1));
  delete from openlibrary_derived.run_log where started_at < now() - interval '90 days';
$$;

-- Empties both count tables: the source was dropped (purgeOpenLibrary)
create function public.openlibrary_purge_all()
returns void
language sql
set search_path = ''
as $$
  delete from openlibrary_derived.topic_availability where true;
  delete from openlibrary_derived.topic_trend_snapshot where true;
$$;

revoke execute on function public.openlibrary_upsert_availability(jsonb) from public, anon, authenticated;
revoke execute on function public.openlibrary_insert_trend(jsonb) from public, anon, authenticated;
revoke execute on function public.openlibrary_log_run(jsonb) from public, anon, authenticated;
revoke execute on function public.openlibrary_requests_30d() from public, anon, authenticated;
revoke execute on function public.openlibrary_read(text[]) from public, anon, authenticated;
revoke execute on function public.openlibrary_calibration(integer) from public, anon, authenticated;
revoke execute on function public.openlibrary_cleanup(integer) from public, anon, authenticated;
revoke execute on function public.openlibrary_purge_all() from public, anon, authenticated;
grant execute on function public.openlibrary_upsert_availability(jsonb) to service_role;
grant execute on function public.openlibrary_insert_trend(jsonb) to service_role;
grant execute on function public.openlibrary_log_run(jsonb) to service_role;
grant execute on function public.openlibrary_requests_30d() to service_role;
grant execute on function public.openlibrary_read(text[]) to service_role;
grant execute on function public.openlibrary_calibration(integer) to service_role;
grant execute on function public.openlibrary_cleanup(integer) to service_role;
grant execute on function public.openlibrary_purge_all() to service_role;

-- The Open Library lines go where the other context lines do: one with the
-- global lead, and one with the Indonesian-edition lead that a brand with
-- Local checked sees instead
alter table public.insight_evidence_context drop constraint insight_evidence_context_source_check;
alter table public.insight_evidence_context add constraint insight_evidence_context_source_check
  check (source in ('pubmed', 'footballdata', 'tmdb', 'steam', 'hn', 'openalex', 'openlibrary', 'openlibrary_ind'));
