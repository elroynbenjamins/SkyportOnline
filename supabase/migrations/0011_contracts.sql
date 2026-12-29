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
-- Every ledger_kind_check lists all the kinds there are, later ones too, so
-- that running this file again does not trip over rows already written.
alter table aerovia.ledger drop constraint if exists ledger_kind_check;
alter table aerovia.ledger add constraint ledger_kind_check
  check (kind in ('flight','purchase','upgrade','grant','lot','rent','refund','contract','service','sale','crew','focus'));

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
