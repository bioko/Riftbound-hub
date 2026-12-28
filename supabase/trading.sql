-- =====================================================================
--  Trading list.   Paste this whole file in:
--  Supabase dashboard -> SQL Editor -> New query -> Run.   (Safe to run again.)
--  It only adds new things: nothing existing is changed.
-- =====================================================================
create table if not exists public.trading (
  user_id  uuid not null references auth.users(id) on delete cascade,
  card_id  text not null references public.cards(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (user_id, card_id)
);
alter table public.trading enable row level security;
drop policy if exists "own trading read" on public.trading;
create policy "own trading read" on public.trading for select using (user_id = auth.uid());
grant select on public.trading to authenticated;
-- no insert/update/delete policy: written only through set_trading()

-- put a card in / take it out of your Trading list
create or replace function public.set_trading(p_card text, p_trading boolean) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if p_trading then
    if not exists (select 1 from cards where id = p_card) then raise exception 'unknown card %', p_card; end if;
    insert into trading(user_id, card_id) values (uid, p_card) on conflict do nothing;
  else
    delete from trading where user_id = uid and card_id = p_card;
  end if;
end $$;

-- the Trading list (card ids) of somebody, for anyone holding their share link
create or replace function public.shared_trading(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(t.card_id order by t.card_id), '[]'::jsonb)
    from trading t join profiles p on p.id = t.user_id
   where p_token is not null and p.share_token = p_token
$$;

revoke all on function public.set_trading(text, boolean) from public, anon;
revoke all on function public.shared_trading(uuid) from public;
grant execute on function public.set_trading(text, boolean) to authenticated;
grant execute on function public.shared_trading(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
