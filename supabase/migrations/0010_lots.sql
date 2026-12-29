-- =====================================================================
-- 0010_lots.sql — land across the road, and what you build on it.
--
-- Run it after 0009 and before publishing a page that expects it.
-- Safe to run twice. Prices and effects mirror LAND_PRICES and LOT_BUILDINGS in
-- src/data.js; check-parity.mjs compares every one.
-- =====================================================================

create table if not exists aerovia.lots (
  airline_id uuid not null references aerovia.airlines on delete cascade,
  lot        int  not null check (lot between 1 and 6),
  building   text check (building in ('solar','mail','shops','school','weather','hotel','cold','rail')),
  level      int  not null default 0 check (level between 0 and 3),
  emptied_at timestamptz not null default now(),        -- the hotel safe
  primary key (airline_id, lot),
  unique (airline_id, building),                        -- one of each
  check ((building is null) = (level = 0))
);
alter table aerovia.lots enable row level security;
drop policy if exists lots_own on aerovia.lots;
create policy lots_own on aerovia.lots
  for select to authenticated using (airline_id = aerovia.my_airline());

-- Every ledger_kind_check lists all the kinds there are, later ones too, so
-- that running this file again does not trip over rows already written.
alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund','contract','service','sale','crew','focus'));

-- ---------- prices (cents), levels needed, effects ----------
create or replace function aerovia.land_cost(p_n int) returns bigint
  language sql immutable parallel safe as $$ select (array[2000000,6000000,18000000,50000000,140000000,350000000])[p_n]::bigint $$;
create or replace function aerovia.land_gate(p_n int) returns int
  language sql immutable parallel safe as $$ select (array[2,4,7,10,13,17])[p_n] $$;
create or replace function aerovia.lot_cost(p_building text, p_level int) returns bigint
  language sql immutable parallel safe as $$ select (case p_building
    when 'solar' then array[3500000,16000000,52000000]
    when 'mail' then array[6000000,24000000,80000000]
    when 'shops' then array[8000000,32000000,110000000]
    when 'school' then array[7000000,28000000,90000000]
    when 'weather' then array[11000000,42000000,140000000]
    when 'hotel' then array[15000000,56000000,170000000]
    when 'cold' then array[13000000,48000000,150000000]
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
    when 'rail' then array[0.04::numeric,0.07::numeric,0.11::numeric]
  end)[p_level] $$;

create or replace function aerovia.lot_fx(p_airline uuid, p_building text) returns numeric
  language sql stable set search_path = aerovia, public as $$
  select coalesce((select aerovia.lot_effect(building, level) from aerovia.lots
                    where airline_id = p_airline and building = p_building), 0) $$;
create or replace function aerovia.lot_pay(p_pay bigint, p_airline uuid, p_cargo boolean, p_home boolean) returns bigint
  language sql stable set search_path = aerovia, public as $$
  select case when p_cargo
    then round(p_pay * (1 + case when p_home then aerovia.lot_fx(p_airline, 'cold') else 0 end))
    else round(p_pay * (1 + aerovia.lot_fx(p_airline, 'rail')
                          + case when p_home then aerovia.lot_fx(p_airline, 'shops') else 0 end))
         + aerovia.lot_fx(p_airline, 'mail') * 100
  end::bigint $$;
create or replace function aerovia.flight_xp(p_dist int, p_airline uuid) returns int
  language sql stable set search_path = aerovia, public as $$
  select round(greatest(12, round(p_dist / 3.0)) * (1 + aerovia.lot_fx(p_airline, 'school')))::int $$;

