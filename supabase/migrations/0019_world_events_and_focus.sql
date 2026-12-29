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
language sql stable parallel safe set search_path = aerovia, public as $$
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
