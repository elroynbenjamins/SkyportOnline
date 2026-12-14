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
