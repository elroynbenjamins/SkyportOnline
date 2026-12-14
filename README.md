# Aerovia

> The Godot version of Skyport Online that previously lived on `main` is
> preserved on the [`archive/godot-v1`](../../tree/archive/godot-v1) branch,
> along with all 216 merged pull requests. Nothing was lost.

**[Play it](https://elroynbenjamins.github.io/SkyportOnline/)** —
no account needed, you are signed in anonymously on first visit.

A multiplayer airline tycoon that runs in a browser. You start with one
turboprop and €12,000, bid for flights on a board every player shares, and
build a fleet, an airport and a cargo division.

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
src/ui.js     canvas map renderer and the four views
supabase/migrations/
  0001_schema.sql      tables
  0002_world.sql       the world generator, in SQL
  0003_rpc.sql         every state change a player can make
  0004_rls.sql         row level security
  0005_seed.sql        GENERATED — do not edit
  0006_public_api.sql  the API the browser talks to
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
`city(hash(i,k))` to `city(hash(i,k+1))`, so each leg's destination is the
next leg's origin with nothing written down. 1,800 aircraft, zero rows,
zero writes, and every client renders the same sky.

Real players come from the `aerovia_live_traffic` view and carry the same
two timestamps, so the renderer cannot tell a real carrier from a derived
one.

**3. The market is generated, and only claims are stored.**
Offers come from the window number, so the board needs no table. A claim is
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

Tuned so a ten-minute session reaches roughly level 5 and three or four
aircraft. Game time runs at **120×** real time, so a 90-minute flight takes
about 45 seconds to watch. Offline catch-up is capped at 48 game-hours.

The knobs are `TIME_SCALE` in `src/sim.js` (and
`aerovia.time_scale()` in SQL — change both, the parity test will tell you
if you forget), the `AIRCRAFT` table in `src/data.js`, and the cost arrays
in `aerovia.upgrade_building`.

## Status

The single-player build is complete and playable. The Supabase backend is
complete and tested against PostgreSQL 16, but has not yet been run against
a live Supabase project — the anonymous-auth path and PostgREST wrappers
are the parts most likely to need a fix on first contact.

Not built: alliances, tenders, rail and the 3D depot. The real-time
leaderboard view exists but has no screen yet.

## Licence

MIT. See `LICENSE`.
