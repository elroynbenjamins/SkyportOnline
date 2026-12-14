-- =====================================================================
-- 0001_schema.sql — tables
--
-- What is NOT in here is the point. There is no `world_aircraft` table
-- and no `market_offers` table. Background traffic and the slot board are
-- both derived from the clock by a pure function (see 0002_world.sql), so
-- the database only stores what a human actually changed.
-- =====================================================================

create schema if not exists aerovia;

-- ---------- reference data (public, read-only to clients) ----------

create table aerovia.airports (
  code    text primary key,
  city    text        not null,
  cc      text        not null,
  lat     double precision not null,
  lon     double precision not null,
  weight  int         not null default 1,
  idx     int         not null unique          -- stable ordinal: the world
);                                             -- generator indexes by this

create table aerovia.aircraft_types (
  id           text primary key,
  name         text    not null,
  cls          text    not null,
  seats        int     not null default 0,
  cargo_t      numeric not null default 0,
  speed_kmh    int     not null,
  range_km     int     not null,
  price        bigint  not null,               -- cents
  rate_per_km  numeric not null,
  burn_per_km  numeric not null,
  fee          int     not null,
  min_level    int     not null default 1
);

-- ---------- player state ----------

create table aerovia.airlines (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null unique references auth.users(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 2 and 32),
  home        text not null references aerovia.airports(code),
  cash        bigint not null default 1200000,     -- cents: EUR 12,000
  xp          int    not null default 0,
  next_reg    int    not null default 102,
  created_at  timestamptz not null default now(),
  settled_at  timestamptz not null default now()   -- how far catch-up has run
);
create unique index airlines_name_key on aerovia.airlines (lower(name));

create table aerovia.buildings (
  airline_id uuid not null references aerovia.airlines(id) on delete cascade,
  building   text not null check (building in ('office','gates','hangar','fuel','cargo')),
  level      int  not null default 1 check (level between 1 and 6),
  primary key (airline_id, building)
);

create table aerovia.aircraft (
  id         uuid primary key default gen_random_uuid(),
  airline_id uuid not null references aerovia.airlines(id) on delete cascade,
  reg        text not null,
  type_id    text not null references aerovia.aircraft_types(id),
  at_code    text references aerovia.airports(code),
  free_at    timestamptz not null default now(),
  unique (airline_id, reg)
);
create index aircraft_airline_idx on aerovia.aircraft (airline_id);

-- ---------- the market ----------

-- This single table is the whole concurrency story. `offer_id` is the
-- PRIMARY KEY, so two carriers racing for the same slot resolve in the
-- database: one INSERT succeeds, the other raises unique_violation and is
-- told the slot has gone. No locking, no queue, no race.
create table aerovia.slot_claims (
  offer_id   text primary key,                    -- '<window>:<index>'
  airline_id uuid not null references aerovia.airlines(id) on delete cascade,
  claimed_at timestamptz not null default now()
);
create index slot_claims_airline_idx on aerovia.slot_claims (airline_id);
create index slot_claims_claimed_idx on aerovia.slot_claims (claimed_at desc);

create table aerovia.flights (
  id          uuid primary key default gen_random_uuid(),
  airline_id  uuid not null references aerovia.airlines(id) on delete cascade,
  aircraft_id uuid not null references aerovia.aircraft(id) on delete cascade,
  offer_id    text references aerovia.slot_claims(offer_id) on delete set null,
  from_code   text not null references aerovia.airports(code),
  to_code     text not null references aerovia.airports(code),
  dist_km     int  not null,
  -- A flight is these two timestamps. Position is never stored; it is
  -- interpolated from them whenever anyone asks.
  depart_at   timestamptz not null,
  arrive_at   timestamptz not null,
  pay         bigint not null,
  cost        bigint not null,
  flown_by    text   not null default 'player' check (flown_by in ('player','scheduler')),
  settled     boolean not null default false,
  constraint  flight_times check (arrive_at > depart_at)
);
create index flights_airline_idx  on aerovia.flights (airline_id, settled);
create index flights_unsettled_idx on aerovia.flights (arrive_at) where not settled;
-- the map query: everything currently in the air, newest first
create index flights_live_idx on aerovia.flights (arrive_at) where settled = false;

-- ---------- ledger (so money is auditable, not just a mutated integer) ----
create table aerovia.ledger (
  id         bigserial primary key,
  airline_id uuid not null references aerovia.airlines(id) on delete cascade,
  at         timestamptz not null default now(),
  kind       text not null check (kind in ('flight','purchase','upgrade','grant')),
  amount     bigint not null,                    -- signed cents
  note       text
);
create index ledger_airline_idx on aerovia.ledger (airline_id, at desc);
