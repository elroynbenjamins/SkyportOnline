-- =====================================================================
-- 0014_condition.sql — aircraft wear, want looking after, and can be sold.
--
-- Run it after 0013. Safe to run twice, and with flights in the air. If a later file has been run,
-- run every later one again afterwards, in order: they replace functions that
-- this one defines. Every
-- aircraft there is today starts at 100%.
--
-- Wear and the extra fuel hang on the flights table itself, so every way of
-- flying is covered: jobs, contracts and the empty leg home. The numbers are
-- CARE, BANDS and USED_GATE in src/data.js and the rules in src/sim.js;
-- scripts/check-parity.mjs compares them.
-- =====================================================================

alter table aerovia.aircraft add column if not exists cond    numeric(5,2) not null default 100 check (cond between 0 and 100);
alter table aerovia.aircraft add column if not exists hours   numeric(9,2) not null default 0;
alter table aerovia.aircraft add column if not exists care_at timestamptz;      -- when the service it is in began
alter table aerovia.aircraft add column if not exists sold_at timestamptz;      -- sold ones stay, for the books
alter table aerovia.aircraft add column if not exists used_id text;             -- the offer it was bought from
create unique index if not exists aircraft_used_key on aerovia.aircraft (airline_id, used_id);

-- Every ledger_kind_check lists all the kinds there are, later ones too, so
-- that running this file again does not trip over rows already written.
alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund','contract','service','sale','crew','focus'));

-- ---------- the numbers ----------
create or replace function aerovia.used_gate() returns int language sql immutable parallel safe as $$ select 3 $$;
create or replace function aerovia.used_window_ms() returns bigint language sql immutable parallel safe as $$ select 216000000::bigint $$;
create or replace function aerovia.care_price(p_type text) returns int language sql immutable parallel safe as $$
  select case p_type when 'do228' then 160 when 'at72' then 460 when 'dh8f' then 550 when 'e190' then 1100
                     when 'a20n' then 1500 when 'b75f' then 1600 when 'a333' then 2450 end $$;
-- what a worn one burns extra
create or replace function aerovia.worn_fuel(p_cond numeric) returns numeric language sql immutable parallel safe as $$
  select case when p_cond >= 70 then 0 when p_cond >= 40 then 0.08 else 0.22 end $$;
create or replace function aerovia.wear(p_hours numeric, p_flown numeric) returns numeric language sql immutable parallel safe as $$
  select p_hours * 0.9 * (1 + least(1000, p_flown) / 1000) $$;

-- What a service costs (cents) and how long it takes, in real time.
create or replace function aerovia.care_quote(p_type text, p_cond numeric, p_at text, p_home text, p_hangar int)
returns table (cost bigint, dur interval) language sql stable parallel safe set search_path = aerovia, public as $$
  select round(aerovia.care_price(p_type) * (100 - p_cond) * case when p_at = p_home
           then (array[1, 0.95, 0.90, 0.85, 0.80])[greatest(1, least(5, p_hangar))] else 2.4 - 0.08 * ap.weight end)::bigint * 100,
         (45 + 2.5 * (100 - p_cond)) * case when p_at = p_home
           then (array[1, 0.85, 0.70, 0.60, 0.50])[greatest(1, least(5, p_hangar))] else 1.5 end * interval '1 minute' / aerovia.time_scale()
    from aerovia.airports ap where ap.code = p_at $$;

-- Euros, like the page counts them.
create or replace function aerovia.value_of(p_type text, p_hours numeric, p_cond numeric) returns bigint
language sql stable parallel safe set search_path = aerovia, public as $$
  select floor(t.price / 100 * (0.35::float8 + 0.65::float8 * greatest(0, 1 - p_hours::float8 / 2500))
               * (0.6::float8 + 0.4::float8 * p_cond::float8 / 100) + 0.5::float8)::bigint
    from aerovia.aircraft_types t where t.id = p_type $$;

