-- =====================================================================
-- 0024_counted_payload.sql — jobs carry a counted payload.
--
-- Run it after everything before it. Safe to run twice. Until now a job was
-- freight or passengers and nothing more: an aircraft's seats and cargo_t
-- decided only whether it was allowed to fly, never how much it earned, so
-- a Dornier and an ATR were paid for the same shipment as if both had
-- lifted it. A job now states how many passengers or kilograms it is, an
-- aircraft lifts what fits, and it is paid for what it lifted.
--
-- Two things change what a flight pays:
--   * an aircraft too small for a job keeps part_base() of the fee for
--     making the trip and loses the rest in proportion, and one that would
--     lift less than min_share() of it may not take it at all;
--   * the first starter_slots() jobs an airport posts are sized for a
--     starting aircraft, so every airport keeps a service floor a newcomer
--     can lift whole. A bigger aircraft is paid no more than the usual
--     1.12 times that class's rate for them, which is less than before.
-- On every other job, an aircraft that can lift the whole shipment is paid
-- exactly what it was paid before.
--
-- The functions below are the ones from 0008 (offer) and 0019 (the rest),
-- with only the payload added: events, focus, lots and schedulers work as
-- they did. Mirrors src/sim.js; compared by scripts/check-parity.mjs.
-- Pop-up events (0021) carry no payload yet: they cannot be accepted.
-- =====================================================================

-- ---------- 1. how big a shipment is, and what an aircraft can lift ----------
create or replace function aerovia.min_share() returns numeric
  language sql immutable parallel safe as $$ select 0.25::numeric $$;
create or replace function aerovia.starter_slots() returns int
  language sql immutable parallel safe as $$ select 2 $$;
-- of a job's fee is for making the trip; the rest is for the load
create or replace function aerovia.part_base() returns numeric
  language sql immutable parallel safe as $$ select 0.55::numeric $$;

-- floor(x + 0.5) in double precision is what Math.round does in the browser.
create or replace function aerovia.offer_units(p_want text, p_cargo boolean, p_load double precision)
returns int language sql stable parallel safe as $$
  select case when p_cargo then floor(cargo_t::float8 * 1000 * p_load + 0.5)::int
              else greatest(1, floor(seats::float8 * p_load + 0.5)::int) end
    from aerovia.aircraft_types where id = p_want
$$;

create or replace function aerovia.hold_of(p_type text, p_cargo boolean)
returns int language sql stable parallel safe as $$
  select case when p_cargo then round(cargo_t * 1000)::int else seats end
    from aerovia.aircraft_types where id = p_type
$$;

create or replace function aerovia.lifts_enough(p_type text, p_cargo boolean, p_units int)
returns boolean language sql stable parallel safe as $$
  select coalesce(p_units, 0) <= 0
      or least(aerovia.hold_of(p_type, p_cargo), p_units)::numeric / p_units >= aerovia.min_share()
$$;

-- ---------- 2. paid for what you lifted ----------
-- One form, with both the event and the payload. The two older ones are
-- dropped, not kept beside it: a call that left either out would be paid
-- without it.
drop function if exists aerovia.offer_pay(int, double precision, double precision, text, text, boolean, int);
drop function if exists aerovia.offer_pay(int, double precision, double precision, text, text, boolean, int, double precision);
drop function if exists aerovia.offer_pay(int, double precision, double precision, text, text, boolean, int, int);
create or replace function aerovia.offer_pay(
  p_dist int, p_load double precision, p_urgency double precision,
  p_want text, p_type text, p_cargo boolean, p_cargo_level int,
  p_event double precision, p_units int)
returns bigint language plpgsql stable parallel safe as $$
declare
  want_rate numeric; ty_rate numeric; rate numeric; gross numeric;
  -- in double precision, so this lands on the same value as the browser
  share double precision := 1;
  part  double precision;
  boost numeric := (array[0, 0.05, 0.11, 0.18, 0.26])[greatest(1, least(5, p_cargo_level))];
