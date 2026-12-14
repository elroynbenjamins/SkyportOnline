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
  ('SNN', 'Shannon', 'IE', 52.7, -8.92, 2, 107)
on conflict (code) do update set city = excluded.city, lat = excluded.lat,
  lon = excluded.lon, weight = excluded.weight, idx = excluded.idx;

insert into aerovia.aircraft_types (id, name, cls, seats, cargo_t, speed_kmh, range_km, price, rate_per_km, burn_per_km, fee, min_level) values
  ('do228', 'Dornier 228', 'Turboprop', 18, 2.3, 380, 1100, 4500000, 2.2, 0.55, 90, 1),
  ('at72', 'ATR 72-600', 'Turboprop', 70, 7.5, 510, 1500, 19000000, 4.6, 1.15, 240, 3),
  ('dh8f', 'Dash 8-400F', 'Freighter', 0, 9, 560, 1800, 26000000, 5.2, 1.3, 270, 4),
  ('e190', 'Embraer E190', 'Regional', 100, 3, 820, 3300, 85000000, 8.4, 2.1, 520, 6),
  ('a20n', 'A320neo', 'Narrowbody', 180, 4.5, 830, 6300, 320000000, 13.5, 3.4, 900, 9),
  ('b75f', 'B757-200F', 'Freighter', 0, 32, 850, 5800, 240000000, 12, 3.1, 850, 11),
  ('a333', 'A330-300', 'Widebody', 290, 15, 870, 11000, 750000000, 21, 5.6, 1700, 14)
on conflict (id) do update set name = excluded.name, price = excluded.price,
  rate_per_km = excluded.rate_per_km, burn_per_km = excluded.burn_per_km;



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


