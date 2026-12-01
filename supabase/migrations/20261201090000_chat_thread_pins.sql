-- Pinning a conversation on /chat ("Sematkan" in a thread card's menu).
-- Pinned threads list first, newest pin first; the rest follow by their
-- last message. Users may change pinned_at on their own threads and nothing
-- else: the column-level grant keeps card_snapshot and the timestamps
-- server-written.

alter table public.chat_threads add column pinned_at timestamptz;

create policy "Users can pin their own chat threads"
  on public.chat_threads for update
  to authenticated
  using ((select auth.uid()) = user_id and public.can_access_brand(brand_profile_id))
  with check ((select auth.uid()) = user_id and public.can_access_brand(brand_profile_id));

grant update (pinned_at) on public.chat_threads to authenticated;
