# Aerovia

> The Godot version of Skyport Online that previously lived on `main` is
> preserved on the [`archive/godot-v1`](../../tree/archive/godot-v1) branch,
> along with all 216 merged pull requests. Nothing was lost.

**[Play it](https://elroynbenjamins.github.io/SkyportOnline/)** —
no account needed, you are signed in anonymously on first visit.

A multiplayer airline tycoon that runs in a browser. You start with one
turboprop and €100,000, take jobs posted near wherever your aircraft are,
racing every other player for them, and build a fleet, an airport and a cargo division.

It is also a worked example of one idea:

> **Nothing is ticked.** There is no loop moving aircraft, no cron advancing
> the market, no process per player. A flight is a row with a departure time
> and an arrival time, and its position is a pure function of the clock.

Everything people usually build machinery for — offline progression,
thousands of moving things on a map, every client agreeing on the same
world — falls out of that for free.

## Run it

**Single player, no backend.** Open `index.html`. That is the whole setup;
the game stores your airline in `localStorage`.

```bash
npm run dev    # serves on http://localhost:5173
```

**Multiplayer, on Supabase.** Create a project, apply the migrations, then
fill in `AEROVIA_CONFIG` near the bottom of `index.html`:

```bash
supabase link --project-ref YOUR-REF
supabase db push
```

Then set up sign-in — see [SETUP.md](SETUP.md) for the detail. In short:

1. **Authentication → Providers** — turn on *Anonymous* for guest play, and
   whichever of *Google* and *Discord* you want. The gate reads
   `/auth/v1/settings` and shows only what is enabled, so a provider you have
   not configured is never offered.
2. **Authentication → URL Configuration** — put the URL the game is served
   from in *Site URL* and *Redirect URLs*, or sign-in round trips come back
   to the wrong place.
3. Decide about *Confirm email*. Leaving it on without your own SMTP will
   lock players out: a free project sends only a couple of emails an hour.
4. Nothing else. The game schema is private and every client call goes
   through wrappers in `public` (see `0006_public_api.sql`), so you do not
   need to touch *Exposed schemas*.

Three ways in, and the guest path is not a lesser one: a guest gets a real
account that `found_airline` ties an airline to, and claiming it later adds
an email or an OAuth identity to that *same* user — so nothing is migrated
and no progress can be lost.

## Publish it

The game is static files, so GitHub Pages serves it as-is. The workflow in
`.github/workflows/pages.yml` publishes `index.html`, `src/` and `vendor/`
on every push to `main`.

One manual step, once: **Settings → Pages → Source: GitHub Actions**. The
first deploy runs straight after, and the URL appears on that same page and
in the Actions run summary.

For a custom domain later, put the hostname in a `CNAME` file at the
repository root and set the same domain under Settings → Pages. The
workflow copies it into the published site; nothing else changes.

Note that `index.html` carries your Supabase **publishable** key, and that
is correct — it is designed to be public. What protects the data is row
level security plus the `SECURITY DEFINER` functions, not the secrecy of
that key. The **secret** key must never appear in this repository or in the
browser. See [Security model](#security-model).

## How it fits together

```
src/data.js   airports, aircraft types, building ladders — the only source
              of truth; scripts/gen-seed.mjs turns it into seed SQL
src/sim.js    the world: clock, hashing, great-circle maths, background
              traffic, market generation. Pure, no I/O
src/net.js    data layer. LocalStore (localStorage) or SupabaseStore,
              behind one interface
src/land.js   GENERATED coastlines (Natural Earth, public domain) by
              scripts/gen-land.mjs
src/world.js  the world map: projection, pan and zoom, land, city lights
src/field.js  the home airport in 3D. Every building and aircraft is built
              from code and drawn with WebGL 2; no image or model files
src/start.js  first run: name an airline, pick its city on the map
src/prefs.js  this player's settings, units, sounds, play time
src/accounts.js statistics, logbook and the ranking
src/contracts.js the contracts screen
src/crew.js     the people: roster, recruitment and courses
src/settings.js the settings screen, with backup and restore
src/guide.js  the first-flight walkthrough: ten ordered steps, kept per airline
src/levels.js the card for a new level: what it opened
src/care.js   looking after an aircraft: condition, service, the empty flight
              home, selling, and the second-hand market
src/pace.js   what you usually earn, and what that says about a job or a building
src/stamps.js the stamp book: every airport you have landed at
src/drop.js     the drop-down menu, in place of the browser’s own
src/ui.js     map, jobs, fleet and airport
supabase/migrations/
  0001_schema.sql      tables
  0002_world.sql       the world generator, in SQL
  0003_rpc.sql         every state change a player can make
  0004_rls.sql         row level security
  0005_seed.sql        GENERATED — do not edit
  0006_public_api.sql  the API the browser talks to
  0007                 catch-up for databases created earlier
  0008_whole_world.sql every continent, and jobs posted per airport
  0009_follow_up.sql   next flights, the 60× clock, and every price
  0010_lots.sql        land across the road, and what is built on it
  0011_contracts.sql   contracts with a deadline, and reputation per client
  0012_computer_airlines.sql  computer airlines that take jobs while players are few
  0013_identity.sql      the colour of an airline and the places it has been
  0014_condition.sql     wear, service, flying home empty, second-hand and selling
  0015_signed_in_only.sql  visitors who are not signed in can look, not act
  0016_schedulers.sql      the Office's schedulers fly for online airlines too
  0017_surface_access.sql  the bus and coach station, and one cap on getting here from the ground
  0018_personnel.sql       pilots, cabin crew and mechanics, and what they learn
  0019_world_events_and_focus.sql  events derived from the clock, and what kind of airline yours is
  0020_events.sql          the event calendar (every entry still a draft)
  0021_popups.sql          pop-up events, the server side of the generator
  0022_signed_in_only_again.sql    what 0015 does, once more, for everything added since
  0024_counted_payload.sql         jobs are a number of passengers or kilos, paid for what you lift
```

## The three things worth stealing

**1. Position is derived, never stored.**
`position = greatCircle(from, to, (now - departAt) / (arriveAt - departAt))`.
Aircraft keep flying while you are offline because nothing was running. The
arrival time was written down at departure; coming back reads the clock and
applies what was due. `aerovia.settle()` is that catch-up pass, and it is
the entire offline-progression feature.

**2. Background traffic is generated, not stored.**
Aircraft `#i` is derived from a seeded hash of `i` — carrier, livery, route
chain and schedule all fall out of the seed. Leg `k` runs from
`city(hash(i,k))` to `city(hash(i,k+1))`, both within range of its base, so each leg's destination is the
next leg's origin with nothing written down. 2,000-odd aircraft, zero rows,
zero writes, and every client renders the same sky.

Real players come from the `aerovia_live_traffic` view and carry the same
two timestamps, so the renderer cannot tell a real carrier from a derived
one.

World events are the same idea applied to demand. Event number `n` opens at
`n * EVENT_STEP` and lasts twelve steps, so twelve are running at any moment
and a new one starts every game hour; its kind, its host airport and its
strength are a hash of `n`. A trade fair near your aircraft is worth
ferrying to and fog is worth avoiding, and none of it is stored or
scheduled.

**3. The market is generated, and only claims are stored.**
Every airport posts its own jobs, worked out from the window number and the
airport, so the board needs no table. An aircraft takes what is posted where it
stands, or flies empty to a pick-up up to 500 km away at its own cost. A claim is
one row whose **primary key is the offer id** — which is what makes "first
to accept gets the slot" correct under real concurrency. Two carriers
racing: one `INSERT` wins, the other gets `unique_violation` and is told the
slot has gone. No locks, no queue.

Because offers are deterministic, **the server regenerates the offer from
its id and computes the payment itself**. It never reads a number the client
sent. `scripts/check-parity.mjs` asserts the browser and the database
produce byte-identical worlds; if that ever drifts, every accept would be
rejected, so it is worth running in CI.

## Security model

Clients hold an anon key and have **no `INSERT`, `UPDATE` or `DELETE` grant
on any game table**. Writes happen only through `SECURITY DEFINER`
functions that revalidate from scratch: who you are, whether the aircraft is
yours and free, whether it has the range, what the flight is worth, whether
the window is still live. Replaying an old offer id is rejected because only
the current window and the one before it are accepted.

Verified in `supabase/tests/` — direct writes, cash edits, building edits
and stale-offer replays are all refused.

## Balance

A first airline has €100,000 and one aircraft; played actively, the second
aircraft comes after about 30 to 45 minutes. World events move a job's pay
by up to about a third either way and touch roughly one job in seven; an
airline focus moves it by up to 22% on the kind of flying it is built for. Game time runs at **60×** real time, so a 90-minute flight takes
about 90 seconds to watch. Offline catch-up is capped at 48 game-hours.

The knobs are `TIME_SCALE` in `src/sim.js` (and
`aerovia.time_scale()` in SQL), and `START_CASH`, `AIRCRAFT` and `BUILDINGS`
in `src/data.js` (mirrored in `0009_follow_up.sql`), plus `LAND_PRICES` and
`LOT_BUILDINGS` (mirrored in `0010_lots.sql`) and `EVENTS`, `EVENT_LIVE` and
`FOCUSES` (mirrored in `0019_world_events_and_focus.sql`). Change both
sides; the parity test compares every one of them.

## Status

The single-player build is complete and playable. The Supabase backend is
complete, tested against PostgreSQL, and played as a guest on a live Supabase
project: founding, jobs, follow-up flights, lots and the ranking. Contracts
(`0011`) have so far only run on a local copy of the database.

The ranking of all airlines is under Accounts.

Sixty computer airlines (`NPCS` in `src/data.js`) keep the world from looking
empty: home cities, aircraft on the map, a place in the ranking, and jobs they
take first. Online, one leaves for every airline played in the last 14 days,
until twelve are left (`aerovia.npc_count()`). The game does not label them.

From level 5 an airline also picks a **focus** — regional network, freight
division, long haul, charter and tours or training airline — which changes
what the same job on the board is worth to it. It unlocks nothing: it is a
trade, free the first time and `25,000 × level²` to change afterwards.

Not built: alliances, bidding on contracts, daily goals and rail.

## Development roadmap

See [the community-feedback roadmap](docs/COMMUNITY_FEEDBACK_ROADMAP.md) for prioritized aviation adaptations of adjacent-game player feedback, existing feature coverage, implementation gaps and acceptance criteria. This is a living discovery backlog, not a release commitment; validate against Aerovia player feedback before implementation.

## Licence

MIT. See `LICENSE`.
