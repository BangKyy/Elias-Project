-- Pinterest Trends as a weighting signal for cards the cycle already picked
-- (docs/MVP.md, Pinterest Trends). Never a card trigger, never in the guest
-- feed (BR-4), and no raw Pinterest answer is stored anywhere: Pinterest's
-- Developer Guidelines prohibit storing what the API returns.
--
-- pinterest_auth.oauth_token holds Elias's own app token pair, one row,
-- encrypted by the application with PINTEREST_TOKEN_ENCRYPTION_KEY
-- (AES-256-GCM). No brand_profile_id, no user_id: Elias users never connect
-- Pinterest. Only the server reads or writes it, with the secret key, through
-- the functions below. A refresh takes the lock, then saves both tokens in one
-- update that also releases it, so two runs never refresh at once and a
-- failed refresh never overwrites the stored pair.
--
-- public.insight_pinterest is what a card keeps: Elias's own score (0-1) and,
-- only while PINTEREST_KEYWORDS_IN_CARDS is true, one sentence in Elias's
-- voice. Never a keyword list, a time series or a response body.

create schema pinterest_auth;
revoke all on schema pinterest_auth from public, anon, authenticated;
grant usage on schema pinterest_auth to service_role;

create table pinterest_auth.oauth_token (
  id smallint primary key default 1 constraint oauth_token_single_row check (id = 1),
  access_token_enc text not null,
  refresh_token_enc text not null,
  access_expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  scopes text not null default '',
  -- The refresh lock: who holds it and until when
  lock_owner uuid,
  lock_until timestamptz,
  -- Set by a failed refresh or an auth failure; cleared by the next good save or bootstrap
  unavailable_since timestamptz,
  unavailable_reason text constraint oauth_token_reason_check check (char_length(unavailable_reason) <= 200),
  updated_at timestamptz not null default now()
);

comment on schema pinterest_auth is 'Elias''s own Pinterest app token, encrypted. No user or brand data, no Pinterest content.';
comment on table pinterest_auth.oauth_token is 'One encrypted Pinterest token pair with its refresh lock; server only.';

alter table pinterest_auth.oauth_token enable row level security;
revoke all on pinterest_auth.oauth_token from public, anon, authenticated;
grant select, insert, update, delete on pinterest_auth.oauth_token to service_role;

