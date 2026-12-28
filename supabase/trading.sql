-- =====================================================================
--  Trading list.   Paste this whole file in:
--  Supabase dashboard -> SQL Editor -> New query -> Run.   (Safe to run again.)
--  It only adds new things: nothing existing is changed. If you ran an older version of this
--  file, run it again: cards already in your Trading list are kept, with a count of 1.
-- =====================================================================
create table if not exists public.trading (
  user_id  uuid not null references auth.users(id) on delete cascade,
  card_id  text not null references public.cards(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (user_id, card_id)
);
-- how many copies you want to trade (0 = no row)
alter table public.trading add column if not exists qty integer not null default 1 check (qty between 1 and 999);
alter table public.trading enable row level security;
drop policy if exists "own trading read" on public.trading;
create policy "own trading read" on public.trading for select using (user_id = auth.uid());
grant select on public.trading to authenticated;
-- no insert/update/delete policy: written only through the functions below

-- set how many copies of a card you want to trade (0 = take it out of the list)
create or replace function public.set_trading_qty(p_card text, p_qty integer) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q integer := least(999, greatest(0, coalesce(p_qty, 0)));
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if q = 0 then
    delete from trading where user_id = uid and card_id = p_card;
  else
    if not exists (select 1 from cards where id = p_card) then raise exception 'unknown card %', p_card; end if;
    insert into trading(user_id, card_id, qty) values (uid, p_card, q)
    on conflict (user_id, card_id) do update set qty = excluded.qty;
  end if;
end $$;

-- the Trading list of somebody, {"card-id": copies, ...}, for anyone holding their share link
create or replace function public.shared_trading_qty(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(t.card_id, t.qty), '{}'::jsonb)
    from trading t join profiles p on p.id = t.user_id
   where p_token is not null and p.share_token = p_token
$$;

-- older on/off versions, kept so pages opened before the update still work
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

create or replace function public.shared_trading(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(t.card_id order by t.card_id), '[]'::jsonb)
    from trading t join profiles p on p.id = t.user_id
   where p_token is not null and p.share_token = p_token
$$;

revoke all on function public.set_trading_qty(text, integer) from public, anon;
revoke all on function public.shared_trading_qty(uuid) from public;
grant execute on function public.set_trading_qty(text, integer) to authenticated;
grant execute on function public.shared_trading_qty(uuid) to anon, authenticated;
revoke all on function public.set_trading(text, boolean) from public, anon;
revoke all on function public.shared_trading(uuid) from public;
grant execute on function public.set_trading(text, boolean) to authenticated;
grant execute on function public.shared_trading(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
