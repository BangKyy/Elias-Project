-- CoinMarketCap as a corroborating line on Finance cards (docs/MVP.md,
-- CoinMarketCap). Never a card trigger, never a discovery source.
--
-- The setup document's section 3.3 wasn't available; this schema follows the
-- build prompt. cmc_derived keeps, per WIB day, each top asset's CMC id,
-- name, slug, rank and its 24-hour and 7-day USD percent change, Elias's own
-- aggregate over the top 100, and one row per ingest run. Never a price,
-- market cap, volume, supply, platform, tags, symbol or another currency, and
-- nothing about a brand or a user (DM-5). Never joined with another schema.
-- Only the server reads or writes it, with the secret key.

create schema cmc_derived;
revoke all on schema cmc_derived from public, anon, authenticated;
grant usage on schema cmc_derived to service_role;

create table cmc_derived.snapshot (
  -- The WIB day the listings were read
  snapshot_date date not null,
  cmc_id integer not null check (cmc_id > 0),
  name text not null check (length(name) between 1 and 200),
  slug text not null check (length(slug) between 1 and 200),
  cmc_rank integer not null check (cmc_rank > 0),
  pct_change_24h numeric,
  pct_change_7d numeric,
  fetched_at timestamptz not null,
  primary key (snapshot_date, cmc_id)
);
create index snapshot_cmc_id_idx on cmc_derived.snapshot (cmc_id, snapshot_date);

create table cmc_derived.market_aggregate (
  snapshot_date date primary key,
  -- Over the top 100 by cmc_rank of the same snapshot, nulls ignored
  median_pct_24h numeric,
  median_pct_7d numeric,
  advancers_24h integer not null check (advancers_24h >= 0),
  decliners_24h integer not null check (decliners_24h >= 0),
  assets_counted integer not null check (assets_counted between 0 and 100),
  computed_at timestamptz not null default now()
);

create table cmc_derived.fetch_run (
  id bigint generated always as identity primary key,
  -- Where it ran, so each environment's CMC_MONTHLY_CREDIT_CAP counts its own credits
  environment text not null check (environment in ('actions', 'local', 'vercel')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  status text not null check (status in ('ok', 'auth_error', 'plan_error', 'quota_exhausted', 'rate_limited', 'failed', 'skipped_cap')),
  credit_count integer not null default 0 check (credit_count >= 0),
  assets_stored integer not null default 0 check (assets_stored >= 0),
  aggregate_computed boolean not null default false
);
create index fetch_run_started_idx on cmc_derived.fetch_run (environment, started_at desc);

-- Names Elias's trends use for an asset that are neither its CMC name nor
-- its slug (for example "ether" for Ethereum). Left EMPTY: TODO(review), the
-- content team fills it, one exact normalised alias per row, never a symbol.
create table cmc_derived.asset_alias (
  alias_normalized text primary key check (alias_normalized = lower(alias_normalized) and length(alias_normalized) between 2 and 100),
  cmc_id integer not null check (cmc_id > 0)
);

comment on schema cmc_derived is 'CoinMarketCap USD percent changes and ranks of top assets, Elias''s aggregate and run log. Server only, never joined with another schema.';

alter table cmc_derived.snapshot enable row level security;
alter table cmc_derived.market_aggregate enable row level security;
alter table cmc_derived.fetch_run enable row level security;
alter table cmc_derived.asset_alias enable row level security;
revoke all on all tables in schema cmc_derived from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema cmc_derived to service_role;

-- Stores one day's snapshot and aggregate (a rerun the same day replaces
-- them) and drops days past p_keep_days (CMC_SNAPSHOT_RETENTION_DAYS).
-- p_assets: [{ cmc_id, name, slug, cmc_rank, pct_change_24h, pct_change_7d }]
create function public.cmc_store_snapshot(p_date date, p_assets jsonb, p_aggregate jsonb, p_keep_days integer)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  delete from cmc_derived.snapshot where snapshot_date = p_date;
  insert into cmc_derived.snapshot (snapshot_date, cmc_id, name, slug, cmc_rank, pct_change_24h, pct_change_7d, fetched_at)
    select p_date, a.cmc_id, a.name, a.slug, a.cmc_rank, a.pct_change_24h, a.pct_change_7d, v_now
    from jsonb_to_recordset(p_assets) as a (cmc_id integer, name text, slug text, cmc_rank integer, pct_change_24h numeric, pct_change_7d numeric)
    on conflict (snapshot_date, cmc_id) do nothing;
  insert into cmc_derived.market_aggregate (snapshot_date, median_pct_24h, median_pct_7d, advancers_24h, decliners_24h, assets_counted, computed_at)
    values (
      p_date,
      (p_aggregate ->> 'median_pct_24h')::numeric,
      (p_aggregate ->> 'median_pct_7d')::numeric,
      (p_aggregate ->> 'advancers_24h')::integer,
      (p_aggregate ->> 'decliners_24h')::integer,
      (p_aggregate ->> 'assets_counted')::integer,
      v_now
    )
    on conflict (snapshot_date) do update
      set median_pct_24h = excluded.median_pct_24h, median_pct_7d = excluded.median_pct_7d, advancers_24h = excluded.advancers_24h,
          decliners_24h = excluded.decliners_24h, assets_counted = excluded.assets_counted, computed_at = excluded.computed_at;
  perform public.cmc_cleanup(p_keep_days);
