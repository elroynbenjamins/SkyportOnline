-- =====================================================================
-- 0018_personnel.sql — pilots, cabin crew and mechanics.
--
-- Run it after 0017. Safe to run twice. If a later file has been run,
-- run every later one again afterwards, in order: they replace functions that
-- this one defines.
-- Mirrors CREW_* in src/data.js and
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
-- Every ledger_kind_check lists all the kinds there are, later ones too, so
-- that running this file again does not trip over rows already written.
alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund','contract','service','sale','crew','focus'));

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

-- Only for airlines that have never had anybody: running this again must not
-- hand out free people for aircraft bought since.
do $$
declare a record;
begin
  for a in select id from aerovia.airlines x
            where not exists (select 1 from aerovia.crew k where k.airline_id = x.id) loop
    perform aerovia.staff_up(a.id);
  end loop;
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