-- ---------- buy, build, upgrade, clear, collect ----------
create or replace function public.aerovia_lot(p_lot int, p_act text, p_building text default null)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  al record; l record; has boolean; n int; v_cost bigint; v_gate int; v_rent bigint := 0; v_what text;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();                   -- flights that landed pay first
  select * into al from aerovia.airlines where id = a_id for update;
  if p_lot is null or p_lot < 1 or p_lot > 6 then raise exception 'No such lot.' using errcode = 'P0001'; end if;
  select * into l from aerovia.lots where airline_id = a_id and lot = p_lot for update;
  has := found;

  if p_act = 'buy' then
    if has then raise exception 'This lot is already yours.' using errcode = 'P0001'; end if;
    select count(*) + 1 into n from aerovia.lots where airline_id = a_id;
    v_cost := aerovia.land_cost(n); v_gate := aerovia.land_gate(n); v_what := 'Bought lot ' || p_lot;
  elsif not has then
    raise exception 'Buy this lot first.' using errcode = 'P0001';
  elsif p_act = 'build' then
    if l.building is not null then raise exception 'This lot is not empty.' using errcode = 'P0001'; end if;
    v_cost := aerovia.lot_cost(p_building, 1); v_gate := aerovia.lot_gate(p_building, 1);
    if v_cost is null then raise exception 'Unknown building.' using errcode = 'P0001'; end if;
    if exists (select 1 from aerovia.lots where airline_id = a_id and building = p_building) then
      raise exception 'You already have one.' using errcode = 'P0001';
    end if;
    v_what := 'Built the ' || aerovia.lot_name(p_building);
  elsif l.building is null then
    raise exception 'This lot is empty.' using errcode = 'P0001';
  elsif p_act = 'upgrade' then
    v_cost := aerovia.lot_cost(l.building, l.level + 1); v_gate := aerovia.lot_gate(l.building, l.level + 1);
    if v_cost is null then raise exception 'Already at the top level.' using errcode = 'P0001'; end if;
    v_what := 'Upgraded the ' || aerovia.lot_name(l.building) || ' to level ' || (l.level + 1);
  elsif p_act = 'collect' then
    if l.building <> 'hotel' then raise exception 'There is nothing to collect here.' using errcode = 'P0001'; end if;
  elsif p_act is distinct from 'clear' then
    raise exception 'Unknown order.' using errcode = 'P0001';
  end if;

  if v_cost is not null then
    if aerovia.level_of(al.xp) < v_gate then raise exception 'Needs level %.', v_gate using errcode = 'P0001'; end if;
    if al.cash < v_cost then raise exception 'Not enough cash.' using errcode = 'P0001'; end if;
  end if;

  -- the hotel safe: emptied by hand, and before its rate changes
  if has and l.building = 'hotel' and p_act in ('collect', 'upgrade', 'clear') then
    v_rent := floor(least(8, extract(epoch from now() - l.emptied_at) / 3600)
                    * aerovia.lot_fx(a_id, 'hotel'))::bigint * 100;
    if v_rent <= 0 and p_act = 'collect' then raise exception 'The safe is still empty.' using errcode = 'P0001'; end if;
    update aerovia.lots set emptied_at = now() where airline_id = a_id and lot = p_lot;
    if v_rent > 0 then
      update aerovia.airlines set cash = cash + v_rent where id = a_id;
      insert into aerovia.ledger (airline_id, kind, amount, note) values (a_id, 'rent', v_rent, 'Collected from the hotel');
    end if;
  end if;

  if v_cost is not null then
    update aerovia.airlines set cash = cash - v_cost where id = a_id;
    insert into aerovia.ledger (airline_id, kind, amount, note) values (a_id, 'lot', -v_cost, v_what);
  end if;
  if p_act = 'buy' then
    insert into aerovia.lots (airline_id, lot) values (a_id, p_lot);
  elsif p_act = 'build' then
    update aerovia.lots set building = p_building, level = 1, emptied_at = now() where airline_id = a_id and lot = p_lot;
  elsif p_act = 'upgrade' then
    update aerovia.lots set level = level + 1 where airline_id = a_id and lot = p_lot;
  elsif p_act = 'clear' then                  -- half of what went into it comes back
    select sum(aerovia.lot_cost(l.building, i)) / 2 into v_cost from generate_series(1, l.level) i;
    update aerovia.airlines set cash = cash + v_cost where id = a_id;
    insert into aerovia.ledger (airline_id, kind, amount, note)
         values (a_id, 'refund', v_cost, 'Tore down the ' || aerovia.lot_name(l.building));
    update aerovia.lots set building = null, level = 0 where airline_id = a_id and lot = p_lot;
  end if;
end $$;
create or replace function aerovia.lot_name(p_building text) returns text
  language sql immutable parallel safe as $$ select case p_building
    when 'solar' then 'solar field'
    when 'mail' then 'air mail office'
    when 'shops' then 'shops and cafés'
    when 'school' then 'flight academy'
    when 'weather' then 'weather station'
    when 'hotel' then 'airport hotel'
    when 'cold' then 'cold store'
    when 'rail' then 'train station'
  end $$;
grant execute on function public.aerovia_lot(int, text, text) to anon, authenticated;

