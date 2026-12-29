# Aerovia — pop-up, world and alliance events

Status: proposed design, 23 December 2026; E0 built, and E1 playable in single player only (online stays dark) as of 29 December 2026. Companion to [long-term airline design](LONG_TERM_AIRLINE_DESIGN.md) section E, [economy, progression and technical balance](LONG_TERM_BALANCE.md), [visual progression](COSMETIC_PROGRESSION.md) and the [community-feedback roadmap](COMMUNITY_FEEDBACK_ROADMAP.md). These are hypotheses to stage and playtest, not live content, dates or promises. Every number below is a starting candidate for simulation, chosen for Aerovia; do not copy rates from any adjacent game.

## Why events exist here

A shared world that only ever offers the same generated exchange board flattens into a spreadsheet. Events are the part of the game that says *this week is different*: a tourism peak that makes a quiet island worth serving, a relief airlift that the whole alliance flies together, a one-off charter that appears while you are looking at the map. They are also the main reason to come back on a day when nothing in your own airline needs attention.

They must do that without breaking the three properties the game is built on:

| Property | What events must not do |
| --- | --- |
| No tick loop; state derived from the clock | Introduce background jobs that mutate airline rows on a timer |
| Offline play is first class | Punish absence, or make the reward depend on being online at a wall-clock instant |
| Server authority with regenerable offers | Trust a client's claim about which event was active or what it paid |

The design rule that follows from this: **an event changes the parameters a deterministic generator already uses, and nothing else.** A world event is a row in a versioned calendar; the board generator reads the calendar for the window it is generating, in JavaScript and in SQL alike. No event ever reaches into a player's airline and edits it.

## Three families

| Family | Lifetime | Who sees it | Primary reward | Earliest stage |
| --- | --- | --- | --- | --- |
| **Pop-up event** | Minutes to a few hours; one airline | The player it was generated for | A single unusually good leg, or a small story beat | P1 |
| **World (online) event** | Days to two weeks; everyone | Whole server, same window for all | Shifted demand and prices, plus event cosmetics | P2 |
| **Alliance event** | One week; one alliance | Alliance members | Shared cosmetic, alliance standing, bounded credits | P2/P3, after alliances exist |

They stack deliberately: a world event supplies the theme, pop-ups give the individual player something to do inside it, and an alliance event gives a group a reason to coordinate. A player who ignores all three must still be able to run a profitable airline. If events are ever the efficient way to earn, the balance is wrong.

## A. Pop-up events (P1)

A pop-up is a short-lived, airline-scoped opportunity surfaced in the operations inbox and, when the player is actually looking, as a quiet card — never a modal that steals a click from a flight control.

**Generation.** Deterministic, exactly like the slot board: an id encodes airline, window and index; the server regenerates the offer from the id and computes the payment itself. A pop-up is eligible when an aircraft of the airline is idle at or near the origin and the player has not already been offered that id. Candidate cadence, **revised during E1**: the first draft said one per 90 real minutes, which at the 60× clock is close to four game-days — a different game from the one with a four-minute market window. The cadence is therefore written in game time: one window every 12 game-hours (12 real minutes), of which roughly 55% hold anything, and a pop-up stays open for 6 game-hours. One per window per airline, enforced by the claim's primary key. Suppressed entirely during the first session until the guided first flight is settled.

The origin is deliberately **not** in the seed. The seed decides what the job is; the origin is any airport where the airline actually has an idle aircraft, checked against the server's own fleet rows. So the choice of origin is presentation and the eligibility check is the real rule — a client asking for an airport it has nobody at gets nothing, however it built the id.

**Kinds to prototype**, in rough order of effort:

| Kind | Hook | Shape |
| --- | --- | --- |
| Late charter | A group needs a lift from where your aircraft already stands | Single leg, premium fare, short acceptance window |
| Positioning deal | Someone pays part of a ferry you were going to fly empty | Reduced-cost repositioning toward your hub |
| Diverted cargo | Freight stranded by another carrier's cancellation | Cargo leg, needs shed or freight-capable aircraft |
| Film or survey flight | One-off non-scheduled work | Unusual routing, modest pay, collection progress |
| Airport invitation | A new or quiet airport wants a first service | Opens a destination, small one-time bonus, no permanent multiplier |

