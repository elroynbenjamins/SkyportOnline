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
