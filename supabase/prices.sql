-- =====================================================================
--  Card prices (Cardmarket, in euros), refreshed every day by Supabase itself.
--  Run this file once in the SQL Editor.  It can be run again safely (do it after an update of this file).
--
--  Public files, no key needed:
--    * Cardmarket's daily price guides                     -> the prices
--    * Riftbound: RiftHunt's card list                     -> which Cardmarket product is which printing
--    * One Piece: Cardmarket's product list + dotgg's list -> same thing (looked at on Mondays only, it rarely changes)
--  If one of them is down, the prices of the day before stay.
--
--  Refresh by hand:   select public.refresh_prices();   select public.refresh_prices_onepiece(true);    (true = also match new cards now)
--  Last runs:         select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
--  Stop it:           select cron.unschedule('refresh-prices');  select cron.unschedule('refresh-prices-onepiece');
-- =====================================================================
create extension if not exists http with schema extensions;
create extension if not exists pg_cron;

create table if not exists public.card_prices (
  card_id     text primary key references public.cards(id) on delete cascade,
  product_id  integer not null,             -- Cardmarket product
  foil_only   boolean not null default false, -- printed in foil only: its "normal" prices are foils listed without the foil label
  low         numeric, trend      numeric, avg7      numeric, avg30      numeric,
  low_foil    numeric, trend_foil numeric, avg7_foil numeric, avg30_foil numeric,
  price_date  date                          -- day of the price guide
);
alter table public.card_prices add column if not exists game text not null default 'riftbound';
alter table public.card_prices enable row level security;
drop policy if exists "prices are public" on public.card_prices;
create policy "prices are public" on public.card_prices for select using (true);
-- no insert/update/delete policy: only the daily job changes the prices
grant select on public.card_prices to anon, authenticated;

-- "Annie - Dark Child (Metal)" -> anniedarkchild   /   metal
create or replace function public._price_base(s text) returns text language sql immutable set search_path = '' as
$$ select regexp_replace(lower(regexp_replace(s, '\([^()]*\)', '', 'g')), '[^a-z0-9]', '', 'g') $$;
create or replace function public._price_suffix(s text) returns text language sql immutable set search_path = '' as
$$ select regexp_replace(lower(coalesce(substring(s from '\(([^()]*)\)\s*$'), '')), '[^a-z0-9]', '', 'g') $$;

-- copies the figures of a price guide to the cards whose product we know; returns how many
create or replace function public._save_guide(p_guide jsonb) returns integer
language plpgsql set search_path = public as $$
declare n integer;
begin
  if coalesce(jsonb_array_length(p_guide->'priceGuides'), 0) = 0 then raise exception 'the price guide is empty'; end if;
  update card_prices p set
      low = g.low, trend = g.trend, avg7 = g.avg7, avg30 = g.avg30,
      low_foil = g.low_foil, trend_foil = g.trend_foil, avg7_foil = g.avg7_foil, avg30_foil = g.avg30_foil,
      price_date = left(p_guide->>'createdAt', 10)::date
  from (select (x->>'idProduct')::integer as pid,                                             -- 0 means "no sale" in the file
               nullif((x->>'low')::numeric, 0) as low, nullif((x->>'trend')::numeric, 0) as trend,
               nullif((x->>'avg7')::numeric, 0) as avg7, nullif((x->>'avg30')::numeric, 0) as avg30,
               nullif((x->>'low-foil')::numeric, 0) as low_foil, nullif((x->>'trend-foil')::numeric, 0) as trend_foil,
               nullif((x->>'avg7-foil')::numeric, 0) as avg7_foil, nullif((x->>'avg30-foil')::numeric, 0) as avg30_foil
        from jsonb_array_elements(p_guide->'priceGuides') x) g
  where g.pid = p.product_id;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- Riftbound ----------