-- ---------- flights, with what the lots add ----------
create or replace function aerovia.settle()
returns table (landed int, earned bigint, by_scheduler int)
language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id     uuid := aerovia.my_airline();
  v_landed int := 0; v_earned bigint := 0; v_sched int := 0;
  f        record;
  b_hangar int; b_office int;
  floor_t  timestamptz;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  -- one at a time per airline, or two tabs could land the same flight twice
  perform 1 from aerovia.airlines where id = a_id for update;

  select level into b_hangar from aerovia.buildings where airline_id = a_id and building = 'hangar';
  select level into b_office from aerovia.buildings where airline_id = a_id and building = 'office';

  for f in select * from aerovia.flights
            where airline_id = a_id and not settled and arrive_at <= now()
            order by arrive_at loop
    update aerovia.flights set settled = true where id = f.id;
    update aerovia.airlines
       set cash = cash + (f.pay - f.cost),
           xp   = xp + aerovia.flight_xp(f.dist_km, a_id)
     where id = a_id;
    update aerovia.aircraft
       set free_at = f.arrive_at + aerovia.turnaround(coalesce(b_hangar,1)),
           at_code = f.to_code
     where id = f.aircraft_id;
    insert into aerovia.ledger (airline_id, at, kind, amount, note)
         values (a_id, f.arrive_at, 'flight', f.pay - f.cost,
                 f.from_code || '→' || f.to_code);
    v_landed := v_landed + 1;
    v_earned := v_earned + (f.pay - f.cost);
    if f.flown_by = 'scheduler' then v_sched := v_sched + 1; end if;
  end loop;

  -- Cap how far back catch-up reaches, or an aircraft idle for a month
  -- returns an unbounded pile of money on next sign-in.
  floor_t := now() - (interval '48 hours' / aerovia.time_scale());
  update aerovia.aircraft set free_at = floor_t
   where airline_id = a_id and free_at < floor_t;

  update aerovia.airlines set settled_at = now() where id = a_id;
  return query select v_landed, v_earned, v_sched;
end $$;