**Rules.** A pop-up expires on a real-UTC timestamp and shows the remaining time in both real and game units. Expiry is never a loss: no reputation damage, no penalty, no streak. Decline is a first-class button, and declining is remembered so the same kind does not reappear immediately. A pop-up never requires spending money that the airline does not have, never arrives while the only eligible aircraft is airborne with no slack, and never creates a flight that cannot be flown back from. Payment is capped relative to the ordinary board: candidate ceiling **+40% net over the best comparable exchange offer within reach**, so a good pop-up is a nice afternoon, not a strategy.

**Offline behaviour.** Pop-ups that expired while the player was away are listed in the inbox as missed, collapsed, without a figure attached that invites regret. Candidate alternative to evaluate in simulation: generate pop-ups lazily at session start for the window the player is in, so an absent player simply had none rather than having missed several.

## B. World events — online, shared, scheduled (P2)

A world event is an entry in a **versioned event calendar** shipped with the build and mirrored in SQL, exactly like the airport catalogue and the hash: `scripts/check-parity.mjs` must assert that the JavaScript and SQL calendars agree, because a disagreement means client and server price the same offer differently and every accept fails.

Calendar entry fields: stable id, schedule version, title, description, start and end in real UTC, region or airport selector, product selector (passenger, cargo, both), the bounded modifiers it applies, the cosmetics it can award, and a participation goal if it has one.

**Window discipline.** Start and end are real UTC instants, announced before they begin and visible with a countdown in local time. An event must be at least long enough that a player on one short session a day can take part: candidate minimum **five real days**, maximum **fourteen**, with no more than two overlapping events and never two that touch the same region. Events do not run during the first week after a balance change.

**Starter set to build first:**

| Event | Window | Effect |
| --- | --- | --- |
| Summer coast | 10 days | Raised passenger demand and prices to leisure airports in a selected region |
| Parcel peak | 7 days | Raised cargo volumes network-wide; more freight offers on the board |
| Airport opening | 5 days | One airport posts an unusual number of first services; opening cosmetic for early visitors |
| Air show | 5 days | Charter demand concentrated on one airport, plus a spectator arrivals bump |
| Relief airlift | 7 days | Cooperative goal; see alliance events below, but open to solo airlines too |

**Bounded modifiers only.** An event modifier is a named component in the same bonus budget as everything else, visible in the effective-bonus breakdown, and it applies only to its own component. Candidate ceilings, to be simulated against the existing caps in [balance](LONG_TERM_BALANCE.md): demand multiplier within **×0.8–×1.6**, price uplift at most **+20%** on top of permanent sources, never a fee or cost discount that stacks with solar beyond the existing total fee cap. No event grants a permanent multiplier, and no event bonus survives its end window for flights not yet departed.

**No penalties in the first iteration.** Later, bounded negative variation (a closed runway, a weather window that lengthens a sector) may be introduced only when all of these hold: it is previewed before the window opens, already-accepted flights are honoured at their quoted terms, an alternative routing exists, and the worst case is a smaller profit rather than debt. Offline airlines are never charged for an event they could not see.

**Participation and catch-up.** Event cosmetics are earned by verified settled activity during the window, with a low entry threshold so a casual player reaches the first tier. Candidate tiers: first eligible flight, five, twenty. Nothing is exclusive to payment. Commemorative pieces (a dated first-year badge) are honestly dated and never re-issued; ordinary seasonal looks return in a later window or have an alternate path, so missing one is not permanent exclusion.

## C. Alliance events (P2/P3)

These depend on alliances existing: searchable alliances, invites, roles, member cap and public hubs come first, as the roadmap already sequences. An alliance event is a **cooperative goal over a one-real-week window**, aggregating verified contributions from member airlines.

**Contribution.** Only a settled, eligible leg contributes, counted exactly once, attributed to the airline that flew it and the alliance it belonged to at settlement. Contribution is measured in event units defined per event (relief tonnes delivered, passengers carried to the region, distinct airports served), never in cash, so a small carrier flying turboprops is not competing with a widebody fleet on raw revenue.

**Fairness is the hard part.** Four rules:

1. **Dominance cap.** One airline's counted contribution is capped at a share of the alliance total — candidate **25%**, or `1/ceil(members/2)` where that is larger for small alliances. Flights above the cap still earn their normal pay; they just stop advancing the group bar.
2. **Recognition by participation, not volume.** Rewards have a personal threshold (took part meaningfully) and a group threshold (the alliance reached the goal). Every member who crosses the personal threshold receives the same cosmetic. A separate, visible contribution board exists for pride, not for reward scaling.
3. **Anti-collusion and alt resistance.** Members who joined after the window opened contribute at a reduced weight or not at all; airlines below a minimum age and settled-flight history do not contribute; alliance hopping between events is rate-limited; and ferry-loop or duplicate-settlement patterns are excluded by the same rules that already guard milestones.
4. **No bidding.** Alliances are not ranked against each other for a scarce prize in the first iteration. Each alliance meets its own goal, scaled to its active membership. Competitive leaderboards can follow once contribution accounting is proven honest.

**Goal scaling.** The goal is a function of the number of members who were active in the previous week, not headcount, so recruiting inactive members does not lower the bar and does not raise it either. Publish the goal and the scaling rule before the window opens; never retune it mid-window.

**Rewards.** Alliance banner or hub decoration, a dated event piece for participants, alliance standing, and at most a bounded credit grant that is small next to a week of ordinary operation — candidate ceiling **one quarter of the median member's weekly net**. No alliance event may be the best source of income, and alliance treasury payouts wait for the treasury design with its audit log.

## Rewards and economy guardrails

- Events pay in **recognition, cosmetics and access** first; credits are a garnish with a published ceiling.
- Every event modifier is a named, scoped, previewable component inside the existing bonus budget. No percentage-on-percentage, no silent stacking of two events on one leg: when windows overlap, the larger single modifier applies to each component rather than the product.
- Lifetime statistics, achievements and the annual recap count event flights as ordinary settled flights. Event activity does not get its own parallel wallet or XP track.
- Never retroactively reduce a payout that was quoted and accepted. Never revoke an earned event cosmetic.
- Measure before tuning: fraction of active airlines taking part, net profit per aircraft-hour inside versus outside the window, board starvation in the affected region, and whether the week after an event dips. A visible post-event trough is a balance failure, not a retention tool.

## Data and server authority

| Object | Shape |
| --- | --- |
| Event calendar | Versioned, source-controlled, identical in JS and SQL, parity-checked; id, schedule version, window in UTC, selectors, modifiers, rewards |
| Pop-up offer | Not stored. Id encodes airline, window and index; server regenerates and prices it, same trust boundary as the slot board |
| Pop-up claim | Row keyed by offer id, exactly like `slot_claims`; the primary key is the exactly-once guarantee |
| Event participation | Derived from settled flights joined to the calendar window; stored only as an idempotent aggregate per airline and event |
| Alliance contribution | Append-only, one row per eligible settled leg, unique on leg id; aggregates derived, never incremented from the client |
| Reward grant | Unique on (scope, event id, item id); claims idempotent, grants permanent |

Writes remain `SECURITY DEFINER` RPCs; clients hold no write grants. The server decides whether a flight falls inside a window using its own clock and the calendar version that was live at settlement, so a client cannot replay an expired event. Settlement stores the event id and schedule version it priced against, so an audit can reconstruct any payment.

## Surfaces

- **Events panel**: active now, starting soon, your progress, what you earned. Reachable from the main navigation and from the airport view when an event touches that airport.
- **Operations inbox**: pop-ups, event start and end, participation thresholds reached. Acknowledge and snooze; never a blocking dialog.
- **Board and map**: event offers carry a small marker and a plain-language reason ("parcel peak — higher freight volumes"), so an unusual number is explained rather than mysterious.
- **Mobile**: the panel is a full-height list on phones, consistent with the mobile-first work; countdowns do not reflow the layout every second.
- **Quiet by default**: respect the existing notification preferences, reduced motion, and the rule that nothing covers flight controls.

## Delivery stages

| Stage | Scope | Gate |
| --- | --- | --- |
| E0 **(built)** | Event calendar format, JS/SQL parity check, settlement records event id and version — no player-visible events | Parity test green; no change to any existing quote |
| E1 **(single player)** | Pop-up events: two kinds, inbox surface, decline, expiry, claim idempotence | Two-tab and refresh double-claim tests; cap on payout verified in simulation |
| E2 | One world event end to end (parcel peak), events panel, participation tiers, event cosmetic | Measured demand shift inside caps; no board starvation; offline airlines unharmed |
| E3 | Remaining starter events, overlap rules, previews and countdowns | Overlap resolution tested; no two events on one region |
| E4 | Alliance events on top of shipped alliances: contribution ledger, dominance cap, participation rewards | Contribution counted once across refresh/retry; alt and collusion rules tested with multiple accounts |
| E5 | Bounded negative variation, competitive alliance standings, legacy and anniversary pieces | Only after E2–E4 evidence and explicit owner approval |

