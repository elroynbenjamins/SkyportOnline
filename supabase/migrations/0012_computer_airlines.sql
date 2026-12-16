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