-- p_guide = Cardmarket's price guide, p_cards = RiftHunt's card list (null = keep the products we already know)
create or replace function public._save_prices(p_guide jsonb, p_cards jsonb) returns integer
language plpgsql set search_path = public as $$
begin
  if p_cards is not null then
    with rh as materialized (
      select case when rid ~ '^rftb-' then regexp_replace(rid, '^rftb-', 'pr-')               -- same promos, other set code
                  when rid ~ '^ogn-\d+b-' then regexp_replace(rid, '^ogn-', 'opp-') else rid end as rid,
             pid, foil_only, _price_base(name) as base, _price_suffix(name) as suffix
      from (select lower(x->>'riftboundId') as rid, x->>'name' as name, x->'finishes' = '["foil"]'::jsonb as foil_only,
                   case when x->>'cardmarketId' ~ '^\d+$' then (x->>'cardmarketId')::integer end as pid
            from jsonb_array_elements(p_cards->'cards') x) r
    ), ours as materialized (
      select id, _price_base(name) as base, _price_suffix(name) as suffix,
             regexp_replace(lower(id), '^([^-]+-[^-]+-\d+)-[a-z0-9]+$', '\1') as rid,         -- opp-109-166-champion -> opp-109-166
             lower(id) ~ '^[^-]+-[^-]+-\d+-[a-z0-9]+$' as version
      from cards where game = 'riftbound'
    ), cand as (
      select o.id, o.version, o.suffix = r.suffix as same_version, r.pid, r.foil_only,
             count(*) over (partition by o.id) as choices                                     -- counted before the rows without a product are dropped
      from ours o join (select distinct k.key, rh.* from rh, unnest(array[rid, replace(substring(rid from '^[^-]+-[^-]+'), '*', 's')]) k(key)) r
           on r.key = o.rid                                                                   -- some of our ids are short: rad-021, rad-176s (= rad-176*-167)
      where strpos(r.base, o.base) > 0 or strpos(o.base, r.base) > 0
    ), good as (
      -- several versions under one number (Metal, Champion, Top 8): the version must be the same.  No certain match = no price.
      select id, pid, foil_only, count(*) over (partition by id) as per_card, count(*) over (partition by pid) as per_product
      from cand where pid is not null and ((choices = 1 and not version) or same_version)
    )
    insert into card_prices as p (card_id, product_id, foil_only)
    select id, pid, coalesce(foil_only, false) from good where per_card = 1 and per_product = 1
    on conflict (card_id) do update set product_id = excluded.product_id, foil_only = excluded.foil_only,
      price_date = case when p.product_id = excluded.product_id then p.price_date end;
  end if;

  return _save_guide(p_guide);
end $$;

-- ---------- One Piece ----------
-- Cardmarket does not say which art a product is, and lists most sets twice (English and Japanese). So, for each card:
--   1. the set: the Cardmarket set where most of the set's products known by dotgg are (the English one, like our cards)
--   2. as many products as versions of the card in that set:  the cheapest is the ordinary version,
--      the others are put in the same order as their US prices
--   3. otherwise the product given by dotgg
-- and the price must make sense next to the US price.  In doubt: no price.
create or replace function public._match_onepiece(p_guide jsonb, p_list jsonb, p_cards jsonb) returns void
language plpgsql set search_path = public as $$
begin
  with prod as materialized (
    select (x->>'idProduct')::integer as pid, (x->>'idExpansion')::integer as exp, substring(x->>'name' from '\(([A-Z]+\d*-\d+)\)') as num, g.eur
    from jsonb_array_elements(p_list->'products') x
    left join (select (y->>'idProduct')::integer as pid, coalesce(nullif((y->>'avg30')::numeric, 0), nullif((y->>'trend')::numeric, 0)) as eur
               from jsonb_array_elements(p_guide->'priceGuides') y) g on g.pid = (x->>'idProduct')::integer
  ), dg as materialized (
    select x->>'id' as id, case when x->>'cmid' ~ '^\d+$' then (x->>'cmid')::integer end as pid,
           nullif(greatest(coalesce(nullif(x->>'price', '')::numeric, 0), coalesce(nullif(x->>'foilPrice', '')::numeric, 0)), 0) as usd
    from jsonb_array_elements(p_cards) x where x->>'language' = 'en'
  ), ours as materialized (
    select c.id, substring(c.id from '^[A-Z]+\d*-\d+') as num, c.id !~ '_p' as plain,                                -- EB01-003, EB01-003_r1 (reprint), EB01-003_p1 (other art)
           coalesce(substring(c.id from '_[pr](\d+)$')::integer, 0) as nr,
           trim(regexp_replace(regexp_replace(c.set_label, '<[^>]*>', ' ', 'g'), '\s+', ' ', 'g')) as label, d.usd, p.pid as dotgg
    from cards c left join dg d on d.id = c.id
    left join prod p on p.pid = d.pid and p.num = substring(c.id from '^[A-Z]+\d*-\d+')
    where c.game = 'onepiece'
  ), votes as (
    select o.label, p.exp, count(*) as n, sum(count(*)) over (partition by o.label) as total,
           row_number() over (partition by o.label order by count(*) desc) as place
    from ours o join prod p on p.pid = o.dotgg group by o.label, p.exp
  ), sets as (
    select label, exp from votes where place = 1 and n >= 3 and n >= 0.6 * total and label not in ('Promotion card', 'Other Product Card')
    union all
    -- sets dotgg has (almost) no product for: the one of the two Cardmarket sets whose prices follow the US prices of the English cards (checked 2027-01-01)
    select l.label, m.exp from (select distinct label from ours) l
    join (values ('%STRONGEST WARRIORS%', 6492), ('%THE DOMINANCE OF GOD%', 6772), ('%HEROINES EDITION vol.2%', 6562),
                 ('%Green Uta%', 5748), ('%Blue Donquixote%', 5749), ('%Purple Monkey.D.Luffy%', 5750)) m(pattern, exp) on l.label like m.pattern
    where not exists (select 1 from votes v where v.label = l.label and v.n >= 3)
  ), vers as (
    select o.*, s.exp, count(*) over w as n, bool_or(o.plain) over w as has_plain,
           row_number() over (partition by o.label, o.num order by o.plain desc, o.nr) as ord
    from ours o join sets s on s.label = o.label window w as (partition by o.label, o.num)
  ), ranked as (
    select v.*, v.has_plain and v.ord = 1 as base,
           row_number() over (partition by v.label, v.num order by (v.has_plain and v.ord = 1) desc, v.usd nulls last, v.ord) as pos,
           count(*) over (partition by v.label, v.num, (v.has_plain and v.ord = 1), v.usd) as same_usd,
           bool_or(v.usd is null and not (v.has_plain and v.ord = 1)) over (partition by v.label, v.num) as usd_missing
    from vers v
  ), stock as (
    select p.*, count(*) over w as n, bool_or(p.eur is null) over w as eur_missing,
           row_number() over (partition by p.exp, p.num order by p.eur, p.pid) as pos, row_number() over (partition by p.exp, p.num order by p.pid) as ord
    from prod p window w as (partition by p.exp, p.num)
  ), ruled as (
    select r.id, s.pid from ranked r join stock s on s.exp = r.exp and s.num = r.num and s.n = r.n and s.pos = r.pos
    where r.n = 1 or (not s.eur_missing and (r.base or (r.n = 2 and r.has_plain)
      or (not r.usd_missing and r.same_usd = 1 and (r.dotgg is null or r.dotgg = s.pid or r.ord = s.ord))))
  ), picked as (
    select o.id, coalesce(u.pid, o.dotgg) as pid, u.pid is not null as sure, o.usd
    from ours o left join ruled u on u.id = o.id
  ), good as (
    select k.id, k.pid, count(*) over (partition by k.pid) as per_product
    from picked k join prod p on p.pid = k.pid
    where case when greatest(p.eur, k.usd) < 3 then true                          -- a few cents: US and EU prices are not comparable
               when p.eur is null or k.usd is null then k.sure
               else p.eur / k.usd between (case when k.sure then 0.125 else 0.2 end) and (case when k.sure then 8 else 5 end) end
  )
  insert into card_prices as c (card_id, product_id, game)
  select id, pid, 'onepiece' from good where per_product = 1
  on conflict (card_id) do update set product_id = excluded.product_id, game = excluded.game,
    price_date = case when c.product_id = excluded.product_id then c.price_date end;