create function public.pinterest_token_read()
returns table (
  access_token_enc text, refresh_token_enc text, access_expires_at timestamptz, refresh_expires_at timestamptz,
  scopes text, unavailable_since timestamptz, unavailable_reason text, updated_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select t.access_token_enc, t.refresh_token_enc, t.access_expires_at, t.refresh_expires_at,
         t.scopes, t.unavailable_since, t.unavailable_reason, t.updated_at
  from pinterest_auth.oauth_token t
  where t.id = 1;
$$;

-- True when this owner now holds the lock; the database clock decides expiry
create function public.pinterest_token_lock(p_owner uuid, p_seconds integer)
returns boolean
language sql
set search_path = ''
as $$
  with taken as (
    update pinterest_auth.oauth_token
       set lock_owner = p_owner, lock_until = now() + make_interval(secs => greatest(p_seconds, 1))
     where id = 1 and (lock_until is null or lock_until < now())
     returning 1
  )
  select exists (select 1 from taken);
$$;

-- Both tokens in one update, only while this owner holds the lock
create function public.pinterest_token_save(
  p_owner uuid, p_access_token_enc text, p_refresh_token_enc text,
  p_access_expires_at timestamptz, p_refresh_expires_at timestamptz, p_scopes text
)
returns boolean
language sql
set search_path = ''
as $$
  with saved as (
    update pinterest_auth.oauth_token
       set access_token_enc = p_access_token_enc, refresh_token_enc = p_refresh_token_enc,
           access_expires_at = p_access_expires_at, refresh_expires_at = p_refresh_expires_at, scopes = p_scopes,
           lock_owner = null, lock_until = null, unavailable_since = null, unavailable_reason = null, updated_at = now()
     where id = 1 and lock_owner = p_owner and lock_until >= now()
     returning 1
  )
  select exists (select 1 from saved);
$$;

create function public.pinterest_token_unlock(p_owner uuid)
returns void
language sql
set search_path = ''
as $$
  update pinterest_auth.oauth_token set lock_owner = null, lock_until = null where id = 1 and lock_owner = p_owner;
$$;

-- The OAuth bootstrap's first pair (scripts/pinterest-oauth.mjs)
create function public.pinterest_token_bootstrap(
  p_access_token_enc text, p_refresh_token_enc text,
  p_access_expires_at timestamptz, p_refresh_expires_at timestamptz, p_scopes text
)
returns void
language sql
set search_path = ''
as $$
  insert into pinterest_auth.oauth_token (id, access_token_enc, refresh_token_enc, access_expires_at, refresh_expires_at, scopes, updated_at)
  values (1, p_access_token_enc, p_refresh_token_enc, p_access_expires_at, p_refresh_expires_at, p_scopes, now())
  on conflict (id) do update
    set access_token_enc = excluded.access_token_enc, refresh_token_enc = excluded.refresh_token_enc,
        access_expires_at = excluded.access_expires_at, refresh_expires_at = excluded.refresh_expires_at,
        scopes = excluded.scopes, lock_owner = null, lock_until = null,
        unavailable_since = null, unavailable_reason = null, updated_at = now();
$$;

create function public.pinterest_mark_unavailable(p_reason text)
returns void
language sql
set search_path = ''
as $$
  update pinterest_auth.oauth_token
     set unavailable_since = coalesce(unavailable_since, now()), unavailable_reason = left(p_reason, 200)
   where id = 1;
$$;

revoke execute on function public.pinterest_token_read() from public, anon, authenticated;
revoke execute on function public.pinterest_token_lock(uuid, integer) from public, anon, authenticated;
revoke execute on function public.pinterest_token_save(uuid, text, text, timestamptz, timestamptz, text) from public, anon, authenticated;
revoke execute on function public.pinterest_token_unlock(uuid) from public, anon, authenticated;
revoke execute on function public.pinterest_token_bootstrap(text, text, timestamptz, timestamptz, text) from public, anon, authenticated;
revoke execute on function public.pinterest_mark_unavailable(text) from public, anon, authenticated;
grant execute on function public.pinterest_token_read() to service_role;
grant execute on function public.pinterest_token_lock(uuid, integer) to service_role;
grant execute on function public.pinterest_token_save(uuid, text, text, timestamptz, timestamptz, text) to service_role;
grant execute on function public.pinterest_token_unlock(uuid) to service_role;
grant execute on function public.pinterest_token_bootstrap(text, text, timestamptz, timestamptz, text) to service_role;
grant execute on function public.pinterest_mark_unavailable(text) to service_role;

-- What a card keeps of the Pinterest signal, written by the daily cycle with
-- the card and never looked up again (BR-6, AR-9). Signed-in users only
-- (BR-4); deleted with its card after the 5-day window.
create table public.insight_pinterest (
  insight_id text primary key references public.insights (id) on delete cascade,
  -- Elias's own weight for the card, not a Pinterest figure
  score real not null constraint insight_pinterest_score_check check (score > 0 and score <= 1),
  -- Only while PINTEREST_KEYWORDS_IN_CARDS is true: one sentence in Elias's voice
  line text constraint insight_pinterest_line_check check (line is null or char_length(line) between 1 and 300)
);

comment on table public.insight_pinterest is 'Elias''s score from the Pinterest signal per card, and Elias''s sentence only when the flag allows one; signed-in users only.';

alter table public.insight_pinterest enable row level security;

create policy "Signed-in users can read Pinterest weights"
  on public.insight_pinterest for select
  to authenticated
  using (true);

revoke insert, update, delete on public.insight_pinterest from anon, authenticated;
