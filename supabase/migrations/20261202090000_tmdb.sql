-- TMDB (The Movie Database) weekly trending films and series as context for
-- Entertainment cards (docs/MVP.md, TMDB). Never a card trigger.
--
-- tmdb_derived.trending_snapshot holds the places on TMDB's weekly trending
-- lists (movie, tv) once per WIB day, written by the daily cycle
-- (src/lib/sources/tmdb/context.ts), so a rank can be compared with seven days
-- earlier. Ids, titles, release dates and ranks only: no synopsis, poster,
-- backdrop or other image path, rating, vote count, popularity or crew, and
-- nothing about a brand or a user (DM-5). Each day's write also deletes rows
-- older than TMDB_SNAPSHOT_RETENTION_DAYS, and public.tmdb_purge_all() empties
-- it when the source is dropped. Never joined with another schema. Only the
-- server reads or writes it, with the secret key.

create schema tmdb_derived;
revoke all on schema tmdb_derived from public, anon, authenticated;
grant usage on schema tmdb_derived to service_role;

create table tmdb_derived.trending_snapshot (
  snapshot_date date not null,
  media_type text not null check (media_type in ('movie', 'tv')),
  time_window text not null check (time_window in ('day', 'week')),
  -- The place on TMDB's list, 1 first; places of adult titles are left empty
  rank integer not null check (rank between 1 and 20),
  tmdb_id bigint not null,
  -- The Indonesian title (TMDB falls back to another when it has none)
  title text not null,
  -- The English title, for trends that name a title that way
  title_en text,
  original_title text,
  -- release_date for films, first_air_date for series
  release_date date,
  fetched_at timestamptz not null,
  primary key (snapshot_date, media_type, time_window, rank),
  unique (snapshot_date, media_type, time_window, tmdb_id)
);

comment on schema tmdb_derived is 'TMDB weekly trending snapshot (ids, titles, ranks). Server only, never joined with another schema.';

alter table tmdb_derived.trending_snapshot enable row level security;
revoke all on tmdb_derived.trending_snapshot from public, anon, authenticated;
grant select, insert, delete on tmdb_derived.trending_snapshot to service_role;

-- Replaces one day's snapshot and drops days past the retention, in one transaction.
-- p_rows: [{ media_type, time_window, rank, tmdb_id, title, title_en, original_title, release_date }]
create function public.tmdb_store_snapshot(p_date date, p_rows jsonb, p_keep_days integer)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  delete from tmdb_derived.trending_snapshot where snapshot_date = p_date;
  insert into tmdb_derived.trending_snapshot (snapshot_date, media_type, time_window, rank, tmdb_id, title, title_en, original_title, release_date, fetched_at)
    select p_date, r.media_type, r.time_window, r.rank, r.tmdb_id, r.title, r.title_en, r.original_title, r.release_date, v_now
    from jsonb_to_recordset(p_rows) as r (
      media_type text, time_window text, rank integer, tmdb_id bigint,
      title text, title_en text, original_title text, release_date date
    )
    on conflict do nothing;
  -- Never fewer than 8 days: the line compares with exactly seven days earlier
  delete from tmdb_derived.trending_snapshot where snapshot_date < p_date - greatest(p_keep_days, 8);
end;
$$;

-- The snapshots of these days, for the daily cycle
create function public.tmdb_read(p_dates date[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(s) order by s.snapshot_date, s.media_type, s.time_window, s.rank), '[]')
  from tmdb_derived.trending_snapshot s
  where s.snapshot_date = any (p_dates);
$$;

-- Empties the snapshot: the source was dropped or TMDB's terms require it
create function public.tmdb_purge_all()
returns void
language sql
set search_path = ''
as $$
  delete from tmdb_derived.trending_snapshot where true;
$$;

revoke execute on function public.tmdb_store_snapshot(date, jsonb, integer) from public, anon, authenticated;
revoke execute on function public.tmdb_read(date[]) from public, anon, authenticated;
revoke execute on function public.tmdb_purge_all() from public, anon, authenticated;
grant execute on function public.tmdb_store_snapshot(date, jsonb, integer) to service_role;
grant execute on function public.tmdb_read(date[]) to service_role;
grant execute on function public.tmdb_purge_all() to service_role;

-- The TMDB line goes where the PubMed and football lines do: one row per card and source
alter table public.insight_evidence_context drop constraint insight_evidence_context_source_check;
alter table public.insight_evidence_context add constraint insight_evidence_context_source_check
  check (source in ('pubmed', 'footballdata', 'tmdb'));
