-- OpenAlex publication counts as context for Education and Technology cards
-- (docs/MVP.md, OpenAlex). Never a card trigger.
--
-- openalex_derived.topic_stats holds, per curated topic, four counts written
-- by scripts/openalex-refresh.mjs in GitHub Actions: works matching the
-- topic's search in the last 12 months and the 12 before, and the same with an
-- Indonesia-affiliated author. The exact query and window are stored with
-- them. Never a title, abstract, author, DOI, work id or any other field of a
-- work, and nothing about a brand or a user (DM-5). One row per topic,
-- replaced on each refresh; public.openalex_purge_all() empties it. Never
-- joined with another schema. Only the server reads or writes it.

create schema openalex_derived;
revoke all on schema openalex_derived from public, anon, authenticated;
grant usage on schema openalex_derived to service_role;

create table openalex_derived.topic_stats (
  topic_id text primary key,
  -- The exact search string sent, so a changed query is visible
  query text not null,
  -- The last-12-months window (UTC, inclusive); the window before ends the day before window_start
  window_start date not null,
  window_end date not null,
  n_w0 integer not null check (n_w0 >= 0),
  n_w1 integer not null check (n_w1 >= 0),
  n_id_w0 integer not null check (n_id_w0 >= 0),
  n_id_w1 integer not null check (n_id_w1 >= 0),
  refreshed_at timestamptz not null
);

comment on schema openalex_derived is 'OpenAlex counts per curated topic. Server only, never joined with another schema.';

alter table openalex_derived.topic_stats enable row level security;
revoke all on openalex_derived.topic_stats from public, anon, authenticated;
grant select, insert, update, delete on openalex_derived.topic_stats to service_role;

-- Writes one topic's four counts; the refresh calls it only when all four succeeded.
-- p_row: { topic_id, query, window_start, window_end, n_w0, n_w1, n_id_w0, n_id_w1 }
create function public.openalex_upsert_topic(p_row jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into openalex_derived.topic_stats (topic_id, query, window_start, window_end, n_w0, n_w1, n_id_w0, n_id_w1, refreshed_at)
    select r.topic_id, r.query, r.window_start, r.window_end, r.n_w0, r.n_w1, r.n_id_w0, r.n_id_w1, now()
    from jsonb_to_record(p_row) as r (topic_id text, query text, window_start date, window_end date, n_w0 integer, n_w1 integer, n_id_w0 integer, n_id_w1 integer)
  on conflict (topic_id) do update set
    query = excluded.query, window_start = excluded.window_start, window_end = excluded.window_end,
    n_w0 = excluded.n_w0, n_w1 = excluded.n_w1, n_id_w0 = excluded.n_id_w0, n_id_w1 = excluded.n_id_w1,
    refreshed_at = excluded.refreshed_at;
$$;

-- These topics' rows (all of them when p_topic_ids is null), for the cycle and the refresh's due check
create function public.openalex_read(p_topic_ids text[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.topic_id), '[]')
  from openalex_derived.topic_stats t
  where p_topic_ids is null or t.topic_id = any (p_topic_ids);
$$;

-- Empties the table: the source was dropped
create function public.openalex_purge_all()
returns void
language sql
set search_path = ''
as $$
  delete from openalex_derived.topic_stats where true;
$$;

revoke execute on function public.openalex_upsert_topic(jsonb) from public, anon, authenticated;
revoke execute on function public.openalex_read(text[]) from public, anon, authenticated;
revoke execute on function public.openalex_purge_all() from public, anon, authenticated;
grant execute on function public.openalex_upsert_topic(jsonb) to service_role;
grant execute on function public.openalex_read(text[]) to service_role;
grant execute on function public.openalex_purge_all() to service_role;

-- The OpenAlex line goes where the other context lines do
alter table public.insight_evidence_context drop constraint insight_evidence_context_source_check;
alter table public.insight_evidence_context add constraint insight_evidence_context_source_check
  check (source in ('pubmed', 'footballdata', 'tmdb', 'steam', 'hn', 'openalex'));
