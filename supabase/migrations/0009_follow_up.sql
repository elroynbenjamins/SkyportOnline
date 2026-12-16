-- =====================================================================
-- 0009_follow_up.sql — a next flight for every aircraft, a slower clock
-- and our own prices.
--
-- Run it after 0008 and before publishing a page that expects it: the
-- browser and the database have to agree on the clock and on every price.
-- Safe to run twice.
-- =====================================================================

-- ---------- what existing airlines need, once ----------
-- Only while the old clock is still in place, so a second run does nothing.
--   * job ids carry a window number, and the slower clock counts back over
--     numbers already used, so old claims would block new jobs
--   * they were founded on EUR 12,000 when everything was cheaper
do $$ begin
  if aerovia.time_scale() = 120 then
    delete from aerovia.slot_claims;
    update aerovia.airlines set cash = cash + 8800000;
    insert into aerovia.ledger (airline_id, kind, amount, note)
      select id, 'grant', 8800000, 'New economy' from aerovia.airlines;
  end if;
end $$;

-- ---------- constants, mirrored in src/sim.js and src/data.js ----------
-- An hour in the air takes one real minute.
create or replace function aerovia.time_scale() returns int
  language sql immutable parallel safe as $$ select 60 $$;
create or replace function aerovia.start_cash() returns bigint      -- cents
  language sql immutable parallel safe as $$ select 10000000::bigint $$;
alter table aerovia.airlines alter column cash set default 10000000;

update aerovia.aircraft_types t
   set price = v.price, rate_per_km = v.rate, burn_per_km = v.burn, fee = v.fee
  from (values
    ('do228', 15000000::bigint, 11, 4.2, 260),
    ('at72', 48000000::bigint, 24, 9.5, 650),
    ('dh8f', 56000000::bigint, 26, 10, 700),
    ('e190', 160000000::bigint, 34, 14.5, 1300),
    ('a20n', 420000000::bigint, 46, 19, 2400),
    ('b75f', 400000000::bigint, 48, 20, 2400),
    ('a333', 950000000::bigint, 72, 31, 4600)
  ) v(id, price, rate, burn, fee) where t.id = v.id;

create or replace function aerovia.scheduler_seats(p_level int) returns int
  language sql immutable as $$ select (array[0,1,3,5,8,12])[greatest(1,least(6,p_level))] $$;
create or replace function aerovia.commission(p_level int) returns numeric
  language sql immutable as $$ select (array[0,0.20,0.16,0.13,0.10,0.08])[greatest(1,least(6,p_level))] $$;

-- The browser shows these prices from BUILDINGS in data.js. They used to be
-- typed out again inside upgrade_building() and had drifted apart;
-- check-parity.mjs now compares every one.
create or replace function aerovia.building_cost(p_building text, p_level int) returns bigint
  language sql immutable parallel safe as $$ select (case p_building
    when 'office' then array[0, 12000000, 52000000, 170000000, 460000000, 980000000]
    when 'gates' then array[0, 6000000, 32000000, 110000000, 320000000, 850000000]
    when 'hangar' then array[0, 7500000, 38000000, 140000000, 420000000]
    when 'fuel' then array[0, 6500000, 34000000, 130000000, 400000000]
    when 'cargo' then array[0, 9000000, 45000000, 160000000, 480000000]
  end)[p_level]::bigint $$;
create or replace function aerovia.building_gate(p_building text, p_level int) returns int
  language sql immutable parallel safe as $$ select (case p_building
    when 'office' then array[1, 5, 8, 11, 14, 17]
    when 'gates' then array[1, 2, 5, 8, 12, 16]
    when 'hangar' then array[1, 3, 6, 9, 13]
    when 'fuel' then array[1, 2, 5, 9, 13]
    when 'cargo' then array[1, 4, 7, 10, 14]
  end)[p_level]::int $$;

create or replace function aerovia.found_airline(p_name text, p_home text default 'AMS')
returns uuid language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid; v_name text := btrim(p_name);
begin
  if auth.uid() is null then raise exception 'Not signed in.' using errcode = '28000'; end if;
  if exists (select 1 from aerovia.airlines where user_id = auth.uid()) then
    raise exception 'You already run an airline.' using errcode = 'P0001';
  end if;
  if length(v_name) < 2 or length(v_name) > 40 then
    raise exception 'Airline names are 2 to 40 characters.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from aerovia.airports where code = p_home) then
    raise exception 'Unknown airport %.', p_home using errcode = 'P0001';
  end if;
  -- Checked here so the player gets a sentence instead of the raw
  -- constraint text; the unique index is still the real guarantee and
  -- catches anyone who loses the race between this check and the insert.
  if exists (select 1 from aerovia.airlines where lower(name) = lower(v_name)) then
    raise exception 'That airline name is taken. Try another.' using errcode = 'P0001';
  end if;

  begin
    insert into aerovia.airlines (user_id, name, home, cash)
         values (auth.uid(), v_name, p_home, aerovia.start_cash())
      returning id into a_id;
  exception when unique_violation then
    raise exception 'That airline name is taken. Try another.' using errcode = 'P0001';
  end;

  insert into aerovia.buildings (airline_id, building)
  select a_id, b from unnest(array['office','gates','hangar','fuel','cargo']) b;

  insert into aerovia.aircraft (airline_id, reg, type_id, at_code, free_at)
       values (a_id, 'WE101', 'do228', p_home, now());

  insert into aerovia.ledger (airline_id, kind, amount, note)
       values (a_id, 'grant', aerovia.start_cash(), 'Founding capital');
  return a_id;
