-- =====================================================================
--  Riftbound hub — Supabase schema.   Paste this whole file in:
--  Supabase dashboard -> SQL Editor -> New query -> Run.   (Safe to run again.)
-- =====================================================================

-- ---------- card catalogue (shared by everybody, read-only for users) ----------
create table if not exists public.cards (
  id            text primary key,
  name          text not null,
  set_id        text not null,
  set_label     text,
  number        integer,
  number_text   text,
  type          text,
  rarity        text,
  orientation   text,
  max_copies    integer not null default 6,
  energy        integer,
  might         integer,
  power         integer,
  supertype     text,
  domains       text[] not null default '{}',
  tags          text[] not null default '{}',
  alt_art       boolean not null default false,
  overnumbered  boolean not null default false,
  signature     boolean not null default false,
  clean_name    text,
  image_path    text,                       -- path inside the public "cards" storage bucket
  updated_at    timestamptz not null default now()
);
alter table public.cards enable row level security;
drop policy if exists "catalogue is public" on public.cards;
create policy "catalogue is public" on public.cards for select using (true);
-- no insert/update/delete policy: only the publish tool (service key) can change the catalogue

-- ---------- profiles ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  username    text not null check (char_length(username) between 1 and 30),
  share_token uuid,                         -- null = sharing is off
  created_at  timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "own profile read" on public.profiles;
create policy "own profile read" on public.profiles for select using (id = auth.uid());
drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, username)
  values (new.id, left(coalesce(nullif(trim(new.raw_user_meta_data->>'username'), ''), split_part(new.email, '@', 1), 'player'), 30))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- collection (one row per user and card; written only through the functions below) ----------
create table if not exists public.collection (
  user_id      uuid not null references auth.users(id) on delete cascade,
  card_id      text not null references public.cards(id) on delete cascade,
  normal       integer not null default 0 check (normal between 0 and 999),
  foil         integer not null default 0 check (foil between 0 and 999),
  max_override integer check (max_override is null or max_override between 1 and 99),
  primary key (user_id, card_id)
);
alter table public.collection enable row level security;
drop policy if exists "own collection read" on public.collection;
create policy "own collection read" on public.collection for select using (user_id = auth.uid());

create table if not exists public.history (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references auth.users(id) on delete cascade,
  card_id   text not null,
  d_normal  integer not null,
  d_foil    integer not null,
  note      text,
  ts        timestamptz not null default now()
);
create index if not exists history_user_idx on public.history(user_id, id desc);
alter table public.history enable row level security;
drop policy if exists "own history read" on public.history;
create policy "own history read" on public.history for select using (user_id = auth.uid());

