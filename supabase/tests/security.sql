-- =====================================================================
-- security.sql — assert a browser client cannot cheat.
-- Run against a database with the migrations applied:
--   psql "$DB_URL" -f supabase/tests/security.sql
-- Every block below must report "blocked".
-- =====================================================================
\set ON_ERROR_STOP off

set role authenticated;

do $$ begin
  update aerovia.airlines set cash = 99999999999 where id = aerovia.my_airline();
  raise exception 'FAIL: cash update succeeded';
exception when insufficient_privilege then raise notice 'blocked: cash update';
end $$;

do $$ begin
  insert into aerovia.slot_claims (offer_id, airline_id) values ('1:1', aerovia.my_airline());
  raise exception 'FAIL: claim insert succeeded';
exception when insufficient_privilege then raise notice 'blocked: claim insert';
end $$;

do $$ begin
  update aerovia.buildings set level = 6 where airline_id = aerovia.my_airline();
  raise exception 'FAIL: building update succeeded';
exception when insufficient_privilege then raise notice 'blocked: building update';
end $$;

do $$ begin
  insert into aerovia.flights (airline_id, aircraft_id, from_code, to_code,
                               dist_km, depart_at, arrive_at, pay, cost)
  values (aerovia.my_airline(), (select id from aerovia.aircraft limit 1),
          'AMS','FCO',1297, now(), now() + interval '1 minute', 999999999, 0);
  raise exception 'FAIL: flight insert succeeded';
exception when insufficient_privilege then raise notice 'blocked: flight insert';
end $$;

-- replaying an offer id from an old window must be refused
do $$ begin
  perform aerovia.accept_slot('1:0', (select id from aerovia.aircraft limit 1));
  raise exception 'FAIL: stale offer accepted';
exception when others then raise notice 'blocked: stale offer (%)', sqlerrm;
end $$;

reset role;
