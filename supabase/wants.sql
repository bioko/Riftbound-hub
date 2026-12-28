-- =====================================================================
--  Wants list (how many copies of a card you are looking for).   Paste this whole file in:
--  Supabase dashboard -> SQL Editor -> New query -> Run.   (Safe to run again.)
--  It only adds new things: nothing existing is changed.
-- =====================================================================
create table if not exists public.wants (
  user_id  uuid not null references auth.users(id) on delete cascade,
  card_id  text not null references public.cards(id) on delete cascade,
  qty      integer not null check (qty between 1 and 999),      -- 0 = no row
  added_at timestamptz not null default now(),
  primary key (user_id, card_id)
);
alter table public.wants enable row level security;
drop policy if exists "own wants read" on public.wants;
create policy "own wants read" on public.wants for select using (user_id = auth.uid());
grant select on public.wants to authenticated;
-- no insert/update/delete policy: written only through set_want_qty()

-- set how many copies of a card you want (0 = take it out of the list)
create or replace function public.set_want_qty(p_card text, p_qty integer) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q integer := least(999, greatest(0, coalesce(p_qty, 0)));
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if q = 0 then
    delete from wants where user_id = uid and card_id = p_card;
  else
    if not exists (select 1 from cards where id = p_card) then raise exception 'unknown card %', p_card; end if;
    insert into wants(user_id, card_id, qty) values (uid, p_card, q)
    on conflict (user_id, card_id) do update set qty = excluded.qty;
  end if;
end $$;

-- the Wants list of somebody, {"card-id": copies, ...}, for anyone holding their share link
create or replace function public.shared_wants_qty(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(w.card_id, w.qty), '{}'::jsonb)
    from wants w join profiles p on p.id = w.user_id
   where p_token is not null and p.share_token = p_token
$$;

revoke all on function public.set_want_qty(text, integer) from public, anon;
revoke all on function public.shared_wants_qty(uuid) from public;
grant execute on function public.set_want_qty(text, integer) to authenticated;
grant execute on function public.shared_wants_qty(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
