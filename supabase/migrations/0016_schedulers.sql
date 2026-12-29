-- =====================================================================
-- 0016_schedulers.sql — the Office does what it says, online as well.
--
-- Run it after 0015. Safe to run twice, and with flights in the air. If a later file has been run,
-- run every later one again afterwards, in order: they replace functions that
-- this one defines.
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
