-- =====================================================================
-- 0013_events.sql — the event calendar, server side.
--
-- Stage E0 of docs/EVENTS_DESIGN.md. This migration adds no gameplay: it
-- adds the calendar the generator will later read, the resolution rule
-- that decides what an event does to a number, and two columns on
-- flights so every payment can say which event priced it.
--
-- Every entry seeded here is a DRAFT (live = false). The resolver returns
-- the neutral result for every airport at every time, so no existing
-- quote moves by a cent. Making an entry live is a later, separate
-- decision with its own gate.
--
-- Mirrors src/events.js exactly. scripts/check-parity.mjs asserts that.
-- A disagreement between the two would make the browser and the server
-- price the same offer differently, and every accept would be rejected.
-- =====================================================================

-- ---------- the calendar ----------

create table if not exists aerovia.events (
  id       text primary key,
  v        int  not null,                       -- entry shape version
  title    text not null,
  blurb    text not null default '',
  -- scope: 'world' touches everywhere; 'country' and 'airport' read their
  -- list from scope_keys. A country code or airport code that does not
  -- exist is caught by scripts/check-events.mjs, not discovered live.
  scope    text not null check (scope in ('world','country','airport')),
  scope_keys text[] not null default '{}',
  product  text not null check (product in ('pax','cargo','both')),
  -- real UTC, not game time: a player's week is a real week
  starts_at timestamptz not null,
  ends_at   timestamptz not null,
  demand   numeric not null default 1,          -- multiplier, clamped on read
  price    numeric not null default 0,          -- uplift 0..cap, clamped on read
  reward   text,
  live     boolean not null default false,
  constraint events_window check (ends_at > starts_at)
);
create index if not exists events_window_idx on aerovia.events (starts_at, ends_at) where live;

-- Readable by anyone: the calendar is public information, and a client
-- that cannot see a window cannot show a countdown for it.
alter table aerovia.events enable row level security;
drop policy if exists events_read on aerovia.events;
create policy events_read on aerovia.events for select using (true);
grant select on aerovia.events to anon, authenticated;

-- ---------- constants, mirrored from src/events.js ----------

create or replace function aerovia.event_calendar_version() returns int
  language sql immutable parallel safe as $$ select 1 $$;

create or replace function aerovia.event_demand_min() returns numeric
  language sql immutable parallel safe as $$ select 0.8::numeric $$;

create or replace function aerovia.event_demand_max() returns numeric
  language sql immutable parallel safe as $$ select 1.6::numeric $$;

create or replace function aerovia.event_price_max() returns numeric
  language sql immutable parallel safe as $$ select 0.20::numeric $$;

create or replace function aerovia.event_clamp_demand(x numeric) returns numeric
  language sql immutable parallel safe as $$
  select least(aerovia.event_demand_max(), greatest(aerovia.event_demand_min(), x))
$$;

create or replace function aerovia.event_clamp_price(x numeric) returns numeric
  language sql immutable parallel safe as $$
  select least(aerovia.event_price_max(), greatest(0::numeric, x))
$$;

-- ---------- which events are running ----------
-- Half-open window [starts_at, ends_at), matching runningAt() in the
-- browser, so an event that ends at midnight and one that starts there
-- never both apply.

create or replace function aerovia.events_running(at timestamptz default now(), drafts boolean default false)
returns setof aerovia.events language sql stable parallel safe as $$
  select * from aerovia.events e
   where (e.live or drafts) and at >= e.starts_at and at < e.ends_at
   order by e.id
$$;

create or replace function aerovia.event_covers(e aerovia.events, p_code text)
returns boolean language sql stable parallel safe as $$
  select case e.scope
    when 'world'   then true
    when 'airport' then p_code = any (e.scope_keys)
    else exists (select 1 from aerovia.airports a
                  where a.code = p_code and a.cc = any (e.scope_keys))
  end
$$;

create or replace function aerovia.event_product_matches(e aerovia.events, p_product text)
returns boolean language sql immutable parallel safe as $$
  select e.product = 'both' or p_product = 'both' or e.product = p_product
$$;

-- ---------- the resolution rule ----------
-- Two overlapping events must not multiply. Per component the single
-- largest deviation from neutral wins: +35% demand beside +25% demand is
-- +35%, never +69%. Same rule as modifiers() in src/events.js.