end $$;

-- ---------- downloads ----------
create or replace function public._get_json(p_url text) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare r record;
begin
  perform set_config('http.curlopt_timeout_ms', '40000', true);     -- the default is 5 seconds
  select status, content into r from http_get(p_url);
  if r.status <> 200 then raise exception 'HTTP % for %', r.status, p_url; end if;
  return r.content::jsonb;
end $$;

-- both return how many cards were updated
create or replace function public.refresh_prices() returns integer
language plpgsql set search_path = public as $$
declare guide jsonb; list jsonb;
begin
  guide := _get_json('https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_22.json');
  begin
    list := _get_json('https://api.rifthunt.com/bulk/cards');
  exception when others then
    raise warning 'RiftHunt: %', sqlerrm;                            -- new cards wait until tomorrow, the others are still updated
  end;
  return _save_prices(guide, list);
end $$;

create or replace function public.refresh_prices_onepiece(p_match boolean default false) returns integer
language plpgsql set search_path = public as $$
declare guide jsonb;
begin
  guide := _get_json('https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_18.json');
  if p_match or extract(isodow from now()) = 1 or not exists (select 1 from card_prices where game = 'onepiece') then
    begin
      perform _match_onepiece(guide, _get_json('https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_18.json'),
                                     _get_json('https://api.dotgg.gg/cgfw/getcards?game=onepiece'));
    exception when others then
      raise warning 'One Piece products: %', sqlerrm;                -- the cards already matched are still updated
    end;
  end if;
  return _save_guide(guide);
end $$;

revoke all on function public._price_base(text) from public, anon, authenticated;
revoke all on function public._price_suffix(text) from public, anon, authenticated;
revoke all on function public._save_prices(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public._save_guide(jsonb) from public, anon, authenticated;
revoke all on function public._match_onepiece(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public._get_json(text) from public, anon, authenticated;
revoke all on function public.refresh_prices() from public, anon, authenticated;
revoke all on function public.refresh_prices_onepiece(boolean) from public, anon, authenticated;

-- every day at 05:17 and 13:17 UTC (the guide is published during the night; the second run is a safety net)
select cron.schedule('refresh-prices', '17 5,13 * * *', 'select public.refresh_prices()');
select cron.schedule('refresh-prices-onepiece', '27 5,13 * * *', 'select public.refresh_prices_onepiece()');

-- first prices, right now
select public.refresh_prices() as riftbound_cards, public.refresh_prices_onepiece(true) as onepiece_cards;