end;
$$;

-- Retention: snapshot and aggregate days older than p_keep_days, run rows older than 400 days
create function public.cmc_cleanup(p_keep_days integer)
returns void
language sql
set search_path = ''
as $$
  delete from cmc_derived.snapshot where snapshot_date < (now() at time zone 'Asia/Jakarta')::date - greatest(p_keep_days, 1);
  delete from cmc_derived.market_aggregate where snapshot_date < (now() at time zone 'Asia/Jakarta')::date - greatest(p_keep_days, 1);
  delete from cmc_derived.fetch_run where started_at < now() - interval '400 days';
$$;

-- One ingest run; p_run: { environment, started_at, finished_at, status, credit_count, assets_stored, aggregate_computed }
create function public.cmc_record_run(p_run jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into cmc_derived.fetch_run (environment, started_at, finished_at, status, credit_count, assets_stored, aggregate_computed)
  select r.environment, r.started_at, r.finished_at, r.status, coalesce(r.credit_count, 0), coalesce(r.assets_stored, 0), coalesce(r.aggregate_computed, false)
  from jsonb_to_record(p_run) as r (environment text, started_at timestamptz, finished_at timestamptz, status text, credit_count integer, assets_stored integer, aggregate_computed boolean);
$$;

-- What a run needs before its request: this environment's credits since
-- p_month_start, its newest seven runs, and the newest successful run anywhere
create function public.cmc_job_state(p_environment text, p_month_start date)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'monthCredits', coalesce((select sum(credit_count) from cmc_derived.fetch_run where environment = p_environment and started_at >= p_month_start), 0),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('status', f.status, 'started_at', f.started_at) order by f.started_at desc)
      from (select status, started_at from cmc_derived.fetch_run where environment = p_environment order by started_at desc limit 7) f
    ), '[]'),
    'lastSuccessAt', (select max(started_at) from cmc_derived.fetch_run where status = 'ok')
  );
$$;

-- What the daily cycle reads: the newest snapshot, its aggregate, the ranks
-- exactly seven days before it, the oldest day kept, and the alias table
create function public.cmc_read_context()
returns jsonb
language sql
stable
set search_path = ''
as $$
  with latest as (select max(snapshot_date) as d from cmc_derived.snapshot)
  select jsonb_build_object(
    'latestDate', (select d from latest),
    'fetchedAt', (select max(s.fetched_at) from cmc_derived.snapshot s, latest where s.snapshot_date = latest.d),
    'earliestDate', (select min(snapshot_date) from cmc_derived.snapshot),
    'assets', coalesce((
      select jsonb_agg(jsonb_build_object('cmc_id', s.cmc_id, 'name', s.name, 'slug', s.slug, 'cmc_rank', s.cmc_rank,
        'pct_change_24h', s.pct_change_24h, 'pct_change_7d', s.pct_change_7d) order by s.cmc_rank)
      from cmc_derived.snapshot s, latest where s.snapshot_date = latest.d
    ), '[]'),
    'aggregate', (select to_jsonb(m) - 'snapshot_date' - 'computed_at' from cmc_derived.market_aggregate m, latest where m.snapshot_date = latest.d),
    'weekBefore', coalesce((
      select jsonb_agg(jsonb_build_object('cmc_id', s.cmc_id, 'cmc_rank', s.cmc_rank))
      from cmc_derived.snapshot s, latest where s.snapshot_date = latest.d - 7
    ), '[]'),
    'aliases', coalesce((select jsonb_agg(jsonb_build_object('alias_normalized', alias_normalized, 'cmc_id', cmc_id)) from cmc_derived.asset_alias), '[]')
  );