create or replace function aerovia.event_demand_at(p_code text, p_product text, at timestamptz default now())
returns numeric language sql stable parallel safe as $$
  select coalesce((
    select aerovia.event_clamp_demand(e.demand)
      from aerovia.events_running(at) e
     where aerovia.event_covers(e, p_code) and aerovia.event_product_matches(e, p_product)
     order by abs(aerovia.event_clamp_demand(e.demand) - 1) desc, e.id
     limit 1), 1::numeric)
$$;

create or replace function aerovia.event_price_at(p_code text, p_product text, at timestamptz default now())
returns numeric language sql stable parallel safe as $$
  select coalesce((
    select aerovia.event_clamp_price(e.price)
      from aerovia.events_running(at) e
     where aerovia.event_covers(e, p_code) and aerovia.event_product_matches(e, p_product)
     order by aerovia.event_clamp_price(e.price) desc, e.id
     limit 1), 0::numeric)
$$;

-- Which event gets the credit on a flight: the first by id among those
-- that apply, matching provenance() in the browser.
create or replace function aerovia.event_at(p_code text, p_product text, at timestamptz default now())
returns text language sql stable parallel safe as $$
  select e.id from aerovia.events_running(at) e
   where aerovia.event_covers(e, p_code) and aerovia.event_product_matches(e, p_product)
   order by e.id limit 1
$$;

-- ---------- provenance on a flight ----------
-- A payment must stay reconstructable years later, so a flight records
-- the event that priced it and the version of the rules in force. Filled
-- by a trigger rather than by editing the accept functions: there are six
-- of them across five migrations, and none of their logic changes here.
-- While every entry is a draft this writes nulls.

alter table aerovia.flights add column if not exists event_id      text;
alter table aerovia.flights add column if not exists event_version int;

create or replace function aerovia.stamp_flight_event() returns trigger
language plpgsql as $$
begin
  if new.event_id is null then
    new.event_id := aerovia.event_at(new.from_code, 'both', now());
    if new.event_id is not null then
      new.event_version := aerovia.event_calendar_version();
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists flights_stamp_event on aerovia.flights;
create trigger flights_stamp_event before insert on aerovia.flights
  for each row execute function aerovia.stamp_flight_event();

-- ---------- seed: the starter set, all drafts ----------
-- Mirrors the EVENTS array in src/events.js entry for entry.

insert into aerovia.events (id, v, title, blurb, scope, scope_keys, product, starts_at, ends_at, demand, price, reward, live) values
  ('summer-coast-2027',   1, 'Summer coast',           'Leisure traffic to the southern coast and the islands.',
   'country', '{ES,PT,IT,GR,HR,MT}', 'pax',   '2027-07-02T00:00:00Z', '2027-07-12T00:00:00Z', 1.35, 0.12, 'summer-coast-2027',   false),
  ('parcel-peak-2027',    1, 'Parcel peak',            'Everybody ships at once and the freight board fills up.',
   'world',   '{}',                  'cargo', '2027-12-06T00:00:00Z', '2027-12-13T00:00:00Z', 1.30, 0.10, 'parcel-peak-2027',    false),
  ('airport-opening-kef', 1, 'Reykjavik opening week', 'A quiet airport wants its first scheduled services.',
   'airport', '{KEF}',               'both',  '2027-03-08T00:00:00Z', '2027-03-13T00:00:00Z', 1.50, 0.15, 'first-service-kef',   false),
  ('air-show-fra-2027',   1, 'Frankfurt air show',     'Charters in, spectators out, stands at a premium.',
   'airport', '{FRA}',               'pax',   '2027-09-14T00:00:00Z', '2027-09-19T00:00:00Z', 1.40, 0.15, 'air-show-2027',       false),
  ('relief-airlift-2027', 1, 'Relief airlift',         'A cooperative goal: tonnes delivered into the region.',
   'country', '{GR,TR,BG,AL,MK}',    'cargo', '2027-05-10T00:00:00Z', '2027-05-17T00:00:00Z', 1.25, 0.08, 'relief-airlift-2027', false)
on conflict (id) do update set
  v = excluded.v, title = excluded.title, blurb = excluded.blurb,
  scope = excluded.scope, scope_keys = excluded.scope_keys, product = excluded.product,
  starts_at = excluded.starts_at, ends_at = excluded.ends_at,
  demand = excluded.demand, price = excluded.price, reward = excluded.reward, live = excluded.live;
