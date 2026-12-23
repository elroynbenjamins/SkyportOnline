-- =====================================================================
-- 0014_popups.sql — pop-up events, server side.
--
-- Stage E1 of docs/EVENTS_DESIGN.md, generator half. A pop-up is one
-- short-lived job offered to one airline. Nothing is stored: the airline
-- and the window are the seed, and this file regenerates the job the
-- same way src/sim.js buildPopup() does.
--
-- WHERE IT LEAVES FROM IS NOT IN THE SEED. The seed decides what the job
-- is; the origin is any airport where that airline actually has an idle
-- aircraft, which aerovia.popup_origin_ok() checks against the fleet
-- rows. A client asking for an airport it has nobody at gets nothing,
-- however it built the id. That is the trust boundary, same as the slot
-- board: the server never reads the client's numbers.
--
-- The accept path is deliberately NOT here. Booking a pop-up has to run
-- the same range, turnaround, funds and stand checks as an ordinary
-- accept, and those live in aerovia.accept_offer(); extending it is its
-- own change with its own tests. Until then nothing can claim a pop-up,
-- and the browser flag (Events.POPUP.enabled) is off.
-- =====================================================================

-- ---------- constants, mirrored from src/events.js ----------

create or replace function aerovia.popup_window_ms() returns bigint
  language sql immutable parallel safe as $$ select (12 * 60 * 60000)::bigint $$;

create or replace function aerovia.popup_life_ms() returns bigint
  language sql immutable parallel safe as $$ select (6 * 60 * 60000)::bigint $$;

create or replace function aerovia.popup_chance() returns numeric
  language sql immutable parallel safe as $$ select 0.55::numeric $$;

create or replace function aerovia.popup_premium_max() returns numeric
  language sql immutable parallel safe as $$ select 0.40::numeric $$;

create or replace function aerovia.popup_premium_min() returns numeric
  language sql immutable parallel safe as $$ select 0.15::numeric $$;

-- kind table, in the order src/events.js lists them: the seed picks by index
create or replace function aerovia.popup_kind(i int) returns text
  language sql immutable parallel safe as $$
  select (array['charter','positioning','freight','survey'])[i + 1]
$$;

create or replace function aerovia.popup_kind_pool(k text) returns int
  language sql immutable parallel safe as $$
  -- -1 means "fly toward home", 0 means "anywhere in the world"
  select case k when 'charter' then 8 when 'positioning' then -1
                when 'freight' then 60 when 'survey' then 0 end
$$;

create or replace function aerovia.popup_kind_cargo(k text) returns boolean
  language sql immutable parallel safe as $$ select k = 'freight' $$;

create or replace function aerovia.popup_kind_lift(k text) returns numeric
  language sql immutable parallel safe as $$
  select case k when 'charter' then 1.00 when 'positioning' then 0.55
                when 'freight' then 0.85 when 'survey' then 0.70 end::numeric
$$;

-- ---------- the seed ----------
-- Folds the characters of the airline key through h32, exactly as
-- Events.airlineSeed() does in the browser. The key is the airline uuid
-- online; local play uses its carrier name and never reaches this file.

create or replace function aerovia.airline_seed(p_key text)
returns bigint language plpgsql immutable parallel safe as $$
declare h bigint := 2654435761;      -- 0x9e3779b1
        i int;