$$;

-- Read-only checks for scripts/cmc-verify.ts: every column in cmc_derived,
-- snapshot counts and age, the newest seven runs, this month's credits
create function public.cmc_verify(p_environment text, p_month_start date)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'columns', coalesce((
      select jsonb_agg(c.table_name || '.' || c.column_name order by c.table_name, c.ordinal_position)
      from information_schema.columns c where c.table_schema = 'cmc_derived'
    ), '[]'),
    'snapshotDays', (select count(distinct snapshot_date) from cmc_derived.snapshot),
    'snapshotRows', (select count(*) from cmc_derived.snapshot),
    'newestDate', (select max(snapshot_date) from cmc_derived.snapshot),
    'runs', coalesce((
      select jsonb_agg(jsonb_build_object('environment', f.environment, 'started_at', f.started_at, 'status', f.status, 'credit_count', f.credit_count, 'assets_stored', f.assets_stored) order by f.started_at desc)
      from (select * from cmc_derived.fetch_run order by started_at desc limit 7) f
    ), '[]'),
    'monthCredits', coalesce((select sum(credit_count) from cmc_derived.fetch_run where environment = p_environment and started_at >= p_month_start), 0)
  );
$$;

-- Empties the derived data: the source was dropped or CMC ended access
create function public.cmc_purge_all()
returns void
language sql
set search_path = ''
as $$
  delete from cmc_derived.snapshot where true;
  delete from cmc_derived.market_aggregate where true;
$$;

revoke execute on function public.cmc_store_snapshot(date, jsonb, jsonb, integer) from public, anon, authenticated;
revoke execute on function public.cmc_cleanup(integer) from public, anon, authenticated;
revoke execute on function public.cmc_record_run(jsonb) from public, anon, authenticated;
revoke execute on function public.cmc_job_state(text, date) from public, anon, authenticated;
revoke execute on function public.cmc_read_context() from public, anon, authenticated;
revoke execute on function public.cmc_verify(text, date) from public, anon, authenticated;
revoke execute on function public.cmc_purge_all() from public, anon, authenticated;
grant execute on function public.cmc_store_snapshot(date, jsonb, jsonb, integer) to service_role;
grant execute on function public.cmc_cleanup(integer) to service_role;
grant execute on function public.cmc_record_run(jsonb) to service_role;
grant execute on function public.cmc_job_state(text, date) to service_role;
grant execute on function public.cmc_read_context() to service_role;
grant execute on function public.cmc_verify(text, date) to service_role;
grant execute on function public.cmc_purge_all() to service_role;

-- Retention also runs on its own at 00:15 WIB, so data ages out while the
-- source is off and no job runs. 30 days is the CMC_SNAPSHOT_RETENTION_DAYS
-- default; a lower value is applied by every ingest run
select cron.schedule('purge-old-cmc', '15 17 * * *', $$select public.cmc_cleanup(30)$$);

-- The daily ingest starts with the other morning jobs at 04:30 WIB, before
-- the first visit generates the cycle (docs/MVP.md, Job triggers). While the
-- fork's SOURCE_CMC_ENABLED isn't "true" the run sends no request
select cron.schedule('trigger-cmc-ingest', '30 21 * * *', $$select job_trigger.dispatch('cmc-ingest.yml')$$);

-- The CoinMarketCap line goes where the other context lines do
alter table public.insight_evidence_context drop constraint insight_evidence_context_source_check;
alter table public.insight_evidence_context add constraint insight_evidence_context_source_check
  check (source in ('pubmed', 'footballdata', 'tmdb', 'steam', 'hn', 'openalex', 'openlibrary', 'openlibrary_ind', 'cmc'));
