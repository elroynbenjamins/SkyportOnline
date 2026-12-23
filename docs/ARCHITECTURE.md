# Architecture

## Why there is no tick loop

The obvious way to build this is a server loop: every second, advance each
aircraft a little, write the new position, broadcast it. That design fails
in three ways at once. It costs CPU proportional to the number of aircraft,
it writes constantly, and it makes "what happens while a player is offline"
a feature you have to build.

Aerovia stores a flight as two timestamps and derives everything else:

```
t     = now()
p     = (t - departAt) / (arriveAt - departAt)
pos   = greatCircle(from, to, clamp(p, 0, 1))
```

Consequences, none of which are extra work:

| Want                              | How it falls out                              |
|-----------------------------------|-----------------------------------------------|
| Aircraft fly while you are offline| Nothing was running; the row already said when it lands |
| 2,000 aircraft on screen          | They are a function, not rows                 |
| Every client agrees               | Same function, same clock                     |
| Scrub time to debug               | Pass a different `t`                          |
| Cheap writes                      | One row per flight, not one per tick          |

The cost is that anything which must *interrupt* a flight (weather, a
diversion) means rewriting the row rather than nudging a simulation. For
this game that trade is overwhelmingly worth it.

## Deriving a world from a seed

Background traffic is generated, not stored. Aircraft `i` on leg `k` flies
from `city(hash(i, k))` to `city(hash(i, k+1))`. Because the destination of
leg `k` is by construction the origin of leg `k+1`, an aircraft walks a
coherent chain of routes forever with nothing persisted.

Finding the current leg is a solve, not a scan: given `t`, march forward
from a phase-shifted anchor until the leg containing `t` is found. In
practice that is 0–2 iterations because the previous leg is cached.

## A world that is never the same twice

Two things make one run read the board differently from the next, and both
are the same trick again.

**Events** — a trade fair, a cup final, fog, a runway dug up. Event number
`n` opens at `n * EVENT_STEP` and runs for `EVENT_LIVE` steps, so exactly
twelve are running at any moment and a new one starts every game hour. Its
kind, its host airport and how hard it hits are a hash of `n`. An event
moves the pay of every job that touches its host or anything within its
reach, which is why the board near a trade fair is worth ferrying to and
the board in the fog is not. Nothing is stored, nothing schedules them, and
every player sees the same ones — `aerovia.event()` and
`aerovia.event_mult()` reproduce `buildEvent()` and `eventFor()` exactly.
Events never stack: the strongest one wins, and the oldest of equals, so
two clients cannot disagree about a price.

**Airline focus** — one choice per airline (regional feeder, freight,
long haul, charter, training) that changes what the same job is worth to
it: short legs pay a feeder more and a long-haul carrier less. It unlocks
nothing, costs nothing to run, and is free the first time; changing later
costs `25,000 x level²`. It is the one modifier that is not derived from
the clock, so it lives on the airline row and in `aerovia.focus_pay()`.

Both are priced where the money is decided — before rounding, inside
`offer_pay()` for an event and after the lots for a focus — so what the
page quotes is what the server pays.

## Why the hash had to change

The first version used a hash with signed shifts and `Math.imul`.
Reproducing it in PostgreSQL meant matching JavaScript's int32 coercion
exactly — possible, but fragile.

It was replaced with **lowbias32**, where every step is an unsigned 32-bit
xor, shift or multiply. Those map cleanly onto `bigint` masked to 32 bits.
One trap: a 32-bit value times a 32-bit constant overflows `bigint`
(max ≈ 9.22 × 10¹⁸) near the top of the range, so both multiplies are done
in `numeric` and reduced mod 2³².

`scripts/check-parity.mjs` asserts the two implementations agree. They must:
the client shows a board generated in JavaScript and the server validates
accepts against a board generated in SQL. Drift means every accept fails.

## The concurrency story

`slot_claims.offer_id` is the primary key. That one line is the whole
first-to-accept guarantee:

```sql
insert into aerovia.slot_claims (offer_id, airline_id) values (p_offer_id, a_id);
-- unique_violation => "Another carrier took that slot."
```

No advisory locks, no `select ... for update` on a market table, no queue.
The database already provides exactly-once semantics for a primary key, so
the race is decided by the index.

## The trust boundary

The slot board is not stored, so a client could claim any offer pays
anything. The server does not read the client's numbers. It regenerates the
offer from its id with the same pure function and computes the payment
itself, then checks:

- the window is current or the one before (no replaying old offers)
- the offer has actually been posted yet
- the aircraft is yours and has no next flight booked yet
- it can leave before the job closes: now, or once it has landed and turned
  round (a follow-up is an ordinary `flights` row with a later `depart_at`,
  so nothing has to run to set it off)
- the aircraft has the range, and a cargo job needs a cargo shed and an
  aircraft that carries freight, a passenger job one with seats
- the aircraft stands at the pick-up or within 500 km of it; the empty leg
  adds time and cost, and is worked out from where the server last put it

Clients hold no write grants at all. Reads are filtered by row level
security; writes exist only as `SECURITY DEFINER` functions.

## Known rough edges

- `pick_airport` walks the airport table per call. Fine at ~290 airports;
  it would want a cumulative-weight index at thousands.
- Schedulers exist only in the single-player catch-up (`resolve()` in
  `sim.js`), and only for flights that fit in the time you were away. The
  server's `settle()` has none yet, so online the office does nothing.
- `aerovia_board(radius)` regenerates both live windows for every airport
  near your aircraft on every call. `aerovia.near` holds each airport's 60
  nearest so that stays in the tens of milliseconds; it has to be rebuilt
  (rerun `0008`) whenever airports are added, or the two boards drift.
- An event is priced from the moment its offer was posted, not from now,
  so a job's pay does not move while it sits on the board. Contracts are
  an agreed price and no event touches them.
- The first four jobs an airport posts are always short hops, three
  with passengers and one sometimes freight, so no aircraft can land somewhere and never find work again. Cities with
  fewer than two airports in reach of a first aircraft cannot be a start.