-- ---------- decks (the deck content is one JSON document) ----------
create table if not exists public.decks (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null default 'New deck' check (char_length(name) between 1 and 80),
  notes      text not null default '' check (char_length(notes) <= 5000),
  content    jsonb not null default '{}'::jsonb check (pg_column_size(content) < 60000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists decks_user_idx on public.decks(user_id, updated_at desc);
alter table public.decks enable row level security;
drop policy if exists "own decks" on public.decks;
create policy "own decks" on public.decks for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.touch_deck() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists decks_touch on public.decks;
create trigger decks_touch before update on public.decks for each row execute function public.touch_deck();

-- =====================================================================
--  Functions.  They run as the table owner but always act on auth.uid(),
--  so a user can only ever change their own rows — and only in valid ways.
-- =====================================================================
create or replace function public._max_of(p_user uuid, p_card text) returns integer
language sql stable set search_path = public as $$
  select coalesce((select max_override from collection where user_id = p_user and card_id = p_card),
                  (select max_copies from cards where id = p_card))
$$;

create or replace function public._adjust(p_user uuid, p_card text, p_dn integer, p_df integer, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n integer; f integer; nn integer; nf integer;
begin
  if p_user is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not exists (select 1 from cards where id = p_card) then raise exception 'unknown card %', p_card; end if;
  insert into collection(user_id, card_id) values (p_user, p_card) on conflict do nothing;
  select normal, foil into n, f from collection where user_id = p_user and card_id = p_card for update;
  nn := least(999, greatest(0, n + greatest(-100, least(100, coalesce(p_dn, 0)))));
  nf := least(999, greatest(0, f + greatest(-100, least(100, coalesce(p_df, 0)))));
  update collection set normal = nn, foil = nf where user_id = p_user and card_id = p_card;
  if nn <> n or nf <> f then
    insert into history(user_id, card_id, d_normal, d_foil, note) values (p_user, p_card, nn - n, nf - f, p_note);
  end if;
  return jsonb_build_object('normal', nn, 'foil', nf);
end $$;

-- manual +/- in the collection page
create or replace function public.adjust_card(p_card text, p_normal integer, p_foil integer, p_note text default 'manual')
returns jsonb language sql security definer set search_path = public as $$
  select public._adjust(auth.uid(), p_card, p_normal, p_foil, left(coalesce(p_note, 'manual'), 40))
$$;

-- scanner confirmation. A card is capped at max copies (normal + foil):
--   below the cap -> the copy is added (normal or foil);  at the cap -> a foil replaces one non-foil spot.
create or replace function public.confirm_scan(p_card text, p_foil boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); n integer := 0; f integer := 0; mx integer; act text; r jsonb;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  mx := public._max_of(uid, p_card);
  if mx is null then raise exception 'unknown card %', p_card; end if;
  select normal, foil into n, f from collection where user_id = uid and card_id = p_card;
  n := coalesce(n, 0); f := coalesce(f, 0);
  if n + f < mx then
    if p_foil then r := public._adjust(uid, p_card, 0, 1, 'scan foil'); act := 'added_foil';
    else r := public._adjust(uid, p_card, 1, 0, 'scan'); act := 'added'; end if;
  elsif p_foil and n > 0 then
    r := public._adjust(uid, p_card, -1, 1, 'foil swap'); act := 'swapped';
  else
    r := jsonb_build_object('normal', n, 'foil', f); act := 'nothing';
  end if;
  return r || jsonb_build_object('action', act);
end $$;

-- undo the latest change (scan or manual)
create or replace function public.undo_last() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); h history; r collection;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select * into h from history where user_id = uid order by id desc limit 1;
  if not found then return null; end if;
  update collection set normal = greatest(0, normal - h.d_normal), foil = greatest(0, foil - h.d_foil)
   where user_id = uid and card_id = h.card_id returning * into r;
  delete from history where id = h.id;
  return jsonb_build_object('card_id', h.card_id, 'normal', r.normal, 'foil', r.foil);
end $$;

-- change the copy limit of one card for yourself (null / 0 = back to the default)
create or replace function public.set_max(p_card text, p_max integer) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not exists (select 1 from cards where id = p_card) then raise exception 'unknown card %', p_card; end if;
  insert into collection(user_id, card_id, max_override) values (uid, p_card, nullif(least(99, greatest(0, coalesce(p_max, 0))), 0))
  on conflict (user_id, card_id) do update set max_override = excluded.max_override;
end $$;

-- one-time import of an old collection:  {"card-id": [normal, foil], ...}   (sets those counts)
create or replace function public.import_collection(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); k text; v jsonb; ok integer := 0; skipped jsonb := '[]'::jsonb;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if jsonb_typeof(p_items) <> 'object' then raise exception 'expected an object'; end if;
  for k, v in select * from jsonb_each(p_items) loop
    if exists (select 1 from cards where id = k) then
      insert into collection(user_id, card_id, normal, foil)
      values (uid, k, least(999, greatest(0, coalesce((v->>0)::integer, 0))), least(999, greatest(0, coalesce((v->>1)::integer, 0))))
      on conflict (user_id, card_id) do update set normal = excluded.normal, foil = excluded.foil;
      ok := ok + 1;
    else
      skipped := skipped || to_jsonb(k);
    end if;
  end loop;
  return jsonb_build_object('imported', ok, 'skipped', skipped);
end $$;

-- sharing: returns the share token (or null when switched off)
create or replace function public.set_sharing(p_enabled boolean, p_regenerate boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); t uuid;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select share_token into t from profiles where id = uid;
  if not p_enabled then t := null;
  elsif t is null or p_regenerate then t := gen_random_uuid(); end if;
  update profiles set share_token = t where id = uid;
  return t;
end $$;

-- read-only view of somebody's collection + decks for anyone holding their share link
create or replace function public.shared_view(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p profiles;
begin
  if p_token is null then return null; end if;
  select * into p from profiles where share_token = p_token;
  if not found then return null; end if;
  return jsonb_build_object(
    'username', p.username,
    'collection', coalesce((select jsonb_agg(jsonb_build_object('card_id', card_id, 'normal', normal, 'foil', foil, 'max_override', max_override))
                              from collection where user_id = p.id and (normal > 0 or foil > 0 or max_override is not null)), '[]'::jsonb),
    'decks', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'notes', notes, 'content', content, 'updated_at', updated_at) order by updated_at desc)
                         from decks where user_id = p.id), '[]'::jsonb));
end $$;

-- ---------- who may call what ----------
revoke all on function public._max_of(uuid, text) from public, anon, authenticated;
revoke all on function public._adjust(uuid, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.adjust_card(text, integer, integer, text) from public, anon;
revoke all on function public.confirm_scan(text, boolean) from public, anon;
revoke all on function public.undo_last() from public, anon;
revoke all on function public.set_max(text, integer) from public, anon;
revoke all on function public.import_collection(jsonb) from public, anon;
revoke all on function public.set_sharing(boolean, boolean) from public, anon;
revoke all on function public.shared_view(uuid) from public;
grant execute on function public.adjust_card(text, integer, integer, text) to authenticated;
grant execute on function public.confirm_scan(text, boolean) to authenticated;
grant execute on function public.undo_last() to authenticated;
grant execute on function public.set_max(text, integer) to authenticated;
grant execute on function public.import_collection(jsonb) to authenticated;
grant execute on function public.set_sharing(boolean, boolean) to authenticated;
grant execute on function public.shared_view(uuid) to anon, authenticated;