begin
  for i in 1 .. length(p_key) loop
    h := aerovia.h32((h # ascii(substr(p_key, i, 1))) & 4294967295);
  end loop;
  return h & 4294967295;
end
$$;

-- Same shape as the slot board's seed: two 32-bit multiplies done in
-- numeric, because a 32-bit value times a 32-bit constant overflows
-- bigint near the top of the range.
create or replace function aerovia.popup_seed(p_key text, p_win bigint)
returns bigint language sql immutable parallel safe as $$
  select mod(aerovia.airline_seed(p_key)::numeric * 2246822519, 4294967296)::bigint   -- 0x85ebca77
       # mod(p_win::numeric * 3266489917, 4294967296)::bigint                         -- 0xc2b2ae3d
$$;

create or replace function aerovia.popup_window(at timestamptz default now())
returns bigint language sql stable parallel safe as $$
  select floor(aerovia.game_ms(at) / aerovia.popup_window_ms())::bigint
$$;

-- ---------- eligibility ----------
-- An airport counts as an origin when the airline has an aircraft
-- standing on it: not airborne, and nothing booked next.

create or replace function aerovia.popup_origin_ok(p_airline uuid, p_code text, at timestamptz default now())
returns boolean language sql stable parallel safe as $$
  select exists (
    select 1 from aerovia.aircraft ac
     where ac.airline_id = p_airline
       and ac.at_code = p_code
       and ac.free_at <= at
       and not exists (select 1 from aerovia.flights f
                        where f.aircraft_id = ac.id and not f.settled))
$$;

-- ---------- the generator ----------
-- Mirrors buildPopup() step for step. Returns no row for a quiet window
-- or an airport that does not exist.

create or replace function aerovia.popup(p_key text, p_win bigint, p_code text, p_home text)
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
        prem numeric;
        open_at bigint;
        a_lat double precision; a_lon double precision;
        b_lat double precision; b_lon double precision;
begin
  select lat, lon into a_lat, a_lon from aerovia.airports where code = p_code;
  if not found then return; end if;

  seed := aerovia.popup_seed(p_key, p_win);
  if aerovia.rnd(seed # 3585) >= aerovia.popup_chance() then return; end if;   -- 0x0e01

  k    := aerovia.popup_kind(floor(aerovia.rnd(seed # 3586) * 4)::int);        -- 0x0e02
  pool := aerovia.popup_kind_pool(k);

  if pool = -1 then                                                            -- toward home
    b := p_home;
  elsif pool = 0 then                                                          -- anywhere
    b := aerovia.pick_airport(seed # 3587, 2);
  else
    select count(*) into have from aerovia.near nr where nr.from_code = p_code;
    select nr.to_code into b from aerovia.near nr
     where nr.from_code = p_code
       and nr.rank = floor(aerovia.rnd(seed # 3588) * least(pool, have))::int;
  end if;

  if b is null or b = p_code then
    select nr.to_code into b from aerovia.near nr where nr.from_code = p_code and nr.rank = 0;
  end if;
  select lat, lon into b_lat, b_lon from aerovia.airports where code = b;
  if not found then return; end if;
  d := aerovia.gc_km(a_lat, a_lon, b_lat, b_lon);
  if d < aerovia.min_hop_km() then
    select nr.to_code into b from aerovia.near nr where nr.from_code = p_code and nr.rank = 0;
    select lat, lon into b_lat, b_lon from aerovia.airports where code = b;
    d := aerovia.gc_km(a_lat, a_lon, b_lat, b_lon);
  end if;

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

-- ---------- claims ----------
-- One pop-up per airline per window, and the primary key is the whole
-- guarantee — the same trick slot_claims uses. The window is part of the
-- key, so two tabs racing to take the same pop-up resolve in the index.

create table if not exists aerovia.popup_claims (
  airline_id uuid   not null references aerovia.airlines(id) on delete cascade,
  win        bigint not null,
  popup_id   text   not null,
  from_code  text   not null references aerovia.airports(code),
  claimed_at timestamptz not null default now(),
  primary key (airline_id, win)
);
create index if not exists popup_claims_airline_idx on aerovia.popup_claims (airline_id, claimed_at desc);

alter table aerovia.popup_claims enable row level security;
drop policy if exists popup_claims_read on aerovia.popup_claims;
create policy popup_claims_read on aerovia.popup_claims
  for select using (airline_id = aerovia.my_airline());
grant select on aerovia.popup_claims to authenticated;

-- A declined pop-up does not come back. Declining is free: no penalty,
-- no reputation, nothing recorded but the fact that you said no.
create table if not exists aerovia.popup_declines (
  airline_id uuid   not null references aerovia.airlines(id) on delete cascade,
  win        bigint not null,
  at         timestamptz not null default now(),
  primary key (airline_id, win)
);
alter table aerovia.popup_declines enable row level security;
drop policy if exists popup_declines_read on aerovia.popup_declines;
create policy popup_declines_read on aerovia.popup_declines
  for select using (airline_id = aerovia.my_airline());
grant select on aerovia.popup_declines to authenticated;

create or replace function public.aerovia_popup_decline(p_win bigint)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline();
begin
  if a_id is null then raise exception 'no airline'; end if;
  insert into aerovia.popup_declines (airline_id, win) values (a_id, p_win)
  on conflict do nothing;
end
$$;
revoke all on function public.aerovia_popup_decline(bigint) from public;
grant execute on function public.aerovia_popup_decline(bigint) to authenticated;

-- What the browser asks for: the pop-up on offer right now, if any, from
-- an airport this airline really has an aircraft standing on. Returns no
-- row once it has been claimed or declined.
create or replace function public.aerovia_popup(at timestamptz default now())
returns table (
  popup_id text, kind text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, load numeric, premium numeric,
  open_ms bigint, expires_ms bigint
) language plpgsql stable security definer set search_path = aerovia, public as $$
declare a     aerovia.airlines%rowtype;
        w     bigint := aerovia.popup_window(at);
        stands text[];
        pick  text;
        gnow  bigint := aerovia.game_ms(at);
begin
  select * into a from aerovia.airlines where id = aerovia.my_airline();
  if not found then return; end if;
  if exists (select 1 from aerovia.popup_claims   c where c.airline_id = a.id and c.win = w)
  or exists (select 1 from aerovia.popup_declines d where d.airline_id = a.id and d.win = w)
  then return; end if;

  select array_agg(distinct ac.at_code order by ac.at_code) into stands
    from aerovia.aircraft ac
   where ac.airline_id = a.id and ac.at_code is not null and ac.free_at <= at
     and not exists (select 1 from aerovia.flights f
                      where f.aircraft_id = ac.id and not f.settled);
  if stands is null or array_length(stands, 1) = 0 then return; end if;

  pick := stands[1 + (floor(aerovia.rnd(aerovia.popup_seed(a.id::text, w) # 3592)
                            * array_length(stands, 1))::int % array_length(stands, 1))];

  return query
    select p.* from aerovia.popup(a.id::text, w, pick, a.home) p
     where gnow >= p.open_ms and gnow < p.expires_ms;
end
$$;
revoke all on function public.aerovia_popup(timestamptz) from public;
grant execute on function public.aerovia_popup(timestamptz) to authenticated;
