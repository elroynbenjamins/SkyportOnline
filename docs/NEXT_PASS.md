# Next pass: aircraft that age

A self-contained brief. Read it top to bottom before changing anything.

## Goal

Until now an aircraft is a purchase you never think about again. After this pass
it is something you look after: it wears while it flies, it wants to come home
to your hangar, and one day it is worth more to somebody else. That gives three
decisions the game does not have yet: *service now or fly on*, *here or at
home*, *keep or sell*. And it opens a cheaper way into the next size up.

## Rules that do not bend

- Own numbers. Ideas come from the roadmap, amounts from our own economy
  (EUR 100,000 start, one flying hour is one real minute).
- Every rule lives twice, in `src/sim.js` and in SQL, and
  `scripts/check-parity.mjs` proves they agree.
- No surprises while away: a booked flight always flies. Nothing breaks, fines
  or disappears because the page was closed.
- No dead ends. An aircraft that may not fly can always be serviced where it
  stands, on credit if the cash is not there, and may always fly home empty.
- Older saves and older servers keep working. Without `0014` on the server the
  page hides everything about condition, the market and selling.
- `0014` is safe to run twice and on an airline with flights in the air.
- Plain words, sentence case, sizes and colours from `app.css`. Yellow is the
  pick-up, green is money. State is never told by colour alone.

## 1. Condition (rules)

- Aircraft get `cond` (0-100, two decimals) and `hours`. Existing and new ones
  start at 100 and 0.
- Wear at landing: flying hours x 0.9, rising in a straight line to x 1.8 at
  1,000 hours and no further.
- Bands: **Good** from 70. **Worn** from 40, fuel +8%. **Poor** from 15, fuel
  +22%. Below 15 **Grounded**: takes no new jobs.
- Service brings it back to 100. Price per missing point by type (do228 160,
  at72 460, dh8f 550, e190 1,100, a20n 1,500, b75f 1,600, a333 2,450), aim:
  about a tenth of what the aircraft earns. Time 45 game minutes plus 2.5 per
  point. (Tuned by simulation: the first numbers were so gentle that never
  servicing cost nothing.)
- At home: hangar level cuts time (0, 15, 30, 40, 50%) and price (0, 5, 10, 15,
  20%). Elsewhere: time x 1.5 and price x 2.4 down to x 1.6 at the biggest
  airports (2.4 - 0.08 x weight).
- It can start when the aircraft is on the ground with nothing booked. The next
  job can be planned while it is in the hangar.
- Fly home empty: fuel and fee, no pay, within range.
- Schedulers look after their aircraft: at home below 60, anywhere below 30.

Good when: over five hours service takes 6-14% of flying profit, the first one
comes up around the end of the first hour, and servicing at home beats both
never servicing and servicing abroad.

## 2. Second-hand market and selling (rules)

- From level 3. Three offers at your home airport, new ones every real hour,
  worked out from the clock like the job board. Same level needed as for a new
  one; each offer can be bought once.
- Value = price x (0.35 + 0.65 x (1 - hours/2,500)) x (0.6 + 0.4 x cond/100).
  Offers have 300-1,500 hours and 35-80% condition, and ask 90-105% of value.
- Sell any aircraft on the ground with nothing booked for 65% of value. Never
  the last one. Its flights stay in the books and stamps.

Good when: no order of buy, service and sell makes money without flying.

## 3. Screens

- Aircraft card and fleet list: condition as a bar with a word and a number,
  what service costs here and at home, how long it takes, Service, Fly home
  empty, Sell. Buttons that cost money ask twice.
- Shop: New and Second-hand, with the real saving and what it needs.
- Jobs: the profit shown already includes the extra fuel; a grounded aircraft
  says why it cannot go.
- Accounts: service and sales are rows of their own.
- Airport: an aircraft in service stands in work lights with a mechanics' van
  and stands around it. Worn ones look worn.
- Told once: when the first aircraft becomes Worn, and at level 3 the market.

## 4. Done when

- Syntax check, parity with the new rules, `0014` twice, an upgrade with a
  flight in the air, permissions, and the real `net.js` with and without `0014`.
- Balance simulated over hours, not guessed; numbers changed where it says so.
- Looked at in the browser at 1280 and 375 wide, light and dark, no console
  errors, with an old save.
- README lists what is new.

## Left out on purpose

Repair events, insurance, crew, leasing, selling to other players, alliance
hangars. Each is a new idea of its own and needs this one to have settled.
