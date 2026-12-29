# Aerovia — cargo supply chains, warehouse stock and world projects

Status: Pass 0 is built and awaits the owner's approval of its economy effect (measured below, 29 December 2026); Passes 1–3 remain a candidate specification. **Passes 1–3 carry no live gameplay or balance changes.** Read with [community roadmap](COMMUNITY_FEEDBACK_ROADMAP.md) (P3 *Supply chains, multimodal feeders, world projects*, and the P1 *Airport facilities* entry that defers warehouse stock), [long-term balance](LONG_TERM_BALANCE.md) and [airline design](LONG_TERM_AIRLINE_DESIGN.md). Every number here is a hypothesis to simulate, not an observed value and not imported from another game.

The roadmap lists supply chains at P3 for a reason, and this document does not promote them. Its purpose is the opposite: to say exactly what must be true before any of it is built, and to break the area into passes that can be started, stopped or abandoned independently without leaving half an economy in the database.

## 1. Baseline audit — what "cargo" is today

The state of main **before Pass 0**, which is what motivated it. Sources: [data.js](../src/data.js), [sim.js](../src/sim.js), [contracts.js](../src/contracts.js), [field.js](../src/field.js), [accounts.js](../src/accounts.js).

| Existing behaviour | Where | Implication for supply chains |
| --- | --- | --- |
| An offer is freight or passengers via a boolean `cargo`, seeded at ~45% of generated offers | [sim.js](../src/sim.js) | There is no tonnage on an offer; "freight" is a pricing and eligibility tag, not a quantity |
| Pay is `distance × ratePerKm × (0.7 + 0.3 × load)`, where `load` is a normalized seeded factor | [sim.js](../src/sim.js) | Revenue does not reference `cargoT` at all; a 32 t freighter and a 2.3 t turboprop earn the same per km on the same offer |
| Aircraft carry `seats` and `cargoT` | [data.js](../src/data.js) | `cargoT` is used only as an eligibility threshold (`cargoT >= 2`), never as a capacity that fills |
| Freight requires cargo shed level 2 at home, client-side and server-side | [sim.js](../src/sim.js), [contracts.js](../src/contracts.js) | A gate already exists for freight access; supply chains can extend this ladder instead of inventing a parallel one |
| Cargo shed gives pay +5/11/18/26%, cold store +10/18/26% on freight from or to home | [data.js](../src/data.js) | Compounding to roughly +58.8% on home freight today, already flagged for audit in [balance](LONG_TERM_BALANCE.md) §"Capacity and bonuses" |
| Contracts carry `cargo` and a wanted aircraft type, with deadline and tier | [contracts.js](../src/contracts.js) | The nearest existing thing to a supply commitment; extend before adding a new commitment object |
| The cargo plot renders as a bare lot until shed level 2 | [field.js](../src/field.js) | A visible place to put stored goods later, with no new plot required |
| Accounts summarize freight flights as a category | [accounts.js](../src/accounts.js) | Any stored-goods value must be reported separately from cash, not folded into flight income |

Two conclusions follow. First, **there is no counted cargo anywhere in the game** — no tonnes reserved, carried or delivered — so "supply chain" features would today be decorating a boolean. Second, the one honest first step is a capacity model, which is already owned by the airline-design and balance work rather than by this document.

## 2. Design position

- Aerovia is an airline. A supply chain is interesting only where it changes a *flight* decision: which aircraft, which route, when to go, whether to wait for a fuller load. Anything that turns into factory management or a rail network is out of scope, consistent with the roadmap's "avoid a full factory/rail economy" line.
- No new tradable currency, no goods market between players at any stage in this document, and no resale arbitrage. Goods either come from the world and leave on an aircraft, or they are consumed by a world project.
- Nothing here may create a passive income source. Stored goods are a cost and a constraint, never a yield.
- Every pass must be shippable behind a flag, reversible, and must leave existing flights, contracts and settlement untouched when disabled.

## 3. The passes

Each pass states what must already be true before it starts, what it adds, and what evidence ends it. A pass that fails its exit evidence is reverted, not patched forward into the next one.

### Pass 0 — Counted payload — **built, not yet approved**

Every offer now states a quantity: passengers, or kilograms of freight. It is derived from the clock like everything else, sized for the aircraft class the job is posted for, so it needs no storage and no reservation table. An aircraft lifts `min(payload, its own hold or cabin)` and is paid for what it lifted; `seats` and `cargoT` bind on revenue for the first time rather than only gating eligibility.

Three rules make it work without a reservation system:

- **A job's fee splits into a trip part and a load part.** `PART_BASE` (0.55) of the fee is for making the trip at all; the remaining 0.45 scales with the share lifted. A half-loaded aircraft keeps the trip money and loses half the rest, which is the same fixed-plus-variable shape the existing `0.70 + 0.30 × load` term already used.
- **A quarter is the floor.** Claiming a job takes all of it off the board, so an aircraft that could lift less than `MIN_SHARE` (0.25) of a shipment may not claim it. Refused in `unfit()` and again in `accept_slot`, so a crafted client gains nothing.
- **Every airport keeps a starter floor.** The first `STARTER_SLOTS` (2) jobs an airport posts are sized for a first aircraft, which a newcomer lifts whole. They are correspondingly cheap, so a large fleet earns little or loses money on them. That is less than the same two jobs paid it before.

An aircraft that can lift a whole job is paid as if there were no payload, so outside the two starter jobs a matched aircraft is paid exactly what the board paid before. The change falls on undersized aircraft, which were overpaid: a Dornier carrying a fifth of a 757's shipment was paid as if it had carried the lot. It also falls on larger aircraft on the two starter jobs, which are now priced for a Dornier.

The migration is [0024](../supabase/migrations/0024_counted_payload.sql). Pop-up jobs carry no payload yet; they need one before they can be accepted. Apply the migration and release the page together: a page without it shows the old pay, and the new page on an old server estimates contract legs with a payload the server does not apply.

**Measured effect** on main of 29 December 2026. One aircraft of each class at condition 100, hangar 1, no lots and no focus, flown from 60 home airports for 72 game hours, always taking the best-earning job within 300 km of where it landed. Events are included. Net is after fuel and fees, per game hour, which is one real minute.

| Aircraft | Before | After | Change |
| --- | --- | --- | --- |
| Dornier 228, no cargo shed | €1,572 | €1,039 | -34% |
| Dornier 228, shed 2 | €1,749 | €1,126 | -36% |
| ATR 72-600 | €4,429 | €4,041 | -9% |
| Dash 8-400F | €3,431 | €3,431 | 0% |
| Embraer E190 | €8,587 | €6,436 | -25% |
| A320neo | €13,963 | €11,009 | -21% |
| B757-200F | €7,526 | €7,526 | 0% |
| A330-300 | €14,356 | €11,526 | -20% |

The cut is not uniform, and it is deepest for a new player: the Dornier is too small for most of the board. Before approval, decide whether that is wanted. The levers are `PART_BASE`, `STARTER_SLOTS`, `MIN_SHARE` and whether a starter job should also set the rate class. This is a calculation, not a playtest.

**Not in this pass:** a bounded demand pool shared between airlines, reservation of actual passengers and cargo, and partial remainders — lifting half a shipment still consumes the whole offer rather than leaving the rest on the board. Those need stored, mutable state, so they belong with Pass 1, not here.

Everything below still waits on that stored state. If it is never built, the rest of this document is cancelled and counted payload stands on its own.

### Pass 1 — Warehouse stock at the home airport

**Entry:** Pass 0 stable for a measured period of live play, and the demand pool and partial remainders deferred out of Pass 0 designed. **Flag:** `supply.stock`.

The cargo shed stops being only a multiplier and becomes a finite bonded store at the home airport. Freight that arrives can be held instead of settling instantly, and freight that departs can be consolidated from held stock.

- Capacity in tonnes per shed level, replacing nothing: the existing pay bonuses stay until the bonus-budget audit in [balance](LONG_TERM_BALANCE.md) decides otherwise. Candidate shape to simulate, not to ship: capacity rising with level on roughly the same curve as the existing cost ladder, with level 2 holding a little more than one starter freighter load so the first unit is immediately operational, as the facilities roadmap requires.
- Goods are typed only as far as the existing buildings justify — general freight and temperature-controlled — so the cold store stops being a flat home bonus and becomes the thing that lets perishable stock be held at all. No further commodity taxonomy in this pass.
- **Minimum reserve** and **dispatch mode** per store, the two most-requested controls: hold back a floor of stock, and choose whether arriving freight settles immediately or enters the store. Both are per-airline settings with safe defaults that reproduce today's behaviour exactly.
- **Spoilage and overflow are bounded and never silent.** Perishable stock degrades on a declared clock shown in the UI before the player opts in; overflow is refused at acceptance rather than destroyed after the fact. A player who goes offline must not return to a loss they could not have foreseen — the roadmap's standing rule that events are opportunities, not offline punishment, applies here with full force.
- **Disposal** is explicit, priced as a cost, and never a revenue path.
- Stored goods appear in [accounts](../src/accounts.js) as an asset line with its own value, separate from cash, matching the balance document's separation of asset values from cash flow.

**Exit evidence:** measured median net per assigned aircraft-hour for freight operators within the band the balance document sets for comparable passenger work; no player cohort reaching a state where stock prevents them flying; disposal never positive; stock value reconciles with the sum of its rows after concurrent writes from two sessions.

**Kill condition:** if the dominant observed behaviour is players hoarding to game a bonus rather than scheduling better flights, revert the pass.

