-- ============================================================
-- Aerovia — complete backend, one paste.
-- Supabase Dashboard -> SQL Editor -> New query -> paste -> Run.
-- Safe to run on a fresh project. Generated from supabase/migrations/.
-- ============================================================

-- >>>>>>>>>>>>>>>>>>>> 0001_schema.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0001_schema.sql — tables
--
-- What is NOT in here is the point. There is no `world_aircraft` table
-- and no `market_offers` table. Background traffic and the slot board are
-- both derived from the clock by a pure function (see 0002_world.sql), so
-- the database only stores what a human actually changed.
-- =====================================================================

create schema if not exists aerovia;

-- ---------- reference data (public, read-only to clients) ----------

create table aerovia.airports (
  code    text primary key,
  city    text        not null,
  cc      text        not null,
  lat     double precision not null,
  lon     double precision not null,
  weight  int         not null default 1,
  idx     int         not null unique          -- stable ordinal: the world
);                                             -- generator indexes by this

create table aerovia.aircraft_types (
  id           text primary key,
  name         text    not null,
  cls          text    not null,
  seats        int     not null default 0,
  cargo_t      numeric not null default 0,
  speed_kmh    int     not null,
  range_km     int     not null,
  price        bigint  not null,               -- cents
  rate_per_km  numeric not null,
  burn_per_km  numeric not null,
  fee          int     not null,
  min_level    int     not null default 1
);

-- ---------- player state ----------

create table aerovia.airlines (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null unique references auth.users(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 2 and 32),
  home        text not null references aerovia.airports(code),
  cash        bigint not null default 1200000,     -- cents: EUR 12,000
  xp          int    not null default 0,
  next_reg    int    not null default 102,
  created_at  timestamptz not null default now(),
  settled_at  timestamptz not null default now()   -- how far catch-up has run
);
create unique index airlines_name_key on aerovia.airlines (lower(name));

create table aerovia.buildings (
  airline_id uuid not null references aerovia.airlines(id) on delete cascade,
  building   text not null check (building in ('office','gates','hangar','fuel','cargo')),
  level      int  not null default 1 check (level between 1 and 6),
  primary key (airline_id, building)
);

create table aerovia.aircraft (
  id         uuid primary key default gen_random_uuid(),
  airline_id uuid not null references aerovia.airlines(id) on delete cascade,
  reg        text not null,
  type_id    text not null references aerovia.aircraft_types(id),
  at_code    text references aerovia.airports(code),
  free_at    timestamptz not null default now(),
  unique (airline_id, reg)
);
create index aircraft_airline_idx on aerovia.aircraft (airline_id);

-- ---------- the market ----------

-- This single table is the whole concurrency story. `offer_id` is the
-- PRIMARY KEY, so two carriers racing for the same slot resolve in the
-- database: one INSERT succeeds, the other raises unique_violation and is
-- told the slot has gone. No locking, no queue, no race.
create table aerovia.slot_claims (
  offer_id   text primary key,                    -- '<window>:<index>'
  airline_id uuid not null references aerovia.airlines(id) on delete cascade,
  claimed_at timestamptz not null default now()
);
create index slot_claims_airline_idx on aerovia.slot_claims (airline_id);
create index slot_claims_claimed_idx on aerovia.slot_claims (claimed_at desc);

create table aerovia.flights (
  id          uuid primary key default gen_random_uuid(),
  airline_id  uuid not null references aerovia.airlines(id) on delete cascade,
  aircraft_id uuid not null references aerovia.aircraft(id) on delete cascade,
  offer_id    text references aerovia.slot_claims(offer_id) on delete set null,
  from_code   text not null references aerovia.airports(code),
  to_code     text not null references aerovia.airports(code),
  dist_km     int  not null,
  -- A flight is these two timestamps. Position is never stored; it is
  -- interpolated from them whenever anyone asks.
  depart_at   timestamptz not null,
  arrive_at   timestamptz not null,
  pay         bigint not null,
  cost        bigint not null,
  flown_by    text   not null default 'player' check (flown_by in ('player','scheduler')),
  settled     boolean not null default false,
  constraint  flight_times check (arrive_at > depart_at)
);
create index flights_airline_idx  on aerovia.flights (airline_id, settled);
create index flights_unsettled_idx on aerovia.flights (arrive_at) where not settled;
-- the map query: everything currently in the air, newest first
create index flights_live_idx on aerovia.flights (arrive_at) where settled = false;

-- ---------- ledger (so money is auditable, not just a mutated integer) ----
create table aerovia.ledger (
  id         bigserial primary key,
  airline_id uuid not null references aerovia.airlines(id) on delete cascade,
  at         timestamptz not null default now(),
  kind       text not null check (kind in ('flight','purchase','upgrade','grant')),
  amount     bigint not null,                    -- signed cents
  note       text
);
create index ledger_airline_idx on aerovia.ledger (airline_id, at desc);

-- >>>>>>>>>>>>>>>>>>>> 0002_world.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0002_world.sql — the world generator, in SQL.
--
-- This is the trust boundary. The slot board is not stored, so a client
-- could claim any offer pays anything. Instead the server regenerates the
-- offer from its id using the SAME pure function the browser uses, and
-- computes the payment itself. The client's numbers are never read.
--
-- Every function here is IMMUTABLE and must stay bit-identical to
-- src/sim.js. scripts/check-parity.mjs asserts that on every run.
-- =====================================================================

-- ---------- clock ----------
-- Game time is a pure function of wall-clock time. Nothing schedules it.
create or replace function aerovia.time_scale() returns int
  language sql immutable parallel safe as $$ select 120 $$;

create or replace function aerovia.real_epoch() returns timestamptz
  language sql immutable parallel safe as $$ select '2026-12-14T00:00:00Z'::timestamptz $$;

create or replace function aerovia.game_epoch() returns timestamptz
  language sql immutable parallel safe as $$ select '2031-03-01T00:00:00Z'::timestamptz $$;

create or replace function aerovia.game_now(at timestamptz default now())
returns timestamptz language sql stable parallel safe as $$
  select aerovia.game_epoch()
       + (extract(epoch from (at - aerovia.real_epoch())) * aerovia.time_scale()) * interval '1 second'
$$;

-- game time as integer milliseconds, which is what the ids are built from
create or replace function aerovia.game_ms(at timestamptz default now())
returns bigint language sql stable parallel safe as $$
  select floor(extract(epoch from aerovia.game_now(at)) * 1000)::bigint
$$;

-- ---------- hashing ----------
-- lowbias32, matching src/sim.js hash32(). Each step is an unsigned 32-bit
-- op, so bigint masked to 32 bits reproduces JS exactly.
-- The two multiplies are done in numeric: a 32-bit value times a 32-bit
-- constant overflows bigint (max ~9.22e18) at the top of the range.
create or replace function aerovia.h32(x bigint)
returns bigint language plpgsql immutable parallel safe as $$
declare v bigint := x & 4294967295;
begin
  v := (v # (v >> 16)) & 4294967295;
  v := mod(v::numeric * 2146121005, 4294967296)::bigint;   -- 0x7feb352d
  v := (v # (v >> 15)) & 4294967295;
  v := mod(v::numeric * 2221713035, 4294967296)::bigint;   -- 0x846ca68b
  v := (v # (v >> 16)) & 4294967295;
  return v;
end $$;

create or replace function aerovia.h2(a bigint, b bigint)
returns bigint language sql immutable parallel safe as $$
  select aerovia.h32( mod(aerovia.h32(a)::numeric * 2654435761, 4294967296)::bigint
                      # aerovia.h32(b) )
$$;

create or replace function aerovia.rnd(seed bigint)
returns double precision language sql immutable parallel safe as $$
  select aerovia.h32(seed)::double precision / 4294967296.0
$$;

-- ---------- geometry ----------
create or replace function aerovia.gc_km(lat1 double precision, lon1 double precision,
                                         lat2 double precision, lon2 double precision)
returns double precision language sql immutable parallel safe as $$
  select 6371.0 * 2 * atan2(
    sqrt( sin(radians(lat2-lat1)/2)^2
        + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2-lon1)/2)^2 ),
    sqrt( 1 - ( sin(radians(lat2-lat1)/2)^2
        + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2-lon1)/2)^2 ) )
  )
$$;

-- ---------- weighted airport pick ----------
-- Mirrors aiCityIndex() in src/sim.js: walk the weight table and take the
-- first airport whose cumulative weight passes the random draw.
create or replace function aerovia.pick_airport(seed bigint, k bigint)
returns text language plpgsql stable parallel safe as $$
declare
  total  bigint;
  r      double precision;
  rec    record;
  acc    double precision := 0;
