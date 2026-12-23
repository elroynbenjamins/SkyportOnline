-- =====================================================================
-- 0015_signed_in_only.sql — a visitor who is not signed in can look, not act.
--
-- Run it after 0014. Safe to run twice. It changes no data and no rule of
-- the game: only who may call what.
--
-- Why it is needed. Earlier migrations took the right to run a function
-- away from "public", and some handed it to anon on purpose. On Supabase
-- that was never enough to close anything: the platform gives anon the
-- right to run every new function in schema public by itself, apart from
-- "public". So a visitor without a session could call every aerovia_
-- function. Each one answered "No airline for this account" and did
-- nothing, so nothing leaked and nothing changed. But the door should be
-- shut, not merely lead nowhere.
--
-- After this migration a visitor who is not signed in can still:
--   * read the four views (airports, aircraft types, live traffic, ranking)
--   * ask how many computer airlines there are, for the world behind the
--     sign-in screen
-- and nothing else, apart from the two harmless functions those views use.
-- A guest is signed in (role authenticated), so guests play exactly as
-- before.
-- =====================================================================

do $$
declare f record;
begin
  -- the API the browser talks to: every public.aerovia_ function
  for f in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'aerovia\_%' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
    if f.proname = 'aerovia_npc_count' then
      execute format('grant execute on function %s to anon', f.sig);
    end if;
  end loop;

  -- the inside of the game. What a signed-in player may run there stays as
  -- it is: the row policies of 0004 call aerovia.my_airline() as the player.
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'aerovia' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;

  -- A function inside a view runs with the rights of whoever reads the
  -- view. So the few that the visitors' views use stay open to them: today
  -- that is level_of (plain arithmetic) and my_airline (nobody, for a
  -- visitor). They are looked up, not listed, so this stays right when a
  -- view changes.
  for f in
    with recursive v(oid) as (
      select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and has_table_privilege('anon', c.oid, 'select')
         and c.relname in ('aerovia_airports', 'aerovia_aircraft_types', 'aerovia_live_traffic', 'aerovia_leaderboard')
      union
      select d.refobjid from v
        join pg_rewrite w on w.ev_class = v.oid
        join pg_depend d on d.objid = w.oid and d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_class'::regclass
        join pg_class c on c.oid = d.refobjid and c.relkind = 'v')
    select distinct p.oid::regprocedure as sig
      from v
      join pg_rewrite w on w.ev_class = v.oid
      join pg_depend d on d.objid = w.oid and d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_proc'::regclass
      join pg_proc p on p.oid = d.refobjid
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'aerovia'
  loop
    execute format('grant execute on function %s to anon', f.sig);
  end loop;
end $$;

-- And for functions added later. Supabase hands anon every new function in
-- these schemas; this takes that standing gift back, for functions made by
-- the role that runs this file (the one that runs every migration). A later
-- migration then only has to do what they all do already: revoke execute
-- from public, and grant it to authenticated.
alter default privileges in schema public  revoke execute on functions from anon;
alter default privileges in schema aerovia revoke execute on functions from anon;