### Pass 2 — Consolidation and feeders

**Entry:** Pass 1 past its exit evidence. **Flag:** `supply.feeder`.

Stock makes one genuinely new airline decision available: fly a part load now, or feed smaller loads into a hub and send one full aircraft.

- Freight from the exchange may be routed to the home store rather than to its final destination, and later lifted onward. Pay is split across the legs that actually carried it, with one immutable snapshot per leg and one settlement key per leg, exactly as the balance document requires. Total pay for a consolidated journey must not exceed a direct equivalent plus a declared, capped consolidation allowance; no double booking of the same tonnes.
- Feeder filters for the scheduler — hub radius, part-load threshold, wait-for-fullness timeout — extend the per-aircraft policies already planned for dispatch rather than creating a second scheduler.
- Secondary bases, when they exist, get stores on the same rules. Nothing here assumes them.
- The existing train station stays a passenger-pay bonus. Intermodal feeders are explicitly **not** in this pass; the roadmap's test — only if it improves a core airline decision — is not met by a rail sub-game.

**Exit evidence:** consolidation chosen in a meaningful minority of eligible cases rather than always or never; empty-km share falling for freight operators; no journey settling more than once across refresh, two tabs or reconnection.

### Pass 3 — Cooperative world projects

**Entry:** Pass 2 past its exit evidence, and alliances shipped, since a project with no group to run it is just a long purchase. **Flag:** `supply.projects`.

A runway extension, terminal or regional connectivity project at an airport accepts contributions of cash **and** of delivered materials — which is what makes the stock economy matter beyond one airline's own balance sheet.

- Contributions are verified, counted exactly once, and recognize smaller contributors; a single airline's share of any project is capped so a large fleet cannot simply buy the outcome.
- Projects are bounded, previewed and have a declared end. They grant capacity or access at the airport, never a permanent profit multiplier, and never an exclusive paid path.
- Failure to complete returns contributions or converts them to a declared partial benefit; it never destroys delivered goods.
- Player-driven demand feedback stays bounded: a completed project may shift the demand pool for that airport inside published limits, and may not create a region where returns compound without limit.

**Exit evidence:** projects completed by mixed-size groups rather than only by the largest; no measurable regional money faucet; contribution ledger reconciles against delivered tonnes.

## 4. Balance guards that apply to every pass

- Stock, consolidation and projects draw on the **same capped bonus budget** as research, staff and facilities. No pass may add an uncapped multiplier; the existing cargo shed and cold store compounding is audited before any new freight bonus is introduced, and paid commitments are grandfathered with a stated transition.
- Freight must not become strictly better than passenger work at any stage. Both are measured against the same net-per-aircraft-hour band.
- No supply feature may be required to reach any level gate, and no existing aircraft, building or entitlement loses value because a pass shipped.
- Offline players keep their stock and acquire no new fixed expense.

## 5. Data, security and architecture

- Stores, stock rows, consolidation journeys and project contributions are private tables written only through validated RPCs. Quantities, prices, spoilage clocks and completion state are never client-authoritative, in line with the roadmap's acceptance gates.
- Stock changes are atomic and idempotent, keyed so a retried request cannot deliver the same tonnes twice. Concurrent writes from two sessions or two airline members resolve by expected-revision update, not last-write-wins.
- Nothing introduces a background tick. Spoilage and project deadlines are **derived from timestamps** on read, the same way flights are — a declared decay function over `now − storedAt`, bounded and recomputable, never a scheduled job that mutates rows. This keeps the architecture's central property intact.
- Any new catalogue values exist in both [data.js](../src/data.js) and SQL and are covered by `scripts/check-parity.mjs`.
- Feature flags default off; a disabled flag renders and settles exactly as main does today, including for clients that have not reloaded.

## 6. Acceptance gates

Before any pass is enabled in production: parity suite green; SQL security tests covering cross-airline stock writes, forged quantities, forged project contributions and replayed delivery; two-account concurrency on the same store; offline and reconnect paths preserving exactly-once settlement; mobile layout for stock and project views, including a list fallback without WebGL; and recorded measurements against the bands above rather than an assertion that it feels right.

## 7. Non-goals

A factory or production chain; a rail or road network simulation; player-to-player goods trading; a second currency; paid participation in projects; per-flight commodity micromanagement; and any supply mechanic that punishes a player for being offline.

## 8. What to measure first

Before Pass 1 is even designed in detail, the capacity model from Pass 0 should answer: what share of freight legs are capacity-bound rather than demand-bound, how often a player would have wanted to wait for a fuller load, and how much of the current freight advantage is the building bonuses rather than the work. If freight legs are demand-bound almost everywhere, warehouse stock solves a problem the game does not have, and this whole area stays at P3 indefinitely — which is an acceptable outcome.