begin
  select sum(weight) into total from aerovia.airports;
  r := aerovia.rnd( aerovia.h2( mod(seed::numeric * 2654435761, 4294967296)::bigint # 24378, k ) ) * total;
  for rec in select code, weight from aerovia.airports order by idx loop
    acc := acc + rec.weight;
    if r <= acc then return rec.code; end if;
  end loop;
  return (select code from aerovia.airports order by idx limit 1);
end $$;

-- ---------- the market ----------
create or replace function aerovia.window_ms() returns bigint
  language sql immutable parallel safe as $$ select 14400000::bigint $$;  -- 4 game-hours = 2 real min at 120x

create or replace function aerovia.offers_per_window() returns int
  language sql immutable parallel safe as $$ select 16 $$;

-- Regenerate one offer from its (window, index). Pure: same input, same
-- answer, on the server and in every browser, forever.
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
  open_ms   bigint
) language plpgsql stable parallel safe as $$
declare
  seed   bigint;
  a_code text; b_code text;
  a_lat double precision; a_lon double precision;
  b_lat double precision; b_lon double precision;
  d      double precision;
  is_cargo boolean;
  want   text;
begin
  seed := mod(p_window::numeric * 2246822519, 4294967296)::bigint
          # mod(p_idx::numeric * 3266489917, 4294967296)::bigint;

  a_code := aerovia.pick_airport(seed, 1);
  -- 55% of the board is short regional work, or a day-one fleet can fly none of it
  if aerovia.rnd(seed # 30583) < 0.55 then
    select ap.code into b_code
      from aerovia.airports ap, aerovia.airports home
     where home.code = a_code and ap.code <> a_code
     order by aerovia.gc_km(home.lat, home.lon, ap.lat, ap.lon)
     limit 20
     offset floor(aerovia.rnd(seed # 34952) * 20)::int;
  else
    b_code := aerovia.pick_airport(seed, 2);
  end if;
  if b_code is null or b_code = a_code then
    select code into b_code from aerovia.airports where code <> a_code order by idx limit 1;
  end if;

  select lat, lon into a_lat, a_lon from aerovia.airports where code = a_code;
  select lat, lon into b_lat, b_lon from aerovia.airports where code = b_code;
  d := aerovia.gc_km(a_lat, a_lon, b_lat, b_lon);

  is_cargo := aerovia.rnd(seed # 4369) < 0.34;
  want := case
    when d < 700  then case when is_cargo then 'dh8f' else 'at72' end
    when d < 1800 then case when is_cargo then 'dh8f' else 'e190' end
    else               case when is_cargo then 'b75f' else 'a20n' end
  end;

  return query select
    p_window || ':' || p_idx,
    a_code, b_code, round(d)::int, is_cargo, want,
    0.58 + aerovia.rnd(seed # 8738) * 0.40,
    (case when aerovia.rnd(seed # 13107) < 0.12 then 1.45 else 1.0 end)::double precision,
    (p_window * aerovia.window_ms() + floor(aerovia.rnd(seed # 17476) * aerovia.window_ms() * 0.8))::bigint;
end $$;

-- What an offer pays a given aircraft type, after the airline's buildings.
-- The client shows a figure; this function decides it.
create or replace function aerovia.offer_pay(
  p_dist int, p_load double precision, p_urgency double precision,
  p_want text, p_type text, p_cargo boolean, p_cargo_level int)
returns bigint language plpgsql stable parallel safe as $$
declare
  want_rate numeric; ty_rate numeric; rate numeric; gross numeric;
  boost numeric := (array[0, 0.05, 0.11, 0.18, 0.26])[greatest(1, least(5, p_cargo_level))];
begin
  select rate_per_km into want_rate from aerovia.aircraft_types where id = p_want;
  select rate_per_km into ty_rate   from aerovia.aircraft_types where id = p_type;
  rate  := least(ty_rate, want_rate * 1.12);
  gross := p_dist * rate * (0.70 + 0.30 * p_load) * p_urgency;
  if p_cargo then gross := gross * (1 + boost); end if;
  return round(gross * 100)::bigint;          -- cents
end $$;

create or replace function aerovia.flight_cost(p_dist int, p_type text, p_fuel_level int)
returns bigint language plpgsql stable parallel safe as $$
declare
  burn numeric; fee int;
  cut numeric := (array[0, 0.04, 0.08, 0.13, 0.18])[greatest(1, least(5, p_fuel_level))];
begin
  select burn_per_km, aircraft_types.fee into burn, fee
    from aerovia.aircraft_types where id = p_type;
  return round((p_dist * burn * (1 - cut) + fee) * 100)::bigint;
end $$;

-- Building effects, kept here so the server is the only authority on them.
create or replace function aerovia.stands(p_level int) returns int
  language sql immutable as $$ select (array[2,4,7,12,20,32])[greatest(1,least(6,p_level))] $$;
create or replace function aerovia.turnaround(p_level int) returns interval
  language sql stable as $$ select make_interval(secs =>
    (array[45,35,28,22,18])[greatest(1,least(5,p_level))] * 60.0
    / aerovia.time_scale()) $$;   -- ladder is GAME minutes; scale to real time
create or replace function aerovia.scheduler_seats(p_level int) returns int
  language sql immutable as $$ select (array[0,1,2,4,8,12])[greatest(1,least(6,p_level))] $$;
create or replace function aerovia.commission(p_level int) returns numeric
  language sql immutable as $$ select (array[0,0.15,0.12,0.10,0.08,0.07])[greatest(1,least(6,p_level))] $$;

create or replace function aerovia.level_of(p_xp int) returns int
language sql immutable parallel safe as $$
  select coalesce(max(n), 1) from generate_series(1, 40) n
   where p_xp >= round(260 * power(n, 1.9))
$$;

-- >>>>>>>>>>>>>>>>>>>> 0003_rpc.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0003_rpc.sql — every state change a player can make.
--
-- Clients get no INSERT or UPDATE rights on game tables (see 0004_rls.sql).
-- They call these functions, which revalidate everything from scratch.
-- =====================================================================

create or replace function aerovia.my_airline() returns uuid
language sql stable security definer set search_path = aerovia, public as $$
  select id from aerovia.airlines where user_id = auth.uid()
$$;

-- ---------- founding ----------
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
    insert into aerovia.airlines (user_id, name, home)
         values (auth.uid(), v_name, p_home)
      returning id into a_id;
  exception when unique_violation then
    raise exception 'That airline name is taken. Try another.' using errcode = 'P0001';
  end;

  insert into aerovia.buildings (airline_id, building)
  select a_id, b from unnest(array['office','gates','hangar','fuel','cargo']) b;

  insert into aerovia.aircraft (airline_id, reg, type_id, at_code, free_at)
       values (a_id, 'WE101', 'do228', p_home, now());

  insert into aerovia.ledger (airline_id, kind, amount, note)
       values (a_id, 'grant', 1200000, 'Founding capital');
  return a_id;
end $$;

-- ---------- accepting a slot ----------
-- The race is settled by the primary key on slot_claims. Two carriers
-- hitting the same offer in the same millisecond: one INSERT wins, the
-- other gets unique_violation and a clean "that slot has gone".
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
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;

  win := split_part(p_offer_id, ':', 1)::bigint;
  idx := split_part(p_offer_id, ':', 2)::int;
  if idx < 0 or idx >= aerovia.offers_per_window() then
    raise exception 'Unknown slot.' using errcode = '22023';
  end if;

  -- Only the current window and the one before it are live. This is what
  -- stops a client replaying an old, cheap-to-fly offer id.
  cur_win := floor(aerovia.game_ms() / aerovia.window_ms());
  if win > cur_win or win < cur_win - 1 then
    raise exception 'That slot is no longer on the board.' using errcode = '22023';
  end if;

  select * into o from aerovia.offer(win, idx);
  if o.open_ms > aerovia.game_ms() then
    raise exception 'That slot has not been posted yet.' using errcode = '22023';
  end if;

  select * into ac from aerovia.aircraft where id = p_aircraft and airline_id = a_id for update;
  if ac is null then raise exception 'No such aircraft.' using errcode = '42501'; end if;
  if ac.free_at > now() then raise exception 'That aircraft is busy.' using errcode = 'P0001'; end if;
  if exists (select 1 from aerovia.flights
              where aircraft_id = ac.id and not settled) then
    raise exception 'That aircraft is already flying.' using errcode = 'P0001';
  end if;

  select * into ty from aerovia.aircraft_types where id = ac.type_id;
  if ty.range_km < o.dist_km then
    raise exception '% cannot reach %.', ty.name, o.to_code using errcode = '22023';
  end if;

  select level into b_fuel   from aerovia.buildings where airline_id = a_id and building = 'fuel';
  select level into b_cargo  from aerovia.buildings where airline_id = a_id and building = 'cargo';
  select level into b_hangar from aerovia.buildings where airline_id = a_id and building = 'hangar';
  if o.cargo and coalesce(b_cargo,1) < 2 then
    raise exception 'Freight needs a cargo shed.' using errcode = 'P0001';
  end if;

  v_pay  := aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type,
                              ty.id, o.cargo, coalesce(b_cargo,1));
  v_cost := aerovia.flight_cost(o.dist_km, ty.id, coalesce(b_fuel,1));

  -- the atomic bit
  begin
    insert into aerovia.slot_claims (offer_id, airline_id) values (p_offer_id, a_id);
  exception when unique_violation then
    raise exception 'Another carrier took that slot.' using errcode = '23505';
  end;

  dur := ((o.dist_km::numeric / ty.speed_kmh) * 3600 + 1320) * interval '1 second'
         / aerovia.time_scale();

  insert into aerovia.flights (airline_id, aircraft_id, offer_id, from_code, to_code,
                               dist_km, depart_at, arrive_at, pay, cost, flown_by)
       values (a_id, ac.id, p_offer_id, o.from_code, o.to_code,
               o.dist_km, now(), now() + dur, v_pay, v_cost, 'player')
    returning * into f;

  update aerovia.aircraft set at_code = o.from_code where id = ac.id;
  return f;
end $$;

-- ---------- catch-up ----------
-- Offline progression is this function, not a background job. It applies
-- everything that was already decided at departure time.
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

-- ---------- spending ----------
create or replace function aerovia.buy_aircraft(p_type text)
returns aerovia.aircraft language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  al   record; ty record; b_gates int; n int; reg text; out_ac aerovia.aircraft;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  select * into al from aerovia.airlines where id = a_id for update;
  select * into ty from aerovia.aircraft_types where id = p_type;
  if ty is null then raise exception 'Unknown aircraft type.' using errcode = '23503'; end if;
  if aerovia.level_of(al.xp) < ty.min_level then
    raise exception 'Needs level %.', ty.min_level using errcode = 'P0001';
  end if;
  select level into b_gates from aerovia.buildings where airline_id = a_id and building = 'gates';
  select count(*) into n from aerovia.aircraft where airline_id = a_id;
  if n >= aerovia.stands(coalesce(b_gates,1)) then
    raise exception 'No free stand. Upgrade Gates.' using errcode = 'P0001';
  end if;
  if al.cash < ty.price then raise exception 'Not enough cash.' using errcode = 'P0001'; end if;

  reg := 'WE' || al.next_reg;
  update aerovia.airlines
     set cash = cash - ty.price, next_reg = next_reg + 1 where id = a_id;
  insert into aerovia.aircraft (airline_id, reg, type_id, at_code, free_at)
       values (a_id, reg, p_type, al.home, now()) returning * into out_ac;
  insert into aerovia.ledger (airline_id, kind, amount, note)
       values (a_id, 'purchase', -ty.price, ty.name || ' ' || reg);
  return out_ac;
end $$;

create or replace function aerovia.upgrade_building(p_building text)
returns int language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  al record; cur int; next_level int; v_cost bigint; v_gate int;
  costs bigint[]; gates int[];
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  select * into al from aerovia.airlines where id = a_id for update;
  select level into cur from aerovia.buildings
   where airline_id = a_id and building = p_building for update;
  if cur is null then raise exception 'Unknown building.' using errcode = '23503'; end if;

  -- cents
  costs := case p_building
    when 'office' then array[0, 3800000, 26000000, 90000000, 280000000, 700000000]::bigint[]
    when 'gates'  then array[0, 2600000, 15000000, 62000000, 210000000, 640000000]::bigint[]
    when 'hangar' then array[0, 3400000, 19000000, 76000000, 240000000]::bigint[]
    when 'fuel'   then array[0, 3000000, 17000000, 70000000, 250000000]::bigint[]
    when 'cargo'  then array[0, 4200000, 24000000, 95000000, 300000000]::bigint[]
  end;
  gates := case p_building
    when 'office' then array[1, 5, 8, 11, 14, 17]
    when 'gates'  then array[1, 2, 5, 8, 12, 16]
    when 'hangar' then array[1, 3, 6, 9, 13]
    when 'fuel'   then array[1, 2, 5, 9, 13]
    when 'cargo'  then array[1, 4, 7, 10, 14]
  end;

  next_level := cur + 1;
  if next_level > array_length(costs, 1) then
    raise exception 'Already at the top level.' using errcode = 'P0001';
  end if;
  v_cost := costs[next_level];
  v_gate := gates[next_level];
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

-- >>>>>>>>>>>>>>>>>>>> 0004_rls.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0004_rls.sql — row level security.
--
-- Rule: clients may SELECT their own rows and a narrow public view of
-- everyone else's. They may not INSERT or UPDATE anything directly. All
-- writes go through the SECURITY DEFINER functions in 0003_rpc.sql, which
-- revalidate from scratch. An anon key in a browser is therefore safe.
-- =====================================================================

alter table aerovia.airlines    enable row level security;
alter table aerovia.aircraft    enable row level security;
alter table aerovia.buildings   enable row level security;
alter table aerovia.flights     enable row level security;
alter table aerovia.slot_claims enable row level security;
alter table aerovia.ledger      enable row level security;
alter table aerovia.airports       enable row level security;
alter table aerovia.aircraft_types enable row level security;

-- reference data is public and read-only
drop policy if exists airports_read on aerovia.airports;
create policy airports_read on aerovia.airports
  for select to anon, authenticated using (true);
drop policy if exists types_read on aerovia.aircraft_types;
create policy types_read on aerovia.aircraft_types
  for select to anon, authenticated using (true);

-- your own rows
drop policy if exists airlines_own on aerovia.airlines;
create policy airlines_own on aerovia.airlines
  for select to authenticated using (user_id = auth.uid());
drop policy if exists aircraft_own on aerovia.aircraft;
create policy aircraft_own on aerovia.aircraft
  for select to authenticated using (airline_id = aerovia.my_airline());
drop policy if exists buildings_own on aerovia.buildings;
create policy buildings_own on aerovia.buildings
  for select to authenticated using (airline_id = aerovia.my_airline());
drop policy if exists flights_own on aerovia.flights;
create policy flights_own on aerovia.flights
  for select to authenticated using (airline_id = aerovia.my_airline());
drop policy if exists ledger_own on aerovia.ledger;
create policy ledger_own on aerovia.ledger
  for select to authenticated using (airline_id = aerovia.my_airline());

-- the board needs to show what has already been taken, by anyone
drop policy if exists claims_read on aerovia.slot_claims;
create policy claims_read on aerovia.slot_claims
  for select to anon, authenticated using (true);

-- NOTE: no INSERT / UPDATE / DELETE policy exists on any game table.
-- That is deliberate. Without a policy the action is denied, so the RPCs
-- are the only way in.

-- ---------------------------------------------------------------------
-- Public view: other carriers in the air.
-- This is what puts real players on your map. It exposes the two
-- timestamps a position is interpolated from and nothing financial.
-- ---------------------------------------------------------------------
create or replace view aerovia.live_traffic
with (security_invoker = off) as
  select f.id,
         al.name   as carrier,
         f.from_code,
         f.to_code,
         f.dist_km,
         f.depart_at,
         f.arrive_at,
         ac.type_id,
         (f.airline_id = aerovia.my_airline()) as is_mine
    from aerovia.flights f
    join aerovia.airlines al on al.id = f.airline_id
    join aerovia.aircraft ac on ac.id = f.aircraft_id
   where not f.settled
     and f.arrive_at > now()
     and f.depart_at <= now();

grant select on aerovia.live_traffic to anon, authenticated;

-- ---------------------------------------------------------------------
-- Public leaderboard. Net worth only, never the balance.
-- ---------------------------------------------------------------------
create or replace view aerovia.leaderboard
with (security_invoker = off) as
  select al.id,
         al.name,
         al.home,
         aerovia.level_of(al.xp) as level,
         al.xp,
         (select count(*) from aerovia.aircraft a where a.airline_id = al.id) as fleet_size,
         (select count(*) from aerovia.flights f
           where f.airline_id = al.id and f.settled)                          as flights_flown
    from aerovia.airlines al
   order by al.xp desc
   limit 100;

grant select on aerovia.leaderboard to anon, authenticated;
grant usage on schema aerovia to anon, authenticated;
grant execute on all functions in schema aerovia to anon, authenticated;

-- ---------------------------------------------------------------------
-- Table GRANTs. Easy to miss: row level security decides WHICH ROWS a
-- role may see, but the role still needs SELECT on the table at all.
-- In the `public` schema Supabase grants this for you; in a schema of
-- your own it does not, and every read fails with "permission denied"
-- even though the policies look right.
--
-- Note what is NOT granted: no insert, update or delete, anywhere. The
-- RPCs in 0003 are the only way to change anything.
-- ---------------------------------------------------------------------
grant select on
  aerovia.airlines, aerovia.aircraft, aerovia.buildings,
  aerovia.flights, aerovia.ledger, aerovia.slot_claims,
  aerovia.airports, aerovia.aircraft_types
to anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> 0005_seed.sql <<<<<<<<<<<<<<<<<<<<
-- GENERATED by scripts/gen-seed.mjs. Do not edit by hand.
-- Source of truth: src/data.js

insert into aerovia.airports (code, city, cc, lat, lon, weight, idx) values
  ('LHR', 'London', 'UK', 51.47, -0.45, 10, 0),
  ('CDG', 'Paris', 'FR', 49.01, 2.55, 10, 1),
  ('AMS', 'Amsterdam', 'NL', 52.31, 4.76, 9, 2),
  ('FRA', 'Frankfurt', 'DE', 50.04, 8.56, 9, 3),
  ('MAD', 'Madrid', 'ES', 40.47, -3.56, 8, 4),
  ('BCN', 'Barcelona', 'ES', 41.3, 2.08, 8, 5),
  ('FCO', 'Rome', 'IT', 41.8, 12.25, 8, 6),
  ('MXP', 'Milan', 'IT', 45.63, 8.72, 8, 7),
  ('MUC', 'Munich', 'DE', 48.35, 11.79, 8, 8),
  ('BER', 'Berlin', 'DE', 52.36, 13.5, 8, 9),
  ('VIE', 'Vienna', 'AT', 48.11, 16.57, 7, 10),
  ('ZRH', 'Zurich', 'CH', 47.46, 8.55, 7, 11),
  ('CPH', 'Copenhagen', 'DK', 55.62, 12.65, 7, 12),
  ('ARN', 'Stockholm', 'SE', 59.65, 17.92, 7, 13),
  ('OSL', 'Oslo', 'NO', 60.19, 11.1, 6, 14),
  ('HEL', 'Helsinki', 'FI', 60.32, 24.96, 6, 15),
  ('DUB', 'Dublin', 'IE', 53.42, -6.27, 6, 16),
  ('LIS', 'Lisbon', 'PT', 38.77, -9.13, 6, 17),
  ('ATH', 'Athens', 'GR', 37.94, 23.95, 6, 18),
  ('IST', 'Istanbul', 'TR', 41.26, 28.74, 9, 19),
  ('WAW', 'Warsaw', 'PL', 52.17, 20.97, 7, 20),
  ('PRG', 'Prague', 'CZ', 50.1, 14.26, 6, 21),
  ('BUD', 'Budapest', 'HU', 47.44, 19.26, 6, 22),
  ('OTP', 'Bucharest', 'RO', 44.57, 26.08, 6, 23),
  ('KBP', 'Kyiv', 'UA', 50.34, 30.89, 6, 24),
  ('SVO', 'Moscow', 'RU', 55.97, 37.41, 9, 25),
  ('LED', 'St Petersburg', 'RU', 59.8, 30.26, 7, 26),
  ('RIX', 'Riga', 'LV', 56.92, 23.97, 5, 27),
  ('VNO', 'Vilnius', 'LT', 54.63, 25.29, 4, 28),
  ('TLL', 'Tallinn', 'EE', 59.41, 24.83, 4, 29),
  ('GOT', 'Gothenburg', 'SE', 57.66, 12.29, 4, 30),
  ('HAM', 'Hamburg', 'DE', 53.63, 9.99, 6, 31),
  ('DUS', 'Dusseldorf', 'DE', 51.28, 6.76, 6, 32),
  ('CGN', 'Cologne', 'DE', 50.87, 7.14, 5, 33),
  ('STR', 'Stuttgart', 'DE', 48.69, 9.22, 5, 34),
  ('BRU', 'Brussels', 'BE', 50.9, 4.48, 6, 35),
  ('LUX', 'Luxembourg', 'LU', 49.62, 6.21, 3, 36),
  ('GVA', 'Geneva', 'CH', 46.24, 6.11, 5, 37),
  ('LYS', 'Lyon', 'FR', 45.72, 5.08, 5, 38),
  ('MRS', 'Marseille', 'FR', 43.44, 5.21, 5, 39),
  ('TLS', 'Toulouse', 'FR', 43.63, 1.37, 4, 40),
  ('NTE', 'Nantes', 'FR', 47.15, -1.61, 4, 41),
  ('BOD', 'Bordeaux', 'FR', 44.83, -0.72, 4, 42),
  ('MAN', 'Manchester', 'UK', 53.36, -2.27, 6, 43),
  ('EDI', 'Edinburgh', 'UK', 55.95, -3.37, 5, 44),
  ('BHX', 'Birmingham', 'UK', 52.45, -1.75, 5, 45),
  ('GLA', 'Glasgow', 'UK', 55.87, -4.43, 4, 46),
  ('KEF', 'Reykjavik', 'IS', 63.98, -22.6, 3, 47),
  ('OPO', 'Porto', 'PT', 41.25, -8.68, 4, 48),
  ('AGP', 'Malaga', 'ES', 36.68, -4.5, 5, 49),
  ('VLC', 'Valencia', 'ES', 39.49, -0.48, 4, 50),
  ('PMI', 'Palma', 'ES', 39.55, 2.74, 5, 51),
  ('NAP', 'Naples', 'IT', 40.88, 14.29, 5, 52),
  ('VCE', 'Venice', 'IT', 45.5, 12.35, 5, 53),
  ('TRN', 'Turin', 'IT', 45.2, 7.65, 4, 54),
  ('BLQ', 'Bologna', 'IT', 44.53, 11.3, 4, 55),
  ('SOF', 'Sofia', 'BG', 42.69, 23.41, 4, 56),
  ('BEG', 'Belgrade', 'RS', 44.82, 20.31, 4, 57),
  ('ZAG', 'Zagreb', 'HR', 45.74, 16.07, 4, 58),
  ('LJU', 'Ljubljana', 'SI', 46.22, 14.46, 3, 59),
  ('SKG', 'Thessaloniki', 'GR', 40.52, 22.97, 4, 60),
  ('KRK', 'Krakow', 'PL', 50.08, 19.8, 5, 61),
  ('GDN', 'Gdansk', 'PL', 54.38, 18.47, 4, 62),
  ('WRO', 'Wroclaw', 'PL', 51.1, 16.89, 4, 63),
  ('MSQ', 'Minsk', 'BY', 53.88, 28.03, 5, 64),
  ('ODS', 'Odesa', 'UA', 46.43, 30.68, 4, 65),
  ('ESB', 'Ankara', 'TR', 40.13, 32.99, 6, 66),
  ('ADB', 'Izmir', 'TR', 38.29, 27.16, 5, 67),
  ('NCE', 'Nice', 'FR', 43.66, 7.22, 4, 68),
  ('ALC', 'Alicante', 'ES', 38.28, -0.56, 4, 69),
  ('SVQ', 'Seville', 'ES', 37.42, -5.89, 4, 70),
  ('BIO', 'Bilbao', 'ES', 43.3, -2.91, 3, 71),
  ('BRE', 'Bremen', 'DE', 53.05, 8.79, 3, 72),
  ('HAJ', 'Hannover', 'DE', 52.46, 9.69, 4, 73),
  ('LEJ', 'Leipzig', 'DE', 51.42, 12.24, 4, 74),
  ('NUE', 'Nuremberg', 'DE', 49.5, 11.08, 3, 75),
  ('SZG', 'Salzburg', 'AT', 47.79, 13, 3, 76),
  ('INN', 'Innsbruck', 'AT', 47.26, 11.34, 3, 77),
  ('BSL', 'Basel', 'CH', 47.59, 7.53, 4, 78),
  ('AAL', 'Aalborg', 'DK', 57.09, 9.85, 3, 79),
  ('AAR', 'Aarhus', 'DK', 56.31, 10.62, 3, 80),
  ('TRD', 'Trondheim', 'NO', 63.46, 10.92, 3, 81),
  ('BGO', 'Bergen', 'NO', 60.29, 5.22, 3, 82),
  ('SVG', 'Stavanger', 'NO', 58.88, 5.63, 3, 83),
  ('TMP', 'Tampere', 'FI', 61.41, 23.6, 3, 84),
  ('TKU', 'Turku', 'FI', 60.51, 22.27, 3, 85),
  ('CLJ', 'Cluj', 'RO', 46.78, 23.69, 3, 86),
  ('TSR', 'Timisoara', 'RO', 45.81, 21.34, 3, 87),
  ('IAS', 'Iasi', 'RO', 47.18, 27.62, 3, 88),
  ('VAR', 'Varna', 'BG', 43.23, 27.83, 3, 89),
  ('SPU', 'Split', 'HR', 43.54, 16.3, 3, 90),
  ('DBV', 'Dubrovnik', 'HR', 42.56, 18.27, 3, 91),
  ('TIA', 'Tirana', 'AL', 41.41, 19.72, 3, 92),
  ('SKP', 'Skopje', 'MK', 41.96, 21.62, 3, 93),
  ('SJJ', 'Sarajevo', 'BA', 43.82, 18.33, 3, 94),
  ('PRN', 'Pristina', 'XK', 42.57, 21.04, 3, 95),
  ('CTA', 'Catania', 'IT', 37.47, 15.07, 4, 96),
  ('PMO', 'Palermo', 'IT', 38.18, 13.09, 4, 97),
  ('CAG', 'Cagliari', 'IT', 39.25, 9.06, 3, 98),
  ('FAO', 'Faro', 'PT', 37.01, -7.97, 3, 99),
  ('MLA', 'Malta', 'MT', 35.86, 14.48, 3, 100),
  ('BTS', 'Bratislava', 'SK', 48.17, 17.21, 3, 101),
  ('KSC', 'Kosice', 'SK', 48.66, 21.24, 2, 102),
  ('LPL', 'Liverpool', 'UK', 53.33, -2.85, 3, 103),
  ('NCL', 'Newcastle', 'UK', 55.04, -1.69, 3, 104),
  ('BFS', 'Belfast', 'UK', 54.66, -6.22, 3, 105),
  ('ORK', 'Cork', 'IE', 51.84, -8.49, 3, 106),
  ('SNN', 'Shannon', 'IE', 52.7, -8.92, 2, 107),
  ('ATL', 'Atlanta', 'US', 33.64, -84.43, 9, 108),
  ('JFK', 'New York', 'US', 40.64, -73.78, 10, 109),
  ('LAX', 'Los Angeles', 'US', 33.94, -118.41, 10, 110),
  ('ORD', 'Chicago', 'US', 41.98, -87.9, 9, 111),
  ('DFW', 'Dallas', 'US', 32.9, -97.04, 8, 112),
  ('DEN', 'Denver', 'US', 39.86, -104.67, 7, 113),
  ('SFO', 'San Francisco', 'US', 37.62, -122.38, 8, 114),
  ('SEA', 'Seattle', 'US', 47.45, -122.31, 7, 115),
  ('MIA', 'Miami', 'US', 25.79, -80.29, 8, 116),
  ('BOS', 'Boston', 'US', 42.36, -71.01, 7, 117),
  ('IAD', 'Washington', 'US', 38.94, -77.46, 7, 118),
  ('PHL', 'Philadelphia', 'US', 39.87, -75.24, 5, 119),
  ('DTW', 'Detroit', 'US', 42.21, -83.35, 5, 120),
  ('MSP', 'Minneapolis', 'US', 44.88, -93.22, 5, 121),
  ('IAH', 'Houston', 'US', 29.98, -95.34, 7, 122),
  ('PHX', 'Phoenix', 'US', 33.43, -112.01, 6, 123),
  ('LAS', 'Las Vegas', 'US', 36.08, -115.15, 6, 124),
  ('MCO', 'Orlando', 'US', 28.43, -81.31, 6, 125),
  ('CLT', 'Charlotte', 'US', 35.21, -80.94, 5, 126),
  ('BNA', 'Nashville', 'US', 36.12, -86.68, 4, 127),
  ('MSY', 'New Orleans', 'US', 29.99, -90.26, 4, 128),
  ('PDX', 'Portland', 'US', 45.59, -122.6, 4, 129),
  ('SLC', 'Salt Lake City', 'US', 40.79, -111.98, 4, 130),
  ('MCI', 'Kansas City', 'US', 39.3, -94.71, 3, 131),
  ('ANC', 'Anchorage', 'US', 61.17, -149.99, 4, 132),
  ('HNL', 'Honolulu', 'US', 21.32, -157.92, 5, 133),
  ('YYZ', 'Toronto', 'CA', 43.68, -79.63, 8, 134),
  ('YUL', 'Montreal', 'CA', 45.47, -73.74, 6, 135),
  ('YVR', 'Vancouver', 'CA', 49.19, -123.18, 6, 136),
  ('YYC', 'Calgary', 'CA', 51.11, -114.02, 4, 137),
  ('YOW', 'Ottawa', 'CA', 45.32, -75.67, 3, 138),
  ('YWG', 'Winnipeg', 'CA', 49.91, -97.24, 3, 139),
  ('YHZ', 'Halifax', 'CA', 44.88, -63.51, 3, 140),
  ('MEX', 'Mexico City', 'MX', 19.44, -99.07, 9, 141),
  ('GDL', 'Guadalajara', 'MX', 20.52, -103.31, 5, 142),
  ('MTY', 'Monterrey', 'MX', 25.78, -100.11, 4, 143),
  ('CUN', 'Cancun', 'MX', 21.04, -86.87, 5, 144),
  ('GUA', 'Guatemala City', 'GT', 14.58, -90.53, 3, 145),
  ('SJO', 'San Jose', 'CR', 9.99, -84.21, 3, 146),
  ('PTY', 'Panama City', 'PA', 9.07, -79.38, 5, 147),
  ('HAV', 'Havana', 'CU', 22.99, -82.41, 4, 148),
  ('SDQ', 'Santo Domingo', 'DO', 18.43, -69.67, 4, 149),
  ('SJU', 'San Juan', 'PR', 18.44, -66, 4, 150),
  ('KIN', 'Kingston', 'JM', 17.94, -76.79, 3, 151),
  ('CUR', 'Willemstad', 'CW', 12.19, -68.96, 2, 152),
  ('PBM', 'Paramaribo', 'SR', 5.45, -55.19, 2, 153),
  ('BOG', 'Bogota', 'CO', 4.7, -74.15, 7, 154),
  ('MDE', 'Medellin', 'CO', 6.16, -75.42, 4, 155),
  ('CCS', 'Caracas', 'VE', 10.6, -66.99, 4, 156),
  ('UIO', 'Quito', 'EC', -0.13, -78.36, 4, 157),
  ('GYE', 'Guayaquil', 'EC', -2.16, -79.88, 3, 158),
  ('LIM', 'Lima', 'PE', -12.02, -77.11, 6, 159),
  ('CUZ', 'Cusco', 'PE', -13.54, -71.94, 3, 160),
  ('VVI', 'Santa Cruz', 'BO', -17.64, -63.14, 3, 161),
  ('SCL', 'Santiago', 'CL', -33.39, -70.79, 6, 162),
  ('EZE', 'Buenos Aires', 'AR', -34.82, -58.54, 7, 163),
  ('COR', 'Cordoba', 'AR', -31.32, -64.21, 3, 164),
  ('MVD', 'Montevideo', 'UY', -34.84, -56.03, 3, 165),
  ('ASU', 'Asuncion', 'PY', -25.24, -57.52, 3, 166),
  ('GRU', 'Sao Paulo', 'BR', -23.43, -46.47, 9, 167),
  ('GIG', 'Rio de Janeiro', 'BR', -22.81, -43.25, 7, 168),
  ('BSB', 'Brasilia', 'BR', -15.87, -47.92, 5, 169),
  ('SSA', 'Salvador', 'BR', -12.91, -38.32, 4, 170),
  ('REC', 'Recife', 'BR', -8.13, -34.92, 4, 171),
  ('MAO', 'Manaus', 'BR', -3.04, -60.05, 3, 172),
  ('POA', 'Porto Alegre', 'BR', -29.99, -51.17, 4, 173),
  ('CMN', 'Casablanca', 'MA', 33.37, -7.59, 5, 174),
  ('RAK', 'Marrakesh', 'MA', 31.61, -8.04, 4, 175),
  ('ALG', 'Algiers', 'DZ', 36.69, 3.22, 5, 176),
  ('TUN', 'Tunis', 'TN', 36.85, 10.23, 4, 177),
  ('CAI', 'Cairo', 'EG', 30.12, 31.41, 8, 178),
  ('LPA', 'Las Palmas', 'ES', 27.93, -15.39, 4, 179),
  ('DSS', 'Dakar', 'SN', 14.67, -17.07, 4, 180),
  ('ACC', 'Accra', 'GH', 5.61, -0.17, 4, 181),
  ('ABJ', 'Abidjan', 'CI', 5.26, -3.93, 4, 182),
  ('LOS', 'Lagos', 'NG', 6.58, 3.32, 7, 183),
  ('ABV', 'Abuja', 'NG', 9.01, 7.26, 4, 184),
  ('ADD', 'Addis Ababa', 'ET', 8.98, 38.8, 6, 185),
  ('NBO', 'Nairobi', 'KE', -1.32, 36.93, 6, 186),
  ('EBB', 'Entebbe', 'UG', 0.04, 32.44, 3, 187),
  ('KGL', 'Kigali', 'RW', -1.97, 30.14, 3, 188),
  ('DAR', 'Dar es Salaam', 'TZ', -6.88, 39.2, 4, 189),
  ('FIH', 'Kinshasa', 'CD', -4.39, 15.44, 5, 190),
  ('LAD', 'Luanda', 'AO', -8.86, 13.23, 4, 191),
  ('LUN', 'Lusaka', 'ZM', -15.33, 28.45, 3, 192),
  ('HRE', 'Harare', 'ZW', -17.93, 31.09, 3, 193),
  ('JNB', 'Johannesburg', 'ZA', -26.13, 28.24, 8, 194),
  ('CPT', 'Cape Town', 'ZA', -33.97, 18.6, 6, 195),
  ('DUR', 'Durban', 'ZA', -29.61, 31.12, 4, 196),
  ('WDH', 'Windhoek', 'NA', -22.48, 17.47, 2, 197),
  ('TNR', 'Antananarivo', 'MG', -18.8, 47.48, 3, 198),
  ('MRU', 'Mauritius', 'MU', -20.43, 57.68, 3, 199),
  ('TLV', 'Tel Aviv', 'IL', 32.01, 34.89, 6, 200),
  ('AMM', 'Amman', 'JO', 31.72, 35.99, 4, 201),
  ('BEY', 'Beirut', 'LB', 33.82, 35.49, 4, 202),
  ('LCA', 'Larnaca', 'CY', 34.88, 33.62, 3, 203),
  ('AYT', 'Antalya', 'TR', 36.9, 30.79, 5, 204),
  ('BGW', 'Baghdad', 'IQ', 33.26, 44.23, 4, 205),
  ('IKA', 'Tehran', 'IR', 35.42, 51.15, 7, 206),
  ('TBS', 'Tbilisi', 'GE', 41.67, 44.95, 4, 207),
  ('EVN', 'Yerevan', 'AM', 40.15, 44.4, 3, 208),
  ('GYD', 'Baku', 'AZ', 40.47, 50.05, 4, 209),
  ('DXB', 'Dubai', 'AE', 25.25, 55.36, 10, 210),
  ('AUH', 'Abu Dhabi', 'AE', 24.43, 54.65, 6, 211),
  ('DOH', 'Doha', 'QA', 25.27, 51.61, 7, 212),
  ('KWI', 'Kuwait City', 'KW', 29.23, 47.97, 4, 213),
  ('RUH', 'Riyadh', 'SA', 24.96, 46.7, 6, 214),
  ('JED', 'Jeddah', 'SA', 21.68, 39.16, 6, 215),
  ('MCT', 'Muscat', 'OM', 23.59, 58.28, 4, 216),
  ('ALA', 'Almaty', 'KZ', 43.35, 77.04, 4, 217),
  ('NQZ', 'Astana', 'KZ', 51.02, 71.47, 3, 218),
  ('TAS', 'Tashkent', 'UZ', 41.26, 69.28, 4, 219),
  ('SVX', 'Yekaterinburg', 'RU', 56.74, 60.8, 4, 220),
  ('OVB', 'Novosibirsk', 'RU', 55.01, 82.65, 4, 221),
  ('VVO', 'Vladivostok', 'RU', 43.4, 132.15, 3, 222),
  ('KHI', 'Karachi', 'PK', 24.91, 67.16, 7, 223),
  ('LHE', 'Lahore', 'PK', 31.52, 74.4, 5, 224),
  ('ISB', 'Islamabad', 'PK', 33.55, 72.83, 4, 225),
  ('DEL', 'Delhi', 'IN', 28.56, 77.1, 10, 226),
  ('BOM', 'Mumbai', 'IN', 19.09, 72.87, 9, 227),
  ('BLR', 'Bengaluru', 'IN', 13.2, 77.71, 7, 228),
  ('MAA', 'Chennai', 'IN', 12.99, 80.17, 6, 229),
  ('HYD', 'Hyderabad', 'IN', 17.24, 78.43, 6, 230),
  ('CCU', 'Kolkata', 'IN', 22.65, 88.45, 6, 231),
  ('CMB', 'Colombo', 'LK', 7.18, 79.88, 4, 232),
  ('KTM', 'Kathmandu', 'NP', 27.7, 85.36, 3, 233),
  ('DAC', 'Dhaka', 'BD', 23.84, 90.4, 6, 234),
  ('MLE', 'Male', 'MV', 4.19, 73.53, 2, 235),
  ('PEK', 'Beijing', 'CN', 40.08, 116.58, 10, 236),
  ('PVG', 'Shanghai', 'CN', 31.14, 121.81, 10, 237),
  ('CAN', 'Guangzhou', 'CN', 23.39, 113.3, 9, 238),
  ('CTU', 'Chengdu', 'CN', 30.58, 103.95, 7, 239),
  ('XIY', 'Xi''an', 'CN', 34.45, 108.75, 5, 240),
  ('WUH', 'Wuhan', 'CN', 30.78, 114.21, 5, 241),
  ('KMG', 'Kunming', 'CN', 25.1, 102.93, 5, 242),
  ('URC', 'Urumqi', 'CN', 43.91, 87.47, 3, 243),
  ('HKG', 'Hong Kong', 'HK', 22.31, 113.91, 9, 244),
  ('TPE', 'Taipei', 'TW', 25.08, 121.23, 7, 245),
  ('ICN', 'Seoul', 'KR', 37.46, 126.44, 9, 246),
  ('PUS', 'Busan', 'KR', 35.18, 128.94, 5, 247),
  ('HND', 'Tokyo', 'JP', 35.55, 139.78, 10, 248),
  ('KIX', 'Osaka', 'JP', 34.43, 135.24, 8, 249),
  ('FUK', 'Fukuoka', 'JP', 33.59, 130.45, 5, 250),
  ('CTS', 'Sapporo', 'JP', 42.78, 141.69, 5, 251),
  ('OKA', 'Okinawa', 'JP', 26.2, 127.65, 3, 252),
  ('NGO', 'Nagoya', 'JP', 34.86, 136.81, 5, 253),
  ('UBN', 'Ulaanbaatar', 'MN', 47.65, 106.82, 2, 254),
  ('BKK', 'Bangkok', 'TH', 13.69, 100.75, 9, 255),
  ('HKT', 'Phuket', 'TH', 8.11, 98.32, 4, 256),
  ('CNX', 'Chiang Mai', 'TH', 18.77, 98.96, 3, 257),
  ('SGN', 'Ho Chi Minh City', 'VN', 10.82, 106.65, 7, 258),
  ('HAN', 'Hanoi', 'VN', 21.22, 105.81, 6, 259),
  ('DAD', 'Da Nang', 'VN', 16.04, 108.2, 3, 260),
  ('PNH', 'Phnom Penh', 'KH', 11.55, 104.84, 3, 261),
  ('VTE', 'Vientiane', 'LA', 17.99, 102.56, 2, 262),
  ('RGN', 'Yangon', 'MM', 16.91, 96.13, 4, 263),
  ('KUL', 'Kuala Lumpur', 'MY', 2.75, 101.71, 7, 264),
  ('PEN', 'Penang', 'MY', 5.3, 100.28, 3, 265),
  ('BKI', 'Kota Kinabalu', 'MY', 5.94, 116.05, 3, 266),
  ('SIN', 'Singapore', 'SG', 1.36, 103.99, 9, 267),
  ('CGK', 'Jakarta', 'ID', -6.13, 106.66, 9, 268),
  ('DPS', 'Bali', 'ID', -8.75, 115.17, 5, 269),
  ('SUB', 'Surabaya', 'ID', -7.38, 112.79, 4, 270),
  ('UPG', 'Makassar', 'ID', -5.06, 119.55, 3, 271),
  ('MNL', 'Manila', 'PH', 14.51, 121.02, 8, 272),
  ('CEB', 'Cebu', 'PH', 10.31, 123.98, 4, 273),
  ('SYD', 'Sydney', 'AU', -33.95, 151.18, 8, 274),
  ('MEL', 'Melbourne', 'AU', -37.67, 144.84, 7, 275),
  ('BNE', 'Brisbane', 'AU', -27.38, 153.12, 5, 276),
  ('PER', 'Perth', 'AU', -31.94, 115.97, 5, 277),
  ('ADL', 'Adelaide', 'AU', -34.95, 138.53, 4, 278),
  ('CNS', 'Cairns', 'AU', -16.89, 145.76, 3, 279),
  ('DRW', 'Darwin', 'AU', -12.41, 130.88, 3, 280),
  ('CBR', 'Canberra', 'AU', -35.31, 149.19, 3, 281),
  ('HBA', 'Hobart', 'AU', -42.84, 147.51, 2, 282),
  ('AKL', 'Auckland', 'NZ', -37.01, 174.79, 5, 283),
  ('WLG', 'Wellington', 'NZ', -41.33, 174.81, 3, 284),
  ('CHC', 'Christchurch', 'NZ', -43.49, 172.53, 3, 285),
  ('NAN', 'Nadi', 'FJ', -17.76, 177.44, 2, 286),
  ('POM', 'Port Moresby', 'PG', -9.44, 147.22, 2, 287),
  ('PPT', 'Papeete', 'PF', -17.55, -149.61, 2, 288)
on conflict (code) do update set city = excluded.city, lat = excluded.lat,
  lon = excluded.lon, weight = excluded.weight, idx = excluded.idx;

insert into aerovia.aircraft_types (id, name, cls, seats, cargo_t, speed_kmh, range_km, price, rate_per_km, burn_per_km, fee, min_level) values
  ('do228', 'Dornier 228', 'Turboprop', 18, 2.3, 380, 1400, 15000000, 11, 4.2, 260, 1),
  ('at72', 'ATR 72-600', 'Turboprop', 70, 7.5, 510, 1500, 48000000, 24, 9.5, 650, 3),
  ('dh8f', 'Dash 8-400F', 'Freighter', 0, 9, 560, 1800, 56000000, 26, 10, 700, 4),
  ('e190', 'Embraer E190', 'Regional', 100, 3, 820, 3300, 160000000, 34, 14.5, 1300, 6),
  ('a20n', 'A320neo', 'Narrowbody', 180, 4.5, 830, 6300, 420000000, 46, 19, 2400, 9),
  ('b75f', 'B757-200F', 'Freighter', 0, 32, 850, 5800, 400000000, 48, 20, 2400, 11),
  ('a333', 'A330-300', 'Widebody', 290, 15, 870, 11000, 950000000, 72, 31, 4600, 14)
on conflict (id) do update set name = excluded.name, price = excluded.price,
  rate_per_km = excluded.rate_per_km, burn_per_km = excluded.burn_per_km,
  fee = excluded.fee, range_km = excluded.range_km, min_level = excluded.min_level;

-- >>>>>>>>>>>>>>>>>>>> 0006_public_api.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0006_public_api.sql — the surface the browser actually talks to.
--
-- PostgREST only exposes the `public` schema unless you add others in
-- Settings → API → Exposed schemas. Rather than make that a setup step
-- people can get wrong, the game schema stays private and these thin
-- wrappers in `public` are the whole client API.
-- =====================================================================

-- One round trip for everything the client needs to draw itself.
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
    'fleet', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select ac.id, ac.reg, ac.type_id, ac.at_code, ac.free_at
          from aerovia.aircraft ac where ac.airline_id = a_id order by ac.reg) x),
    'flights', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select f.id, f.aircraft_id, f.from_code, f.to_code, f.dist_km,
               f.depart_at, f.arrive_at, f.pay, f.cost, f.flown_by
          from aerovia.flights f
         where f.airline_id = a_id and not f.settled order by f.arrive_at) x),
    'recent', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select l.at, l.kind, l.amount, l.note
          from aerovia.ledger l where l.airline_id = a_id
         order by l.id desc limit 25) x)
  );
end $$;

-- The slot board, generated on demand. Nothing is stored, so this is a
-- read of a function, not of a table.
-- return type changed (added priced_for/priced_reg), so drop first
drop function if exists public.aerovia_board();
create or replace function public.aerovia_board()
returns table (
  offer_id text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, pay bigint, taken_by text, mine boolean,
  priced_for text, priced_reg text
) language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  cur  bigint := floor(aerovia.game_ms() / aerovia.window_ms());
  b_cargo int;
begin
  select level into b_cargo from aerovia.buildings where airline_id = a_id and building = 'cargo';

  return query
  with offers as (
    select o.*
      from generate_series(cur - 1, cur) w,
           generate_series(0, aerovia.offers_per_window() - 1) i,
           lateral aerovia.offer(w, i) o
     where o.open_ms <= aerovia.game_ms()
  ),
  -- The best aircraft the player OWNS that can reach. Pricing by the
  -- offer's wanted type advertised money their fleet could not earn
  -- (board said EUR 967.60, the flight paid EUR 462.76). Whether the
  -- aircraft is free right now is a separate thing the UI already shows.
  best as (
    select o2.offer_id, ac.type_id, ac.reg,
           row_number() over (partition by o2.offer_id
                              order by t.rate_per_km desc, ac.free_at asc) as rn
      from offers o2
      join aerovia.aircraft ac on ac.airline_id = a_id
      join aerovia.aircraft_types t on t.id = ac.type_id
     where t.range_km >= o2.dist_km
  )
  select o.offer_id, o.from_code, o.to_code, o.dist_km, o.cargo, o.want_type,
         aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type,
                           coalesce(b.type_id, o.want_type), o.cargo, coalesce(b_cargo, 1)),
         al.name,
         (sc.airline_id = a_id),
         coalesce(b.type_id, o.want_type),
         b.reg
    from offers o
    left join best b on b.offer_id = o.offer_id and b.rn = 1
    left join aerovia.slot_claims sc on sc.offer_id = o.offer_id
    left join aerovia.airlines  al on al.id = sc.airline_id
   order by o.open_ms desc;
end $$;

-- thin pass-throughs
create or replace function public.aerovia_found_airline(p_name text, p_home text default 'AMS')
returns uuid language sql security definer set search_path = aerovia, public as $$
  select aerovia.found_airline(p_name, p_home) $$;

create or replace function public.aerovia_accept_slot(p_offer_id text, p_aircraft uuid)
returns jsonb language sql security definer set search_path = aerovia, public as $$
  select to_jsonb(f) from aerovia.accept_slot(p_offer_id, p_aircraft) f $$;

create or replace function public.aerovia_settle()
returns jsonb language sql security definer set search_path = aerovia, public as $$
  select to_jsonb(s) from aerovia.settle() s $$;

create or replace function public.aerovia_buy_aircraft(p_type text)
returns jsonb language sql security definer set search_path = aerovia, public as $$
  select to_jsonb(a) from aerovia.buy_aircraft(p_type) a $$;

create or replace function public.aerovia_upgrade_building(p_building text)
returns int language sql security definer set search_path = aerovia, public as $$
  select aerovia.upgrade_building(p_building) $$;

-- Other carriers in the air: what puts real players on your map.
create or replace view public.aerovia_live_traffic as
  select * from aerovia.live_traffic;

create or replace view public.aerovia_leaderboard as
  select * from aerovia.leaderboard;

create or replace view public.aerovia_airports as
  select code, city, cc, lat, lon, weight, idx from aerovia.airports;

create or replace view public.aerovia_aircraft_types as
  select * from aerovia.aircraft_types;

grant select on public.aerovia_live_traffic, public.aerovia_leaderboard,
                public.aerovia_airports, public.aerovia_aircraft_types
  to anon, authenticated;
grant execute on function
  public.aerovia_state(), public.aerovia_board(),
  public.aerovia_found_airline(text, text), public.aerovia_accept_slot(text, uuid),
  public.aerovia_settle(), public.aerovia_buy_aircraft(text),
  public.aerovia_upgrade_building(text)
  to anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> 0008_whole_world.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0008_whole_world.sql — every continent, and jobs that start where they
-- are posted.
--
-- Replaces the offer generator from 0002, accept_slot from 0003 and the
-- board from 0006. Run it on new and existing databases alike, BEFORE
-- publishing the matching client: the client before it keeps working
-- against this, but the new one needs it. Airlines, fleets and flights
-- are untouched. Safe to run twice.
-- =====================================================================

-- ---------- airports on every continent; appended, so idx is stable ----------
insert into aerovia.airports (code, city, cc, lat, lon, weight, idx) values
  ('LHR', 'London', 'UK', 51.47, -0.45, 10, 0),
  ('CDG', 'Paris', 'FR', 49.01, 2.55, 10, 1),
  ('AMS', 'Amsterdam', 'NL', 52.31, 4.76, 9, 2),
  ('FRA', 'Frankfurt', 'DE', 50.04, 8.56, 9, 3),
  ('MAD', 'Madrid', 'ES', 40.47, -3.56, 8, 4),
  ('BCN', 'Barcelona', 'ES', 41.3, 2.08, 8, 5),
  ('FCO', 'Rome', 'IT', 41.8, 12.25, 8, 6),
  ('MXP', 'Milan', 'IT', 45.63, 8.72, 8, 7),
  ('MUC', 'Munich', 'DE', 48.35, 11.79, 8, 8),
  ('BER', 'Berlin', 'DE', 52.36, 13.5, 8, 9),
  ('VIE', 'Vienna', 'AT', 48.11, 16.57, 7, 10),
  ('ZRH', 'Zurich', 'CH', 47.46, 8.55, 7, 11),
  ('CPH', 'Copenhagen', 'DK', 55.62, 12.65, 7, 12),
  ('ARN', 'Stockholm', 'SE', 59.65, 17.92, 7, 13),
  ('OSL', 'Oslo', 'NO', 60.19, 11.1, 6, 14),
  ('HEL', 'Helsinki', 'FI', 60.32, 24.96, 6, 15),
  ('DUB', 'Dublin', 'IE', 53.42, -6.27, 6, 16),
  ('LIS', 'Lisbon', 'PT', 38.77, -9.13, 6, 17),
  ('ATH', 'Athens', 'GR', 37.94, 23.95, 6, 18),
  ('IST', 'Istanbul', 'TR', 41.26, 28.74, 9, 19),
  ('WAW', 'Warsaw', 'PL', 52.17, 20.97, 7, 20),
  ('PRG', 'Prague', 'CZ', 50.1, 14.26, 6, 21),
  ('BUD', 'Budapest', 'HU', 47.44, 19.26, 6, 22),
  ('OTP', 'Bucharest', 'RO', 44.57, 26.08, 6, 23),
  ('KBP', 'Kyiv', 'UA', 50.34, 30.89, 6, 24),
  ('SVO', 'Moscow', 'RU', 55.97, 37.41, 9, 25),
  ('LED', 'St Petersburg', 'RU', 59.8, 30.26, 7, 26),
  ('RIX', 'Riga', 'LV', 56.92, 23.97, 5, 27),
  ('VNO', 'Vilnius', 'LT', 54.63, 25.29, 4, 28),
  ('TLL', 'Tallinn', 'EE', 59.41, 24.83, 4, 29),
  ('GOT', 'Gothenburg', 'SE', 57.66, 12.29, 4, 30),
  ('HAM', 'Hamburg', 'DE', 53.63, 9.99, 6, 31),
  ('DUS', 'Dusseldorf', 'DE', 51.28, 6.76, 6, 32),
  ('CGN', 'Cologne', 'DE', 50.87, 7.14, 5, 33),
  ('STR', 'Stuttgart', 'DE', 48.69, 9.22, 5, 34),
  ('BRU', 'Brussels', 'BE', 50.9, 4.48, 6, 35),
  ('LUX', 'Luxembourg', 'LU', 49.62, 6.21, 3, 36),
  ('GVA', 'Geneva', 'CH', 46.24, 6.11, 5, 37),
  ('LYS', 'Lyon', 'FR', 45.72, 5.08, 5, 38),
  ('MRS', 'Marseille', 'FR', 43.44, 5.21, 5, 39),
  ('TLS', 'Toulouse', 'FR', 43.63, 1.37, 4, 40),
  ('NTE', 'Nantes', 'FR', 47.15, -1.61, 4, 41),
  ('BOD', 'Bordeaux', 'FR', 44.83, -0.72, 4, 42),
  ('MAN', 'Manchester', 'UK', 53.36, -2.27, 6, 43),
  ('EDI', 'Edinburgh', 'UK', 55.95, -3.37, 5, 44),
  ('BHX', 'Birmingham', 'UK', 52.45, -1.75, 5, 45),
  ('GLA', 'Glasgow', 'UK', 55.87, -4.43, 4, 46),
  ('KEF', 'Reykjavik', 'IS', 63.98, -22.6, 3, 47),
  ('OPO', 'Porto', 'PT', 41.25, -8.68, 4, 48),
  ('AGP', 'Malaga', 'ES', 36.68, -4.5, 5, 49),
  ('VLC', 'Valencia', 'ES', 39.49, -0.48, 4, 50),
  ('PMI', 'Palma', 'ES', 39.55, 2.74, 5, 51),
  ('NAP', 'Naples', 'IT', 40.88, 14.29, 5, 52),
  ('VCE', 'Venice', 'IT', 45.5, 12.35, 5, 53),
  ('TRN', 'Turin', 'IT', 45.2, 7.65, 4, 54),
  ('BLQ', 'Bologna', 'IT', 44.53, 11.3, 4, 55),
  ('SOF', 'Sofia', 'BG', 42.69, 23.41, 4, 56),
  ('BEG', 'Belgrade', 'RS', 44.82, 20.31, 4, 57),
  ('ZAG', 'Zagreb', 'HR', 45.74, 16.07, 4, 58),
  ('LJU', 'Ljubljana', 'SI', 46.22, 14.46, 3, 59),
  ('SKG', 'Thessaloniki', 'GR', 40.52, 22.97, 4, 60),
  ('KRK', 'Krakow', 'PL', 50.08, 19.8, 5, 61),
  ('GDN', 'Gdansk', 'PL', 54.38, 18.47, 4, 62),
  ('WRO', 'Wroclaw', 'PL', 51.1, 16.89, 4, 63),
  ('MSQ', 'Minsk', 'BY', 53.88, 28.03, 5, 64),
  ('ODS', 'Odesa', 'UA', 46.43, 30.68, 4, 65),
  ('ESB', 'Ankara', 'TR', 40.13, 32.99, 6, 66),
  ('ADB', 'Izmir', 'TR', 38.29, 27.16, 5, 67),
  ('NCE', 'Nice', 'FR', 43.66, 7.22, 4, 68),
  ('ALC', 'Alicante', 'ES', 38.28, -0.56, 4, 69),
  ('SVQ', 'Seville', 'ES', 37.42, -5.89, 4, 70),
  ('BIO', 'Bilbao', 'ES', 43.3, -2.91, 3, 71),
  ('BRE', 'Bremen', 'DE', 53.05, 8.79, 3, 72),
  ('HAJ', 'Hannover', 'DE', 52.46, 9.69, 4, 73),
  ('LEJ', 'Leipzig', 'DE', 51.42, 12.24, 4, 74),
  ('NUE', 'Nuremberg', 'DE', 49.5, 11.08, 3, 75),
  ('SZG', 'Salzburg', 'AT', 47.79, 13, 3, 76),
  ('INN', 'Innsbruck', 'AT', 47.26, 11.34, 3, 77),
  ('BSL', 'Basel', 'CH', 47.59, 7.53, 4, 78),
  ('AAL', 'Aalborg', 'DK', 57.09, 9.85, 3, 79),
  ('AAR', 'Aarhus', 'DK', 56.31, 10.62, 3, 80),
  ('TRD', 'Trondheim', 'NO', 63.46, 10.92, 3, 81),
  ('BGO', 'Bergen', 'NO', 60.29, 5.22, 3, 82),
  ('SVG', 'Stavanger', 'NO', 58.88, 5.63, 3, 83),
  ('TMP', 'Tampere', 'FI', 61.41, 23.6, 3, 84),
  ('TKU', 'Turku', 'FI', 60.51, 22.27, 3, 85),
  ('CLJ', 'Cluj', 'RO', 46.78, 23.69, 3, 86),
  ('TSR', 'Timisoara', 'RO', 45.81, 21.34, 3, 87),
  ('IAS', 'Iasi', 'RO', 47.18, 27.62, 3, 88),
  ('VAR', 'Varna', 'BG', 43.23, 27.83, 3, 89),
  ('SPU', 'Split', 'HR', 43.54, 16.3, 3, 90),
  ('DBV', 'Dubrovnik', 'HR', 42.56, 18.27, 3, 91),
  ('TIA', 'Tirana', 'AL', 41.41, 19.72, 3, 92),
  ('SKP', 'Skopje', 'MK', 41.96, 21.62, 3, 93),
  ('SJJ', 'Sarajevo', 'BA', 43.82, 18.33, 3, 94),
  ('PRN', 'Pristina', 'XK', 42.57, 21.04, 3, 95),
  ('CTA', 'Catania', 'IT', 37.47, 15.07, 4, 96),
  ('PMO', 'Palermo', 'IT', 38.18, 13.09, 4, 97),
  ('CAG', 'Cagliari', 'IT', 39.25, 9.06, 3, 98),
  ('FAO', 'Faro', 'PT', 37.01, -7.97, 3, 99),
  ('MLA', 'Malta', 'MT', 35.86, 14.48, 3, 100),
  ('BTS', 'Bratislava', 'SK', 48.17, 17.21, 3, 101),
  ('KSC', 'Kosice', 'SK', 48.66, 21.24, 2, 102),
  ('LPL', 'Liverpool', 'UK', 53.33, -2.85, 3, 103),
  ('NCL', 'Newcastle', 'UK', 55.04, -1.69, 3, 104),
  ('BFS', 'Belfast', 'UK', 54.66, -6.22, 3, 105),
  ('ORK', 'Cork', 'IE', 51.84, -8.49, 3, 106),
  ('SNN', 'Shannon', 'IE', 52.7, -8.92, 2, 107),
  ('ATL', 'Atlanta', 'US', 33.64, -84.43, 9, 108),
  ('JFK', 'New York', 'US', 40.64, -73.78, 10, 109),
  ('LAX', 'Los Angeles', 'US', 33.94, -118.41, 10, 110),
  ('ORD', 'Chicago', 'US', 41.98, -87.9, 9, 111),
  ('DFW', 'Dallas', 'US', 32.9, -97.04, 8, 112),
  ('DEN', 'Denver', 'US', 39.86, -104.67, 7, 113),
  ('SFO', 'San Francisco', 'US', 37.62, -122.38, 8, 114),
  ('SEA', 'Seattle', 'US', 47.45, -122.31, 7, 115),
  ('MIA', 'Miami', 'US', 25.79, -80.29, 8, 116),
  ('BOS', 'Boston', 'US', 42.36, -71.01, 7, 117),
  ('IAD', 'Washington', 'US', 38.94, -77.46, 7, 118),
  ('PHL', 'Philadelphia', 'US', 39.87, -75.24, 5, 119),
  ('DTW', 'Detroit', 'US', 42.21, -83.35, 5, 120),
  ('MSP', 'Minneapolis', 'US', 44.88, -93.22, 5, 121),
  ('IAH', 'Houston', 'US', 29.98, -95.34, 7, 122),
  ('PHX', 'Phoenix', 'US', 33.43, -112.01, 6, 123),
  ('LAS', 'Las Vegas', 'US', 36.08, -115.15, 6, 124),
  ('MCO', 'Orlando', 'US', 28.43, -81.31, 6, 125),
  ('CLT', 'Charlotte', 'US', 35.21, -80.94, 5, 126),
  ('BNA', 'Nashville', 'US', 36.12, -86.68, 4, 127),
  ('MSY', 'New Orleans', 'US', 29.99, -90.26, 4, 128),
  ('PDX', 'Portland', 'US', 45.59, -122.6, 4, 129),
  ('SLC', 'Salt Lake City', 'US', 40.79, -111.98, 4, 130),
  ('MCI', 'Kansas City', 'US', 39.3, -94.71, 3, 131),
  ('ANC', 'Anchorage', 'US', 61.17, -149.99, 4, 132),
  ('HNL', 'Honolulu', 'US', 21.32, -157.92, 5, 133),
  ('YYZ', 'Toronto', 'CA', 43.68, -79.63, 8, 134),
  ('YUL', 'Montreal', 'CA', 45.47, -73.74, 6, 135),
  ('YVR', 'Vancouver', 'CA', 49.19, -123.18, 6, 136),
  ('YYC', 'Calgary', 'CA', 51.11, -114.02, 4, 137),
  ('YOW', 'Ottawa', 'CA', 45.32, -75.67, 3, 138),
  ('YWG', 'Winnipeg', 'CA', 49.91, -97.24, 3, 139),
  ('YHZ', 'Halifax', 'CA', 44.88, -63.51, 3, 140),
  ('MEX', 'Mexico City', 'MX', 19.44, -99.07, 9, 141),
  ('GDL', 'Guadalajara', 'MX', 20.52, -103.31, 5, 142),
  ('MTY', 'Monterrey', 'MX', 25.78, -100.11, 4, 143),
  ('CUN', 'Cancun', 'MX', 21.04, -86.87, 5, 144),
  ('GUA', 'Guatemala City', 'GT', 14.58, -90.53, 3, 145),
  ('SJO', 'San Jose', 'CR', 9.99, -84.21, 3, 146),
  ('PTY', 'Panama City', 'PA', 9.07, -79.38, 5, 147),
  ('HAV', 'Havana', 'CU', 22.99, -82.41, 4, 148),
  ('SDQ', 'Santo Domingo', 'DO', 18.43, -69.67, 4, 149),
  ('SJU', 'San Juan', 'PR', 18.44, -66, 4, 150),
  ('KIN', 'Kingston', 'JM', 17.94, -76.79, 3, 151),
  ('CUR', 'Willemstad', 'CW', 12.19, -68.96, 2, 152),
  ('PBM', 'Paramaribo', 'SR', 5.45, -55.19, 2, 153),
  ('BOG', 'Bogota', 'CO', 4.7, -74.15, 7, 154),
  ('MDE', 'Medellin', 'CO', 6.16, -75.42, 4, 155),
  ('CCS', 'Caracas', 'VE', 10.6, -66.99, 4, 156),
  ('UIO', 'Quito', 'EC', -0.13, -78.36, 4, 157),
  ('GYE', 'Guayaquil', 'EC', -2.16, -79.88, 3, 158),
  ('LIM', 'Lima', 'PE', -12.02, -77.11, 6, 159),
  ('CUZ', 'Cusco', 'PE', -13.54, -71.94, 3, 160),
  ('VVI', 'Santa Cruz', 'BO', -17.64, -63.14, 3, 161),
  ('SCL', 'Santiago', 'CL', -33.39, -70.79, 6, 162),
  ('EZE', 'Buenos Aires', 'AR', -34.82, -58.54, 7, 163),
  ('COR', 'Cordoba', 'AR', -31.32, -64.21, 3, 164),
  ('MVD', 'Montevideo', 'UY', -34.84, -56.03, 3, 165),
  ('ASU', 'Asuncion', 'PY', -25.24, -57.52, 3, 166),
  ('GRU', 'Sao Paulo', 'BR', -23.43, -46.47, 9, 167),
  ('GIG', 'Rio de Janeiro', 'BR', -22.81, -43.25, 7, 168),
  ('BSB', 'Brasilia', 'BR', -15.87, -47.92, 5, 169),
  ('SSA', 'Salvador', 'BR', -12.91, -38.32, 4, 170),
  ('REC', 'Recife', 'BR', -8.13, -34.92, 4, 171),
  ('MAO', 'Manaus', 'BR', -3.04, -60.05, 3, 172),
  ('POA', 'Porto Alegre', 'BR', -29.99, -51.17, 4, 173),
  ('CMN', 'Casablanca', 'MA', 33.37, -7.59, 5, 174),
  ('RAK', 'Marrakesh', 'MA', 31.61, -8.04, 4, 175),
  ('ALG', 'Algiers', 'DZ', 36.69, 3.22, 5, 176),
  ('TUN', 'Tunis', 'TN', 36.85, 10.23, 4, 177),
  ('CAI', 'Cairo', 'EG', 30.12, 31.41, 8, 178),
  ('LPA', 'Las Palmas', 'ES', 27.93, -15.39, 4, 179),
  ('DSS', 'Dakar', 'SN', 14.67, -17.07, 4, 180),
  ('ACC', 'Accra', 'GH', 5.61, -0.17, 4, 181),
  ('ABJ', 'Abidjan', 'CI', 5.26, -3.93, 4, 182),
  ('LOS', 'Lagos', 'NG', 6.58, 3.32, 7, 183),
  ('ABV', 'Abuja', 'NG', 9.01, 7.26, 4, 184),
  ('ADD', 'Addis Ababa', 'ET', 8.98, 38.8, 6, 185),
  ('NBO', 'Nairobi', 'KE', -1.32, 36.93, 6, 186),
  ('EBB', 'Entebbe', 'UG', 0.04, 32.44, 3, 187),
  ('KGL', 'Kigali', 'RW', -1.97, 30.14, 3, 188),
  ('DAR', 'Dar es Salaam', 'TZ', -6.88, 39.2, 4, 189),
  ('FIH', 'Kinshasa', 'CD', -4.39, 15.44, 5, 190),
  ('LAD', 'Luanda', 'AO', -8.86, 13.23, 4, 191),
  ('LUN', 'Lusaka', 'ZM', -15.33, 28.45, 3, 192),
  ('HRE', 'Harare', 'ZW', -17.93, 31.09, 3, 193),
  ('JNB', 'Johannesburg', 'ZA', -26.13, 28.24, 8, 194),
  ('CPT', 'Cape Town', 'ZA', -33.97, 18.6, 6, 195),
  ('DUR', 'Durban', 'ZA', -29.61, 31.12, 4, 196),
  ('WDH', 'Windhoek', 'NA', -22.48, 17.47, 2, 197),
  ('TNR', 'Antananarivo', 'MG', -18.8, 47.48, 3, 198),
  ('MRU', 'Mauritius', 'MU', -20.43, 57.68, 3, 199),
  ('TLV', 'Tel Aviv', 'IL', 32.01, 34.89, 6, 200),
  ('AMM', 'Amman', 'JO', 31.72, 35.99, 4, 201),
  ('BEY', 'Beirut', 'LB', 33.82, 35.49, 4, 202),
  ('LCA', 'Larnaca', 'CY', 34.88, 33.62, 3, 203),
  ('AYT', 'Antalya', 'TR', 36.9, 30.79, 5, 204),
  ('BGW', 'Baghdad', 'IQ', 33.26, 44.23, 4, 205),
  ('IKA', 'Tehran', 'IR', 35.42, 51.15, 7, 206),
  ('TBS', 'Tbilisi', 'GE', 41.67, 44.95, 4, 207),
  ('EVN', 'Yerevan', 'AM', 40.15, 44.4, 3, 208),
  ('GYD', 'Baku', 'AZ', 40.47, 50.05, 4, 209),
  ('DXB', 'Dubai', 'AE', 25.25, 55.36, 10, 210),
  ('AUH', 'Abu Dhabi', 'AE', 24.43, 54.65, 6, 211),
  ('DOH', 'Doha', 'QA', 25.27, 51.61, 7, 212),
  ('KWI', 'Kuwait City', 'KW', 29.23, 47.97, 4, 213),
  ('RUH', 'Riyadh', 'SA', 24.96, 46.7, 6, 214),
  ('JED', 'Jeddah', 'SA', 21.68, 39.16, 6, 215),
  ('MCT', 'Muscat', 'OM', 23.59, 58.28, 4, 216),
  ('ALA', 'Almaty', 'KZ', 43.35, 77.04, 4, 217),
  ('NQZ', 'Astana', 'KZ', 51.02, 71.47, 3, 218),
  ('TAS', 'Tashkent', 'UZ', 41.26, 69.28, 4, 219),
  ('SVX', 'Yekaterinburg', 'RU', 56.74, 60.8, 4, 220),
  ('OVB', 'Novosibirsk', 'RU', 55.01, 82.65, 4, 221),
  ('VVO', 'Vladivostok', 'RU', 43.4, 132.15, 3, 222),
  ('KHI', 'Karachi', 'PK', 24.91, 67.16, 7, 223),
  ('LHE', 'Lahore', 'PK', 31.52, 74.4, 5, 224),
  ('ISB', 'Islamabad', 'PK', 33.55, 72.83, 4, 225),
  ('DEL', 'Delhi', 'IN', 28.56, 77.1, 10, 226),
  ('BOM', 'Mumbai', 'IN', 19.09, 72.87, 9, 227),
  ('BLR', 'Bengaluru', 'IN', 13.2, 77.71, 7, 228),
  ('MAA', 'Chennai', 'IN', 12.99, 80.17, 6, 229),
  ('HYD', 'Hyderabad', 'IN', 17.24, 78.43, 6, 230),
  ('CCU', 'Kolkata', 'IN', 22.65, 88.45, 6, 231),
  ('CMB', 'Colombo', 'LK', 7.18, 79.88, 4, 232),
  ('KTM', 'Kathmandu', 'NP', 27.7, 85.36, 3, 233),
  ('DAC', 'Dhaka', 'BD', 23.84, 90.4, 6, 234),
  ('MLE', 'Male', 'MV', 4.19, 73.53, 2, 235),
  ('PEK', 'Beijing', 'CN', 40.08, 116.58, 10, 236),
  ('PVG', 'Shanghai', 'CN', 31.14, 121.81, 10, 237),
  ('CAN', 'Guangzhou', 'CN', 23.39, 113.3, 9, 238),
  ('CTU', 'Chengdu', 'CN', 30.58, 103.95, 7, 239),
  ('XIY', 'Xi''an', 'CN', 34.45, 108.75, 5, 240),
  ('WUH', 'Wuhan', 'CN', 30.78, 114.21, 5, 241),
  ('KMG', 'Kunming', 'CN', 25.1, 102.93, 5, 242),
  ('URC', 'Urumqi', 'CN', 43.91, 87.47, 3, 243),
  ('HKG', 'Hong Kong', 'HK', 22.31, 113.91, 9, 244),
  ('TPE', 'Taipei', 'TW', 25.08, 121.23, 7, 245),
  ('ICN', 'Seoul', 'KR', 37.46, 126.44, 9, 246),
  ('PUS', 'Busan', 'KR', 35.18, 128.94, 5, 247),
  ('HND', 'Tokyo', 'JP', 35.55, 139.78, 10, 248),
  ('KIX', 'Osaka', 'JP', 34.43, 135.24, 8, 249),
  ('FUK', 'Fukuoka', 'JP', 33.59, 130.45, 5, 250),
  ('CTS', 'Sapporo', 'JP', 42.78, 141.69, 5, 251),
  ('OKA', 'Okinawa', 'JP', 26.2, 127.65, 3, 252),
  ('NGO', 'Nagoya', 'JP', 34.86, 136.81, 5, 253),
  ('UBN', 'Ulaanbaatar', 'MN', 47.65, 106.82, 2, 254),
  ('BKK', 'Bangkok', 'TH', 13.69, 100.75, 9, 255),
  ('HKT', 'Phuket', 'TH', 8.11, 98.32, 4, 256),
  ('CNX', 'Chiang Mai', 'TH', 18.77, 98.96, 3, 257),
  ('SGN', 'Ho Chi Minh City', 'VN', 10.82, 106.65, 7, 258),
  ('HAN', 'Hanoi', 'VN', 21.22, 105.81, 6, 259),
  ('DAD', 'Da Nang', 'VN', 16.04, 108.2, 3, 260),
  ('PNH', 'Phnom Penh', 'KH', 11.55, 104.84, 3, 261),
  ('VTE', 'Vientiane', 'LA', 17.99, 102.56, 2, 262),
  ('RGN', 'Yangon', 'MM', 16.91, 96.13, 4, 263),
  ('KUL', 'Kuala Lumpur', 'MY', 2.75, 101.71, 7, 264),
  ('PEN', 'Penang', 'MY', 5.3, 100.28, 3, 265),
  ('BKI', 'Kota Kinabalu', 'MY', 5.94, 116.05, 3, 266),
  ('SIN', 'Singapore', 'SG', 1.36, 103.99, 9, 267),
  ('CGK', 'Jakarta', 'ID', -6.13, 106.66, 9, 268),
  ('DPS', 'Bali', 'ID', -8.75, 115.17, 5, 269),
  ('SUB', 'Surabaya', 'ID', -7.38, 112.79, 4, 270),
  ('UPG', 'Makassar', 'ID', -5.06, 119.55, 3, 271),
  ('MNL', 'Manila', 'PH', 14.51, 121.02, 8, 272),
  ('CEB', 'Cebu', 'PH', 10.31, 123.98, 4, 273),
  ('SYD', 'Sydney', 'AU', -33.95, 151.18, 8, 274),
  ('MEL', 'Melbourne', 'AU', -37.67, 144.84, 7, 275),
  ('BNE', 'Brisbane', 'AU', -27.38, 153.12, 5, 276),
  ('PER', 'Perth', 'AU', -31.94, 115.97, 5, 277),
  ('ADL', 'Adelaide', 'AU', -34.95, 138.53, 4, 278),
  ('CNS', 'Cairns', 'AU', -16.89, 145.76, 3, 279),
  ('DRW', 'Darwin', 'AU', -12.41, 130.88, 3, 280),
  ('CBR', 'Canberra', 'AU', -35.31, 149.19, 3, 281),
  ('HBA', 'Hobart', 'AU', -42.84, 147.51, 2, 282),
  ('AKL', 'Auckland', 'NZ', -37.01, 174.79, 5, 283),
  ('WLG', 'Wellington', 'NZ', -41.33, 174.81, 3, 284),
  ('CHC', 'Christchurch', 'NZ', -43.49, 172.53, 3, 285),
  ('NAN', 'Nadi', 'FJ', -17.76, 177.44, 2, 286),
  ('POM', 'Port Moresby', 'PG', -9.44, 147.22, 2, 287),
  ('PPT', 'Papeete', 'PF', -17.55, -149.61, 2, 288)
on conflict (code) do update set city = excluded.city, lat = excluded.lat,
  lon = excluded.lon, weight = excluded.weight, idx = excluded.idx;

-- the starting aircraft reaches further, so the far-flung cities work
update aerovia.aircraft_types set range_km = 1400 where id = 'do228';

-- ---------- constants, mirrored in src/sim.js ----------
create or replace function aerovia.offers_per_airport() returns int
  language sql immutable parallel safe as $$ select 10 $$;
create or replace function aerovia.min_hop_km() returns int
  language sql immutable parallel safe as $$ select 120 $$;
create or replace function aerovia.max_ferry_km() returns int
  language sql immutable parallel safe as $$ select 500 $$;
create or replace function aerovia.first_range_km() returns int
  language sql immutable parallel safe as $$ select 1400 $$;

-- ---------- the nearest 60 airports worth flying to, from each one ----------
-- Worked out once here. The board is asked for every few seconds and would
-- otherwise sort every airport by distance for every job on it.
create table if not exists aerovia.near (
  from_code text not null references aerovia.airports(code),
  rank      int  not null,
  to_code   text not null references aerovia.airports(code),
  km        double precision not null,
  primary key (from_code, rank)
);
alter table aerovia.near enable row level security;
delete from aerovia.near;
insert into aerovia.near (from_code, rank, to_code, km)
select from_code, rank, to_code, km from (
  select a.code as from_code, b.code as to_code, d.km,
         (row_number() over (partition by a.code order by d.km, b.idx) - 1)::int as rank
    from aerovia.airports a
    join aerovia.airports b on b.code <> a.code
    cross join lateral (select aerovia.gc_km(a.lat, a.lon, b.lat, b.lon) as km) d
   where d.km >= aerovia.min_hop_km()
) x where rank < 60;

-- ---------- the empty leg to a pick-up ----------
alter table aerovia.flights add column if not exists ferry_from text references aerovia.airports(code);
alter table aerovia.flights add column if not exists ferry_km   int not null default 0;

-- ---------- the books ----------
-- Flights already keep what they earned and cost, so statistics are a sum
-- over rows that exist. Two things were not written down until now: whether
-- a flight carried freight, and when an aircraft joined the fleet.
alter table aerovia.flights add column if not exists cargo boolean not null default false;
create index if not exists flights_landed_idx on aerovia.flights (airline_id, arrive_at) where settled;
alter table aerovia.aircraft add column if not exists bought_at timestamptz;
alter table aerovia.aircraft alter column bought_at set default now();
update aerovia.aircraft ac
   set bought_at = coalesce(
         (select max(l.at) from aerovia.ledger l
           where l.airline_id = ac.airline_id and l.kind = 'purchase' and l.note like '% ' || ac.reg),
         (select created_at from aerovia.airlines al where al.id = ac.airline_id))
 where bought_at is null;

-- ---------- the market ----------
-- The weighted pick hashed its draw once more than the browser does, so
-- the two never agreed. This one does.
create or replace function aerovia.pick_airport(seed bigint, k bigint)
returns text language plpgsql stable parallel safe as $$
declare
  total  bigint;
  r      double precision;
  rec    record;
  acc    double precision := 0;
begin
  select sum(weight) into total from aerovia.airports;
  r := aerovia.h2( mod(seed::numeric * 2654435761, 4294967296)::bigint # 24378, k ) / 4294967296.0::double precision * total;
  for rec in select code, weight from aerovia.airports order by idx loop
    acc := acc + rec.weight;
    if r <= acc then return rec.code; end if;
  end loop;
  return (select code from aerovia.airports order by idx limit 1);
end $$;

-- p_idx is the airport's idx times offers_per_airport(), plus which of its
-- jobs. No row comes back for a job that airport does not post.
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
  open_ms   bigint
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
  want := case
    when d < 700  then case when is_cargo then 'dh8f' else 'at72' end
    when d < 1800 then case when is_cargo then 'dh8f' else 'e190' end
    else               case when is_cargo then 'b75f' else 'a20n' end
  end;

  return query select
    p_window || ':' || p_idx,
    a_code, b_code, round(d)::int, is_cargo, want,
    0.58 + aerovia.rnd(seed # 8738) * 0.40,
    (case when aerovia.rnd(seed # 13107) < 0.12 then 1.45 else 1.0 end)::double precision,
    (p_window * aerovia.window_ms() + floor(aerovia.rnd(seed # 17476) * aerovia.window_ms() * 0.8))::bigint;
end $$;

-- ---------- accepting ----------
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
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;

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
  if ac.free_at > now() then raise exception 'That aircraft is busy.' using errcode = 'P0001'; end if;
  if exists (select 1 from aerovia.flights
              where aircraft_id = ac.id and not settled) then
    raise exception 'That aircraft is already flying.' using errcode = 'P0001';
  end if;

  select * into ty from aerovia.aircraft_types where id = ac.type_id;
  if ty.range_km < o.dist_km then
    raise exception '% cannot reach %.', ty.name, o.to_code using errcode = '22023';
  end if;

  -- A job starts where it is posted. An aircraft elsewhere flies there
  -- empty first, at its own cost, and only from nearby.
  v_at := ac.at_code;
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
  select level into b_hangar from aerovia.buildings where airline_id = a_id and building = 'hangar';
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
               o.dist_km, now(), now() + dur, v_pay, v_cost, 'player',
               case when v_ferry > 0 then v_at end, v_ferry, o.cargo)
    returning * into f;

  return f;
end $$;

-- ---------- the board: what is posted near your aircraft ----------
drop function if exists public.aerovia_board();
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
      left join aerovia.flights f on f.aircraft_id = ac.id and not f.settled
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
grant execute on function public.aerovia_board(int) to anon, authenticated;

drop function if exists aerovia.offers_per_window();

-- ---------- founding: not where a first aircraft would be stranded ----------
create or replace function public.aerovia_found_airline(p_name text, p_home text default 'AMS')
returns uuid language plpgsql security definer set search_path = aerovia, public as $$
begin
  if (select count(*) from aerovia.near where from_code = p_home and km <= aerovia.first_range_km()) < 2
     and exists (select 1 from aerovia.airports where code = p_home) then
    raise exception 'That city is too remote for a first aircraft.' using errcode = 'P0001';
  end if;
  return aerovia.found_airline(p_name, p_home);
end $$;

-- ---------- what the client reads ----------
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

create or replace view aerovia.live_traffic
with (security_invoker = off) as
  select f.id,
         al.name   as carrier,
         f.from_code,
         f.to_code,
         f.dist_km,
         f.depart_at,
         f.arrive_at,
         ac.type_id,
         (f.airline_id = aerovia.my_airline()) as is_mine,
         f.ferry_from,
         f.ferry_km
    from aerovia.flights f
    join aerovia.airlines al on al.id = f.airline_id
    join aerovia.aircraft ac on ac.id = f.aircraft_id
   where not f.settled
     and f.arrive_at > now()
     and f.depart_at <= now();

create or replace view public.aerovia_live_traffic as
  select * from aerovia.live_traffic;

-- ---------- statistics ----------
-- Landings and spending since p_since, added up per p_step seconds of the
-- player's own clock (p_offset seconds ahead of UTC). At most 31 days.
create or replace function public.aerovia_accounts(
  p_since timestamptz, p_step int default 3600, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  t0   timestamptz := greatest(coalesce(p_since, now() - interval '1 day'), now() - interval '31 days');
  st   int := greatest(300, coalesce(p_step, 3600));
  o    int := greatest(-86400, least(86400, coalesce(p_offset, 0)));
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  return jsonb_build_object(
    'since', (select created_at from aerovia.airlines where id = a_id),
    'ages',  (select coalesce(jsonb_object_agg(reg, bought_at), '{}'::jsonb)
                from aerovia.aircraft where airline_id = a_id),
    'rows', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select max(f.arrive_at) as at, 'flight' as kind, ac.reg as ac, f.cargo, count(*) as n,
               sum(f.pay) as pay, sum(f.cost) as cost, 0::bigint as amount,
               sum(f.dist_km) as dist, sum(f.ferry_km) as ferry,
               sum(extract(epoch from f.arrive_at - f.depart_at)) as dur
          from aerovia.flights f join aerovia.aircraft ac on ac.id = f.aircraft_id
         where f.airline_id = a_id and f.settled and f.arrive_at >= t0
         group by ac.reg, f.cargo, floor((extract(epoch from f.arrive_at) + o) / st)
        union all
        select max(l.at), l.kind, null, null, count(*), 0, 0, sum(l.amount)::bigint, 0, 0, 0
          from aerovia.ledger l
         where l.airline_id = a_id and l.kind <> 'flight' and l.at >= t0
         group by l.kind, floor((extract(epoch from l.at) + o) / st)) x),
    'log', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select * from (
          (select f.arrive_at as at, 'flight' as kind, ac.reg as ac, f.from_code as "from", f.to_code as "to",
                  f.cargo, f.pay, f.cost, 0::bigint as amount, f.dist_km as dist, f.ferry_km as ferry,
                  f.flown_by as by, null::text as what
             from aerovia.flights f join aerovia.aircraft ac on ac.id = f.aircraft_id
            where f.airline_id = a_id and f.settled order by f.arrive_at desc limit 60)
          union all
          (select l.at, l.kind, null, null, null, null, 0, 0, l.amount, 0, 0, null, l.note
             from aerovia.ledger l
            where l.airline_id = a_id and l.kind <> 'flight' order by l.at desc limit 60)
        ) u order by at desc limit 60) x)
  );
end $$;

-- ---------- renaming ----------
create or replace function public.aerovia_rename(p_name text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); v_name text := btrim(p_name);
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  if v_name is null or length(v_name) < 2 or length(v_name) > 32 then
    raise exception 'Airline names are 2 to 32 characters.' using errcode = 'P0001';
  end if;
  update aerovia.airlines set name = v_name where id = a_id;
exception when unique_violation then
  raise exception 'That airline name is taken. Try another.' using errcode = 'P0001';
end $$;
grant execute on function public.aerovia_accounts(timestamptz, int, int), public.aerovia_rename(text)
  to anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> 0009_follow_up.sql <<<<<<<<<<<<<<<<<<<<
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

-- >>>>>>>>>>>>>>>>>>>> 0010_lots.sql <<<<<<<<<<<<<<<<<<<<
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

alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund'));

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

-- >>>>>>>>>>>>>>>>>>>> 0011_contracts.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0011_contracts.sql — contracts and reputation.
--
-- Run it after 0010 and before publishing a page that expects it.
-- Safe to run twice. Mirrors CONTRACT_TIERS and CLIENTS in src/data.js and
-- buildContract() in src/sim.js; check-parity.mjs compares them.
-- =====================================================================

create table if not exists aerovia.contracts (
  airline_id  uuid not null references aerovia.airlines on delete cascade,
  contract_id text not null,
  client      int  not null,
  tier        int  not null,
  from_code   text not null references aerovia.airports(code),
  to_code     text not null references aerovia.airports(code),
  dist_km     int  not null,
  cargo       boolean not null,
  want_type   text not null,
  done        int  not null default 0,
  bonus       bigint not null,
  state       text not null default 'open' check (state in ('open','done','missed','dropped')),
  signed_at   timestamptz not null default now(),
  until       timestamptz not null,
  primary key (airline_id, contract_id)
);
create index if not exists contracts_open_idx on aerovia.contracts (airline_id) where state = 'open';
create table if not exists aerovia.reputation (
  airline_id uuid not null references aerovia.airlines on delete cascade,
  client     int  not null,
  points     int  not null default 0 check (points >= 0),
  primary key (airline_id, client)
);
alter table aerovia.contracts enable row level security;
alter table aerovia.reputation enable row level security;
drop policy if exists contracts_own on aerovia.contracts;
create policy contracts_own on aerovia.contracts for select to authenticated using (airline_id = aerovia.my_airline());
drop policy if exists reputation_own on aerovia.reputation;
create policy reputation_own on aerovia.reputation for select to authenticated using (airline_id = aerovia.my_airline());

alter table aerovia.flights add column if not exists contract_id text;
alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund','contract'));

-- ---------- tiers and clients ----------
create or replace function aerovia.contract_gate() returns int language sql immutable parallel safe as $$ select 4 $$;
create or replace function aerovia.contract_max()  returns int language sql immutable parallel safe as $$ select 2 $$;
create or replace function aerovia.contract_window_ms() returns bigint language sql immutable parallel safe as $$ select 432000000::bigint $$;
create or replace function aerovia.contract_tier(p_tier int, p_what text) returns numeric
  language sql immutable parallel safe as $$ select (case p_what
    when 'need'  then array[0::numeric, 2, 8, 20]
    when 'legs'  then array[4::numeric, 6, 10, 16]
    when 'hours' then array[3::numeric, 6, 12, 24]
    when 'extra' then array[0.10, 0.15, 0.20, 0.25]
    when 'bonus' then array[0.15, 0.20, 0.25, 0.35]
    when 'rep'   then array[2::numeric, 3, 4, 5]
  end)[p_tier + 1] $$;
create or replace function aerovia.client_name(p_client int) returns text
  language sql immutable parallel safe as $$
  select (array['Fjordlink', 'Meridian Travel', 'Casa Sol', 'Kestrel Express', 'Silk & Sail'])[p_client + 1] $$;
create or replace function aerovia.add_rep(p_airline uuid, p_client int, p_by int) returns void
  language sql security definer set search_path = aerovia, public as $$
  insert into aerovia.reputation (airline_id, client, points) values (p_airline, p_client, greatest(0, p_by))
  on conflict (airline_id, client) do update set points = greatest(0, aerovia.reputation.points + p_by) $$;
-- everything in this schema can be called by default; this one hands out trust
revoke execute on function aerovia.add_rep(uuid, int, int) from public, anon, authenticated;

-- ---------- what is on offer ----------
create or replace function aerovia.contract(p_window bigint, p_idx int)
returns table (contract_id text, from_code text, to_code text, dist_km int, cargo boolean,
               want_type text, tier int, client int, bonus bigint)
language plpgsql stable parallel safe set search_path = aerovia, public as $$
declare
  seed bigint; a_code text; b_code text; v_km double precision; v_tier int; v_client int; v_cargo boolean;
  v_want text; pool int; v_rate numeric;
begin
  select a.code into a_code from aerovia.airports a where a.idx = p_idx / 6;
  if p_idx < 0 or a_code is null then return; end if;
  seed := mod(p_window::numeric * 2246822519, 4294967296)::bigint
          # mod(p_idx::numeric * 3266489917, 4294967296)::bigint # 23562;
  v_tier   := (array[0, 0, 1, 1, 2, 3])[p_idx % 6 + 1];
  v_client := floor(aerovia.rnd(seed # 4369) * 5)::int;
  v_cargo  := v_client = 3;
  if v_tier = 0 then
    select count(*) into pool from aerovia.near nr where nr.from_code = a_code and nr.km <= aerovia.first_range_km();
    pool := greatest(1, least(6, pool));
  else pool := v_tier * 20; end if;
  select nr.to_code, nr.km into b_code, v_km from aerovia.near nr
   where nr.from_code = a_code and nr.rank = floor(aerovia.rnd(seed # 34952) * pool)::int;
  v_want := case
    when v_km < 700  then case when v_cargo then 'dh8f' else 'at72' end
    when v_km < 1800 then case when v_cargo then 'dh8f' else 'e190' end
    else                  case when v_cargo then 'b75f' else 'a20n' end end;
  select rate_per_km into v_rate from aerovia.aircraft_types where id = v_want;
  return query select p_window || ':' || p_idx, a_code, b_code, round(v_km)::int, v_cargo, v_want, v_tier, v_client,
    round(round(v_km) ::numeric * v_rate * aerovia.contract_tier(v_tier, 'legs') * aerovia.contract_tier(v_tier, 'bonus') / 100)::bigint * 10000;
end $$;

create or replace function public.aerovia_sign(p_id text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); al record; c record; win bigint; i int;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();
  select * into al from aerovia.airlines where id = a_id for update;
  if aerovia.level_of(al.xp) < aerovia.contract_gate() then
    raise exception 'Needs level %.', aerovia.contract_gate() using errcode = 'P0001';
  end if;
  if p_id is null or p_id !~ '^\d{1,9}:\d{1,6}$' then raise exception 'No such contract.' using errcode = 'P0001'; end if;
  win := split_part(p_id, ':', 1)::bigint; i := split_part(p_id, ':', 2)::int;
  select * into c from aerovia.contract(win, i);
  if not found or c.contract_id <> p_id or c.from_code <> al.home or win <> floor(aerovia.game_ms() / aerovia.contract_window_ms()) then
    raise exception 'That contract is no longer on offer.' using errcode = 'P0001';
  end if;
  if exists (select 1 from aerovia.contracts k where k.airline_id = a_id and k.contract_id = p_id) then
    raise exception 'You already signed this one.' using errcode = 'P0001';
  end if;
  if (select count(*) from aerovia.contracts k where k.airline_id = a_id and k.state = 'open') >= aerovia.contract_max() then
    raise exception 'Finish one of your contracts first.' using errcode = 'P0001';
  end if;
  if coalesce((select points from aerovia.reputation r where r.airline_id = a_id and r.client = c.client), 0)
     < aerovia.contract_tier(c.tier, 'need') then
    raise exception '% does not know you well enough yet.', aerovia.client_name(c.client) using errcode = 'P0001';
  end if;
  insert into aerovia.contracts (airline_id, contract_id, client, tier, from_code, to_code, dist_km, cargo, want_type, bonus, until)
       values (a_id, p_id, c.client, c.tier, c.from_code, c.to_code, c.dist_km, c.cargo, c.want_type, c.bonus,
               now() + aerovia.contract_tier(c.tier, 'hours') * interval '1 hour');
end $$;

create or replace function public.aerovia_drop(p_id text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); c record;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();
  update aerovia.contracts k set state = 'dropped' where k.airline_id = a_id and k.contract_id = p_id and k.state = 'open' returning * into c;
  if not found then raise exception 'No such contract.' using errcode = 'P0001'; end if;
  perform aerovia.add_rep(a_id, c.client, -aerovia.contract_tier(c.tier, 'rep')::int);
end $$;

-- ---------- flying one ----------
create or replace function public.aerovia_fly(p_id text, p_aircraft uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline(); c record; ac record; ty record; cur record;
  b_fuel int; b_cargo int; b_hangar int; v_at text; v_go timestamptz := now(); v_home text;
  v_from text; v_to text; v_city text; d_from double precision; d_to double precision; v_ferry int;
  v_pay bigint; v_cost bigint; dur interval;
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
  if c.done + (select count(*) from aerovia.flights where airline_id = a_id and contract_id = p_id and not settled)
     >= aerovia.contract_tier(c.tier, 'legs') then
    raise exception 'All flights of this contract are booked.' using errcode = 'P0001';
  end if;

  dur := (((c.dist_km + v_ferry)::numeric / ty.speed_kmh) * 3600 * (1 - aerovia.lot_fx(a_id, 'weather')) + 1320
          + case when v_ferry > 0 then 900 else 0 end) * interval '1 second' / aerovia.time_scale();
  if v_go + dur > c.until then raise exception 'That flight would land after the deadline.' using errcode = 'P0001'; end if;

  select home into v_home from aerovia.airlines where id = a_id;
  v_pay  := aerovia.offer_pay(c.dist_km, 0.85, (1 + aerovia.contract_tier(c.tier, 'extra'))::double precision,
                              c.want_type, ty.id, c.cargo, coalesce(b_cargo,1));
  v_pay  := aerovia.lot_pay(v_pay, a_id, c.cargo, v_home in (v_from, v_to));
  v_cost := aerovia.flight_cost(c.dist_km + v_ferry, ty.id, coalesce(b_fuel,1))
            - round(ty.fee * 100 * aerovia.lot_fx(a_id, 'solar'))::bigint;
  insert into aerovia.flights (airline_id, aircraft_id, contract_id, from_code, to_code, dist_km, depart_at, arrive_at,
                               pay, cost, flown_by, ferry_from, ferry_km, cargo)
       values (a_id, ac.id, p_id, v_from, v_to, c.dist_km, v_go, v_go + dur, v_pay, v_cost, 'player',
               case when v_ferry > 0 then v_at end, v_ferry, c.cargo);
end $$;
grant execute on function public.aerovia_sign(text), public.aerovia_drop(text), public.aerovia_fly(text, uuid) to anon, authenticated;

-- ---------- landing, with contracts counted ----------
create or replace function aerovia.settle()
returns table (landed int, earned bigint, by_scheduler int)
language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id     uuid := aerovia.my_airline();
  v_landed int := 0; v_earned bigint := 0; v_sched int := 0;
  f        record; c record;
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
    if f.contract_id is not null then
      update aerovia.contracts k set done = done + 1
       where k.airline_id = a_id and k.contract_id = f.contract_id and k.state = 'open' returning * into c;
      if found and c.done >= aerovia.contract_tier(c.tier, 'legs') then
        update aerovia.contracts k set state = 'done' where k.airline_id = a_id and k.contract_id = c.contract_id;
        update aerovia.airlines set cash = cash + c.bonus,
               xp = xp + round(aerovia.contract_tier(c.tier, 'legs') * aerovia.flight_xp(c.dist_km, a_id) / 2.0)::int where id = a_id;
        insert into aerovia.ledger (airline_id, at, kind, amount, note)
             values (a_id, f.arrive_at, 'contract', c.bonus, 'Finished a contract with ' || aerovia.client_name(c.client));
        perform aerovia.add_rep(a_id, c.client, aerovia.contract_tier(c.tier, 'rep')::int);
      end if;
    end if;
    v_landed := v_landed + 1;
    v_earned := v_earned + (f.pay - f.cost);
    if f.flown_by = 'scheduler' then v_sched := v_sched + 1; end if;
  end loop;

  -- contracts that ran out; the flights that made it were counted above
  for c in update aerovia.contracts k set state = 'missed'
            where k.airline_id = a_id and k.state = 'open' and k.until <= now() returning * loop
    perform aerovia.add_rep(a_id, c.client, -aerovia.contract_tier(c.tier, 'rep')::int);
  end loop;

  -- Cap how far back catch-up reaches, or an aircraft idle for a month
  -- returns an unbounded pile of money on next sign-in.
  floor_t := now() - (interval '48 hours' / aerovia.time_scale());
  update aerovia.aircraft set free_at = floor_t
   where airline_id = a_id and free_at < floor_t;

  update aerovia.airlines set settled_at = now() where id = a_id;
  return query select v_landed, v_earned, v_sched;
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
    'contracts', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select contract_id, client, tier, from_code, to_code, dist_km, cargo, want_type, done, until, bonus
          from aerovia.contracts where airline_id = a_id and state = 'open' order by signed_at) x),
    'reps',   (select coalesce(jsonb_object_agg(client, points), '{}'::jsonb) from aerovia.reputation where airline_id = a_id),
    'signed', (select coalesce(jsonb_agg(contract_id), '[]'::jsonb) from aerovia.contracts
                where airline_id = a_id and signed_at > now() - interval '1 day'),
    'kept',   (select count(*) from aerovia.contracts where airline_id = a_id and state = 'done'),
    'broken', (select count(*) from aerovia.contracts where airline_id = a_id and state in ('missed', 'dropped')),
    'fleet', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select ac.id, ac.reg, ac.type_id, ac.at_code, ac.free_at
          from aerovia.aircraft ac where ac.airline_id = a_id order by ac.reg) x),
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

-- >>>>>>>>>>>>>>>>>>>> 0012_computer_airlines.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0012_computer_airlines.sql — computer airlines that fill an empty world.
--
-- Run it after 0011. Safe to run twice. They have no rows in airlines and
-- cost nothing while nobody looks: what they own is worked out by the page,
-- and which jobs they take is worked out here, from the same formula as
-- buildOffer() in src/sim.js. check-parity.mjs compares the two.
-- =====================================================================

create table if not exists aerovia.npcs (
  idx  int  primary key,
  name text not null unique,
  home text not null references aerovia.airports(code)
);
alter table aerovia.npcs enable row level security;       -- no policy: only the functions below read it
delete from aerovia.npcs;
insert into aerovia.npcs (idx, name, home) values
  (0, 'Tulpen Air', 'AMS'),
  (1, 'Harborline', 'JFK'),
  (2, 'Azulejo Air', 'LIS'),
  (3, 'Kirin Wings', 'KIX'),
  (4, 'Savanna Hopper', 'NBO'),
  (5, 'Pampero Air', 'EZE'),
  (6, 'Dune Falcon', 'DXB'),
  (7, 'Monsoon Lines', 'BOM'),
  (8, 'Wattle Air', 'SYD'),
  (9, 'Polder & Peak', 'ZRH'),
  (10, 'Lagoon Express', 'SIN'),
  (11, 'Nordlys Fly', 'OSL'),
  (12, 'Rivet Air', 'MAN'),
  (13, 'Cactus Jet', 'PHX'),
  (14, 'Paprika Air', 'BUD'),
  (15, 'Little Comet', 'BER'),
  (16, 'Baobab Air', 'DSS'),
  (17, 'Maple Hop', 'YYZ'),
  (18, 'Tramontana', 'BCN'),
  (19, 'Jade Heron', 'HKG'),
  (20, 'Copper Kite', 'SCL'),
  (21, 'Bosphorus Blue', 'IST'),
  (22, 'Kiwi Parcel', 'AKL'),
  (23, 'Amber Coast Air', 'GDN'),
  (24, 'Olive Branch Air', 'ATH'),
  (25, 'Mile High Freight', 'DEN'),
  (26, 'Breizh Wings', 'NTE'),
  (27, 'Saffron Sky', 'DEL'),
  (28, 'Samba Cargo', 'GRU'),
  (29, 'Lighthouse Air', 'EDI'),
  (30, 'Table Bay Air', 'CPT'),
  (31, 'Rotor & Sons', 'DUS'),
  (32, 'Gulf Pearl Air', 'DOH'),
  (33, 'Pierogi Jet', 'KRK'),
  (34, 'Bayou Air', 'MSY'),
  (35, 'Cherry Blossom Air', 'HND'),
  (36, 'Vesuvio Voli', 'NAP'),
  (37, 'Geyser Air', 'KEF'),
  (38, 'Mangrove Air', 'BKK'),
  (39, 'Alpenglow', 'INN'),
  (40, 'Atlas Runner', 'CMN'),
  (41, 'Lone Pine Air', 'SEA'),
  (42, 'Danube Dash', 'VIE'),
  (43, 'Cenote Air', 'CUN'),
  (44, 'Baltic Post', 'RIX'),
  (45, 'Outback Parcel', 'PER'),
  (46, 'Petit Nuage', 'LYS'),
  (47, 'Han River Air', 'ICN'),
  (48, 'Emerald Post', 'DUB'),
  (49, 'Mariachi Jet', 'MEX'),
  (50, 'Sauna Air', 'HEL'),
  (51, 'Rift Valley Cargo', 'ADD'),
  (52, 'Carpathian Air', 'CLJ'),
  (53, 'Condor & Co', 'BOG'),
  (54, 'Adriatica Jet', 'SPU'),
  (55, 'Lucky Panda Air', 'CTU'),
  (56, 'Brunel Air', 'BHX'),
  (57, 'Sunset Strip Air', 'LAX'),
  (58, 'Smorrebrod Air', 'CPH'),
  (59, 'Zeppelin Freight', 'HAM');

-- One leaves for every airline played in the last two weeks; twelve stay.
create or replace function aerovia.npc_count() returns int
language sql stable security definer set search_path = aerovia, public as $$
  select greatest(12, (select count(*) from aerovia.npcs)
         - (select count(*) from aerovia.airlines where settled_at > now() - interval '14 days'))::int $$;
create or replace function public.aerovia_npc_count() returns int
language sql stable security definer set search_path = aerovia, public as $$ select aerovia.npc_count() $$;
grant execute on function public.aerovia_npc_count() to anon, authenticated;

-- The three based nearest to an airport. Mirrors npcsNear().
create or replace function aerovia.npcs_near(p_from text, p_count int) returns text[]
language sql stable security definer set search_path = aerovia, public as $$
  select array_agg(x.name order by x.km, x.idx) from (
    select n.name, n.idx, aerovia.gc_km(a.lat, a.lon, h.lat, h.lon) as km
      from aerovia.npcs n join aerovia.airports h on h.code = n.home, aerovia.airports a
     where a.code = p_from and n.idx < p_count order by km, n.idx limit 3) x $$;

create or replace function aerovia.offer_seed(p_window bigint, p_idx int) returns bigint
language sql immutable parallel safe as $$
  select mod(p_window::numeric * 2246822519, 4294967296)::bigint # mod(p_idx::numeric * 3266489917, 4294967296)::bigint $$;

-- When one of them takes this job, in game time; null when they leave it.
create or replace function aerovia.rival_ms(p_window bigint, p_idx int, p_open bigint, p_count int) returns bigint
language sql stable set search_path = aerovia, public as $$
  select case when aerovia.rnd(s # 39321) < p_count / 60.0::double precision
         then p_open + 25000 + floor(aerovia.rnd(s # 21845) * aerovia.window_ms() * 1.4::double precision)::bigint end
    from aerovia.offer_seed(p_window, p_idx) s $$;

-- A player cannot call themselves one of them.
create or replace function aerovia.keep_npc_names() returns trigger
language plpgsql security definer set search_path = aerovia, public as $$
begin
  if exists (select 1 from aerovia.npcs where lower(name) = lower(btrim(new.name))) then
    raise exception 'That airline name is taken.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists keep_npc_names on aerovia.airlines;
create trigger keep_npc_names before insert or update of name on aerovia.airlines
  for each row execute function aerovia.keep_npc_names();

-- ---------- the board, with the jobs they took ----------
drop function if exists public.aerovia_board(int);
create function public.aerovia_board(p_radius int default 300)
returns table (
  offer_id text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, pay bigint, taken_by text, mine boolean,
  load double precision, urgency double precision, open_ms bigint, rival_ms bigint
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
                           o.cargo, coalesce(b_cargo, 1)),
         coalesce(al.name, case when v.ms <= g then
           p.near[1 + floor(aerovia.rnd(aerovia.offer_seed(w, p.idx * aerovia.offers_per_airport() + i) # 26214) * cardinality(p.near))::int] end),
         (sc.airline_id = a_id), o.load, o.urgency, o.open_ms,
         case when sc.airline_id is null then v.ms end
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
grant execute on function public.aerovia_board(int) to anon, authenticated;

-- ---------- accepting a job: too late if one of them has it ----------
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

-- >>>>>>>>>>>>>>>>>>>> 0013_identity.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0013_identity.sql — the colour of an airline, and where it has been.
--
-- Run it after 0012. Safe to run twice. Nothing here touches money, XP or
-- flights: a colour is one word out of a fixed list, and the places are
-- read from flights that already landed.
-- =====================================================================

alter table aerovia.airlines add column if not exists color text not null default 'green';
alter table aerovia.airlines drop constraint if exists airlines_color_check;
alter table aerovia.airlines add constraint airlines_color_check
  check (color in ('green','teal','blue','violet','plum','rose','red','slate'));       -- PAINTS in src/data.js

create or replace function public.aerovia_paint(p_color text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
begin
  if aerovia.my_airline() is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  if p_color is null or p_color not in ('green','teal','blue','violet','plum','rose','red','slate') then
    raise exception 'No such colour.' using errcode = 'P0001';
  end if;
  update aerovia.airlines set color = p_color where id = aerovia.my_airline();
end $$;

-- Every airport your aircraft landed at: how often, and when first.
create or replace function public.aerovia_places()
returns jsonb language sql stable security definer set search_path = aerovia, public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.first), '[]'::jsonb) from (
    select f.to_code as code, count(*)::int as n, min(f.arrive_at) as first
      from aerovia.flights f
     where f.airline_id = aerovia.my_airline() and f.settled
     group by f.to_code) x
$$;

revoke execute on function public.aerovia_paint(text), public.aerovia_places() from public;
grant  execute on function public.aerovia_paint(text), public.aerovia_places() to authenticated;

-- ---------- what the page reads, with the colour added ----------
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
        select ac.id, ac.reg, ac.type_id, ac.at_code, ac.free_at
          from aerovia.aircraft ac where ac.airline_id = a_id order by ac.reg) x),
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
         (select count(*) from aerovia.aircraft a where a.airline_id = al.id) as fleet_size,
         (select count(*) from aerovia.flights f
           where f.airline_id = al.id and f.settled)                          as flights_flown,
         al.color
    from aerovia.airlines al
   order by al.xp desc
   limit 100;

create or replace view aerovia.live_traffic
with (security_invoker = off) as
  select f.id,
         al.name   as carrier,
         f.from_code,
         f.to_code,
         f.dist_km,
         f.depart_at,
         f.arrive_at,
         ac.type_id,
         (f.airline_id = aerovia.my_airline()) as is_mine,
         f.ferry_from,
         f.ferry_km,
         al.color
    from aerovia.flights f
    join aerovia.airlines al on al.id = f.airline_id
    join aerovia.aircraft ac on ac.id = f.aircraft_id
   where not f.settled
     and f.arrive_at > now()
     and f.depart_at <= now();

create or replace view public.aerovia_leaderboard  as select * from aerovia.leaderboard;
create or replace view public.aerovia_live_traffic as select * from aerovia.live_traffic;





-- >>>>>>>>>>>>>>>>>>>> 0014_condition.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0014_condition.sql — aircraft wear, want looking after, and can be sold.
--
-- Run it after 0013. Safe to run twice, and with flights in the air. Every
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

alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund','contract','service','sale'));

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

-- >>>>>>>>>>>>>>>>>>>> 0015_signed_in_only.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0015_signed_in_only.sql — a visitor who is not signed in can look, not act.
--
-- Run it after 0014. Safe to run twice. It changes no data and no rule of
-- the game: only who may call what.
--
-- Why it is needed. Earlier migrations took the right to run a function
-- away from "public", and some handed it to anon on purpose. On Supabase
-- that was never enough to close anything: the platform gives anon the
-- right to run every new function in schema public by itself, apart from
-- "public". So a visitor without a session could call every aerovia_
-- function. Each one answered "No airline for this account" and did
-- nothing, so nothing leaked and nothing changed. But the door should be
-- shut, not merely lead nowhere.
--
-- After this migration a visitor who is not signed in can still:
--   * read the four views (airports, aircraft types, live traffic, ranking)
--   * ask how many computer airlines there are, for the world behind the
--     sign-in screen
-- and nothing else, apart from the two harmless functions those views use.
-- A guest is signed in (role authenticated), so guests play exactly as
-- before.
-- =====================================================================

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

-- >>>>>>>>>>>>>>>>>>>> 0016_schedulers.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0016_schedulers.sql — the Office does what it says, online as well.
--
-- Run it after 0015. Safe to run twice, and with flights in the air.
--
-- Until now the server knew how many scheduler seats an Office has and
-- counted landings flown by a scheduler, but nothing ever booked such a
-- flight: online, an Office did nothing. Now settle() lets the schedulers
-- plan the time the player was away, the way resolve() in src/sim.js does.
-- Mirrors: schedPick() and section 7b of resolve() in src/sim.js;
-- scripts/check-parity.mjs compares the choice they make.
--
-- Nothing ticks. What the schedulers flew is worked out from the clock the
-- next time the airline is looked at, and the flights go through the same
-- landing code as a player's: wear, XP, the lots and the ledger.
-- =====================================================================

-- what the scheduler kept of a flight; pay stays what the client paid
alter table aerovia.flights add column if not exists fee bigint not null default 0;

-- the real moment of a game time in milliseconds: game_ms() the other way round
create or replace function aerovia.real_at(p_ms bigint) returns timestamptz
language sql stable parallel safe set search_path = aerovia, public as $$
  select aerovia.real_epoch()
       + (p_ms / 1000.0 - extract(epoch from aerovia.game_epoch())) / aerovia.time_scale() * interval '1 second' $$;

-- ---------- what a scheduler may choose from, best first ----------
-- The jobs of this window and the one before at the airport where the
-- aircraft stands, that were posted at that moment, not yet taken by a
-- computer airline, not claimed, that it can fly and that make money.
-- cost is what the flight will cost, worn the part of it a worn aircraft
-- adds (the trigger on flights adds that again when the flight is booked).
-- Mirrors schedPick().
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
        aerovia.lot_pay(aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type, ty.id, o.cargo, p_cargo),
                        p_airline, o.cargo, coalesce(w.home in (o.from_code, o.to_code), false)) as pay,
        x.full_cost - round(ty.fee * 100 * aerovia.lot_fx(p_airline, 'solar'))::bigint as base,
        round((x.full_cost - ty.fee * 100) * aerovia.worn_fuel(p_cond))::bigint as worn,
        (o.dist_km::numeric / ty.speed_kmh) * 3600 * (1 - aerovia.lot_fx(p_airline, 'weather')) + 1320 as dur) y
   where p_cond >= 15
     and o.open_ms <= p_ms
     and coalesce(aerovia.rival_ms(k, ap.idx * aerovia.offers_per_airport() + n, o.open_ms, w.npcs) > p_ms, true)
     and not exists (select 1 from aerovia.slot_claims c where c.offer_id = o.offer_id)
     and ty.range_km >= o.dist_km
     and case when o.cargo then p_cargo >= 2 and ty.cargo_t >= 2 else ty.seats >= 1 end
     and y.pay > y.base + y.worn
   order by (y.pay - y.base - y.worn) / y.dur desc, o.offer_id collate "C" $$;

-- ---------- landing, and the schedulers ----------
create or replace function aerovia.settle()
returns table (landed int, earned bigint, by_scheduler int)
language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id     uuid := aerovia.my_airline();
  v_landed int := 0; v_earned bigint := 0; v_sched int := 0;
  f        record; c record;
  b_hangar int; b_office int; b_fuel int; b_cargo int;
  floor_t  timestamptz := now() - (interval '48 hours' / aerovia.time_scale());
  v_seats  int; v_comm numeric; v_home text; v_cash bigint;
  ac record; p record; q record;
  v_round  int := 0; v_planned int := 0; v_did boolean; v_end timestamptz; v_ms bigint;
  v_cared  int := 0; v_care_cost bigint := 0;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  -- one at a time per airline, or two tabs could land the same flight twice
  perform 1 from aerovia.airlines where id = a_id for update;

  select level into b_hangar from aerovia.buildings where airline_id = a_id and building = 'hangar';
  select level into b_office from aerovia.buildings where airline_id = a_id and building = 'office';
  select level into b_fuel   from aerovia.buildings where airline_id = a_id and building = 'fuel';
  select level into b_cargo  from aerovia.buildings where airline_id = a_id and building = 'cargo';
  select home into v_home from aerovia.airlines where id = a_id;
  v_seats := aerovia.scheduler_seats(coalesce(b_office, 1));
  v_comm  := aerovia.commission(coalesce(b_office, 1));

  -- Land what has landed, let the schedulers plan, land that, and go round
  -- until nothing changes. Mirrors resolve() in sim.js.
  loop

  for f in select * from aerovia.flights
            where airline_id = a_id and not settled and arrive_at <= now()
            order by arrive_at loop
    update aerovia.flights set settled = true where id = f.id;
    update aerovia.airlines
       set cash = cash + (f.pay - f.cost - f.fee),
           xp   = xp + aerovia.flight_xp(f.dist_km, a_id)
     where id = a_id;
    update aerovia.aircraft
       set free_at = f.arrive_at + aerovia.turnaround(coalesce(b_hangar,1)),
           at_code = f.to_code
     where id = f.aircraft_id;
    insert into aerovia.ledger (airline_id, at, kind, amount, note)
         values (a_id, f.arrive_at, 'flight', f.pay - f.cost - f.fee,
                 f.from_code || '→' || f.to_code);
    if f.contract_id is not null then
      update aerovia.contracts k set done = done + 1
       where k.airline_id = a_id and k.contract_id = f.contract_id and k.state = 'open' returning * into c;
      if found and c.done >= aerovia.contract_tier(c.tier, 'legs') then
        update aerovia.contracts k set state = 'done' where k.airline_id = a_id and k.contract_id = c.contract_id;
        update aerovia.airlines set cash = cash + c.bonus,
               xp = xp + round(aerovia.contract_tier(c.tier, 'legs') * aerovia.flight_xp(c.dist_km, a_id) / 2.0)::int where id = a_id;
        insert into aerovia.ledger (airline_id, at, kind, amount, note)
             values (a_id, f.arrive_at, 'contract', c.bonus, 'Finished a contract with ' || aerovia.client_name(c.client));
        perform aerovia.add_rep(a_id, c.client, aerovia.contract_tier(c.tier, 'rep')::int);
      end if;
    end if;
    v_landed := v_landed + 1;
    v_earned := v_earned + (f.pay - f.cost - f.fee);
    if f.flown_by = 'scheduler' then v_sched := v_sched + 1; end if;
  end loop;


  -- Catch-up reaches 48 game hours back and no further, or an aircraft idle
  -- for a month returns an unbounded pile of money on the next visit.
  update aerovia.aircraft set free_at = floor_t
   where airline_id = a_id and free_at < floor_t
     and not exists (select 1 from aerovia.flights x where x.aircraft_id = aircraft.id and not x.settled);

  exit when v_seats = 0 or v_round >= 300 or v_planned >= 120;
  v_round := v_round + 1; v_did := false;

  -- the schedulers: one aircraft a seat each round, the one free longest first
  for ac in select a.* from aerovia.aircraft a
             where a.airline_id = a_id and a.sold_at is null and a.free_at < now()
               and not exists (select 1 from aerovia.flights x where x.aircraft_id = a.id and not x.settled)
             order by a.free_at, a.reg limit v_seats loop
    -- no flight is shorter than 22 game minutes: nothing to plan in a gap that small
    if ac.free_at > now() - interval '1320 seconds' / aerovia.time_scale() then
      update aerovia.aircraft set free_at = now() where id = ac.id;
      continue;
    end if;

    -- they send it to the hangar in time: at home sooner than elsewhere
    if ac.cond < 30 or (ac.at_code = v_home and ac.cond < 60) then
      select * into q from aerovia.care_quote(ac.type_id, ac.cond, ac.at_code, v_home, coalesce(b_hangar, 1));
      select cash into v_cash from aerovia.airlines where id = a_id;
      if v_cash >= q.cost or ac.cond < 15 then
        update aerovia.airlines set cash = cash - q.cost where id = a_id;
        update aerovia.aircraft set cond = 100, care_at = ac.free_at, free_at = ac.free_at + q.dur where id = ac.id;
        insert into aerovia.ledger (airline_id, at, kind, amount, note)
             values (a_id, ac.free_at, 'service', -q.cost,
                     ac.reg || ' in ' || (select city from aerovia.airports where code = ac.at_code));
        v_cared := v_cared + 1; v_care_cost := v_care_cost + q.cost;
        v_did := true;
        continue;
      end if;
    end if;

    -- the best job it could have taken where it stands, at the moment it came free
    v_ms := aerovia.game_ms(ac.free_at); v_end := null;
    for p in select * from aerovia.sched_pick(a_id, ac.type_id, ac.cond, ac.at_code, v_ms, coalesce(b_fuel, 1), coalesce(b_cargo, 1)) loop
      v_end := ac.free_at + p.dur_s * interval '1 second' / aerovia.time_scale();
      exit when v_end > now();                              -- still in the air now: left for the player
      insert into aerovia.slot_claims (offer_id, airline_id) values (p.offer_id, a_id) on conflict do nothing;
      if not found then v_end := null; continue; end if;    -- somebody else was first: the next best
      insert into aerovia.flights (airline_id, aircraft_id, offer_id, from_code, to_code, dist_km,
                                   depart_at, arrive_at, pay, cost, fee, flown_by, ferry_km, cargo)
           values (a_id, ac.id, p.offer_id, ac.at_code, p.to_code, p.dist_km,
                   ac.free_at, v_end, p.pay, p.cost - p.worn, p.pay - round(p.pay * (1 - v_comm))::bigint,
                   'scheduler', 0, p.cargo);
      v_planned := v_planned + 1; v_did := true;
      exit;
    end loop;
    if v_end is null then                                    -- nothing to take: wait for the next window
      update aerovia.aircraft
         set free_at = least(now(), aerovia.real_at((v_ms / aerovia.window_ms() + 1) * aerovia.window_ms()))
       where id = ac.id;
      v_did := true;
    elsif v_end > now() then
      update aerovia.aircraft set free_at = now() where id = ac.id;
    end if;
  end loop;
  exit when not v_did;
  end loop;

  -- contracts that ran out; the flights that made it were counted above
  for c in update aerovia.contracts k set state = 'missed'
            where k.airline_id = a_id and k.state = 'open' and k.until <= now() returning * loop
    perform aerovia.add_rep(a_id, c.client, -aerovia.contract_tier(c.tier, 'rep')::int);
  end loop;

  update aerovia.airlines set settled_at = now() where id = a_id;
  -- what the schedulers had serviced, for aerovia_settle() to pass on (the
  -- shape of what this function returns is older than aircraft that wear)
  perform set_config('aerovia.cared', v_cared::text, true), set_config('aerovia.care_cost', v_care_cost::text, true);
  return query select v_landed, v_earned, v_sched;
end $$;

create or replace function public.aerovia_settle()
returns jsonb language sql security definer set search_path = aerovia, public as $$
  select to_jsonb(s) || jsonb_build_object(
           'cared', coalesce(nullif(current_setting('aerovia.cared', true), ''), '0')::int,
           'care_cost', coalesce(nullif(current_setting('aerovia.care_cost', true), ''), '0')::bigint)
    from aerovia.settle() s $$;

-- ---------- the books, with the commission ----------
create or replace function public.aerovia_accounts(
  p_since timestamptz, p_step int default 3600, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  t0   timestamptz := greatest(coalesce(p_since, now() - interval '1 day'), now() - interval '31 days');
  st   int := greatest(300, coalesce(p_step, 3600));
  o    int := greatest(-86400, least(86400, coalesce(p_offset, 0)));
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  return jsonb_build_object(
    'since', (select created_at from aerovia.airlines where id = a_id),
    'ages',  (select coalesce(jsonb_object_agg(reg, bought_at), '{}'::jsonb)
                from aerovia.aircraft where airline_id = a_id),
    'rows', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select max(f.arrive_at) as at, 'flight' as kind, ac.reg as ac, f.cargo, count(*) as n,
               sum(f.pay) as pay, sum(f.cost) as cost, 0::bigint as amount,
               sum(f.dist_km) as dist, sum(f.ferry_km) as ferry,
               sum(extract(epoch from f.arrive_at - f.depart_at)) as dur, sum(f.fee) as fee
          from aerovia.flights f join aerovia.aircraft ac on ac.id = f.aircraft_id
         where f.airline_id = a_id and f.settled and f.arrive_at >= t0
         group by ac.reg, f.cargo, floor((extract(epoch from f.arrive_at) + o) / st)
        union all
        select max(l.at), l.kind, null, null, count(*), 0, 0, sum(l.amount)::bigint, 0, 0, 0, 0
          from aerovia.ledger l
         where l.airline_id = a_id and l.kind <> 'flight' and l.at >= t0
         group by l.kind, floor((extract(epoch from l.at) + o) / st)) x),
    'log', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select * from (
          (select f.arrive_at as at, 'flight' as kind, ac.reg as ac, f.from_code as "from", f.to_code as "to",
                  f.cargo, f.pay, f.cost, 0::bigint as amount, f.dist_km as dist, f.ferry_km as ferry,
                  f.flown_by as by, null::text as what, f.fee
             from aerovia.flights f join aerovia.aircraft ac on ac.id = f.aircraft_id
            where f.airline_id = a_id and f.settled order by f.arrive_at desc limit 60)
          union all
          (select l.at, l.kind, null, null, null, null, 0, 0, l.amount, 0, 0, null, l.note, 0
             from aerovia.ledger l
            where l.airline_id = a_id and l.kind <> 'flight' order by l.at desc limit 60)
        ) u order by at desc limit 60) x)
  );
end $$;

revoke execute on function aerovia.sched_pick(uuid, text, numeric, text, bigint, int, int), aerovia.real_at(bigint)
  from public, anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> 0017_surface_access.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0017_surface_access.sql — getting to the airport from the ground.
--
-- Adds the bus and coach station beside the train station, and makes the
-- two of them share one capped bonus instead of stacking without limit.
-- Run it after 0016. Safe to run twice. Prices, gates and effects mirror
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

-- >>>>>>>>>>>>>>>>>>>> 0018_personnel.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0018_personnel.sql — pilots, cabin crew and mechanics.
--
-- Run it after 0017. Safe to run twice. Mirrors CREW_* in src/data.js and
-- the personnel section of src/sim.js; check-parity.mjs compares the two
-- so the six people the page offers are the six this file hires.
--
-- Nobody here changes a fare, a cost, a flight time or an XP number. The
-- server stores who works for you, what they have learnt and where they
-- are; settle() adds their experience when a flight lands. What they may
-- affect later, and by how much, is in docs/PERSONNEL.md.
-- =====================================================================

create table if not exists aerovia.crew (
  id             uuid primary key default gen_random_uuid(),
  airline_id     uuid not null references aerovia.airlines on delete cascade,
  role           text not null check (role in ('pilot','cabin','mech')),
  name           text not null,
  age            int  not null check (age between 18 and 70),
  xp             int  not null default 0 check (xp >= 0),
  legs           int  not null default 0,
  aircraft_id    uuid references aerovia.aircraft on delete set null,
  training_until timestamptz,
  course         text,
  candidate_id   text,                       -- which of the six they were
  courses_done   text[] not null default '{}',   -- each course once; money buys a head start, not a career
  hired_at       timestamptz not null default now(),
  left_at        timestamptz                 -- let go; the row stays for the board
);
create index if not exists crew_mine_idx on aerovia.crew (airline_id) where left_at is null;
-- one pilot and one cabin crew to an aircraft
create unique index if not exists crew_seat_idx on aerovia.crew (aircraft_id, role)
  where aircraft_id is not null and left_at is null;
alter table aerovia.crew enable row level security;
drop policy if exists crew_own on aerovia.crew;
create policy crew_own on aerovia.crew for select to authenticated using (airline_id = aerovia.my_airline());

alter table aerovia.crew add column if not exists courses_done text[] not null default '{}';
alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund','contract','service','sale','crew'));

-- ---------- the numbers, mirrored from src/data.js ----------
create or replace function aerovia.crew_gate() returns int language sql immutable parallel safe as $$ select 3 $$;
create or replace function aerovia.crew_pool() returns int language sql immutable parallel safe as $$ select 6 $$;
create or replace function aerovia.crew_window_ms() returns bigint language sql immutable parallel safe as $$ select 43200000::bigint $$;
create or replace function aerovia.crew_star_xp(p_star int) returns int
  language sql immutable parallel safe as $$ select (array[0, 180, 600, 1500, 3200])[p_star] $$;
create or replace function aerovia.crew_role(p_n int) returns text
  language sql immutable parallel safe as $$ select (array['pilot','cabin','mech'])[p_n + 1] $$;
create or replace function aerovia.crew_names() returns int language sql immutable parallel safe as $$ select 48 $$;
create or replace function aerovia.crew_first(p_n int) returns text
  language sql immutable parallel safe as $$ select (array[
    'Lena','Tomas','Ines','Mikko','Sanne','Bram','Nadia','Otto','Clara','Yusuf','Hanne','Pieter',
    'Elif','Johan','Maja','Ravi','Sofie','Lars','Amara','Niels','Greta','Milan','Aisha','Stefan',
    'Rosa','Kasper','Noor','Viktor','Edda','Joaquin','Fenna','Dmitri','Keiko','Samir','Thandi','Mateo',
    'Anouk','Hiro','Priya','Luka','Zara','Emeka','Camila','Jonas','Mei','Andrés','Freya','Omar'])[p_n + 1] $$;
create or replace function aerovia.crew_last(p_n int) returns text
  language sql immutable parallel safe as $$ select (array[
    'Hartog','Vermeer','Lindqvist','Okonkwo','Bakker','Ferreira','Novak','Laurens','Haddad','Mertens',
    'Sorokin','Delacroix','Visser','Kowalski','Rinaldi','Nyman','Abebe','Castellano','Dahl','Petrov',
    'Moreau','Jansen','Varga','Oosten','Leclerc','Weiss','Serrano','Tamm','Boateng','Rijkaard',
    'Halvorsen','Marchetti','Nakamura','Costa','Mwangi','Adeyemi','Kaur','Tanaka','Silva','Okafor',
    'Berg','Duarte','Fontaine','Iversen','Mahmoud','Reyes','Svensson','Lindholm'])[p_n + 1] $$;
create or replace function aerovia.crew_course(p_id text, p_what text) returns numeric
  language sql immutable parallel safe as $$ select (case p_what
    when 'hours' then (case p_id when 'refresh' then 6     when 'rating' then 20    when 'command' then 48 end)
    when 'cost'  then (case p_id when 'refresh' then 4000  when 'rating' then 18000 when 'command' then 65000 end)
    when 'xp'    then (case p_id when 'refresh' then 140   when 'rating' then 460   when 'command' then 1150 end)
    when 'star'  then (case p_id when 'refresh' then 1     when 'rating' then 2     when 'command' then 3 end)
  end)::numeric $$;
create or replace function aerovia.crew_course_name(p_id text, p_role text) returns text
  language sql immutable parallel safe as $$ select case p_id
    when 'refresh' then (case p_role when 'pilot' then 'Simulator refresher' when 'cabin' then 'Service refresher' else 'Toolroom refresher' end)
    when 'rating'  then (case p_role when 'pilot' then 'Type rating'         when 'cabin' then 'Purser course'      else 'Avionics course' end)
    when 'command' then (case p_role when 'pilot' then 'Command course'      when 'cabin' then 'Cabin manager course' else 'Chief engineer course' end)
  end $$;
drop function if exists aerovia.crew_course_name(text);
create or replace function aerovia.crew_stars(p_xp int) returns int language sql immutable parallel safe as $$
  select coalesce((select max(i) from generate_series(1, 5) i where p_xp >= aerovia.crew_star_xp(i)), 1) $$;

-- ---------- who is looking for work ----------
-- Same formula as candidate() in src/sim.js: the six in a window have six
-- different names because the steps 5 and 7 are prime to the two lists.
create or replace function aerovia.candidate(p_window bigint, p_idx int)
returns table (candidate_id text, role text, name text, age int, xp int)
language plpgsql stable parallel safe set search_path = aerovia, public as $$
declare seed bigint; v_star int; n int := aerovia.crew_names();
begin
  seed   := aerovia.h2(p_window, p_idx + 1);
  v_star := 1 + floor(aerovia.rnd(aerovia.h2(seed, 7)) * 3)::int;
  return query select
    p_window || ':' || p_idx,
    aerovia.crew_role(p_idx % 3),
    aerovia.crew_first(((aerovia.h2(p_window, 3) + p_idx * 5) % n)::int) || ' ' ||
    aerovia.crew_last(((aerovia.h2(p_window, 5) + p_idx * 7) % n)::int),
    (23 + (v_star - 1) * 6 + aerovia.h2(seed, 13) % 16)::int,
    aerovia.crew_star_xp(v_star);
end $$;

create or replace function aerovia.crew_cap(p_airline uuid, p_role text) returns int
language sql stable set search_path = aerovia, public as $$
  select case when p_role = 'mech'
    then coalesce((select level from aerovia.buildings where airline_id = p_airline and building = 'hangar'), 1) + 1
    else (select count(*) from aerovia.aircraft where airline_id = p_airline and sold_at is null)::int + 2 end $$;

-- ---------- hiring, rostering, training ----------
create or replace function public.aerovia_hire(p_id text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); al record; c record; win bigint; i int;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  select * into al from aerovia.airlines where id = a_id for update;
  if aerovia.level_of(al.xp) < aerovia.crew_gate() then
    raise exception 'You can take people on from level %.', aerovia.crew_gate() using errcode = 'P0001';
  end if;
  if p_id is null or p_id !~ '^\d{1,9}:\d$' then raise exception 'No such person.' using errcode = 'P0001'; end if;
  win := split_part(p_id, ':', 1)::bigint; i := split_part(p_id, ':', 2)::int;
  if win <> floor(aerovia.game_ms() / aerovia.crew_window_ms()) or i >= aerovia.crew_pool() then
    raise exception 'They have taken another job.' using errcode = 'P0001';
  end if;
  if exists (select 1 from aerovia.crew k where k.airline_id = a_id and k.candidate_id = p_id) then
    raise exception 'They have taken another job.' using errcode = 'P0001';
  end if;
  select * into c from aerovia.candidate(win, i);
  if (select count(*) from aerovia.crew k where k.airline_id = a_id and k.role = c.role and k.left_at is null)
       >= aerovia.crew_cap(a_id, c.role) then
    raise exception 'There is no room for another one just now.' using errcode = 'P0001';
  end if;
  insert into aerovia.crew (airline_id, role, name, age, xp, candidate_id)
       values (a_id, c.role, c.name, c.age, c.xp, p_id);
end $$;

-- The roster is locked from the moment a flight is booked until it lands.
create or replace function aerovia.crew_locked(p_aircraft uuid) returns boolean
language sql stable set search_path = aerovia, public as $$
  select exists (select 1 from aerovia.flights f where f.aircraft_id = p_aircraft and not f.settled) $$;

create or replace function public.aerovia_crew_assign(p_crew uuid, p_aircraft uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); k record;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();
  select * into k from aerovia.crew where id = p_crew and airline_id = a_id and left_at is null;
  if not found then raise exception 'No such person.' using errcode = 'P0001'; end if;
  if k.role = 'mech' then raise exception 'Mechanics look after the whole fleet from your hangar.' using errcode = 'P0001'; end if;
  if k.training_until is not null then raise exception '% is away on a course.', k.name using errcode = 'P0001'; end if;
  if k.aircraft_id is not null and aerovia.crew_locked(k.aircraft_id) then
    raise exception '% is rostered until that aircraft lands.', k.name using errcode = 'P0001';
  end if;
  if p_aircraft is null then
    update aerovia.crew set aircraft_id = null where id = k.id;
    return;
  end if;
  if not exists (select 1 from aerovia.aircraft where id = p_aircraft and airline_id = a_id and sold_at is null) then
    raise exception 'No such aircraft.' using errcode = 'P0001';
  end if;
  if aerovia.crew_locked(p_aircraft) then
    raise exception 'That aircraft has a flight booked. Change its roster once it is back.' using errcode = 'P0001';
  end if;
  update aerovia.crew set aircraft_id = null
   where airline_id = a_id and aircraft_id = p_aircraft and role = k.role and left_at is null;
  update aerovia.crew set aircraft_id = p_aircraft where id = k.id;
end $$;

create or replace function public.aerovia_crew_train(p_crew uuid, p_course text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); k record; v_cost bigint; v_hours numeric; al record;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();
  if p_course is null or aerovia.crew_course(p_course, 'hours') is null then
    raise exception 'No such course.' using errcode = 'P0001';
  end if;
  select * into al from aerovia.airlines where id = a_id for update;
  select * into k from aerovia.crew where id = p_crew and airline_id = a_id and left_at is null;
  if not found then raise exception 'No such person.' using errcode = 'P0001'; end if;
  if k.training_until is not null then raise exception '% is already on a course.', k.name using errcode = 'P0001'; end if;
  if p_course = any (k.courses_done) then raise exception '% has taken that course.', k.name using errcode = 'P0001'; end if;
  if aerovia.crew_stars(k.xp) < aerovia.crew_course(p_course, 'star')::int then
    raise exception 'That course is for % stars and up.', aerovia.crew_course(p_course, 'star')::int using errcode = 'P0001';
  end if;
  if aerovia.crew_stars(k.xp) >= 5 then raise exception '% has nothing left to learn here.', k.name using errcode = 'P0001'; end if;
  if k.aircraft_id is not null and aerovia.crew_locked(k.aircraft_id) then
    raise exception '% cannot leave while that aircraft is flying.', k.name using errcode = 'P0001';
  end if;
  v_cost  := (aerovia.crew_course(p_course, 'cost') * 100)::bigint;
  v_hours := aerovia.crew_course(p_course, 'hours');
  if al.cash < v_cost then raise exception 'Not enough cash.' using errcode = 'P0001'; end if;
  update aerovia.airlines set cash = cash - v_cost where id = a_id;
  update aerovia.crew
     set aircraft_id = null, course = p_course,
         training_until = now() + (v_hours::double precision * interval '1 hour') / aerovia.time_scale()
   where id = k.id;
  insert into aerovia.ledger (airline_id, at, kind, amount, note)
       values (a_id, now(), 'crew', -v_cost, aerovia.crew_course_name(p_course, k.role) || ' for ' || k.name);
end $$;

create or replace function public.aerovia_crew_release(p_crew uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); k record;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  perform aerovia.settle();
  select * into k from aerovia.crew where id = p_crew and airline_id = a_id and left_at is null;
  if not found then raise exception 'No such person.' using errcode = 'P0001'; end if;
  if k.training_until is not null then raise exception '% is away on a course you paid for.', k.name using errcode = 'P0001'; end if;
  if k.aircraft_id is not null and aerovia.crew_locked(k.aircraft_id) then
    raise exception '% is rostered until that aircraft lands.', k.name using errcode = 'P0001';
  end if;
  update aerovia.crew set left_at = now(), aircraft_id = null where id = k.id;
end $$;

grant execute on function public.aerovia_hire(text), public.aerovia_crew_assign(uuid, uuid),
                         public.aerovia_crew_train(uuid, text), public.aerovia_crew_release(uuid) to anon, authenticated;

-- ---------- somebody for every aircraft that has nobody ----------
-- At founding, and once for the fleets that existed before this file.
create or replace function aerovia.staff_up(p_airline uuid) returns void
language plpgsql security definer set search_path = aerovia, public as $$
declare ac record; r text; n int := 0; seed bigint; i int;
begin
  for ac in select a.id from aerovia.aircraft a where a.airline_id = p_airline and a.sold_at is null order by a.reg loop
    i := 0;
    foreach r in array array['pilot','cabin'] loop
      if not exists (select 1 from aerovia.crew k
                      where k.aircraft_id = ac.id and k.role = r and k.left_at is null) then
        seed := aerovia.h2(aerovia.h32(n * 7 + 101), n + i + 1);
        insert into aerovia.crew (airline_id, role, name, age, xp, aircraft_id)
             values (p_airline, r,
                     aerovia.crew_first(((aerovia.h2(seed, 11) + i * 5) % aerovia.crew_names())::int) || ' ' ||
                     aerovia.crew_last(((aerovia.h2(seed, 29) + i * 7) % aerovia.crew_names())::int),
                     (29 + aerovia.h2(seed, 17 + i) % 16)::int, aerovia.crew_star_xp(2), ac.id);
      end if;
      i := i + 1;
    end loop;
    n := n + 1;
  end loop;
end $$;
revoke execute on function aerovia.staff_up(uuid) from public, anon, authenticated;

do $$
declare a record;
begin
  for a in select id from aerovia.airlines loop perform aerovia.staff_up(a.id); end loop;
end $$;

-- A newly founded airline gets a crew for its first aircraft the same way.
create or replace function aerovia.crew_for_new_aircraft() returns trigger
language plpgsql security definer set search_path = aerovia, public as $$
begin
  if (select count(*) from aerovia.aircraft where airline_id = new.airline_id) = 1 then
    perform aerovia.staff_up(new.airline_id);
  end if;
  return new;
end $$;
drop trigger if exists crew_first_aircraft on aerovia.aircraft;
create trigger crew_first_aircraft after insert on aerovia.aircraft
  for each row execute function aerovia.crew_for_new_aircraft();

-- ---------- settle: experience, and courses that have ended ----------
create or replace function aerovia.settle()
returns table (landed int, earned bigint, by_scheduler int)
language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id     uuid := aerovia.my_airline();
  v_landed int := 0; v_earned bigint := 0; v_sched int := 0;
  f        record; c record;
  b_hangar int; b_office int; b_fuel int; b_cargo int;
  floor_t  timestamptz := now() - (interval '48 hours' / aerovia.time_scale());
  v_seats  int; v_comm numeric; v_home text; v_cash bigint;
  ac record; p record; q record;
  v_round  int := 0; v_planned int := 0; v_did boolean; v_end timestamptz; v_ms bigint;
  v_cared  int := 0; v_care_cost bigint := 0;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  -- one at a time per airline, or two tabs could land the same flight twice
  perform 1 from aerovia.airlines where id = a_id for update;

  select level into b_hangar from aerovia.buildings where airline_id = a_id and building = 'hangar';
  select level into b_office from aerovia.buildings where airline_id = a_id and building = 'office';
  select level into b_fuel   from aerovia.buildings where airline_id = a_id and building = 'fuel';
  select level into b_cargo  from aerovia.buildings where airline_id = a_id and building = 'cargo';
  select home into v_home from aerovia.airlines where id = a_id;
  v_seats := aerovia.scheduler_seats(coalesce(b_office, 1));
  v_comm  := aerovia.commission(coalesce(b_office, 1));

  -- courses end because their end time has passed, not because anything ran
  update aerovia.crew
     set xp = xp + aerovia.crew_course(course, 'xp')::int, training_until = null, course = null,
         courses_done = courses_done || course
   where airline_id = a_id and training_until is not null and training_until <= now();

  -- Land what has landed, let the schedulers plan, land that, and go round
  -- until nothing changes. Mirrors resolve() in sim.js.
  loop

  for f in select * from aerovia.flights
            where airline_id = a_id and not settled and arrive_at <= now()
            order by arrive_at loop
    update aerovia.flights set settled = true where id = f.id;
    update aerovia.airlines
       set cash = cash + (f.pay - f.cost - f.fee),
           xp   = xp + aerovia.flight_xp(f.dist_km, a_id)
     where id = a_id;
    update aerovia.aircraft
       set free_at = f.arrive_at + aerovia.turnaround(coalesce(b_hangar,1)),
           at_code = f.to_code
     where id = f.aircraft_id;
    insert into aerovia.ledger (airline_id, at, kind, amount, note)
         values (a_id, f.arrive_at, 'flight', f.pay - f.cost - f.fee,
                 f.from_code || '→' || f.to_code);
    -- the two on board learnt from the leg; the mechanics from turning it round
    update aerovia.crew
       set xp = xp + case when role = 'mech' then 3 else greatest(6, round(f.dist_km / 12.0)::int) end,
           legs = legs + case when role = 'mech' then 0 else 1 end
     where airline_id = a_id and left_at is null and training_until is null
       and (role = 'mech' or aircraft_id = f.aircraft_id);
    if f.contract_id is not null then
      update aerovia.contracts k set done = done + 1
       where k.airline_id = a_id and k.contract_id = f.contract_id and k.state = 'open' returning * into c;
      if found and c.done >= aerovia.contract_tier(c.tier, 'legs') then
        update aerovia.contracts k set state = 'done' where k.airline_id = a_id and k.contract_id = c.contract_id;
        update aerovia.airlines set cash = cash + c.bonus,
               xp = xp + round(aerovia.contract_tier(c.tier, 'legs') * aerovia.flight_xp(c.dist_km, a_id) / 2.0)::int where id = a_id;
        insert into aerovia.ledger (airline_id, at, kind, amount, note)
             values (a_id, f.arrive_at, 'contract', c.bonus, 'Finished a contract with ' || aerovia.client_name(c.client));
        perform aerovia.add_rep(a_id, c.client, aerovia.contract_tier(c.tier, 'rep')::int);
      end if;
    end if;
    v_landed := v_landed + 1;
    v_earned := v_earned + (f.pay - f.cost - f.fee);
    if f.flown_by = 'scheduler' then v_sched := v_sched + 1; end if;
  end loop;


  -- Catch-up reaches 48 game hours back and no further, or an aircraft idle
  -- for a month returns an unbounded pile of money on the next visit.
  update aerovia.aircraft set free_at = floor_t
   where airline_id = a_id and free_at < floor_t
     and not exists (select 1 from aerovia.flights x where x.aircraft_id = aircraft.id and not x.settled);

  exit when v_seats = 0 or v_round >= 300 or v_planned >= 120;
  v_round := v_round + 1; v_did := false;

  -- the schedulers: one aircraft a seat each round, the one free longest first
  for ac in select a.* from aerovia.aircraft a
             where a.airline_id = a_id and a.sold_at is null and a.free_at < now()
               and not exists (select 1 from aerovia.flights x where x.aircraft_id = a.id and not x.settled)
             order by a.free_at, a.reg limit v_seats loop
    -- no flight is shorter than 22 game minutes: nothing to plan in a gap that small
    if ac.free_at > now() - interval '1320 seconds' / aerovia.time_scale() then
      update aerovia.aircraft set free_at = now() where id = ac.id;
      continue;
    end if;

    -- they send it to the hangar in time: at home sooner than elsewhere
    if ac.cond < 30 or (ac.at_code = v_home and ac.cond < 60) then
      select * into q from aerovia.care_quote(ac.type_id, ac.cond, ac.at_code, v_home, coalesce(b_hangar, 1));
      select cash into v_cash from aerovia.airlines where id = a_id;
      if v_cash >= q.cost or ac.cond < 15 then
        update aerovia.airlines set cash = cash - q.cost where id = a_id;
        update aerovia.aircraft set cond = 100, care_at = ac.free_at, free_at = ac.free_at + q.dur where id = ac.id;
        insert into aerovia.ledger (airline_id, at, kind, amount, note)
             values (a_id, ac.free_at, 'service', -q.cost,
                     ac.reg || ' in ' || (select city from aerovia.airports where code = ac.at_code));
        v_cared := v_cared + 1; v_care_cost := v_care_cost + q.cost;
        v_did := true;
        continue;
      end if;
    end if;

    -- the best job it could have taken where it stands, at the moment it came free
    v_ms := aerovia.game_ms(ac.free_at); v_end := null;
    for p in select * from aerovia.sched_pick(a_id, ac.type_id, ac.cond, ac.at_code, v_ms, coalesce(b_fuel, 1), coalesce(b_cargo, 1)) loop
      v_end := ac.free_at + p.dur_s * interval '1 second' / aerovia.time_scale();
      exit when v_end > now();                              -- still in the air now: left for the player
      insert into aerovia.slot_claims (offer_id, airline_id) values (p.offer_id, a_id) on conflict do nothing;
      if not found then v_end := null; continue; end if;    -- somebody else was first: the next best
      insert into aerovia.flights (airline_id, aircraft_id, offer_id, from_code, to_code, dist_km,
                                   depart_at, arrive_at, pay, cost, fee, flown_by, ferry_km, cargo)
           values (a_id, ac.id, p.offer_id, ac.at_code, p.to_code, p.dist_km,
                   ac.free_at, v_end, p.pay, p.cost - p.worn, p.pay - round(p.pay * (1 - v_comm))::bigint,
                   'scheduler', 0, p.cargo);
      v_planned := v_planned + 1; v_did := true;
      exit;
    end loop;
    if v_end is null then                                    -- nothing to take: wait for the next window
      update aerovia.aircraft
         set free_at = least(now(), aerovia.real_at((v_ms / aerovia.window_ms() + 1) * aerovia.window_ms()))
       where id = ac.id;
      v_did := true;
    elsif v_end > now() then
      update aerovia.aircraft set free_at = now() where id = ac.id;
    end if;
  end loop;
  exit when not v_did;
  end loop;

  -- contracts that ran out; the flights that made it were counted above
  for c in update aerovia.contracts k set state = 'missed'
            where k.airline_id = a_id and k.state = 'open' and k.until <= now() returning * loop
    perform aerovia.add_rep(a_id, c.client, -aerovia.contract_tier(c.tier, 'rep')::int);
  end loop;

  update aerovia.airlines set settled_at = now() where id = a_id;
  -- what the schedulers had serviced, for aerovia_settle() to pass on (the
  -- shape of what this function returns is older than aircraft that wear)
  perform set_config('aerovia.cared', v_cared::text, true), set_config('aerovia.care_cost', v_care_cost::text, true);
  return query select v_landed, v_earned, v_sched;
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
    'crew', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select k.id, k.role, k.name, k.age, k.xp, k.legs, k.aircraft_id, k.training_until, k.course,
               k.courses_done, k.hired_at
          from aerovia.crew k where k.airline_id = a_id and k.left_at is null
         order by k.role, k.hired_at) x),
    'hired', (select coalesce(jsonb_agg(candidate_id), '[]'::jsonb) from aerovia.crew
               where airline_id = a_id and candidate_id is not null
                 and split_part(candidate_id, ':', 1)::bigint = floor(aerovia.game_ms() / aerovia.crew_window_ms())),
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

-- ---------- an aircraft that is sold leaves its crew at home ----------
create or replace function aerovia.crew_off_sold() returns trigger
language plpgsql security definer set search_path = aerovia, public as $$
begin
  update aerovia.crew set aircraft_id = null where aircraft_id = new.id;
  return new;
end $$;
drop trigger if exists crew_off_sold on aerovia.aircraft;
create trigger crew_off_sold after update of sold_at on aerovia.aircraft
  for each row when (new.sold_at is not null and old.sold_at is null) execute function aerovia.crew_off_sold();
revoke execute on function aerovia.crew_off_sold() from public, anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> 0019_world_events_and_focus.sql <<<<<<<<<<<<<<<<<<<<
-- ======================================================================
-- 0019_world_events_and_focus.sql — what is going on in the world, and what kind of airline you are.
--
-- Two things, both mirrored in src/data.js and src/sim.js:
--
--   events  A trade fair, a cup final, fog, a runway dug up. Nothing is
--           stored and nothing schedules them: event number n opens at
--           n * event_step_ms() and runs for event_live() steps, so
--           exactly event_live() of them are running at any moment and a
--           new one starts every step. The kind, the host airport and how
--           hard it hits all fall out of a hash of n, the same way the
--           job board falls out of its window. An event moves the pay of
--           every job that touches its host or anything within km of it.
--
--   focus   One choice per airline that changes what the same board is
--           worth to it. It unlocks nothing and costs nothing to run.
--           The first one is free; changing later costs focus_fee().
--
-- Both have to live here as well as in the browser, or the page would
-- quote one number and the server would pay another.
-- ======================================================================

-- ---------- 1. the kinds of thing that happen ----------
create table if not exists aerovia.event_kinds (
  id     text primary key,
  name   text not null,
  what   text not null,
  pax    numeric not null,          -- what it does to passenger pay
  cargo  numeric not null,          -- and to freight pay
  km     int     not null,          -- how far from the host it reaches
  weight int     not null,          -- how often it is drawn
  ord    int     not null unique
);
alter table aerovia.event_kinds enable row level security;

insert into aerovia.event_kinds (id, name, what, pax, cargo, km, weight, ord) values
  ('fair',     'Trade fair',         'Exhibitors and buyers fly in for the week.',                   0.32,  0.08, 420, 10, 0),
  ('final',    'Cup final',          'Two cities empty out towards one stadium.',                    0.44,  0.00, 300,  7, 1),
  ('festival', 'Music festival',     'A field outside town fills up for three days.',                0.26,  0.06, 260,  9, 2),
  ('harvest',  'Harvest rush',       'Flowers, fruit and fish have to be in a shop tomorrow.',       0.00,  0.36, 380,  9, 3),
  ('relief',   'Relief airlift',     'Aid agencies are chartering everything with a hold.',          0.10,  0.48, 440,  5, 4),
  ('holiday',  'Holiday season',     'Half the region is going somewhere warm.',                     0.22,  0.04, 480,  8, 5),
  ('summit',   'State summit',       'Delegations, press and security, all at short notice.',        0.38, -0.05, 240,  5, 6),
  ('strike',   'Ground crew strike', 'Half the stands are closed and nobody wants to turn round here.', -0.24, -0.20, 220, 6, 7),
  ('fog',      'Fog',                'Low visibility, slots slip and passengers rebook.',           -0.18, -0.12, 300,  7, 8),
  ('works',    'Runway works',       'One runway is dug up, so fewer movements get in.',            -0.28, -0.26, 160,  4, 9)
on conflict (id) do update set name = excluded.name, what = excluded.what, pax = excluded.pax,
  cargo = excluded.cargo, km = excluded.km, weight = excluded.weight, ord = excluded.ord;

-- ---------- 2. constants, mirrored in src/data.js ----------
create or replace function aerovia.event_live() returns int
  language sql immutable parallel safe as $$ select 12 $$;
create or replace function aerovia.event_step_ms() returns bigint
  language sql immutable parallel safe as $$ select 3600000::bigint $$;      -- one game hour
create or replace function aerovia.event_ms() returns bigint
  language sql stable parallel safe as $$ select aerovia.event_live() * aerovia.event_step_ms() $$;

-- ---------- 3. one event, from its number alone ----------
-- Mirrors buildEvent() in src/sim.js.
create or replace function aerovia.event(p_n bigint)
returns table (n bigint, kind text, at_code text, power double precision, from_ms bigint, to_ms bigint)
language plpgsql stable parallel safe as $$
declare
  seed bigint;
  r    double precision;
  acc  double precision := 0;
  k    record;
  pick text;
begin
  seed := mod(p_n::numeric * 2654435761, 4294967296)::bigint # 19229;        -- 0x9e3779b1, 0x4b1d
  r := aerovia.rnd(seed # 11845) * (select sum(weight) from aerovia.event_kinds);   -- 0x2e45
  select id into pick from aerovia.event_kinds order by ord desc limit 1;
  for k in select id, weight from aerovia.event_kinds order by ord loop
    acc := acc + k.weight;
    if r <= acc then pick := k.id; exit; end if;
  end loop;
  return query select p_n, pick, aerovia.pick_airport(seed, 3),
                      0.80 + aerovia.rnd(seed # 15647) * 0.50,               -- 0x3d1f
                      p_n * aerovia.event_step_ms(),
                      p_n * aerovia.event_step_ms() + aerovia.event_ms();
end $$;

-- The ones running at a moment of game time, oldest first.
create or replace function aerovia.events_at(p_ms bigint)
returns table (n bigint, kind text, at_code text, power double precision, from_ms bigint, to_ms bigint)
language sql stable parallel safe as $$
  select e.* from generate_series(
      greatest(0, floor(p_ms::numeric / aerovia.event_step_ms())::bigint - aerovia.event_live() + 1),
      greatest(0, floor(p_ms::numeric / aerovia.event_step_ms())::bigint)) i,
    lateral aerovia.event(i) e
$$;

-- ---------- 4. what they do to one job ----------
-- Events never stack: the strongest wins, and the oldest of equals, so
-- every client works out the same number. Mirrors eventFor().
create or replace function aerovia.event_mult(p_from text, p_to text, p_cargo boolean, p_ms bigint)
returns double precision language sql stable parallel safe as $$
  select coalesce((
    select 1 + (case when p_cargo then k.cargo else k.pax end)::double precision * e.power
      from aerovia.events_at(p_ms) e
      join aerovia.event_kinds k on k.id = e.kind
      join aerovia.airports h on h.code = e.at_code
      join aerovia.airports a on a.code = p_from
      join aerovia.airports b on b.code = p_to
     where (case when p_cargo then k.cargo else k.pax end) <> 0
       and (aerovia.gc_km(h.lat, h.lon, a.lat, a.lon) <= k.km
         or aerovia.gc_km(h.lat, h.lon, b.lat, b.lon) <= k.km)
     order by abs((case when p_cargo then k.cargo else k.pax end)::double precision * e.power) desc, e.n
     limit 1), 1.0)
$$;

-- Pay with that factor folded in, before anything is rounded. The seven
-- argument form stays for callers that have nothing to do with events.
create or replace function aerovia.offer_pay(
  p_dist int, p_load double precision, p_urgency double precision,
  p_want text, p_type text, p_cargo boolean, p_cargo_level int, p_event double precision)
returns bigint language plpgsql stable parallel safe as $$
declare
  want_rate numeric; ty_rate numeric; rate numeric; gross numeric;
  boost numeric := (array[0, 0.05, 0.11, 0.18, 0.26])[greatest(1, least(5, p_cargo_level))];
begin
  select rate_per_km into want_rate from aerovia.aircraft_types where id = p_want;
  select rate_per_km into ty_rate   from aerovia.aircraft_types where id = p_type;
  rate  := least(ty_rate, want_rate * 1.12);
  gross := p_dist * rate * (0.70 + 0.30 * p_load) * p_urgency * p_event;
  if p_cargo then gross := gross * (1 + boost); end if;
  return round(gross * 100)::bigint;          -- cents
end $$;

-- ---------- 5. what kind of airline this is ----------
create table if not exists aerovia.focuses (
  id text primary key, name text not null, ord int not null unique
);
create table if not exists aerovia.focus_effects (
  focus text not null references aerovia.focuses(id) on delete cascade,
  key   text not null,
  v     numeric not null,
  primary key (focus, key)
);
alter table aerovia.focuses enable row level security;
alter table aerovia.focus_effects enable row level security;

insert into aerovia.focuses (id, name, ord) values
  ('regional', 'Regional network', 0),
  ('freight',  'Freight division', 1),
  ('longhaul', 'Long haul',        2),
  ('charter',  'Charter and tours', 3),
  ('academy',  'Training airline', 4)
on conflict (id) do update set name = excluded.name, ord = excluded.ord;

insert into aerovia.focus_effects (focus, key, v) values
  ('regional', 'short',  0.16), ('regional', 'long', -0.12),
  ('freight',  'cargo',  0.17), ('freight',  'pax',  -0.07),
  ('longhaul', 'long',   0.22), ('longhaul', 'short',-0.14),
  ('charter',  'rush',   0.38), ('charter',  'cargo',-0.10),
  ('academy',  'xp',     0.13), ('academy',  'all',  -0.05)
on conflict (focus, key) do update set v = excluded.v;

alter table aerovia.airlines add column if not exists focus text references aerovia.focuses(id);
alter table aerovia.airlines add column if not exists focus_at timestamptz;

create or replace function aerovia.focus_gate() returns int
  language sql immutable parallel safe as $$ select 5 $$;
create or replace function aerovia.short_km() returns int
  language sql immutable parallel safe as $$ select 700 $$;
create or replace function aerovia.long_km() returns int
  language sql immutable parallel safe as $$ select 1800 $$;
-- Free the first time; after that it costs more the further you are.
create or replace function aerovia.focus_fee(p_level int) returns bigint
  language sql immutable parallel safe as $$ select (25000 * p_level * p_level)::bigint * 100 $$;

create or replace function aerovia.focus_fx(p_airline uuid, p_key text) returns numeric
language sql stable parallel safe as $$
  select coalesce((select fe.v from aerovia.airlines a
                     join aerovia.focus_effects fe on fe.focus = a.focus and fe.key = p_key
                    where a.id = p_airline), 0)
$$;

-- Mirrors focusPay() in src/sim.js.
create or replace function aerovia.focus_pay(p_pay bigint, p_airline uuid, p_dist int,
                                             p_cargo boolean, p_rush boolean)
returns bigint language sql stable parallel safe as $$
  select round(p_pay * greatest(0.25,
      1 + aerovia.focus_fx(p_airline, 'all')
        + case when p_cargo then aerovia.focus_fx(p_airline, 'cargo') else aerovia.focus_fx(p_airline, 'pax') end
        + case when p_dist < aerovia.short_km() then aerovia.focus_fx(p_airline, 'short')
               when p_dist >= aerovia.long_km() then aerovia.focus_fx(p_airline, 'long') else 0 end
        + case when p_rush then aerovia.focus_fx(p_airline, 'rush') else 0 end))::bigint
$$;

-- A training airline learns faster from the same flight.
create or replace function aerovia.flight_xp(p_dist int, p_airline uuid) returns int
language sql stable parallel safe as $$
  select round(greatest(12, round(p_dist / 3.0))
               * (1 + aerovia.lot_fx(p_airline, 'school'))
               * (1 + aerovia.focus_fx(p_airline, 'xp')))::int
$$;

alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund','contract','service','sale','crew','focus'));

-- ---------- 6. choosing one ----------
create or replace function public.aerovia_set_focus(p_focus text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  cur text; lvl int; bal bigint; fee bigint; nm text;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  select name into nm from aerovia.focuses where id = p_focus;
  if nm is null then raise exception 'Unknown focus.' using errcode = '22023'; end if;
  select a.focus, aerovia.level_of(a.xp), a.cash into cur, lvl, bal
    from aerovia.airlines a where a.id = a_id for update;
  if lvl < aerovia.focus_gate() then
    raise exception 'Needs level %.', aerovia.focus_gate() using errcode = 'P0001';
  end if;
  if cur is not distinct from p_focus then
    raise exception 'That is already what your airline does.' using errcode = 'P0001';
  end if;
  fee := case when cur is null then 0 else aerovia.focus_fee(lvl) end;
  if fee > bal then raise exception 'Not enough cash.' using errcode = 'P0001'; end if;
  update aerovia.airlines set focus = p_focus, focus_at = now(), cash = cash - fee where id = a_id;
  if fee > 0 then
    insert into aerovia.ledger (airline_id, at, kind, amount, note)
         values (a_id, now(), 'focus', -fee, 'Became a ' || lower(nm));
  end if;
end $$;
revoke execute on function public.aerovia_set_focus(text) from public, anon;
grant execute on function public.aerovia_set_focus(text) to authenticated;

-- ---------- 7. the board, with what is going on priced in ----------
drop function if exists public.aerovia_board(int);
create function public.aerovia_board(p_radius int default 300)
returns table (
  offer_id text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, pay bigint, taken_by text, mine boolean,
  load double precision, urgency double precision, open_ms bigint, rival_ms bigint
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
                           aerovia.event_mult(o.from_code, o.to_code, o.cargo, o.open_ms)),
         coalesce(al.name, case when v.ms <= g then
           p.near[1 + floor(aerovia.rnd(aerovia.offer_seed(w, p.idx * aerovia.offers_per_airport() + i) # 26214) * cardinality(p.near))::int] end),
         (sc.airline_id = a_id), o.load, o.urgency, o.open_ms,
         case when sc.airline_id is null then v.ms end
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

-- ---------- 8. taking a job, at what it is really worth ----------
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
                              ty.id, o.cargo, coalesce(b_cargo,1),
                              aerovia.event_mult(o.from_code, o.to_code, o.cargo, o.open_ms));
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

-- ---------- 9. contract flights, which are priced by the contract ----------
-- An event does not move an agreed price, but what kind of airline you are
-- still does.
create or replace function public.aerovia_fly(p_id text, p_aircraft uuid)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline(); c record; ac record; ty record; cur record;
  b_fuel int; b_cargo int; b_hangar int; v_at text; v_go timestamptz := now(); v_home text;
  v_from text; v_to text; v_city text; d_from double precision; d_to double precision; v_ferry int;
  v_pay bigint; v_cost bigint; dur interval;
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
  if c.done + (select count(*) from aerovia.flights where airline_id = a_id and contract_id = p_id and not settled)
     >= aerovia.contract_tier(c.tier, 'legs') then
    raise exception 'All flights of this contract are booked.' using errcode = 'P0001';
  end if;

  dur := (((c.dist_km + v_ferry)::numeric / ty.speed_kmh) * 3600 * (1 - aerovia.lot_fx(a_id, 'weather')) + 1320
          + case when v_ferry > 0 then 900 else 0 end) * interval '1 second' / aerovia.time_scale();
  if v_go + dur > c.until then raise exception 'That flight would land after the deadline.' using errcode = 'P0001'; end if;

  select home into v_home from aerovia.airlines where id = a_id;
  v_pay  := aerovia.offer_pay(c.dist_km, 0.85, (1 + aerovia.contract_tier(c.tier, 'extra'))::double precision,
                              c.want_type, ty.id, c.cargo, coalesce(b_cargo,1), 1.0);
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

-- ---------- 10. the page learns what the airline is ----------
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
        select id, name, home, color, cash, xp, aerovia.level_of(xp) as level, next_reg, focus, focus_at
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
    'crew', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select k.id, k.role, k.name, k.age, k.xp, k.legs, k.aircraft_id, k.training_until, k.course,
               k.courses_done, k.hired_at
          from aerovia.crew k where k.airline_id = a_id and k.left_at is null
         order by k.role, k.hired_at) x),
    'hired', (select coalesce(jsonb_agg(candidate_id), '[]'::jsonb) from aerovia.crew
               where airline_id = a_id and candidate_id is not null
                 and split_part(candidate_id, ':', 1)::bigint = floor(aerovia.game_ms() / aerovia.crew_window_ms())),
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

-- ---------- what a scheduler may choose from ----------
-- The one from 0016, now with the pay a player gets for the same job: the
-- event at either end and what kind of airline this is.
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
                                            aerovia.event_mult(o.from_code, o.to_code, o.cargo, o.open_ms)),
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
     and y.pay > y.base + y.worn
   order by (y.pay - y.base - y.worn) / y.dur desc, o.offer_id collate "C" $$;
revoke execute on function aerovia.sched_pick(uuid, text, numeric, text, bigint, int, int) from public, anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> 0020_events.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0020_events.sql — the event calendar, server side.
--
-- Stage E0 of docs/EVENTS_DESIGN.md. This migration adds no gameplay: it
-- adds the calendar the generator will later read, the resolution rule
-- that decides what an event does to a number, and two columns on
-- flights so every payment can say which event priced it.
--
-- Every entry seeded here is a DRAFT (live = false). The resolver returns
-- the neutral result for every airport at every time, so no existing
-- quote moves by a cent. Making an entry live is a later, separate
-- decision with its own gate.
--
-- Mirrors src/events.js exactly. scripts/check-parity.mjs asserts that.
-- A disagreement between the two would make the browser and the server
-- price the same offer differently, and every accept would be rejected.
-- =====================================================================

-- ---------- the calendar ----------

create table if not exists aerovia.events (
  id       text primary key,
  v        int  not null,                       -- entry shape version
  title    text not null,
  blurb    text not null default '',
  -- scope: 'world' touches everywhere; 'country' and 'airport' read their
  -- list from scope_keys. A country code or airport code that does not
  -- exist is caught by scripts/check-events.mjs, not discovered live.
  scope    text not null check (scope in ('world','country','airport')),
  scope_keys text[] not null default '{}',
  product  text not null check (product in ('pax','cargo','both')),
  -- real UTC, not game time: a player's week is a real week
  starts_at timestamptz not null,
  ends_at   timestamptz not null,
  demand   numeric not null default 1,          -- multiplier, clamped on read
  price    numeric not null default 0,          -- uplift 0..cap, clamped on read
  reward   text,
  live     boolean not null default false,
  constraint events_window check (ends_at > starts_at)
);
create index if not exists events_window_idx on aerovia.events (starts_at, ends_at) where live;

-- Readable by anyone: the calendar is public information, and a client
-- that cannot see a window cannot show a countdown for it.
alter table aerovia.events enable row level security;
drop policy if exists events_read on aerovia.events;
create policy events_read on aerovia.events for select using (true);
grant select on aerovia.events to anon, authenticated;

-- ---------- constants, mirrored from src/events.js ----------

create or replace function aerovia.event_calendar_version() returns int
  language sql immutable parallel safe as $$ select 1 $$;

create or replace function aerovia.event_demand_min() returns numeric
  language sql immutable parallel safe as $$ select 0.8::numeric $$;

create or replace function aerovia.event_demand_max() returns numeric
  language sql immutable parallel safe as $$ select 1.6::numeric $$;

create or replace function aerovia.event_price_max() returns numeric
  language sql immutable parallel safe as $$ select 0.20::numeric $$;

create or replace function aerovia.event_clamp_demand(x numeric) returns numeric
  language sql immutable parallel safe as $$
  select least(aerovia.event_demand_max(), greatest(aerovia.event_demand_min(), x))
$$;

create or replace function aerovia.event_clamp_price(x numeric) returns numeric
  language sql immutable parallel safe as $$
  select least(aerovia.event_price_max(), greatest(0::numeric, x))
$$;

-- ---------- which events are running ----------
-- Half-open window [starts_at, ends_at), matching runningAt() in the
-- browser, so an event that ends at midnight and one that starts there
-- never both apply.

create or replace function aerovia.events_running(at timestamptz default now(), drafts boolean default false)
returns setof aerovia.events language sql stable parallel safe as $$
  select * from aerovia.events e
   where (e.live or drafts) and at >= e.starts_at and at < e.ends_at
   order by e.id
$$;

create or replace function aerovia.event_covers(e aerovia.events, p_code text)
returns boolean language sql stable parallel safe as $$
  select case e.scope
    when 'world'   then true
    when 'airport' then p_code = any (e.scope_keys)
    else exists (select 1 from aerovia.airports a
                  where a.code = p_code and a.cc = any (e.scope_keys))
  end
$$;

create or replace function aerovia.event_product_matches(e aerovia.events, p_product text)
returns boolean language sql immutable parallel safe as $$
  select e.product = 'both' or p_product = 'both' or e.product = p_product
$$;

-- ---------- the resolution rule ----------
-- Two overlapping events must not multiply. Per component the single
-- largest deviation from neutral wins: +35% demand beside +25% demand is
-- +35%, never +69%. Same rule as modifiers() in src/events.js.

create or replace function aerovia.event_demand_at(p_code text, p_product text, at timestamptz default now())
returns numeric language sql stable parallel safe as $$
  select coalesce((
    select aerovia.event_clamp_demand(e.demand)
      from aerovia.events_running(at) e
     where aerovia.event_covers(e, p_code) and aerovia.event_product_matches(e, p_product)
     order by abs(aerovia.event_clamp_demand(e.demand) - 1) desc, e.id
     limit 1), 1::numeric)
$$;

create or replace function aerovia.event_price_at(p_code text, p_product text, at timestamptz default now())
returns numeric language sql stable parallel safe as $$
  select coalesce((
    select aerovia.event_clamp_price(e.price)
      from aerovia.events_running(at) e
     where aerovia.event_covers(e, p_code) and aerovia.event_product_matches(e, p_product)
     order by aerovia.event_clamp_price(e.price) desc, e.id
     limit 1), 0::numeric)
$$;

-- Which event gets the credit on a flight: the first by id among those
-- that apply, matching provenance() in the browser.
create or replace function aerovia.event_at(p_code text, p_product text, at timestamptz default now())
returns text language sql stable parallel safe as $$
  select e.id from aerovia.events_running(at) e
   where aerovia.event_covers(e, p_code) and aerovia.event_product_matches(e, p_product)
   order by e.id limit 1
$$;

-- ---------- provenance on a flight ----------
-- A payment must stay reconstructable years later, so a flight records
-- the event that priced it and the version of the rules in force. Filled
-- by a trigger rather than by editing the accept functions: there are six
-- of them across five migrations, and none of their logic changes here.
-- While every entry is a draft this writes nulls.

alter table aerovia.flights add column if not exists event_id      text;
alter table aerovia.flights add column if not exists event_version int;

create or replace function aerovia.stamp_flight_event() returns trigger
language plpgsql as $$
begin
  if new.event_id is null then
    new.event_id := aerovia.event_at(new.from_code, 'both', now());
    if new.event_id is not null then
      new.event_version := aerovia.event_calendar_version();
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists flights_stamp_event on aerovia.flights;
create trigger flights_stamp_event before insert on aerovia.flights
  for each row execute function aerovia.stamp_flight_event();

-- ---------- seed: the starter set, all drafts ----------
-- Mirrors the EVENTS array in src/events.js entry for entry.

insert into aerovia.events (id, v, title, blurb, scope, scope_keys, product, starts_at, ends_at, demand, price, reward, live) values
  ('summer-coast-2027',   1, 'Summer coast',           'Leisure traffic to the southern coast and the islands.',
   'country', '{ES,PT,IT,GR,HR,MT}', 'pax',   '2027-07-02T00:00:00Z', '2027-07-12T00:00:00Z', 1.35, 0.12, 'summer-coast-2027',   false),
  ('parcel-peak-2027',    1, 'Parcel peak',            'Everybody ships at once and the freight board fills up.',
   'world',   '{}',                  'cargo', '2027-12-06T00:00:00Z', '2027-12-13T00:00:00Z', 1.30, 0.10, 'parcel-peak-2027',    false),
  ('airport-opening-kef', 1, 'Reykjavik opening week', 'A quiet airport wants its first scheduled services.',
   'airport', '{KEF}',               'both',  '2027-03-08T00:00:00Z', '2027-03-13T00:00:00Z', 1.50, 0.15, 'first-service-kef',   false),
  ('air-show-fra-2027',   1, 'Frankfurt air show',     'Charters in, spectators out, stands at a premium.',
   'airport', '{FRA}',               'pax',   '2027-09-14T00:00:00Z', '2027-09-19T00:00:00Z', 1.40, 0.15, 'air-show-2027',       false),
  ('relief-airlift-2027', 1, 'Relief airlift',         'A cooperative goal: tonnes delivered into the region.',
   'country', '{GR,TR,BG,AL,MK}',    'cargo', '2027-05-10T00:00:00Z', '2027-05-17T00:00:00Z', 1.25, 0.08, 'relief-airlift-2027', false)
on conflict (id) do update set
  v = excluded.v, title = excluded.title, blurb = excluded.blurb,
  scope = excluded.scope, scope_keys = excluded.scope_keys, product = excluded.product,
  starts_at = excluded.starts_at, ends_at = excluded.ends_at,
  demand = excluded.demand, price = excluded.price, reward = excluded.reward, live = excluded.live;

-- >>>>>>>>>>>>>>>>>>>> 0021_popups.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0021_popups.sql — pop-up events, server side.
--
-- Stage E1 of docs/EVENTS_DESIGN.md, generator half. A pop-up is one
-- short-lived job offered to one airline. Nothing is stored: the airline
-- and the window are the seed, and this file regenerates the job the
-- same way src/sim.js buildPopup() does.
--
-- WHERE IT LEAVES FROM IS NOT IN THE SEED. The seed decides what the job
-- is; the origin is any airport where that airline actually has an idle
-- aircraft, which aerovia.popup_origin_ok() checks against the fleet
-- rows. A client asking for an airport it has nobody at gets nothing,
-- however it built the id. That is the trust boundary, same as the slot
-- board: the server never reads the client's numbers.
--
-- The accept path is deliberately NOT here. Booking a pop-up has to run
-- the same range, turnaround, funds and stand checks as an ordinary
-- accept, and those live in aerovia.accept_offer(); extending it is its
-- own change with its own tests. Until then nothing can claim a pop-up,
-- and the browser flag (Events.POPUP.enabled) is off.
-- =====================================================================

-- ---------- constants, mirrored from src/events.js ----------

create or replace function aerovia.popup_window_ms() returns bigint
  language sql immutable parallel safe as $$ select (12 * 60 * 60000)::bigint $$;

create or replace function aerovia.popup_life_ms() returns bigint
  language sql immutable parallel safe as $$ select (6 * 60 * 60000)::bigint $$;

create or replace function aerovia.popup_chance() returns numeric
  language sql immutable parallel safe as $$ select 0.55::numeric $$;

create or replace function aerovia.popup_premium_max() returns numeric
  language sql immutable parallel safe as $$ select 0.40::numeric $$;

create or replace function aerovia.popup_premium_min() returns numeric
  language sql immutable parallel safe as $$ select 0.15::numeric $$;

-- kind table, in the order src/events.js lists them: the seed picks by index
create or replace function aerovia.popup_kind(i int) returns text
  language sql immutable parallel safe as $$
  select (array['charter','positioning','freight','survey'])[i + 1]
$$;

create or replace function aerovia.popup_kind_pool(k text) returns int
  language sql immutable parallel safe as $$
  -- -1 means "fly toward home", 0 means "anywhere in the world"
  select case k when 'charter' then 8 when 'positioning' then -1
                when 'freight' then 60 when 'survey' then 0 end
$$;

create or replace function aerovia.popup_kind_cargo(k text) returns boolean
  language sql immutable parallel safe as $$ select k = 'freight' $$;

create or replace function aerovia.popup_kind_lift(k text) returns numeric
  language sql immutable parallel safe as $$
  select case k when 'charter' then 1.00 when 'positioning' then 0.55
                when 'freight' then 0.85 when 'survey' then 0.70 end::numeric
$$;

-- ---------- the seed ----------
-- Folds the characters of the airline key through h32, exactly as
-- Events.airlineSeed() does in the browser. The key is the airline uuid
-- online; local play uses its carrier name and never reaches this file.

create or replace function aerovia.airline_seed(p_key text)
returns bigint language plpgsql immutable parallel safe as $$
declare h bigint := 2654435761;      -- 0x9e3779b1
        i int;
begin
  for i in 1 .. length(p_key) loop
    h := aerovia.h32((h # ascii(substr(p_key, i, 1))) & 4294967295);
  end loop;
  return h & 4294967295;
end
$$;

-- Same shape as the slot board's seed: two 32-bit multiplies done in
-- numeric, because a 32-bit value times a 32-bit constant overflows
-- bigint near the top of the range.
create or replace function aerovia.popup_seed(p_key text, p_win bigint)
returns bigint language sql immutable parallel safe as $$
  select mod(aerovia.airline_seed(p_key)::numeric * 2246822519, 4294967296)::bigint   -- 0x85ebca77
       # mod(p_win::numeric * 3266489917, 4294967296)::bigint                         -- 0xc2b2ae3d
$$;

create or replace function aerovia.popup_window(at timestamptz default now())
returns bigint language sql stable parallel safe as $$
  select floor(aerovia.game_ms(at) / aerovia.popup_window_ms())::bigint
$$;

-- ---------- eligibility ----------
-- An airport counts as an origin when the airline has an aircraft
-- standing on it: not airborne, and nothing booked next.

create or replace function aerovia.popup_origin_ok(p_airline uuid, p_code text, at timestamptz default now())
returns boolean language sql stable parallel safe as $$
  select exists (
    select 1 from aerovia.aircraft ac
     where ac.airline_id = p_airline
       and ac.at_code = p_code
       and ac.free_at <= at
       and not exists (select 1 from aerovia.flights f
                        where f.aircraft_id = ac.id and not f.settled))
$$;

-- ---------- the generator ----------
-- Mirrors buildPopup() step for step. Returns no row for a quiet window
-- or an airport that does not exist.

create or replace function aerovia.popup(p_key text, p_win bigint, p_code text, p_home text)
returns table (
  popup_id   text,
  kind       text,
  from_code  text,
  to_code    text,
  dist_km    int,
  cargo      boolean,
  want_type  text,
  load       numeric,
  premium    numeric,
  open_ms    bigint,
  expires_ms bigint
) language plpgsql stable parallel safe as $$
declare seed bigint;
        k    text;
        pool int;
        have int;
        b    text;
        d    double precision;
        prem numeric;
        open_at bigint;
        a_lat double precision; a_lon double precision;
        b_lat double precision; b_lon double precision;
begin
  select lat, lon into a_lat, a_lon from aerovia.airports where code = p_code;
  if not found then return; end if;

  seed := aerovia.popup_seed(p_key, p_win);
  if aerovia.rnd(seed # 3585) >= aerovia.popup_chance() then return; end if;   -- 0x0e01

  k    := aerovia.popup_kind(floor(aerovia.rnd(seed # 3586) * 4)::int);        -- 0x0e02
  pool := aerovia.popup_kind_pool(k);

  if pool = -1 then                                                            -- toward home
    b := p_home;
  elsif pool = 0 then                                                          -- anywhere
    b := aerovia.pick_airport(seed # 3587, 2);
  else
    select count(*) into have from aerovia.near nr where nr.from_code = p_code;
    select nr.to_code into b from aerovia.near nr
     where nr.from_code = p_code
       and nr.rank = floor(aerovia.rnd(seed # 3588) * least(pool, have))::int;
  end if;

  if b is null or b = p_code then
    select nr.to_code into b from aerovia.near nr where nr.from_code = p_code and nr.rank = 0;
  end if;
  select lat, lon into b_lat, b_lon from aerovia.airports where code = b;
  if not found then return; end if;
  d := aerovia.gc_km(a_lat, a_lon, b_lat, b_lon);
  if d < aerovia.min_hop_km() then
    select nr.to_code into b from aerovia.near nr where nr.from_code = p_code and nr.rank = 0;
    select lat, lon into b_lat, b_lon from aerovia.airports where code = b;
    d := aerovia.gc_km(a_lat, a_lon, b_lat, b_lon);
  end if;

  prem := least(aerovia.popup_premium_max(),
                (aerovia.popup_premium_min()
                 + aerovia.rnd(seed # 3589)                                    -- 0x0e05
                   * (aerovia.popup_premium_max() - aerovia.popup_premium_min()))
                * aerovia.popup_kind_lift(k));

  open_at := p_win * aerovia.popup_window_ms()
             + floor(aerovia.rnd(seed # 3590) * aerovia.popup_window_ms() * 0.5)::bigint;

  return query select
    'p' || p_win,
    k,
    p_code,
    b,
    round(d)::int,
    aerovia.popup_kind_cargo(k),
    -- the class the job is sized for, same ladder as aerovia.offer()
    case
      when d < 700  then case when aerovia.popup_kind_cargo(k) then 'dh8f' else 'at72' end
      when d < 1800 then case when aerovia.popup_kind_cargo(k) then 'dh8f' else 'e190' end
      else               case when aerovia.popup_kind_cargo(k) then 'b75f' else 'a20n' end
    end,
    (0.62 + aerovia.rnd(seed # 3591) * 0.33)::numeric,                         -- 0x0e07
    prem,
    open_at,
    open_at + aerovia.popup_life_ms();
end
$$;

-- ---------- claims ----------
-- One pop-up per airline per window, and the primary key is the whole
-- guarantee — the same trick slot_claims uses. The window is part of the
-- key, so two tabs racing to take the same pop-up resolve in the index.

create table if not exists aerovia.popup_claims (
  airline_id uuid   not null references aerovia.airlines(id) on delete cascade,
  win        bigint not null,
  popup_id   text   not null,
  from_code  text   not null references aerovia.airports(code),
  claimed_at timestamptz not null default now(),
  primary key (airline_id, win)
);
create index if not exists popup_claims_airline_idx on aerovia.popup_claims (airline_id, claimed_at desc);

alter table aerovia.popup_claims enable row level security;
drop policy if exists popup_claims_read on aerovia.popup_claims;
create policy popup_claims_read on aerovia.popup_claims
  for select using (airline_id = aerovia.my_airline());
grant select on aerovia.popup_claims to authenticated;

-- A declined pop-up does not come back. Declining is free: no penalty,
-- no reputation, nothing recorded but the fact that you said no.
create table if not exists aerovia.popup_declines (
  airline_id uuid   not null references aerovia.airlines(id) on delete cascade,
  win        bigint not null,
  at         timestamptz not null default now(),
  primary key (airline_id, win)
);
alter table aerovia.popup_declines enable row level security;
drop policy if exists popup_declines_read on aerovia.popup_declines;
create policy popup_declines_read on aerovia.popup_declines
  for select using (airline_id = aerovia.my_airline());
grant select on aerovia.popup_declines to authenticated;

create or replace function public.aerovia_popup_decline(p_win bigint)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline();
begin
  if a_id is null then raise exception 'no airline'; end if;
  insert into aerovia.popup_declines (airline_id, win) values (a_id, p_win)
  on conflict do nothing;
end
$$;
revoke all on function public.aerovia_popup_decline(bigint) from public;
grant execute on function public.aerovia_popup_decline(bigint) to authenticated;

-- What the browser asks for: the pop-up on offer right now, if any, from
-- an airport this airline really has an aircraft standing on. Returns no
-- row once it has been claimed or declined.
create or replace function public.aerovia_popup(at timestamptz default now())
returns table (
  popup_id text, kind text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, load numeric, premium numeric,
  open_ms bigint, expires_ms bigint
) language plpgsql stable security definer set search_path = aerovia, public as $$
declare a     aerovia.airlines%rowtype;
        w     bigint := aerovia.popup_window(at);
        stands text[];
        pick  text;
        gnow  bigint := aerovia.game_ms(at);
begin
  select * into a from aerovia.airlines where id = aerovia.my_airline();
  if not found then return; end if;
  if exists (select 1 from aerovia.popup_claims   c where c.airline_id = a.id and c.win = w)
  or exists (select 1 from aerovia.popup_declines d where d.airline_id = a.id and d.win = w)
  then return; end if;

  select array_agg(distinct ac.at_code order by ac.at_code) into stands
    from aerovia.aircraft ac
   where ac.airline_id = a.id and ac.at_code is not null and ac.free_at <= at
     and not exists (select 1 from aerovia.flights f
                      where f.aircraft_id = ac.id and not f.settled);
  if stands is null or array_length(stands, 1) = 0 then return; end if;

  pick := stands[1 + (floor(aerovia.rnd(aerovia.popup_seed(a.id::text, w) # 3592)
                            * array_length(stands, 1))::int % array_length(stands, 1))];

  return query
    select p.* from aerovia.popup(a.id::text, w, pick, a.home) p
     where gnow >= p.open_ms and gnow < p.expires_ms;
end
$$;
revoke all on function public.aerovia_popup(timestamptz) from public;
grant execute on function public.aerovia_popup(timestamptz) to authenticated;

-- >>>>>>>>>>>>>>>>>>>> 0022_signed_in_only_again.sql <<<<<<<<<<<<<<<<<<<<
-- =====================================================================
-- 0020_signed_in_only_again.sql — the same door, shut again.
--
-- Run it last, after 0019. Safe to run twice, and worth running again after
-- any later migration. It changes no data and no rule of the game.
--
-- 0017 to 0019 add functions, and on Supabase every new function can be
-- called by a visitor who is not signed in until that right is taken away
-- (see 0015 for why). This repeats what 0015 does, word for word, so the
-- new ones are for signed-in players only as well.
-- scripts/check-parity.mjs fails if a function is left open.
-- =====================================================================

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

-- >>>>>>>>>>>>>>>>>>>> 0024_counted_payload.sql <<<<<<<<<<<<<<<<<<<<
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
