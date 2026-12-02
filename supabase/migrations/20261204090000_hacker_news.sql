-- Hacker News as a signal line on Technology cards (docs/MVP.md, Hacker News).
--
-- source_hn holds what scripts/hn-snapshot.mjs takes every 6 hours in GitHub
-- Actions: the front page (rank, story id, title, score, comment count) and,
-- per curated topic, how many stories it had in the last 7 days and the 7
-- before. Never the author, about, text, kids, comments or external URL; a
-- story's link is built from its id. Nothing about a brand or a user (DM-5).
-- Each write deletes snapshots older than HN_RETENTION_DAYS, and
-- public.hn_purge_all() empties both tables. Never joined with another
-- schema. Only the server reads or writes it, with the secret key.

create schema source_hn;
revoke all on schema source_hn from public, anon, authenticated;
grant usage on schema source_hn to service_role;

create table source_hn.story_snapshot (
  snapshot_at timestamptz not null,
  -- The 1-based position in /topstories.json
  rank integer not null check (rank > 0),
  story_id bigint not null,
  -- Matched against the watchlist terms; never shown as a list or sent to a model
  title text not null,
  score integer not null,
  comments integer not null,
  primary key (snapshot_at, rank)
);

create table source_hn.topic_count (
  snapshot_at timestamptz not null,
  topic_id text not null,
  window_days integer not null,
  min_points integer not null,
  recent integer not null,
  previous integer not null,
  -- Algolia's exhaustiveNbHits for both counts; false makes the line say "sekitar"
  exhaustive boolean not null,
  primary key (snapshot_at, topic_id)
);

comment on schema source_hn is 'Hacker News front page and topic counts. Server only, never joined with another schema.';

alter table source_hn.story_snapshot enable row level security;
alter table source_hn.topic_count enable row level security;
revoke all on source_hn.story_snapshot, source_hn.topic_count from public, anon, authenticated;
grant select, insert, delete on source_hn.story_snapshot, source_hn.topic_count to service_role;

-- Stores one snapshot under one timestamp and drops those past the retention.
-- p_stories: [{ rank, story_id, title, score, comments }]
-- p_counts: [{ topic_id, window_days, min_points, recent, previous, exhaustive }]
create function public.hn_store_snapshot(p_stories jsonb, p_counts jsonb, p_keep_days integer)
returns timestamptz
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  insert into source_hn.story_snapshot (snapshot_at, rank, story_id, title, score, comments)
    select v_now, s.rank, s.story_id, s.title, s.score, s.comments
    from jsonb_to_recordset(p_stories) as s (rank integer, story_id bigint, title text, score integer, comments integer)
    on conflict do nothing;
  insert into source_hn.topic_count (snapshot_at, topic_id, window_days, min_points, recent, previous, exhaustive)
    select v_now, c.topic_id, c.window_days, c.min_points, c.recent, c.previous, c.exhaustive
    from jsonb_to_recordset(p_counts) as c (topic_id text, window_days integer, min_points integer, recent integer, previous integer, exhaustive boolean)
    on conflict do nothing;
  delete from source_hn.story_snapshot where snapshot_at < v_now - make_interval(days => p_keep_days);
  delete from source_hn.topic_count where snapshot_at < v_now - make_interval(days => p_keep_days);
  return v_now;
end;
$$;

-- The latest snapshot, for the daily cycle: { snapshot_at, stories, counts }, or null
create function public.hn_latest()
returns jsonb
language sql
stable
set search_path = ''
as $$
  with latest as (select max(snapshot_at) as at from source_hn.story_snapshot)
  select case when (select at from latest) is null then null else jsonb_build_object(
    'snapshot_at', (select at from latest),
    'stories', coalesce((select jsonb_agg(to_jsonb(s) - 'snapshot_at' order by s.rank) from source_hn.story_snapshot s where s.snapshot_at = (select at from latest)), '[]'),
    'counts', coalesce((select jsonb_agg(to_jsonb(c) - 'snapshot_at') from source_hn.topic_count c where c.snapshot_at = (select at from latest)), '[]')
  ) end;
$$;

-- Empties both tables: the source was dropped
create function public.hn_purge_all()
returns void
language sql
set search_path = ''
as $$
  delete from source_hn.story_snapshot where true;
  delete from source_hn.topic_count where true;
$$;

revoke execute on function public.hn_store_snapshot(jsonb, jsonb, integer) from public, anon, authenticated;
revoke execute on function public.hn_latest() from public, anon, authenticated;
revoke execute on function public.hn_purge_all() from public, anon, authenticated;
grant execute on function public.hn_store_snapshot(jsonb, jsonb, integer) to service_role;
grant execute on function public.hn_latest() to service_role;
grant execute on function public.hn_purge_all() to service_role;

-- The HN line goes where the other context lines do, with the HN item page it cites
alter table public.insight_evidence_context drop constraint insight_evidence_context_source_check;
alter table public.insight_evidence_context add constraint insight_evidence_context_source_check
  check (source in ('pubmed', 'footballdata', 'tmdb', 'steam', 'hn'));
alter table public.insight_evidence_context add column link text
  check (link is null or link like 'https://news.ycombinator.com/%');
