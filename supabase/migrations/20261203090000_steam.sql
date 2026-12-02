-- Steam concurrent players as context for game trends (docs/MVP.md, Steam).
-- Never a card trigger, never a discovery source.
--
-- steam_derived.player_snapshot holds one count per curated game a day, taken
-- at 20:00 WIB by scripts/steam-snapshot.mjs in GitHub Actions,
-- so a count can be compared with the one seven days earlier at the same
-- hour. App ids, dates and counts only: no names, users, SteamIDs, prices,
-- reviews, tags, images or raw answers, and nothing about a brand (DM-5).
-- Each write also deletes rows older than STEAM_SNAPSHOT_RETENTION_DAYS, and
-- public.steam_purge_all() empties it. Never joined with another schema. Only
-- the server reads or writes it, with the secret key.

create schema steam_derived;
revoke all on schema steam_derived from public, anon, authenticated;
grant usage on schema steam_derived to service_role;

create table steam_derived.player_snapshot (
  -- The day and hour in Asia/Jakarta when the count was taken
  snapshot_date date not null,
  snapshot_hour_wib smallint not null check (snapshot_hour_wib between 0 and 23),
  appid integer not null check (appid > 0),
  current_players integer not null check (current_players >= 0),
  fetched_at timestamptz not null,
  primary key (snapshot_date, appid)
);

comment on schema steam_derived is 'Steam concurrent players per curated game (app id, date, count). Server only, never joined with another schema.';

alter table steam_derived.player_snapshot enable row level security;
revoke all on steam_derived.player_snapshot from public, anon, authenticated;
grant select, insert, update, delete on steam_derived.player_snapshot to service_role;

-- Stores one run's counts (a rerun the same day replaces them) and drops days past the retention.
-- p_rows: [{ snapshot_date, snapshot_hour_wib, appid, current_players }]
create function public.steam_store_snapshot(p_rows jsonb, p_keep_days integer)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  insert into steam_derived.player_snapshot (snapshot_date, snapshot_hour_wib, appid, current_players, fetched_at)
    select r.snapshot_date, r.snapshot_hour_wib, r.appid, r.current_players, v_now
    from jsonb_to_recordset(p_rows) as r (snapshot_date date, snapshot_hour_wib smallint, appid integer, current_players integer)
    on conflict (snapshot_date, appid) do update
      set snapshot_hour_wib = excluded.snapshot_hour_wib, current_players = excluded.current_players, fetched_at = excluded.fetched_at;
  -- Never fewer than 9 days: the line compares with exactly seven days earlier, read up to two days late
  delete from steam_derived.player_snapshot
    where snapshot_date < (now() at time zone 'Asia/Jakarta')::date - greatest(p_keep_days, 9);
end;
$$;

-- These games' counts since a day, for the daily cycle
create function public.steam_read(p_appids integer[], p_since date)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(s) order by s.appid, s.snapshot_date), '[]')
  from steam_derived.player_snapshot s
  where s.appid = any (p_appids) and s.snapshot_date >= p_since;
$$;

-- Empties the snapshot: the source was dropped or Valve ended access
create function public.steam_purge_all()
returns void
language sql
set search_path = ''
as $$
  delete from steam_derived.player_snapshot where true;
$$;

revoke execute on function public.steam_store_snapshot(jsonb, integer) from public, anon, authenticated;
revoke execute on function public.steam_read(integer[], date) from public, anon, authenticated;
revoke execute on function public.steam_purge_all() from public, anon, authenticated;
grant execute on function public.steam_store_snapshot(jsonb, integer) to service_role;
grant execute on function public.steam_read(integer[], date) to service_role;
grant execute on function public.steam_purge_all() to service_role;

-- The Steam line goes where the PubMed, football and TMDB lines do: one row per card and source
alter table public.insight_evidence_context drop constraint insight_evidence_context_source_check;
alter table public.insight_evidence_context add constraint insight_evidence_context_source_check
  check (source in ('pubmed', 'footballdata', 'tmdb', 'steam'));