Each stage ships behind an independent feature flag, with additive migrations and a calendar version that an older client can reject cleanly rather than mispricing.

## What exists today (E0, and E1 in single player)

| Piece | Where |
| --- | --- |
| Calendar, caps, window rules and the resolver | [src/events.js](../src/events.js) |
| Same calendar server side, plus `event_demand_at` / `event_price_at` / `event_at` | [supabase/migrations/0020_events.sql](../supabase/migrations/0020_events.sql) |
| Provenance: `flights.event_id` and `flights.event_version`, filled by an insert trigger | same migration |
| Pop-up generator, kinds, premium ceiling and eligibility (E1, generator half) | [src/sim.js](../src/sim.js) `buildPopup` / `popupFor`, constants in [src/events.js](../src/events.js) |
| Same generator server side, claim and decline tables, `aerovia_popup()` | [supabase/migrations/0021_popups.sql](../supabase/migrations/0021_popups.sql) |
| Calendar validation with no database: browser/SQL drift, caps, window length, crowding, real place names, resolver rules | `npm run test:events` ([scripts/check-events.mjs](../scripts/check-events.mjs)) |
| Calendar parity against a live database | `npm run test:parity` ([scripts/check-parity.mjs](../scripts/check-parity.mjs)) |

Pop-ups can be taken in single player: one card above the board, with "Take it" and "No thanks" (`Events.POPUP.local`). Online they stay dark (`Events.POPUP.enabled` is false, and `Remote.popup()` returns nothing).

### E1 rules as built

- **What is offered.** Only kinds that an aircraft standing ready at the origin can fly (range, seats, or a cargo shed with a freighter). A positioning deal flies toward home or is not offered, so there is none at home. The same filter is in SQL (`0023_popup_rules.sql`).
- **One window, one job.** Once shown, the offer keeps its airport and destination until the window ends; the save remembers what it was built from.
- **Expiry.** It cannot be taken after it expires, nor queued on an aircraft that would only be ready afterwards.
- **Ceiling.** It nets at most 40% more than *the same leg with the same aircraft as an ordinary board job*. This is a narrower reading than "the best comparable exchange offer within reach": it does not move while the card is on screen. The premium is not treated as a rush job, so the charter focus adds nothing on top. A leg that loses money as an ordinary job gets no premium.
- **World events.** Pop-ups are exempt: a boom or a strike neither raises nor lowers one.

### Not built yet

- The operations inbox and the list of missed pop-ups.
- Remembering a declined *kind*: only that window's offer stays away.
- The countdown in game units (it shows real time only).
- The airport invitation kind.
- Two tabs on one local save are not protected against each other.
- Online: an accept function that claims into `popup_claims` and releases it on cancel, the same pinned origin and profit ceiling on the server, and a client that shows only what `aerovia_popup()` returns. That function also takes a caller-chosen time, which should go before it is used.

The five starter events are shipped as **drafts** (`live: false`). The resolver returns the neutral result for every airport at every instant, so no quote in the game moves; the format is nevertheless exercised by real data rather than by a hypothetical. Provenance is stamped by a trigger on `flights` rather than by editing the six accept functions spread across five migrations, so no existing pricing path changes. Making an entry live is a separate decision with its own gate, and `check-events.mjs` asserts that none is live while the project is at E0 — that assertion is the thing to delete when E2 ships.

## Open questions

- Are pop-ups generated ahead of time per window, or lazily at session start? The lazy variant is fairer offline but makes "you missed it" impossible to show honestly.
- Do world events shift demand, or only price? Shifting demand is more interesting and much more likely to starve the board somewhere else.
- Should solo airlines have a path through relief-airlift style cooperative goals, or is that the one thing alliances are for?
- What is the smallest alliance that can be given a goal without it being trivial or impossible — and should two-member alliances get events at all?
- How do events interact with scheduled routes once those exist: does a route flown through an event window get the uplift automatically, or only legs booked during the window?
