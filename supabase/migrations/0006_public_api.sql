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
