-- =====================================================================
-- 0017_surface_access.sql — getting to the airport from the ground.
--
-- Adds the bus and coach station beside the train station, and makes the
-- two of them share one capped bonus instead of stacking without limit.
-- Run it after 0016. Safe to run twice. If a later file has been run,
-- run every later one again afterwards, in order: they replace functions that
-- this one defines.
-- Prices, gates and effects mirror
-- LOT_BUILDINGS, SURFACE_CAP and SURFACE_LOTS in src/data.js;
-- check-parity.mjs compares every one.
-- =====================================================================

alter table aerovia.lots drop constraint if exists lots_building_check;
alter table aerovia.lots add constraint lots_building_check
  check (building in ('solar','mail','shops','school','weather','hotel','cold','bus','rail'));

create or replace function aerovia.lot_cost(p_building text, p_level int) returns bigint
  language sql immutable parallel safe as $$ select (case p_building
    when 'solar' then array[3500000,16000000,52000000]
    when 'mail' then array[6000000,24000000,80000000]
    when 'shops' then array[8000000,32000000,110000000]
    when 'school' then array[7000000,28000000,90000000]
    when 'weather' then array[11000000,42000000,140000000]
    when 'hotel' then array[15000000,56000000,170000000]
    when 'cold' then array[13000000,48000000,150000000]
    when 'bus' then array[9000000,33000000,100000000]
    when 'rail' then array[40000000,130000000,350000000]
  end)[p_level]::bigint $$;
create or replace function aerovia.lot_gate(p_building text, p_level int) returns int
  language sql immutable parallel safe as $$ select (case p_building
    when 'solar' then array[2,6,10]
    when 'mail' then array[3,7,11]
    when 'shops' then array[4,8,12]
    when 'school' then array[5,9,13]
    when 'weather' then array[6,10,14]
    when 'hotel' then array[7,11,15]
    when 'cold' then array[8,12,16]
    when 'bus' then array[5,9,13]
    when 'rail' then array[12,16,20]
  end)[p_level]::int $$;
create or replace function aerovia.lot_effect(p_building text, p_level int) returns numeric
  language sql immutable parallel safe as $$ select (case p_building
    when 'solar' then array[0.25::numeric,0.45::numeric,0.65::numeric]
    when 'mail' then array[250::numeric,600::numeric,1200::numeric]
    when 'shops' then array[0.08::numeric,0.14::numeric,0.2::numeric]
    when 'school' then array[0.1::numeric,0.2::numeric,0.3::numeric]
    when 'weather' then array[0.04::numeric,0.07::numeric,0.1::numeric]
    when 'hotel' then array[8000::numeric,20000::numeric,45000::numeric]
    when 'cold' then array[0.1::numeric,0.18::numeric,0.26::numeric]
    when 'bus' then array[0.02::numeric,0.035::numeric,0.05::numeric]
    when 'rail' then array[0.04::numeric,0.07::numeric,0.11::numeric]
  end)[p_level] $$;
create or replace function aerovia.lot_name(p_building text) returns text
  language sql immutable parallel safe as $$ select case p_building
    when 'solar' then 'solar field'
    when 'mail' then 'air mail office'
    when 'shops' then 'shops and cafés'
    when 'school' then 'flight academy'
    when 'weather' then 'weather station'
    when 'hotel' then 'airport hotel'
    when 'cold' then 'cold store'
    when 'bus' then 'bus and coach station'
    when 'rail' then 'train station'
  end $$;

-- ---------- surface access: two ways to the same door, one capped bonus ----------
create or replace function aerovia.surface_cap() returns numeric
  language sql immutable parallel safe as $$ select 0.15::numeric $$;
create or replace function aerovia.surface_fx(p_airline uuid) returns numeric
  language sql stable set search_path = aerovia, public as $$
  select least(aerovia.surface_cap(),
               aerovia.lot_fx(p_airline, 'bus') + aerovia.lot_fx(p_airline, 'rail')) $$;

create or replace function aerovia.lot_pay(p_pay bigint, p_airline uuid, p_cargo boolean, p_home boolean) returns bigint
  language sql stable set search_path = aerovia, public as $$
  select case when p_cargo
    then round(p_pay * (1 + case when p_home then aerovia.lot_fx(p_airline, 'cold') else 0 end))
    else round(p_pay * (1 + aerovia.surface_fx(p_airline)
                          + case when p_home then aerovia.lot_fx(p_airline, 'shops') else 0 end))
         + aerovia.lot_fx(p_airline, 'mail') * 100
  end::bigint $$;
