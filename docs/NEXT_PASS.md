# Next pass: schedulers that fly for online airlines

A self-contained brief. Read it top to bottom before changing anything.
(The brief for the pass before this one, aircraft that age, is in the history
of this file.)

## Goal

The Office promises schedulers who find flights for your aircraft while you
are away. In single player they do. Online they do nothing: the server knows
how many seats an Office has and counts landings flown by a scheduler, but no
code ever books such a flight. A player pays millions for Office levels and
gets nothing. After this pass an online airline comes back to the same thing a
single-player one does: aircraft that flew, were serviced in time, and a line
in the books for the commission.

## Rules that do not bend

- Own numbers. Nothing in the economy changes here: seats, commission, the
  48 game hours of catch-up and the service thresholds are what they were.
- Every rule lives twice, in `src/sim.js` and in SQL, and
  `scripts/check-parity.mjs` proves they agree.
- No tick loop, no cron. The flights a scheduler flew are worked out from the
  clock the next time the airline is looked at.
- The board is shared. A scheduler takes a job the way a player does: it must
  be posted, not taken by a computer airline by then, and not claimed by
  anybody else. It claims what it flies.
- Paid once. Two tabs, or two calls at the same moment, never land or pay a
  flight twice.
- Older servers keep working. Without `0016` the page behaves as today.
- `0016` is safe to run twice and on an airline with flights in the air.

## 1. What a scheduler does (one rule, both sides)

For an aircraft that is on the ground with nothing planned, from the moment it
came free:

1. Needs looking after? Below 60% at home, below 30% elsewhere, and the money
   is there (or it is grounded): service it where it stands.
2. Otherwise take the job that earns most per hour, among those posted at the
   airport where it stands in this window and the one before, that were
   already posted at that moment, not yet taken by a computer airline, not
   claimed, and that the aircraft can fly (range, seats or hold, cargo shed).
   Only a job that makes money.
3. Nothing to take: wait for the next window.
4. A flight that would still be in the air now is not started: the aircraft is
   left free for the player.

The single-player rule looked only at the current window and ignored whether
a job was posted or taken. It moves to the rule above, so the two sides are
one rule and can be compared.

Good when: the parity check compares the ranked choice for many airports,
aircraft types, conditions and moments, and both sides agree.

## 2. The server

- `flights.fee`: the commission of a flight a scheduler planned. `pay` stays
  what the client paid.
- `aerovia.settle()` lands what has landed, lets the schedulers plan, lands
  that, and goes round until nothing changes. At most 120 scheduler flights a
  call: the rest follows on the next one, because an aircraft that was not
  reached keeps the moment it came free.
- Wear, extra fuel for a worn aircraft, XP, lots and the ledger all go through
  the code a player's flight goes through. No second copy of those.
- The books (`aerovia_accounts`) show the commission.

Good when: an airline with an Office, left alone for 40 minutes, comes back
with flights flown by schedulers, cash that adds up to the cent, aircraft worn
and serviced, and nothing booked for an aircraft the player had plans for.

## 3. The page

- Coming back: "12 flights landed while you were away, 9 of them planned by
  your schedulers", and what they had serviced.
- Accounts: scheduler commission as a running cost; the logbook says which
  flights a scheduler planned.

## Done means

- Parity check extended and passing.
- Local database: fresh install and upgrade, each run twice; schedulers fly,
  respect seats and claims; two calls at once pay once; a visitor still
  cannot call anything.
- The real `src/net.js` against that database, with and without `0016`.
- Single player balance looked at before and after the rule change.
- README updated.

## Left out

- Schedulers flying contract flights.
- Changing how far back catch-up reaches (48 game hours is 48 real minutes,
  which is short for a night away; worth its own decision).
