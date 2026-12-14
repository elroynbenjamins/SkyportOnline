-- =====================================================================
-- 0007_clock_and_board_fixes.sql
--
-- Catch-up migration for a database created before these fixes. A fresh
-- install gets them from 0002 and 0006 directly and can skip this file.
--
-- Three bugs, all found by driving the live API the way a browser does.
-- Two are the same mistake: a quantity in GAME time used as REAL time.
-- The clock runs at 120x, so anything that forgets to divide is 120x out.
-- =====================================================================

-- 1. A market window was 900000 game-ms (15 game-min) = 7.5 REAL seconds,
--    so offers expired before a player could click them. 4 game-hours is
--    2 real minutes; the board shows two windows, so a slot is claimable
--    for 2-4 real minutes.
create or replace function aerovia.window_ms() returns bigint
  language sql immutable parallel safe as $$ select 14400000::bigint $$;

-- 2. turnaround() returned e.g. '45 minutes' and that interval was added
--    to aircraft.free_at, a REAL timestamptz. The ladder is in GAME
--    minutes, so a Do-228 sat on the ground 42 real minutes after a
--    29-second hop. Divide by the clock scale.
create or replace function aerovia.turnaround(p_level int) returns interval
  language sql stable as $$ select make_interval(secs =>
    (array[45,35,28,22,18])[greatest(1,least(5,p_level))] * 60.0
    / aerovia.time_scale()) $$;

-- 3. The board priced every offer as if the player flew the offer's
--    wanted type, advertising money their fleet could not earn: the board
--    said EUR 967.60 and the flight paid EUR 462.76. Price for the best
--    aircraft they actually own that can reach, and name it.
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

grant execute on function public.aerovia_board() to anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Player-facing rule violations used SQLSTATE 55006, and PostgREST
--    maps class 55 to HTTP 500, so "Freight needs a cargo shed." arrived
--    in the browser as an Internal Server Error. They are 400s (P0001).
--    The lost-slot race used 40001 (class 40, also 500); 23505 gives the
--    409 Conflict it actually is.
-- 5. found_airline reported a taken airline name as the raw constraint
--    text ('duplicate key value violates unique constraint
--    "airlines_name_key"'). It now checks the name and says so in words,
--    and validates the length and home airport the same way.
--
--    Both of those live in function bodies in 0003_rpc.sql. Every
--    statement in that file is `create or replace`, so the catch-up for
--    an existing database is simply to run it again:
--
--      psql "$DATABASE_URL" -f supabase/migrations/0003_rpc.sql
--
--    It is idempotent and touches no data.
-- ---------------------------------------------------------------------
