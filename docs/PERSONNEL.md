# Personnel

Status: shipped in two passes, 23 December 2026 — roster and careers. Companion to the
[community roadmap](COMMUNITY_FEEDBACK_ROADMAP.md) (Flight Academy and
personnel, [issue #234](https://github.com/elroynbenjamins/SkyportOnline/issues/234)),
[long-term game design](LONG_TERM_AIRLINE_DESIGN.md),
[balance](LONG_TERM_BALANCE.md) and [cosmetic progression](COSMETIC_PROGRESSION.md).

## The one rule this pass keeps

**People change no number in the economy yet.** Hiring, rostering, training
and experience are real and persistent, but no fare, cost, flight time,
turnaround, airline XP or ranking figure anywhere in the game reads a crew
member. The roadmap stages it that way on purpose: roster and progression
first, bounded benefits once there is something to balance them against.

That is also why nothing can go wrong while you sleep. There are no
salaries, no recruitment fees, no fatigue or rest rules, and no way for an
aircraft to be grounded for want of a crew. An airline that is left alone
for a week comes back exactly as rich as its flights made it.

## What shipped

| Thing | Where |
|---|---|
| Pilots, cabin crew and mechanics with names, ages and 1–5 stars | `CREW_*` in `src/data.js` |
| A rank per star, per role, from first officer to training captain | `CREW_RANKS`, `crewRank()` |
| Six people looking for work at your airport, new six every 12 game-hours | `candidate()`, `crewBoard()` in `src/sim.js` |
| Hiring, rostering onto an aircraft, letting somebody go | `hire()`, `assign()`, `dismiss()` |
| Three courses, named for the role, each one once per person | `CREW_COURSES`, `train()` |
| Experience from every landing, and from every course | `crewLanded()`, `crewBack()` |
| Promotions, noticed however they were earned | `crewWas()`, `crewRisen()` |
| Where somebody is from and what they did before | `crewFrom()`, `crewPast()` |
| The screen | `src/crew.js`, panel `#panel-crew` |
| The same thing online | `supabase/migrations/0013_personnel.sql` |

Nothing is ticked here either, in keeping with
[the architecture](ARCHITECTURE.md):

* the six candidates are a pure function of the window number, like the
  slot board, so no table holds a job market for people;
* a course ends because its end time has passed — the next `settle()` or
  `resolve()` notices, whether that is in ten seconds or next week;
* experience is added when a flight is settled, from the same pass that
  pays for it, so a crew earns while the page is closed.

### The career

| Stars | Pilot | Cabin crew | Mechanic |
|---|---|---|---|
| ★ | First officer | Cabin crew | Mechanic |
| ★★ | Senior first officer | Senior cabin crew | Technician |
| ★★★ | Captain | Purser | Senior technician |
| ★★★★ | Senior captain | Senior purser | Licensed engineer |
| ★★★★★ | Training captain | Cabin service manager | Chief engineer |

The rank is the star said out loud: derived from experience, never stored,
and carrying no authority of its own — a cosmetic uniform or a rank must
never stand in for a role or a permission, as
[cosmetic progression](COSMETIC_PROGRESSION.md) requires.

Experience comes from flying — around 30 for a short hop, a little more
for a long one, and a flat three for every mechanic in the hangar when any
aircraft lands — and from the three courses. **A person may take each
course once**, so the most training can ever buy is 1,750 of the 3,200
experience a fifth star needs. Money is a head start; the rest is flown.
Going up a star raises a promotion that is toasted at the time and listed
on the welcome-back card if it happened while you were away.

### Rules worth knowing

* **The roster locks at the gate.** From the moment a flight is booked
  until it lands, the two people on that aircraft cannot be moved, trained
  or let go. That is what makes "who flew this leg" a fact rather than a
  guess, and it replaces storing a crew snapshot on the flight row.
* **One pilot and one cabin crew per aircraft.** Rostering somebody onto a
  seat that is taken frees the person who held it.
* **Mechanics belong to the hangar**, not to an aircraft, and gain a little
  experience from every landing in the fleet.
* **Seniors are grown, not recruited.** Nobody walks in with more than
  three stars; four and five come from flying and courses.
* **Age follows experience.** A one-star is 23 to 38, a three-star 35 to
  50, so the market reads like a real one rather than a dice roll.
* **Where somebody is from, and what they did before, are read off their
  name** — a pure function, stored nowhere and needing no agreement with
  the server. Flavour only; no rule reads either.
* **Room, not money, is the limit.** Pilots and cabin crew are capped at
  fleet size + 2, mechanics at hangar level + 1.
* **Every airline starts staffed**, and so does every save that predates
  this feature: `staffUp()` locally, `aerovia.staff_up()` on the server.

## What may come next, and the budget for it

The next pass is the one that lets stars matter. Before any of it lands it
has to fit inside the caps already set in
[balance](LONG_TERM_BALANCE.md#capacity-and-bonuses), **with the buildings
that exist today**, not alongside them:

| Effect | Proposed ceiling at 5 stars | Room left under the existing cap |
|---|---|---|
| Pilot: fuel burnt | −4% | fuel station is −18%; aggregate cap is −25% |
| Cabin crew: passenger revenue | +3% | train station +11% and shops +20% reach +31% of +35% |
| Mechanics: turnaround | −8% | hangar already sets the ladder; this is a share of what is left |

Rules for that pass, decided now so the work is not negotiable later:

1. One named component per effect, shown in a breakdown the player can
   read, never a hidden multiplier.
2. The effect is read when a flight is **booked**, from the people on board
   at that moment, so the quote a player accepted is the amount settled.
   Online that means `aerovia_accept_slot` reads the roster; this is the
   change the server has to make, and it is the reason the first pass
   stopped short of it.
3. No effect may reduce a cost below zero or stack with itself through
   two roles.
4. A crewless aircraft keeps flying at exactly today's numbers. Benefits
   are a bonus for rostering, never a penalty for not.

Further out, in rough order: aircraft type certifications; the cosmetic
uniform designer from [cosmetic progression](COSMETIC_PROGRESSION.md),
which must never change a rating or a role; crew names on the visiting
aircraft cards; and only then, if a full economy model covers offline cash
and starter protection, the deferred question of salaries.

## Testing

`scripts/check-parity.mjs` asserts the browser and the database agree about
the limits, the star ladder, the courses and all six candidates in several
windows — a drift there would have a player click one person and hire
another. Beyond that, worth exercising by hand: a save from before this
feature (everyone staffed, nobody duplicated), a roster change refused
while the aircraft is airborne, a course that finishes while the page is
closed, and the fleet card of an aircraft with nobody on it.