begin
  select rate_per_km into want_rate from aerovia.aircraft_types where id = p_want;
  select rate_per_km into ty_rate   from aerovia.aircraft_types where id = p_type;
  rate  := least(ty_rate, want_rate * 1.12);
  if coalesce(p_units, 0) > 0 then
    share := least(aerovia.hold_of(p_type, p_cargo), p_units)::float8 / p_units;
  end if;
  part  := aerovia.part_base()::float8 + (1 - aerovia.part_base()::float8) * share;
  gross := p_dist * rate * (0.70 + 0.30 * p_load) * p_urgency * p_event * part;
  if p_cargo then gross := gross * (1 + boost); end if;
  return round(gross * 100)::bigint;          -- cents
end $$;

-- ---------- 3. the jobs themselves ----------
-- The return type gains a column, so the old one has to go first.
drop function if exists aerovia.offer(bigint, int);
create or replace function aerovia.offer(p_window bigint, p_idx int)
returns table (
  offer_id  text,
  from_code text,
  to_code   text,
  dist_km   int,
  cargo     boolean,
  want_type text,
  load      double precision,
  urgency   double precision,
  open_ms   bigint,
  units     int
) language plpgsql stable parallel safe as $$
declare
  seed   bigint;
  a_code text; b_code text;
  a_lat double precision; a_lon double precision;
  b_lat double precision; b_lon double precision;
  d      double precision;
  is_cargo boolean;
  want   text;
  n      int; a_w int; pool int;
  v_load double precision;
  hop    boolean;
  r0     double precision;