end $$;

create or replace function aerovia.upgrade_building(p_building text)
returns int language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  al record; cur int; next_level int; v_cost bigint; v_gate int;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  select * into al from aerovia.airlines where id = a_id for update;
  select level into cur from aerovia.buildings
   where airline_id = a_id and building = p_building for update;
  if cur is null then raise exception 'Unknown building.' using errcode = '23503'; end if;

  next_level := cur + 1;
  v_cost := aerovia.building_cost(p_building, next_level);
  v_gate := aerovia.building_gate(p_building, next_level);
  if v_cost is null then
    raise exception 'Already at the top level.' using errcode = 'P0001';
  end if;
  if aerovia.level_of(al.xp) < v_gate then
    raise exception 'Needs level %.', v_gate using errcode = 'P0001';
  end if;
  if al.cash < v_cost then raise exception 'Not enough cash.' using errcode = 'P0001'; end if;

  update aerovia.airlines set cash = cash - v_cost where id = a_id;
  update aerovia.buildings set level = next_level
   where airline_id = a_id and building = p_building;
  insert into aerovia.ledger (airline_id, kind, amount, note)
       values (a_id, 'upgrade', -v_cost, p_building || ' → level ' || next_level);
  return next_level;
end $$;

-- ---------- catch-up ----------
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
           xp   = xp + greatest(12, round(f.dist_km / 3.0)::int)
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

-- ---------- accepting, to fly now or next ----------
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
  v_ferry   int; v_at text;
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

  -- the atomic bit
  begin
    insert into aerovia.slot_claims (offer_id, airline_id) values (p_offer_id, a_id);
  exception when unique_violation then
    raise exception 'Another carrier took that slot.' using errcode = '23505';
  end;

  dur := (((o.dist_km + v_ferry)::numeric / ty.speed_kmh) * 3600 + 1320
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

-- ---------- giving a follow-up back ----------
create or replace function public.aerovia_cancel_next(p_aircraft uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); v_offer text;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform 1 from aerovia.aircraft where id = p_aircraft and airline_id = a_id for update;
  delete from aerovia.flights
   where aircraft_id = p_aircraft and airline_id = a_id and not settled and depart_at > now()
   returning offer_id into v_offer;
  if not found then raise exception 'There is no next flight to cancel.' using errcode = 'P0001'; end if;
  delete from aerovia.slot_claims where offer_id = v_offer and airline_id = a_id;
end $$;
grant execute on function public.aerovia_cancel_next(uuid) to anon, authenticated;

-- ---------- the board: jobs near where each aircraft is or will land ----------
create or replace function public.aerovia_board(p_radius int default 300)
returns table (
  offer_id text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, pay bigint, taken_by text, mine boolean,
  load double precision, urgency double precision, open_ms bigint
) language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  cur  bigint := floor(aerovia.game_ms() / aerovia.window_ms());
  r    int := greatest(0, least(aerovia.max_ferry_km(), coalesce(p_radius, 300)));
  b_cargo int;
begin
  select level into b_cargo from aerovia.buildings where airline_id = a_id and building = 'cargo';
  return query
  with spots as (          -- where each aircraft is, or will be once it lands
    select distinct p.code, p.lat, p.lon
      from aerovia.aircraft ac
      left join aerovia.flights f on f.aircraft_id = ac.id and not f.settled and f.depart_at <= now()
      join aerovia.airports p on p.code = coalesce(f.to_code, ac.at_code)
     where ac.airline_id = a_id
  ),
  pickups as (
    select distinct ap.idx from aerovia.airports ap join spots s
        on ap.code = s.code or aerovia.gc_km(s.lat, s.lon, ap.lat, ap.lon) <= r
  )
  select o.offer_id, o.from_code, o.to_code, o.dist_km, o.cargo, o.want_type,
         aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type, o.want_type,
                           o.cargo, coalesce(b_cargo, 1)),
         al.name, (sc.airline_id = a_id), o.load, o.urgency, o.open_ms
    from pickups p
   cross join generate_series(cur - 1, cur) w
   cross join generate_series(0, aerovia.offers_per_airport() - 1) i
   cross join lateral aerovia.offer(w, p.idx * aerovia.offers_per_airport() + i) o
    left join aerovia.slot_claims sc on sc.offer_id = o.offer_id
    left join aerovia.airlines  al on al.id = sc.airline_id
   where o.open_ms <= aerovia.game_ms()
   order by o.open_ms desc
   limit 800;
end $$;
