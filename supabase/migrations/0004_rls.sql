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