begin
  seed := mod(p_window::numeric * 2246822519, 4294967296)::bigint
          # mod(p_idx::numeric * 3266489917, 4294967296)::bigint;

  n := p_idx % aerovia.offers_per_airport();
  select code, weight into a_code, a_w from aerovia.airports
   where idx = p_idx / aerovia.offers_per_airport();
  if p_idx < 0 or a_code is null or n >= 4 + a_w / 2 then return; end if;

  -- The first four are hops a starting aircraft can fly, three of them
  -- always with passengers, or an aircraft could land somewhere and never find work again. The rest mix
  -- neighbours, the wider region and anywhere. Mirrors buildOffer().
  hop := n < 4;
  r0  := aerovia.rnd(seed # 30583);
  if hop then
    select count(*) into pool from aerovia.near nr where nr.from_code = a_code and nr.km <= aerovia.first_range_km();
    pool := greatest(1, least(3, pool));
  else
    pool := case when r0 < 0.45 then 8 when r0 < 0.80 then 60 else 0 end;
  end if;
  if pool > 0 then
    select nr.to_code into b_code from aerovia.near nr
     where nr.from_code = a_code and nr.rank = floor(aerovia.rnd(seed # 34952) * pool)::int;
  else
    b_code := aerovia.pick_airport(seed, 2);
  end if;
  if b_code is null or (
    select aerovia.gc_km(x.lat, x.lon, y.lat, y.lon) < aerovia.min_hop_km()
      from aerovia.airports x, aerovia.airports y where x.code = a_code and y.code = b_code
  ) then
    select nr.to_code into b_code from aerovia.near nr where nr.from_code = a_code and nr.rank = 0;
  end if;

  select lat, lon into a_lat, a_lon from aerovia.airports where code = a_code;
  select lat, lon into b_lat, b_lon from aerovia.airports where code = b_code;
  d := aerovia.gc_km(a_lat, a_lon, b_lat, b_lon);

  is_cargo := n > 2 and aerovia.rnd(seed # 4369) < 0.45;
  -- The class the job is sized for. The first two an airport posts are
  -- sized for a starting aircraft, so every airport keeps a service floor
  -- a newcomer can lift whole. Mirrors buildOffer().
  if n < aerovia.starter_slots() then
    want := 'do228';
  else
    want := case
      when d < 700  then case when is_cargo then 'dh8f' else 'at72' end
      when d < 1800 then case when is_cargo then 'dh8f' else 'e190' end
      else               case when is_cargo then 'b75f' else 'a20n' end
    end;
  end if;
  v_load := 0.58 + aerovia.rnd(seed # 8738) * 0.40;

  return query select
    p_window || ':' || p_idx,
    a_code, b_code, round(d)::int, is_cargo, want,
    v_load,
    (case when aerovia.rnd(seed # 13107) < 0.12 then 1.45 else 1.0 end)::double precision,
    (p_window * aerovia.window_ms() + floor(aerovia.rnd(seed # 17476) * aerovia.window_ms() * 0.8))::bigint,
    aerovia.offer_units(want, is_cargo, v_load);
end $$;

-- ---------- 4. the board ----------
drop function if exists public.aerovia_board(int);
create function public.aerovia_board(p_radius int default 300)
returns table (
  offer_id text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, pay bigint, taken_by text, mine boolean,
  load double precision, urgency double precision, open_ms bigint, rival_ms bigint,
  units int
) language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  g    bigint := aerovia.game_ms();
  cur  bigint := floor(aerovia.game_ms() / aerovia.window_ms());
  r    int := greatest(0, least(aerovia.max_ferry_km(), coalesce(p_radius, 300)));
  cnt  int := aerovia.npc_count();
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
  pickups as materialized (
    select q.idx, aerovia.npcs_near(q.code, cnt) as near from (
      select distinct ap.idx, ap.code from aerovia.airports ap join spots s
          on ap.code = s.code or aerovia.gc_km(s.lat, s.lon, ap.lat, ap.lon) <= r) q
  )
  select o.offer_id, o.from_code, o.to_code, o.dist_km, o.cargo, o.want_type,
         aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type, o.want_type,
                           o.cargo, coalesce(b_cargo, 1),
                           aerovia.event_mult(o.from_code, o.to_code, o.cargo, o.open_ms), o.units),
         coalesce(al.name, case when v.ms <= g then
           p.near[1 + floor(aerovia.rnd(aerovia.offer_seed(w, p.idx * aerovia.offers_per_airport() + i) # 26214) * cardinality(p.near))::int] end),
         (sc.airline_id = a_id), o.load, o.urgency, o.open_ms,
         case when sc.airline_id is null then v.ms end,
         o.units
    from pickups p
   cross join generate_series(cur - 1, cur) w
   cross join generate_series(0, aerovia.offers_per_airport() - 1) i
   cross join lateral aerovia.offer(w, p.idx * aerovia.offers_per_airport() + i) o
   cross join lateral (select aerovia.rival_ms(w, p.idx * aerovia.offers_per_airport() + i, o.open_ms, cnt) as ms) v
    left join aerovia.slot_claims sc on sc.offer_id = o.offer_id
    left join aerovia.airlines  al on al.id = sc.airline_id
   where o.open_ms <= g
   order by o.open_ms desc
   limit 800;
end $$;
revoke execute on function public.aerovia_board(int) from public, anon;
grant execute on function public.aerovia_board(int) to authenticated;

-- ---------- 5. taking a job ----------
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
  -- Claiming a job takes all of it off the board, so an aircraft that
  -- could lift only a sliver of the shipment may not have it. Mirrors
  -- unfit() in src/sim.js.
  if not aerovia.lifts_enough(ty.id, o.cargo, o.units) then
    raise exception '% would carry too little of that load.', ac.reg using errcode = 'P0001';
  end if;

  select level into b_fuel   from aerovia.buildings where airline_id = a_id and building = 'fuel';
  select level into b_cargo  from aerovia.buildings where airline_id = a_id and building = 'cargo';
  if o.cargo and coalesce(b_cargo,1) < 2 then
    raise exception 'Freight needs a cargo shed.' using errcode = 'P0001';
  end if;

  v_pay  := aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type,
                              ty.id, o.cargo, coalesce(b_cargo,1),
                              aerovia.event_mult(o.from_code, o.to_code, o.cargo, o.open_ms), o.units);
  v_cost := aerovia.flight_cost(o.dist_km + v_ferry, ty.id, coalesce(b_fuel,1));

  -- what stands on the lots across the road, and what kind of airline this is
  select home into v_home from aerovia.airlines where id = a_id;
  v_pay  := aerovia.lot_pay(v_pay, a_id, o.cargo, v_home in (o.from_code, o.to_code));
  v_pay  := aerovia.focus_pay(v_pay, a_id, o.dist_km, o.cargo, o.urgency > 1);
  v_cost := v_cost - round(ty.fee * 100 * aerovia.lot_fx(a_id, 'solar'))::bigint;

  -- a computer airline may have been first
  if aerovia.rival_ms(win, idx, o.open_ms, aerovia.npc_count()) <= aerovia.game_ms() then
    raise exception 'Another carrier took that slot.' using errcode = '23505';
  end if;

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

-- ---------- 6. a contract flight ----------
create or replace function public.aerovia_fly(p_id text, p_aircraft uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline(); c record; ac record; ty record; cur record;
  b_fuel int; b_cargo int; b_hangar int; v_at text; v_go timestamptz := now(); v_home text;
  v_from text; v_to text; v_city text; d_from double precision; d_to double precision; v_ferry int;
  v_pay bigint; v_cost bigint; dur interval; v_units int;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();
  select * into c from aerovia.contracts k where k.airline_id = a_id and k.contract_id = p_id and k.state = 'open' for update;
  if not found then raise exception 'No such contract.' using errcode = 'P0001'; end if;
  select * into ac from aerovia.aircraft where id = p_aircraft and airline_id = a_id for update;
  if not found then raise exception 'No such aircraft.' using errcode = '42501'; end if;
  select level into b_hangar from aerovia.buildings where airline_id = a_id and building = 'hangar';
  select level into b_fuel   from aerovia.buildings where airline_id = a_id and building = 'fuel';
  select level into b_cargo  from aerovia.buildings where airline_id = a_id and building = 'cargo';

  v_at := ac.at_code;
  if exists (select 1 from aerovia.flights where aircraft_id = ac.id and not settled and depart_at > now()) then
    raise exception '% already has a next flight.', ac.reg using errcode = 'P0001';
  end if;
  select to_code, arrive_at into cur from aerovia.flights
   where aircraft_id = ac.id and not settled order by arrive_at desc limit 1;
  if found then
    v_at := cur.to_code; v_go := cur.arrive_at + aerovia.turnaround(coalesce(b_hangar,1));
  elsif ac.free_at > now() then v_go := ac.free_at; end if;

  -- from whichever end is nearer
  select aerovia.gc_km(h.lat, h.lon, p.lat, p.lon) into d_from from aerovia.airports h, aerovia.airports p where h.code = v_at and p.code = c.from_code;
  select aerovia.gc_km(h.lat, h.lon, p.lat, p.lon) into d_to   from aerovia.airports h, aerovia.airports p where h.code = v_at and p.code = c.to_code;
  if d_to < d_from then v_from := c.to_code; v_to := c.from_code; else v_from := c.from_code; v_to := c.to_code; end if;
  v_ferry := round(least(d_from, d_to))::int;
  if v_ferry > aerovia.max_ferry_km() then
    select city into v_city from aerovia.airports where code = v_from;
    raise exception '% is too far from %.', ac.reg, v_city using errcode = 'P0001';
  end if;
  select * into ty from aerovia.aircraft_types where id = ac.type_id;
  if ty.range_km < c.dist_km then
    select city into v_city from aerovia.airports where code = v_to;
    raise exception '% cannot reach %.', ac.reg, v_city using errcode = 'P0001';
  end if;
  if c.cargo and coalesce(b_cargo,1) < 2 then raise exception 'Freight needs a cargo shed.' using errcode = 'P0001'; end if;
  if c.cargo and ty.cargo_t < 2 then raise exception '% cannot carry freight.', ac.reg using errcode = 'P0001'; end if;
  if not c.cargo and ty.seats < 1 then raise exception '% has no seats.', ac.reg using errcode = 'P0001'; end if;
  -- a contract flight carries what its class of aircraft would, 85% full.
  -- Mirrors contractQuote().
  v_units := aerovia.offer_units(c.want_type, c.cargo, 0.85);
  if not aerovia.lifts_enough(ty.id, c.cargo, v_units) then
    raise exception '% would carry too little of that load.', ac.reg using errcode = 'P0001';
  end if;
  if c.done + (select count(*) from aerovia.flights where airline_id = a_id and contract_id = p_id and not settled)
     >= aerovia.contract_tier(c.tier, 'legs') then
    raise exception 'All flights of this contract are booked.' using errcode = 'P0001';
  end if;

  dur := (((c.dist_km + v_ferry)::numeric / ty.speed_kmh) * 3600 * (1 - aerovia.lot_fx(a_id, 'weather')) + 1320
          + case when v_ferry > 0 then 900 else 0 end) * interval '1 second' / aerovia.time_scale();
  if v_go + dur > c.until then raise exception 'That flight would land after the deadline.' using errcode = 'P0001'; end if;

  select home into v_home from aerovia.airlines where id = a_id;
  v_pay  := aerovia.offer_pay(c.dist_km, 0.85, (1 + aerovia.contract_tier(c.tier, 'extra'))::double precision,
                              c.want_type, ty.id, c.cargo, coalesce(b_cargo,1), 1.0, v_units);
  v_pay  := aerovia.lot_pay(v_pay, a_id, c.cargo, v_home in (v_from, v_to));
  v_pay  := aerovia.focus_pay(v_pay, a_id, c.dist_km, c.cargo, false);
  v_cost := aerovia.flight_cost(c.dist_km + v_ferry, ty.id, coalesce(b_fuel,1))
            - round(ty.fee * 100 * aerovia.lot_fx(a_id, 'solar'))::bigint;
  insert into aerovia.flights (airline_id, aircraft_id, contract_id, from_code, to_code, dist_km, depart_at, arrive_at,
                               pay, cost, flown_by, ferry_from, ferry_km, cargo)
       values (a_id, ac.id, p_id, v_from, v_to, c.dist_km, v_go, v_go + dur, v_pay, v_cost, 'player',
               case when v_ferry > 0 then v_at end, v_ferry, c.cargo);
end $$;
revoke execute on function public.aerovia_fly(text, uuid) from public, anon;
grant execute on function public.aerovia_fly(text, uuid) to authenticated;

-- ---------- 7. what a scheduler may choose from ----------
create or replace function aerovia.sched_pick(
  p_airline uuid, p_type text, p_cond numeric, p_at text, p_ms bigint, p_fuel int, p_cargo int)
returns table (offer_id text, to_code text, dist_km int, cargo boolean, pay bigint, cost bigint, worn bigint, dur_s numeric)
language sql stable security definer set search_path = aerovia, public as $$
  with w as (select floor(p_ms / aerovia.window_ms())::bigint as win, aerovia.npc_count() as npcs,
                    (select home from aerovia.airlines where id = p_airline) as home)
  select o.offer_id, o.to_code, o.dist_km, o.cargo, y.pay, y.base + y.worn, y.worn, y.dur
    from w
    join aerovia.airports ap on ap.code = p_at
    join aerovia.aircraft_types ty on ty.id = p_type
    cross join generate_series(w.win - 1, w.win) k
    cross join generate_series(0, aerovia.offers_per_airport() - 1) n
    cross join lateral aerovia.offer(k, ap.idx * aerovia.offers_per_airport() + n) o
    cross join lateral (select aerovia.flight_cost(o.dist_km, ty.id, p_fuel) as full_cost) x
    cross join lateral (select
        aerovia.focus_pay(
          aerovia.lot_pay(aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type, ty.id, o.cargo, p_cargo,
                                            aerovia.event_mult(o.from_code, o.to_code, o.cargo, o.open_ms), o.units),
                          p_airline, o.cargo, coalesce(w.home in (o.from_code, o.to_code), false)),
          p_airline, o.dist_km, o.cargo, o.urgency > 1) as pay,
        x.full_cost - round(ty.fee * 100 * aerovia.lot_fx(p_airline, 'solar'))::bigint as base,
        round((x.full_cost - ty.fee * 100) * aerovia.worn_fuel(p_cond))::bigint as worn,
        (o.dist_km::numeric / ty.speed_kmh) * 3600 * (1 - aerovia.lot_fx(p_airline, 'weather')) + 1320 as dur) y
   where p_cond >= 15
     and o.open_ms <= p_ms
     and coalesce(aerovia.rival_ms(k, ap.idx * aerovia.offers_per_airport() + n, o.open_ms, w.npcs) > p_ms, true)
     and not exists (select 1 from aerovia.slot_claims c where c.offer_id = o.offer_id)
     and ty.range_km >= o.dist_km
     and case when o.cargo then p_cargo >= 2 and ty.cargo_t >= 2 else ty.seats >= 1 end
     and aerovia.lifts_enough(ty.id, o.cargo, o.units)
     and y.pay > y.base + y.worn
   order by (y.pay - y.base - y.worn) / y.dur desc, o.offer_id collate "C" $$;
revoke execute on function aerovia.sched_pick(uuid, text, numeric, text, bigint, int, int) from public, anon, authenticated;

-- ---------- 8. the same door, shut again ----------
-- The functions above that are new, or were dropped and made again, can be
-- run by anyone until that is taken away. This is what 0022 does, word for
-- word; scripts/check-parity.mjs fails if a function is left open.
do $$
declare f record;
begin
  -- the API the browser talks to: every public.aerovia_ function
  for f in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'aerovia\_%' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
    if f.proname = 'aerovia_npc_count' then
      execute format('grant execute on function %s to anon', f.sig);
    end if;
  end loop;

  -- the inside of the game. What a signed-in player may run there stays as
  -- it is: the row policies of 0004 call aerovia.my_airline() as the player.
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'aerovia' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;

  -- A function inside a view runs with the rights of whoever reads the
  -- view. So the few that the visitors' views use stay open to them: today
  -- that is level_of (plain arithmetic) and my_airline (nobody, for a
  -- visitor). They are looked up, not listed, so this stays right when a
  -- view changes.
  for f in
    with recursive v(oid) as (
      select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and has_table_privilege('anon', c.oid, 'select')
         and c.relname in ('aerovia_airports', 'aerovia_aircraft_types', 'aerovia_live_traffic', 'aerovia_leaderboard')
      union
      select d.refobjid from v
        join pg_rewrite w on w.ev_class = v.oid
        join pg_depend d on d.objid = w.oid and d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_class'::regclass
        join pg_class c on c.oid = d.refobjid and c.relkind = 'v')
    select distinct p.oid::regprocedure as sig
      from v
      join pg_rewrite w on w.ev_class = v.oid
      join pg_depend d on d.objid = w.oid and d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_proc'::regclass
      join pg_proc p on p.oid = d.refobjid
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'aerovia'
  loop
    execute format('grant execute on function %s to anon', f.sig);
  end loop;
end $$;

-- And for functions added later. Supabase hands anon every new function in
-- these schemas; this takes that standing gift back, for functions made by
-- the role that runs this file (the one that runs every migration). A later
-- migration then only has to do what they all do already: revoke execute
-- from public, and grant it to authenticated.
alter default privileges in schema public  revoke execute on functions from anon;
alter default privileges in schema aerovia revoke execute on functions from anon;