create or replace function aerovia.accept_slot(p_offer_id text, p_aircraft uuid)
returns aerovia.flights language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id      uuid := aerovia.my_airline();
  win       bigint;
  idx       int;
  cur_win   bigint;
  o         record;
  ac        record;
  ty        record;
  b_fuel    int; b_cargo int; b_hangar int;
  dur       interval;
  v_pay     bigint; v_cost bigint;
  f         aerovia.flights;
  v_ferry   int; v_at text; v_home text;
  cur       record;
  v_go      timestamptz := now();          -- when it leaves
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();                -- land what has landed, so the aircraft is where it says

  win := split_part(p_offer_id, ':', 1)::bigint;
  idx := split_part(p_offer_id, ':', 2)::int;

  -- Only the current window and the one before it are live. This is what
  -- stops a client replaying an old, cheap-to-fly offer id.
  cur_win := floor(aerovia.game_ms() / aerovia.window_ms());
  if win > cur_win or win < cur_win - 1 then
    raise exception 'That slot is no longer on the board.' using errcode = '22023';
  end if;

  select * into o from aerovia.offer(win, idx);
  if o.offer_id is null or o.offer_id <> p_offer_id then
    raise exception 'Unknown job.' using errcode = '22023';
  end if;
  if o.open_ms > aerovia.game_ms() then
    raise exception 'That slot has not been posted yet.' using errcode = '22023';
  end if;

  select * into ac from aerovia.aircraft where id = p_aircraft and airline_id = a_id for update;
  if ac is null then raise exception 'No such aircraft.' using errcode = '42501'; end if;
  select level into b_hangar from aerovia.buildings where airline_id = a_id and building = 'hangar';

  -- In the air, the job becomes its follow-up: the same kind of row, leaving
  -- once the aircraft has landed and turned round. One at a time.
  v_at := ac.at_code;
  if exists (select 1 from aerovia.flights where aircraft_id = ac.id and not settled and depart_at > now()) then
    raise exception '% already has a next flight.', ac.reg using errcode = 'P0001';
  end if;
  select to_code, arrive_at into cur from aerovia.flights
   where aircraft_id = ac.id and not settled order by arrive_at desc limit 1;
  if found then
    v_at := cur.to_code;
    v_go := cur.arrive_at + aerovia.turnaround(coalesce(b_hangar,1));
  elsif ac.free_at > now() then
    v_go := ac.free_at;
  end if;
  if aerovia.game_ms(v_go) > (win + 2) * aerovia.window_ms() then
    raise exception 'That job closes before % is ready.', ac.reg using errcode = 'P0001';
  end if;

  select * into ty from aerovia.aircraft_types where id = ac.type_id;
  if ty.range_km < o.dist_km then
    raise exception '% cannot reach %.', ty.name, o.to_code using errcode = '22023';
  end if;

  -- A job starts where it is posted. An aircraft elsewhere flies there
  -- empty first, at its own cost, and only from nearby.
  select round(aerovia.gc_km(h.lat, h.lon, p.lat, p.lon))::int into v_ferry
    from aerovia.airports h, aerovia.airports p where h.code = v_at and p.code = o.from_code;
  if v_ferry > aerovia.max_ferry_km() then
    raise exception '% is too far from %.', ac.reg, o.from_code using errcode = 'P0001';
  end if;
  if o.cargo and ty.cargo_t < 2 then
    raise exception '% cannot carry freight.', ac.reg using errcode = 'P0001';
  end if;
  if not o.cargo and ty.seats < 1 then
    raise exception '% has no seats.', ac.reg using errcode = 'P0001';
  end if;

  select level into b_fuel   from aerovia.buildings where airline_id = a_id and building = 'fuel';
  select level into b_cargo  from aerovia.buildings where airline_id = a_id and building = 'cargo';
  if o.cargo and coalesce(b_cargo,1) < 2 then
    raise exception 'Freight needs a cargo shed.' using errcode = 'P0001';
  end if;

  v_pay  := aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type,
                              ty.id, o.cargo, coalesce(b_cargo,1));
  v_cost := aerovia.flight_cost(o.dist_km + v_ferry, ty.id, coalesce(b_fuel,1));

  -- what stands on the lots across the road
  select home into v_home from aerovia.airlines where id = a_id;
  v_pay  := aerovia.lot_pay(v_pay, a_id, o.cargo, v_home in (o.from_code, o.to_code));
  v_cost := v_cost - round(ty.fee * 100 * aerovia.lot_fx(a_id, 'solar'))::bigint;

  -- the atomic bit
  begin
    insert into aerovia.slot_claims (offer_id, airline_id) values (p_offer_id, a_id);
  exception when unique_violation then
    raise exception 'Another carrier took that slot.' using errcode = '23505';
  end;

  dur := (((o.dist_km + v_ferry)::numeric / ty.speed_kmh) * 3600 * (1 - aerovia.lot_fx(a_id, 'weather')) + 1320
          + case when v_ferry > 0 then 900 else 0 end) * interval '1 second'
         / aerovia.time_scale();

  insert into aerovia.flights (airline_id, aircraft_id, offer_id, from_code, to_code,
                               dist_km, depart_at, arrive_at, pay, cost, flown_by,
                               ferry_from, ferry_km, cargo)
       values (a_id, ac.id, p_offer_id, o.from_code, o.to_code,
               o.dist_km, v_go, v_go + dur, v_pay, v_cost, 'player',
               case when v_ferry > 0 then v_at end, v_ferry, o.cargo)
    returning * into f;

  return f;
end $$;

-- ---------- what the page loads ----------
create or replace function public.aerovia_state()
returns jsonb language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline();
begin
  if a_id is null then return jsonb_build_object('airline', null); end if;
  return jsonb_build_object(
    'server_now', now(),
    'game_now',   aerovia.game_now(),
    'time_scale', aerovia.time_scale(),
    'airline', (select to_jsonb(x) from (
        select id, name, home, cash, xp, aerovia.level_of(xp) as level, next_reg
          from aerovia.airlines where id = a_id) x),
    'buildings', (select coalesce(jsonb_object_agg(building, level), '{}'::jsonb)
          from aerovia.buildings where airline_id = a_id),
    'lots', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select lot, building, level, emptied_at from aerovia.lots where airline_id = a_id order by lot) x),
    'fleet', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select ac.id, ac.reg, ac.type_id, ac.at_code, ac.free_at
          from aerovia.aircraft ac where ac.airline_id = a_id order by ac.reg) x),
    'flights', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select f.id, f.aircraft_id, f.from_code, f.to_code, f.dist_km,
               f.depart_at, f.arrive_at, f.pay, f.cost, f.flown_by,
               f.ferry_from, f.ferry_km
          from aerovia.flights f
         where f.airline_id = a_id and not f.settled order by f.arrive_at) x),
    'recent', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select l.at, l.kind, l.amount, l.note
          from aerovia.ledger l where l.airline_id = a_id
         order by l.id desc limit 25) x)
  );
end $$;