-- The three second-hand aircraft of one airport. Mirrored in buildUsed().
create or replace function aerovia.used(p_window bigint, p_idx int)
returns table (used_id text, type_id text, hours int, cond int, price bigint)
language plpgsql stable parallel safe set search_path = aerovia, public as $$
declare seed bigint; n int := p_idx % 3;
begin
  seed := mod(p_window::numeric * 668265263, 4294967296)::bigint # mod(p_idx::numeric * 374761393, 4294967296)::bigint # 15681;
  used_id := p_window || ':' || p_idx;
  type_id := (array['do228','at72','dh8f','e190','a20n','b75f','a333'])
             [1 + (array[0, 2, 4])[n + 1] + floor(aerovia.rnd(seed # 4369) * (array[2, 2, 3])[n + 1])::int];
  hours := 300 + floor(aerovia.rnd(seed # 8738) * 1201)::int;
  cond  := 35 + floor(aerovia.rnd(seed # 13107) * 46)::int;
  price := (floor(aerovia.value_of(type_id, hours, cond) * (0.9::float8 + 0.15::float8 * aerovia.rnd(seed # 17476)) / 500 + 0.5::float8) * 500)::bigint;
  return next;
end $$;

-- ---------- every flight, whoever books it ----------
create or replace function aerovia.flight_booked() returns trigger
language plpgsql security definer set search_path = aerovia, public as $$
declare ac record; v_fuel int; v_fee int;
begin
  select * into ac from aerovia.aircraft where id = new.aircraft_id;
  if ac.sold_at is not null then raise exception 'No such aircraft.' using errcode = '42501'; end if;
  if ac.cond < 15 and new.pay > 0 then                       -- home, empty, is always allowed
    raise exception '% needs a service before it can fly again.', ac.reg using errcode = 'P0001';
  end if;
  if ac.cond < 70 then
    select level into v_fuel from aerovia.buildings where airline_id = new.airline_id and building = 'fuel';
    select fee into v_fee from aerovia.aircraft_types where id = ac.type_id;
    new.cost := new.cost + round((aerovia.flight_cost(new.dist_km + new.ferry_km, ac.type_id, coalesce(v_fuel, 1)) - v_fee * 100)
                                 * aerovia.worn_fuel(ac.cond))::bigint;
  end if;
  return new;
end $$;
drop trigger if exists flight_booked on aerovia.flights;
create trigger flight_booked before insert on aerovia.flights for each row execute function aerovia.flight_booked();

create or replace function aerovia.flight_landed() returns trigger
language plpgsql security definer set search_path = aerovia, public as $$
declare h numeric := extract(epoch from new.arrive_at - new.depart_at)::numeric / 3600 * aerovia.time_scale();
begin
  update aerovia.aircraft set cond = greatest(0, round(cond - aerovia.wear(h, hours), 2)), hours = round(hours + h, 2), care_at = null
   where id = new.aircraft_id;
  return new;
end $$;
drop trigger if exists flight_landed on aerovia.flights;
create trigger flight_landed after update of settled on aerovia.flights
  for each row when (new.settled and not old.settled) execute function aerovia.flight_landed();

-- ---------- one aircraft, on the ground with nothing planned ----------
create or replace function aerovia.idle_aircraft(p_aircraft uuid) returns aerovia.aircraft
language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); ac aerovia.aircraft; v_dep timestamptz;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();                                  -- also locks the airline
  select * into ac from aerovia.aircraft where id = p_aircraft and airline_id = a_id and sold_at is null for update;
  if not found then raise exception 'No such aircraft.' using errcode = '42501'; end if;
  select min(depart_at) into v_dep from aerovia.flights where aircraft_id = ac.id and not settled;
  if v_dep <= now() then raise exception '% is in the air.', ac.reg using errcode = 'P0001'; end if;
  if v_dep is not null then raise exception 'Cancel the next flight of % first.', ac.reg using errcode = 'P0001'; end if;
  if ac.care_at is not null and ac.free_at > now() then raise exception '% is being serviced.', ac.reg using errcode = 'P0001'; end if;
  return ac;
end $$;

create or replace function public.aerovia_service(p_aircraft uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare ac aerovia.aircraft := aerovia.idle_aircraft(p_aircraft); al record; q record; v_hangar int;
begin
  if ac.cond > 95 then raise exception '% does not need a service yet.', ac.reg using errcode = 'P0001'; end if;
  select * into al from aerovia.airlines where id = ac.airline_id for update;
  select level into v_hangar from aerovia.buildings where airline_id = al.id and building = 'hangar';
  select * into q from aerovia.care_quote(ac.type_id, ac.cond, ac.at_code, al.home, coalesce(v_hangar, 1));
  -- one that may not fly can always be put right, even if you pay later
  if al.cash < q.cost and ac.cond >= 15 then raise exception 'Not enough cash.' using errcode = 'P0001'; end if;
  update aerovia.airlines set cash = cash - q.cost where id = al.id;
  update aerovia.aircraft set cond = 100, care_at = now(), free_at = greatest(free_at, now() + q.dur) where id = ac.id;
  insert into aerovia.ledger (airline_id, kind, amount, note)
       values (al.id, 'service', -q.cost, ac.reg || ' in ' || (select city from aerovia.airports where code = ac.at_code));
end $$;

-- Home, empty: you pay the fuel and nobody pays you.
create or replace function public.aerovia_fly_home(p_aircraft uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare ac aerovia.aircraft := aerovia.idle_aircraft(p_aircraft); al record; ty record; v_km int; v_fuel int; v_cost bigint; v_go timestamptz; dur interval;
begin
  select * into al from aerovia.airlines where id = ac.airline_id for update;
  if ac.at_code = al.home then raise exception '% is already home.', ac.reg using errcode = 'P0001'; end if;
  select * into ty from aerovia.aircraft_types where id = ac.type_id;
  select round(aerovia.gc_km(a.lat, a.lon, b.lat, b.lon))::int into v_km from aerovia.airports a, aerovia.airports b where a.code = ac.at_code and b.code = al.home;
  if v_km > ty.range_km then raise exception '% cannot reach home in one flight.', ac.reg using errcode = 'P0001'; end if;
  select level into v_fuel from aerovia.buildings where airline_id = al.id and building = 'fuel';
  v_cost := aerovia.flight_cost(v_km, ty.id, coalesce(v_fuel, 1)) - round(ty.fee * 100 * aerovia.lot_fx(al.id, 'solar'))::bigint;
  dur := (v_km::numeric / ty.speed_kmh * 3600 * (1 - aerovia.lot_fx(al.id, 'weather')) + 1320) * interval '1 second' / aerovia.time_scale();
  v_go := greatest(ac.free_at, now());
  insert into aerovia.flights (airline_id, aircraft_id, from_code, to_code, dist_km, depart_at, arrive_at, pay, cost, flown_by)
       values (al.id, ac.id, ac.at_code, al.home, v_km, v_go, v_go + dur, 0, v_cost, 'player') returning cost into v_cost;
  if al.cash < v_cost then raise exception 'Not enough cash.' using errcode = 'P0001'; end if;      -- takes the flight back too
end $$;

-- ---------- buying and selling ----------
create or replace function aerovia.deliver(p_type text, p_price bigint, p_cond numeric, p_hours numeric, p_used text)
returns aerovia.aircraft language plpgsql security definer set search_path = aerovia, public as $$
declare al record; ty record; b_gates int; n int; v_reg text; ac aerovia.aircraft;
begin
  select * into al from aerovia.airlines where id = aerovia.my_airline() for update;
  if not found then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  select * into ty from aerovia.aircraft_types where id = p_type;
  if not found then raise exception 'Unknown aircraft type.' using errcode = '23503'; end if;
  if aerovia.level_of(al.xp) < ty.min_level then raise exception 'Needs level %.', ty.min_level using errcode = 'P0001'; end if;
  select level into b_gates from aerovia.buildings where airline_id = al.id and building = 'gates';
  select count(*) into n from aerovia.aircraft where airline_id = al.id and sold_at is null;
  if n >= aerovia.stands(coalesce(b_gates, 1)) then raise exception 'No free stand. Upgrade Gates.' using errcode = 'P0001'; end if;
  if al.cash < coalesce(p_price, ty.price) then raise exception 'Not enough cash.' using errcode = 'P0001'; end if;
  v_reg := 'WE' || al.next_reg;
  update aerovia.airlines set cash = cash - coalesce(p_price, ty.price), next_reg = next_reg + 1 where id = al.id;
  insert into aerovia.aircraft (airline_id, reg, type_id, at_code, free_at, cond, hours, used_id)
       values (al.id, v_reg, p_type, al.home, now(), p_cond, p_hours, p_used) returning * into ac;
  insert into aerovia.ledger (airline_id, kind, amount, note)
       values (al.id, 'purchase', -coalesce(p_price, ty.price), ty.name || ' ' || v_reg || case when p_used is null then '' else ', second-hand' end);
  return ac;
end $$;

create or replace function aerovia.buy_aircraft(p_type text)
returns aerovia.aircraft language sql security definer set search_path = aerovia, public as $$
  select aerovia.deliver(p_type, null, 100, 0, null) $$;

create or replace function public.aerovia_buy_used(p_id text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare al record; o record; win bigint := floor(aerovia.game_ms() / aerovia.used_window_ms());
begin
  select * into al from aerovia.airlines where id = aerovia.my_airline() for update;
  if not found then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  if aerovia.level_of(al.xp) < aerovia.used_gate() then raise exception 'Needs level %.', aerovia.used_gate() using errcode = 'P0001'; end if;
  select u.* into o from aerovia.airports a, generate_series(0, 2) i, lateral aerovia.used(win, a.idx * 3 + i) u
   where a.code = al.home and u.used_id = p_id;
  if not found or exists (select 1 from aerovia.aircraft where airline_id = al.id and used_id = p_id) then
    raise exception 'That aircraft is no longer for sale.' using errcode = 'P0001';
  end if;
  perform aerovia.deliver(o.type_id, o.price * 100, o.cond, o.hours, p_id);
end $$;

create or replace function public.aerovia_sell(p_aircraft uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare ac aerovia.aircraft := aerovia.idle_aircraft(p_aircraft); v bigint;
begin
  if (select count(*) from aerovia.aircraft where airline_id = ac.airline_id and sold_at is null) < 2 then
    raise exception 'You cannot sell your last aircraft.' using errcode = 'P0001';
  end if;
  v := floor(aerovia.value_of(ac.type_id, ac.hours, ac.cond) * 0.65::float8)::bigint * 100;
  update aerovia.aircraft set sold_at = now(), at_code = null where id = ac.id;       -- nowhere, so the job board passes it by
  update aerovia.airlines set cash = cash + v where id = ac.airline_id;
  insert into aerovia.ledger (airline_id, kind, amount, note)
       values (ac.airline_id, 'sale', v, (select name from aerovia.aircraft_types where id = ac.type_id) || ' ' || ac.reg);
end $$;

revoke execute on function aerovia.flight_booked(), aerovia.flight_landed(), aerovia.idle_aircraft(uuid),
  aerovia.deliver(text, bigint, numeric, numeric, text), public.aerovia_service(uuid), public.aerovia_fly_home(uuid),
  public.aerovia_buy_used(text), public.aerovia_sell(uuid) from public;
grant execute on function public.aerovia_service(uuid), public.aerovia_fly_home(uuid),
  public.aerovia_buy_used(text), public.aerovia_sell(uuid) to authenticated;

-- ---------- what the page reads ----------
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
        select id, name, home, color, cash, xp, aerovia.level_of(xp) as level, next_reg
          from aerovia.airlines where id = a_id) x),
    'buildings', (select coalesce(jsonb_object_agg(building, level), '{}'::jsonb)
          from aerovia.buildings where airline_id = a_id),
    'lots', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select lot, building, level, emptied_at from aerovia.lots where airline_id = a_id order by lot) x),
    'contracts', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select contract_id, client, tier, from_code, to_code, dist_km, cargo, want_type, done, until, bonus
          from aerovia.contracts where airline_id = a_id and state = 'open' order by signed_at) x),
    'reps',   (select coalesce(jsonb_object_agg(client, points), '{}'::jsonb) from aerovia.reputation where airline_id = a_id),
    'signed', (select coalesce(jsonb_agg(contract_id), '[]'::jsonb) from aerovia.contracts
                where airline_id = a_id and signed_at > now() - interval '1 day'),
    'kept',   (select count(*) from aerovia.contracts where airline_id = a_id and state = 'done'),
    'broken', (select count(*) from aerovia.contracts where airline_id = a_id and state in ('missed', 'dropped')),
    'fleet', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select ac.id, ac.reg, ac.type_id, ac.at_code, ac.free_at, ac.cond, ac.hours, ac.care_at
          from aerovia.aircraft ac where ac.airline_id = a_id and ac.sold_at is null order by ac.reg) x),
    'used', (select coalesce(jsonb_agg(used_id), '[]'::jsonb) from aerovia.aircraft
              where airline_id = a_id and used_id is not null and bought_at > now() - interval '2 hours'),
    'flights', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select f.id, f.aircraft_id, f.from_code, f.to_code, f.dist_km,
               f.depart_at, f.arrive_at, f.pay, f.cost, f.flown_by,
               f.ferry_from, f.ferry_km, f.contract_id
          from aerovia.flights f
         where f.airline_id = a_id and not f.settled order by f.arrive_at) x),
    'recent', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select l.at, l.kind, l.amount, l.note
          from aerovia.ledger l where l.airline_id = a_id
         order by l.id desc limit 25) x)
  );
end $$;

create or replace view aerovia.leaderboard
with (security_invoker = off) as
  select al.id,
         al.name,
         al.home,
         aerovia.level_of(al.xp) as level,
         al.xp,
         (select count(*) from aerovia.aircraft a where a.airline_id = al.id and a.sold_at is null) as fleet_size,
         (select count(*) from aerovia.flights f
           where f.airline_id = al.id and f.settled)                          as flights_flown,
         al.color
    from aerovia.airlines al
   order by al.xp desc
   limit 100;
create or replace view public.aerovia_leaderboard as select * from aerovia.leaderboard;
