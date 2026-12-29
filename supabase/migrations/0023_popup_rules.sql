-- =====================================================================
-- 0023_popup_rules.sql — pop-ups an airline can actually fly.
--
-- Changes the generator of 0021 the way src/sim.js changed:
--   * only kinds the aircraft standing there can fly are drawn from
--     (range, a cargo shed and a hold, or seats)
--   * a positioning deal flies toward home or not at all; standing at home
--     it used to be swapped for a flight somewhere else
-- and what aerovia_popup() asks for: it leaves from an aircraft that is
-- really there (not sold, not grounded), trying the next airport when the
-- first has nothing for it.
--
-- Safe to run twice. There is still no accept path, so no airline, flight
-- or balance changes.
-- =====================================================================

-- Two more arguments, so the old four have to go first: keeping both would
-- make a call with four arguments ambiguous.
drop function if exists aerovia.popup(text, bigint, text, text);

-- p_pax_km and p_cargo_km are how far the aircraft standing at p_code can
-- take each sort of job, 0 where none can. Null means no limit.
create or replace function aerovia.popup(p_key text, p_win bigint, p_code text, p_home text,
                                         p_pax_km int default null, p_cargo_km int default null)
returns table (
  popup_id   text,
  kind       text,
  from_code  text,
  to_code    text,
  dist_km    int,
  cargo      boolean,
  want_type  text,
  load       numeric,
  premium    numeric,
  open_ms    bigint,
  expires_ms bigint
) language plpgsql stable parallel safe as $$
declare seed bigint;
        k    text;
        pool int;
        have int;
        b    text;
        d    double precision;
        reach int;
        prem numeric;
        open_at bigint;
        a_lat double precision; a_lon double precision;
        b_lat double precision; b_lon double precision;
        fit_k text[] := '{}';
        fit_b text[] := '{}';
        fit_d double precision[] := '{}';
        n int;
