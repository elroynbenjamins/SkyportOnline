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