begin
  select lat, lon into a_lat, a_lon from aerovia.airports where code = p_code;
  if not found then return; end if;

  seed := aerovia.popup_seed(p_key, p_win);
  if aerovia.rnd(seed # 3585) >= aerovia.popup_chance() then return; end if;   -- 0x0e01

  for i in 0 .. 3 loop
    k    := aerovia.popup_kind(i);
    pool := aerovia.popup_kind_pool(k);
    b    := null;

    if pool = -1 then                                                          -- toward home, or not at all
      if p_home = p_code then continue; end if;
      b := p_home;
    else
      if pool = 0 then                                                         -- anywhere
        b := aerovia.pick_airport(seed # 3587, 2);
      else
        select count(*) into have from aerovia.near nr where nr.from_code = p_code;
        select nr.to_code into b from aerovia.near nr
         where nr.from_code = p_code
           and nr.rank = floor(aerovia.rnd(seed # 3588) * least(pool, have))::int;
      end if;
      if b is null or b = p_code
         or (select aerovia.gc_km(a_lat, a_lon, p.lat, p.lon) from aerovia.airports p where p.code = b)
            < aerovia.min_hop_km() then
        select nr.to_code into b from aerovia.near nr where nr.from_code = p_code and nr.rank = 0;
      end if;
    end if;

    select lat, lon into b_lat, b_lon from aerovia.airports where code = b;
    if not found then continue; end if;
    d := aerovia.gc_km(a_lat, a_lon, b_lat, b_lon);
    if d < aerovia.min_hop_km() then continue; end if;
    reach := case when aerovia.popup_kind_cargo(k) then p_cargo_km else p_pax_km end;
    if reach is not null and round(d)::int > reach then continue; end if;

    fit_k := fit_k || k;
    fit_b := fit_b || b;
    fit_d := fit_d || d;
  end loop;

  n := cardinality(fit_k);
  if n = 0 then return; end if;
  n := 1 + floor(aerovia.rnd(seed # 3586) * n)::int % n;                       -- 0x0e02
  k := fit_k[n];
  b := fit_b[n];
  d := fit_d[n];

  prem := least(aerovia.popup_premium_max(),
                (aerovia.popup_premium_min()
                 + aerovia.rnd(seed # 3589)                                    -- 0x0e05
                   * (aerovia.popup_premium_max() - aerovia.popup_premium_min()))
                * aerovia.popup_kind_lift(k));

  open_at := p_win * aerovia.popup_window_ms()
             + floor(aerovia.rnd(seed # 3590) * aerovia.popup_window_ms() * 0.5)::bigint;

  return query select
    'p' || p_win,
    k,
    p_code,
    b,
    round(d)::int,
    aerovia.popup_kind_cargo(k),
    -- the class the job is sized for, same ladder as aerovia.offer()
    case
      when d < 700  then case when aerovia.popup_kind_cargo(k) then 'dh8f' else 'at72' end
      when d < 1800 then case when aerovia.popup_kind_cargo(k) then 'dh8f' else 'e190' end
      else               case when aerovia.popup_kind_cargo(k) then 'b75f' else 'a20n' end
    end,
    (0.62 + aerovia.rnd(seed # 3591) * 0.33)::numeric,                         -- 0x0e07
    prem,
    open_at,
    open_at + aerovia.popup_life_ms();
end
$$;

-- What the browser asks for, as before. The airport is where an aircraft is
-- standing ready; the seed says which to look at first.
--
-- Unlike the browser it does not remember which airport it showed, so the
-- job can move when the fleet does. The accept path has to settle that.
create or replace function public.aerovia_popup(at timestamptz default now())
returns table (
  popup_id text, kind text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, load numeric, premium numeric,
  open_ms bigint, expires_ms bigint
) language plpgsql stable security definer set search_path = aerovia, public as $$
declare a      aerovia.airlines%rowtype;
        w      bigint := aerovia.popup_window(at);
        stands text[];
        here   text;
        start  int;
        n      int;
        pax_km int;
        cargo_km int;
        shed   int;
        gnow   bigint := aerovia.game_ms(at);
begin
  select * into a from aerovia.airlines where id = aerovia.my_airline();
  if not found then return; end if;
  if exists (select 1 from aerovia.popup_claims   c where c.airline_id = a.id and c.win = w)
  or exists (select 1 from aerovia.popup_declines d where d.airline_id = a.id and d.win = w)
  then return; end if;

  -- "C" order, which is how the browser sorts airport codes
  select array_agg(distinct ac.at_code collate "C" order by ac.at_code collate "C") into stands
    from aerovia.aircraft ac
   where ac.airline_id = a.id and ac.sold_at is null and ac.cond >= 15
     and ac.at_code is not null and ac.free_at <= at
     and not exists (select 1 from aerovia.flights f
                      where f.aircraft_id = ac.id and not f.settled);
  n := coalesce(cardinality(stands), 0);
  if n = 0 then return; end if;

  select b.level into shed from aerovia.buildings b where b.airline_id = a.id and b.building = 'cargo';
  start := floor(aerovia.rnd(aerovia.popup_seed(a.id::text, w) # 3592) * n)::int % n;

  for i in 0 .. n - 1 loop
    here := stands[1 + (start + i) % n];
    select coalesce(max(t.range_km) filter (where t.seats >= 1), 0),
           coalesce(max(t.range_km) filter (where t.cargo_t >= 2 and coalesce(shed, 1) >= 2), 0)
      into pax_km, cargo_km
      from aerovia.aircraft ac join aerovia.aircraft_types t on t.id = ac.type_id
     where ac.airline_id = a.id and ac.sold_at is null and ac.cond >= 15
       and ac.at_code = here and ac.free_at <= at
       and not exists (select 1 from aerovia.flights f
                        where f.aircraft_id = ac.id and not f.settled);
    if exists (select 1 from aerovia.popup(a.id::text, w, here, a.home, pax_km, cargo_km)) then
      return query
        select p.* from aerovia.popup(a.id::text, w, here, a.home, pax_km, cargo_km) p
         where gnow >= p.open_ms and gnow < p.expires_ms;
      return;
    end if;
  end loop;
end
$$;

-- Signed-in players only (see 0015). The dropped function took its rights
-- with it, and Postgres hands every new one to everybody.
revoke all on function aerovia.popup(text, bigint, text, text, int, int) from public, anon;
revoke all on function public.aerovia_popup(timestamptz) from public, anon;
grant execute on function public.aerovia_popup(timestamptz) to authenticated;
