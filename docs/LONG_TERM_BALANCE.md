# Aerovia — long-term economy, level progression and technical balance

Status: candidate specification, 17 December 2026. **No live balance changes.** Read with [airline design](LONG_TERM_AIRLINE_DESIGN.md), [community roadmap](COMMUNITY_FEEDBACK_ROADMAP.md) and [supply chain design](SUPPLY_CHAIN_DESIGN.md). All numeric targets are starting hypotheses to simulate and test against real players, not evidence of observed retention or a finalized economy. Use EUR internally as integer cents; distinguish real and game time everywhere. Design for months of growth, not rapid unlocks or forced daily attendance.

## 1. Baseline audit (current main before this documentation change)

Source: [data.js](../src/data.js), [sim.js](../src/sim.js), [README](../README.md), [architecture](ARCHITECTURE.md), migrations [0009](../supabase/migrations/0009_follow_up.sql)–[0012](../supabase/migrations/0012_computer_airlines.sql). No production telemetry or runtime benchmarking performed.

| Existing parameter | Value | Risk / implication |
| --- | --- | --- |
| Starting balance and fleet | €100,000, one Dornier 228; new Do228 €150,000 | Only €50,000 cash gap before second aircraft; add prudent operating buffer |
| Game clock | 60×, 90 game minutes = 90 real seconds | Fast clicks, very high potential throughput |
| Job window | 4 game hours = 4 real minutes at 60×, current/previous window accepted | Slow clock must not accidentally make interactive market refresh sluggish |
| Local scheduler catch-up cap | 48 game hours = 48 real minutes at 60×; online schedulers missing | Too short for overnight play; replacing with 8 real hours without income model risks huge inflation |
| XP | threshold round(260 × L^1.9); flight XP max(12, round(distance/3)), academy up to +30% | Unlimited parallel fleets accelerate both cash and XP |
| Aircraft gates | L1/3/4/6/9/11/14 (seven models; largest 290 seats) | All aircraft unlock far before cap L40; later levels need identity and goals |
| Office | gates L5/8/11/14/17, seats 1/3/5/8/12, 20/16/13/10/8% commission | Scaling capacity and lower commission can compound too quickly |
| Stands | 2/4/7/12/20/32, max at L16 | Early capacity unlocks; keep parking independent of scheduler and team desks |
| Surface access | Bus station €90k/€330k/€1m at L5/9/13 for +2/3.5/5%, train station €400k/€1.3m/€3.5m at L12/16/20 for +4/7/11%, combined cap +15% | Two ways to the same door; the cap only bites at both top levels |
| Hotel | €150k/€560k/€1.7m upgrades, €8k/€20k/€45k per real hour, 8-hour safe | At full collection, income can dominate flight profits after slowing clock |
| Existing offers | generated airports, distance-based rate/load, seeded congestion/urgency, NPC claims | Not a counted passenger/cargo inventory yet |

A reproducible arithmetic illustration (not a playtest): starter Do228, 500 km passenger job, normalized load 0.8, no congestion/urgency/ferry/building effects, starter-sized job. Current gross = 500×11×(0.7+0.3×0.8)=€5,170. Direct cost=500×4.2+260=€2,360. Net €2,810. Estimated full cycle = 500/380×60+22+45 = 145.95 game minutes including standard turnaround. At 60× that's 2.43 real minutes and an idealized €69,313/hour if continuously filled; at 10× 14.59 real minutes and €11,552/hour. Real returns are lower with queues, downtime, empty legs, competition and smaller demand. At a 20% gross commission, net is €1,776/leg, not 80% of net. Theoretical eight-hour continuous automated return at 10× = 32 legs × €1,776 = €56,832 for one aircraft: do not activate such an offline allowance at existing rates without calibration. Current L1 hotel cap is €64k per collection; €150k/€8k=18.75 credited earning hours before land and collection losses. Slowing flights alone would make hotel income relatively overpowered.

With €20k example reserve, second starter aircraft needs €70k more cash, or 25 identical manual legs; at 10× about 6.1 hours of fully utilized real cycle time before extra idle time. Retaining current cash/XP initially is a reasonable experimental control, not a decision to keep rates forever.

## 2. Pacing candidate — split the clocks

| Domain | Proposed first test | Design constraint |
| --- | --- | --- |
| Flight movement and turnaround | Test 8×, 10×, 12×; initial candidate 10× (90 game minutes = 9 real minutes) | First regional route lands during one session; no need to stare at animation |
| Exchange offers | 3–6 real minute generation window; enough early choices, preview expiry | Separate market epoch from flight clock; existing two-window semantics and NPC claim latency need retesting |
| Scheduled service | Real departure/arrival timestamps; small rolling schedule | Show real ETA and game duration, no separate physics per mode |
| Build/training time | Real hours/days where meaningful; no arbitrary multi-day delay for basic onboarding | Preview completion; stage future unlocks; first simple facility upgrades immediate |
| Offline operation | Trial 8–12 real-hour reservation horizon with per-aircraft utilization/demand budgets and hard caps; first test shorter horizon until calibrated | No 24/7 infinite earnings; all already-committed eligible legs settle even if logged in later; optional renew when next online |
| Events, membership invites, referrals, billing, staff age | Real UTC; display player's local date/time where useful | DST/clock rollback safe, never accelerated staff aging or subscription expiry |

Do not convert entire historic state by multiplying all timestamps. Flight rows and accepted economics are versioned commitments. Add a versioned epoch/rate mapping (continuity at cutover) or real-UTC authoritative flight time for new commitments; keep old arrivals/follow-ups and prices stable. Market IDs include epoch/version to avoid old claims colliding. Clarify handling of contract deadlines, NPC deterministic schedules, daily boundaries, cached local saves, hotel income, offline cursor, old clients, parity and cutover deployment. Test clock transition at exact departure/arrival, during ferry and turnaround, between booked legs, across DST and when offline. No user-clock authority for online play.

## 3. Long-term progression targets

Standard cohort for experiments: one player, 20–45 real minutes of active planning across 1–3 sessions on active days, five days/week, uses allowed queued/automated services, no referral/payment/admin bonuses. Manual-only, casual (2 days/week), power user, shared airline and offline returning cohorts are separate. Measure elapsed calendar time AND active planning minutes AND aircraft operating hours; do not confuse them. Let skilled players progress faster, not orders of magnitude faster. An active return should offer at least one meaningful decision, even if next aircraft is days away.

| Stage | Candidate levels | Target elapsed for standard cohort | Milestones |
| --- | --- | --- | --- |
| First session | L1–2 | first 10–30 min | First short flight, net quote, queue, ledger and next expansion visible |
| Local operator | L2–4 | days 2–7 | Second aircraft around days 3–7, first lots/upgrades; learn return legs |
| Regional operator | L5–8 | weeks 2–4 | First affordable online scheduler, small permanent route network, 2–5 aircraft, cargo choice |
| Established carrier | L9–14 | months 1–2 | Regional jet/first narrowbody opportunities, maintenance and staff specialization, 5–10 aircraft |
| Network airline | L15–24 | months 2–4 | First secondary base, more varied routes, larger aircraft only with capital/service compatibility, 8–16 aircraft |
| International airline | L25–34 | months 4–8 | Widebody/global route viability, multiple bases, 15–25 aircraft depending strategy |
| Legacy carrier | L35–40 | months 8–12+ | Advanced airport infrastructure, aircraft history, mastery, varied objectives; no forced reset |
| Beyond cap | mastery/collections | ongoing | Airline identity, route quality, cosmetics, new content and challenges, not uncapped profit multipliers |

These are calendar targets, not minimum time gates; avoid a hard daily XP ceiling or punishing returning players. Do not promise level 2 within 30 min if 10× and current XP cannot achieve it; use an earned tutorial milestone or a modest one-time L2 adjustment only after measured first-session trials. Levels are eligibility, not automatic purchases; large asset unlock and actual acquisition can differ by weeks. Keep L40 initially; do not inflate cap just to stretch time. Proposed aircraft eligibility ladder to test **1 / 4 / 6 / 9 / 14 / 18 / 25** instead of current 1/3/4/6/9/11/14; preserve existing aircraft/entitlements even if player falls below new gate. Offer smaller/used sidegrades between big unlocks and different cargo/passenger niches. Facilities should keep unlocking meaningful upgrades through L35+, not every economy tool by L17.

### XP model and tuning methodology

Current cumulative thresholds: L2 970; L3 2,097; L4 3,621; L5 5,534; L6 7,825; L9 16,906; L11 24,753; L14 39,140; L17 56,601; L20 77,078; L30 166,534; L40 287,665. At 167 XP/500km leg, L5 takes 34 identical legs, L40 1,723 with no modifiers. A larger fleet makes this much faster in calendar time. Do not simply multiply XP thresholds by an arbitrary factor or reward ferry km. Simulate candidate thresholds based on targeted cumulative verified XP at day 7/30/90/180/365.

Candidate XP formula for sandbox comparison:
- Base XP = max(12, round(revenue_distance_km/3)) for eligible settled revenue service, excludes empty ferry; do not issue XP for cancelled/duplicated legs.
- Apply bounded utilization/service coefficient (e.g. 0.75–1.10), academy +0–30% as already earned, and optional first-time network/contract milestones as small finite bonuses. Avoid paying both full flight XP and uncapped contract bonus.
- Test diminishing **marginal airline XP contribution of parallel operations**, not income reduction or a hard limit on play. Example effective progression units F^0.70 for F equally utilized aircraft (10 aircraft yield ~5 progression units, 32 ~11.3), implemented only with a clearly displayed deterministic window/accounting model; not a per-login/two-tab exploit. Consider a segmented level curve as a simpler alternative. Compare both before adopting; never secretly confiscate earned XP. Staff and aircraft lifetime XP/statistics retain their actual totals.
- Use milestone achievements for new airport or service type, not repetitive click rewards. Keep daily goals optional. Route-specific mastery capped and separate from account XP; no perpetual stack of efficiency modifiers.

Migration: preserve raw earned XP and historic level; grant permanent eligibility for legitimately owned assets. If curves change, maintain a monotonic account level floor or map progress within current level into new thresholds, with versioned migration and idempotent audit. No forced reset or mass cash clawback. Old and new cohort differences monitored and compensated only if necessary, with transparent changelog.

## 4. Economy accounting and balance rules

**Settled flight revenue** in future capacity-based model = sum(boarded passenger counts × fare by cabin) + actual loaded cargo kg × rate + authorized ancillary/contract revenue. Current exchange gross is normalized rate/km with load/congestion/urgency; retain it until capacity model passes shadow parity and balance tests. A leg has one immutable price/cost/demand snapshot and one primary settlement key. Revenue is credited only once. **Operating contribution** = revenue − fuel − airport/handling/turnaround cost − ferry costs − scheduler commission − optional maintenance reserve − explicit per-flight staffing cost (deferred). **Cash flow** also includes building purchases, aircraft purchases/resales, leasing payments, refunds, one-time grants and collected passive income. Asset values and depreciation are separate from cash. Maintenance reserve is either an analytical forecast or a true cash escrow, never both charged again when serviced.

### Operating margins and relative strength

Candidate measured bands, not hard price floors: normal suitable flights at 20–40% net operating margin after direct costs, lower for automatic or low-load services; urgent/special cargo higher only if rare and requiring real capital/coordination. Do not create losses for every unavoidable starter choice; show break-even and meaningful alternatives. Test manual net per assigned aircraft-hour 1.15–1.5× comparable automatic operations, rather than unlimited manual speed advantage. Do not guarantee every flight profit. Repositioning is a cost and adds elapsed time; include full turnaround and ferry in profitability rates. Forecast ranges, not fictional guaranteed returns. Compare short/medium/long-haul, regional/major/underserved airports, passenger/cargo and all aircraft classes.

**Prices/ROI calibration:** use representative earned operating contribution per real day (including realistic downtime), not best-offer theoretical profit or hotel income. Example target payback of a marginal new starter acquisition 5–14 active days, regional aircraft 2–5 weeks, narrowbody 1–3 months, widebody 3–6 months, new base 2–4 months. Building upgrade marginal payback 2–8 weeks early and 1–4 months late where it is purely financial; unlocks/visuals assessed differently. Calculate incremental contribution relative to previous state, including lost alternative investment and capex, not total airline income. If target weekly net contribution is €75k, a 6-week incremental-return investment target would be €450k at that *incremental* return, not a generic price for every aircraft. No final repricing in this document.

**Demand and fair allocation:** capacity per directional route/time window/segment, deterministic generation keyed by region, date, events, airport profiles and capped congestion. Exchange and recurring services must share demand budget or clearly separate non-overlapping quotas. Never use live mutable state in a previously accepted offer quote without snapshot/versioning. Allocate atomically; prevent duplicate passengers/cargo and stale offers; limit dominant airlines' advance reservations, not their earned fleet. Ensure starter-compatible jobs and affordable return options. Do not use global inflation tied solely to top players' wealth. New areas have viable catch-up niches, not a free money faucet.

**Capacity and bonuses:** independently validate airframe, payload/range, cabin limits, airport class, stand, crew certification, service times and reserved funds. Bonuses have named components and explicit scope. Initial sandbox caps to test: aggregate fuel discount ≤25%, total fee discount ≤65% (preserves current solar cap), total passenger/cargo price uplift from permanent sources ≤35% before explicit temporary event or contract terms, duration reduction ≤15% from weather/crew combined. Existing max cargo shed +26% and cold store +26% compound to ~+58.8% on home freight today, so audit before enforcing a cap; grandfather paid commitments, propose a transition and avoid retroactive loss. Showing effective bonuses is **done**: Sim.bonuses() feeds the "What your airport adds" breakdown in the accounts, which names each component, its scope and any cap that is binding, so a future cap can be explained before it is enforced. Surface access (bus station and train station) is the first capped bonus budget in the game: the two add up to at most +15% on every passenger flight, so the late +11% train station and the mid-game +5% bus station no longer simply stack. With shops +20% at home that holds permanent passenger uplift at exactly the +35% ceiling above. The cap lives in SURFACE_CAP in src/data.js, Sim.surfaceFx() and aerovia.surface_fx() in 0017_surface_access.sql, and the lot panel names the effective combined figure. Apply discounts only to their component; no duplicate stats, percentage-on-percentage bugs or bonus reducing cost below zero. Permanent research/staff/facilities should share the same capped budget rather than each grant unlimited global multipliers.

**Passive and offline income:** hotel/income lots should be supplementary; target passive share ≤10–20% of typical comparable airline's total operating income, not a new account's only viable source. Test lower real-hour rent, capped collection or operating-linked income; preserve already accrued balance, avoid incentivizing eight-hour alarms, allow one daily collection at calibrated cap. Referrals (issue #231) and achievements have capped rewards; no tradable/refundable voucher arbitrage. Scheduled operations and automation need a bounded cash/seat/day budget; once forecast reserves run low, pause future uncommitted legs. Inactive players keep owned assets and no surprise fixed expenses. No salaries initially; evaluate only after sustained profitability evidence. No premium gameplay currency or paid boost assumed.

### Cosmetic progression and optional spending

See [cosmetic design](COSMETIC_PROGRESSION.md). Earnable visual collections should span founding through L40 and post-cap mastery, independent of income and XP rates. Milestone awards are permanent and idempotent; avoid repeatable cash incentives, artificial rarity grind, paid acceleration and permanent profit multipliers. All equipped appearances must have zero effect on operational calculations, ranking and staff skill. Basic branding and changing owned cosmetics free; optional in-game cosmetic purchases only after discretionary-income and reserve simulations, with transparent fixed prices, no resale or recurring expenses. Test a cosmetic-heavy spender against an equivalent non-spender to ensure a viable operating buffer; do not rely on cosmetic sinks to repair core inflation. Supporter entitlement is cosmetic-only and separate from earned collection.

### Cash reserve and recovery

Proposed starter safety buffer = max(€20k, cost of next two viable starter operations) for affordability warnings, not a compulsory deposit. Future recurring commitments use reserve based on worst credible fuel/fees, maintenance and planned leg exposure; atomically reserve only actual unavoidable liabilities; release on completion or eligible cancellation. Player can take low-cost recovery flights or cancel uncommitted contracts if cash is tight. Never pay out fake costs or enable repeated rescue-money farming. If lending introduced later, cap exposure, disclose rates and no debt compounding while offline; avoid bankruptcy/reset as default. Aircraft resale pays residual value with no buy-sell profit loop; test vouchers, depreciation, leases, transfers and refunds. Shared members require spending permissions and transaction audit.

## 5. Simulation and telemetry before implementation

Create deterministic sandbox runner (proposed scripts/simulate-economy.mjs, separate from prod) reading real catalogue/formulas; seeded identical demand and strategy cohorts. No production writes or invented telemetry. Use daily snapshots with simulated flights, utilization, XP, cash, net worth, operating contribution, upgrade choices and opportunity costs.

| Dimension | Cases |
| --- | --- |
| Clocks | 60× control; 8/10/12× candidates; market window independent |
| Time budgets | 10/30/60 active minutes/day; 2/5/7 days/week; 8h/12h bounded offline; 7/30/90-day breaks; shared/team high activity |
| Networks | Starter/remote/island/major airport; one base vs multiple; exchange only, manual queue, mixed scheduled/contract |
| Aircraft | 1, 2, 5, 10, 20, 32+; suitable vs oversized; cargo/passenger; high ferry distance |
| Growth | D1/D3/D7/D14/D30/D60/D90/D180/D365, P10/P50/P90 cohort progression, capital accumulation, assets acquired |
| Economy stresses | Reduced demand, NPC saturation, urgent jobs, fuel +/−20%, capped bonuses, maintenance/lease/referral scenarios; 2× and 10× population |
| Abuse | Bot claim spam, repeated cancel, overlapping legs, unlimited routes, replay, colluding accounts, alt referrals, rare high income stacking, double settlement |

Release gate: typical starter can complete meaningful first task in session; median unlock/ownership cadence aligns with target bands; realistic automatic cash flow does not dominate; active players can find profitable routes without camping market; top cohort does not exhaust all unlocks in weeks. Ensure not every price decision favors same aircraft/airport. No impossible cash-recovery cases in ordinary scenarios; no overbooking or negative cost exploit; identical ledgers after one large or many small settlement calls. Document seed/config, distributions and failed targets; change one major lever at a time. Use sensitivity chart for clock, prices, XP curve, operating margin, automation, hotel and demand. Require owner review before live changes.

Privacy-preserving first-party telemetry (proposed): founded airline, first quote/claim/departure/landing, first follow-up, first aircraft purchase, active calendar day, completed flight, idle reason, market offers eligible, claim conflict, scheduler use, upgrade, route open/pause, contract completion, cash/XP distribution, support/community participation. Use coarse event timestamps and pseudonymous IDs; no emails, private chat, raw device identifiers in reports. Aggregate cohort retention D1/D7/D30, session frequency, time to first/second aircraft, unlock time, total and median wealth, median net per assigned aircraft-hour by class, cash sources/sinks, fraction idle, starvation, P95 request latency and error rates. Define D1/D7 as actual active real-day return, not passive settlement. Separate active play, offline operation, NPCs and staff/test accounts. Retention and revenue trends are measurements, not targets to optimize through pressure tactics.

## 6. Technical execution / data ownership

Preserve no-tick design and static frontend + authoritative database. Add new tables only when necessary; no per-aircraft or per-person update loop. Server-controlled time, random seeds, economics, eligibility and ownership; private tables + narrowly scoped RPCs/views. Version catalogue and balance rules. Use integer cents for money, integer pax/kg, explicit time units; rounding rules same in JS and SQL. Prefer generated shared configuration and parity fixtures over manually divergent literals. Do not trust client quote or member role.

Suggested entities (conceptual, not ready-to-run schema):
| Domain | Data / invariant |
| --- | --- |
| Clock/config | version, effective UTC, game epoch, scale, window ID; immutable historical version |
| Flight/commitment | stable ID, airline/airframe, route/contract/product, from/to, UTC depart/arrive/ready, booked config, payload, gross/cost/commission, settlement status; no overlaps incl turnaround/maintenance |
| Route/version | direction(s), frequency/timetable, assignment, product, fare strategy, active/pause state, finite reservation horizon; edits create new version |
| Demand/reservation | airport pair/window/segment capacity, reserved/consumed; atomic claim/release, no oversell, unique journey/leg identity |
| Finance/ledger | unique source event, signed cents, category, settlement time; auditable cash and liability/reserve, balances reconcile |
| Base/airport | catalogue and game constraints, local upgrade/stand capacity, aircraft home assignment, compatible operations |
| Personnel/history | staff group/type/rating, training due timestamp, assignment snapshot, idempotent XP; airframe lifetime aggregates and non-economic museum collection |
| Community/identity | membership/permissions, suggestions/votes, referral cap, support entitlement; no economy access from public display fields |
| Metrics/snapshots | real-day aggregates, coarse cohorts, immutable annual summaries; pagination and retention policy |

### Settlement design

- Use transaction locks in documented stable order (airline/aircraft then demand reservation), unique request/settlement keys and constraint checks. Retry transient errors safely; do not apply money/XP twice. Test two users and two tabs accepting same offer and overlapping route/maintenance; shared airline spending races. A previously valid booked flight should land and pay even if new config or membership changes.
- Rolling schedule materializes a bounded number of future commitments from timetable; no job-by-job backdated public market claims. Scheduler may pre-reserve valid future private quota or use separately budgeted demand, with clear economics and expiry. Catch up only eligible reserved/approved operations through horizon; use chronological cursor and batch limit, resumable idempotently; render pending settlement rather than silently drop earned flights.
- Demand uses bounded window buckets indexed by origin/destination/time. Public visitor board uses scoped cached safe projections (arrival/ground/departure) and client interpolation. No request per frame. Keep jobs/ranking/leaderboard/ledger indexed and paginated; lifetime aggregates derived from authoritative settled events, not mutable UI estimates.
- Offline local simulation uses same versioned formulas, but shared community/market/payment features require online server authority. Prevent local save import into multiplayer cash. Use service worker with versioned caches; server enforces compatible protocol or read-only upgrade state. Never expose private keys.
- Security tests include RLS/ownership and direct mutation denial; rate limit public write endpoints; SQL injection/XSS/payout forgery; role and invite replay; payment entitlements separate from economic privileges. Parity must cover exact clocks, catalogue, quotes, XP, route capacity, cancellations, maintenance and settlement. Extend current check-parity.mjs and SQL security fixtures rather than remove checks.
- Staging acceptance performance targets, provisional: P95 quote/board read <500ms and mutation <750ms at 100 simulated concurrent active airlines (excluding network variability); batch settlement bounded (<2s typical airline batch), no unbounded scan; test with 10× growth, report actual p50/p95/error/query plans. UI stays responsive on mobile, fallback without WebGL, no blocking full simulation at load. Budget model complexity before adding staff individuals or connecting itineraries.

## 7. Rollout and change management

1. Baseline instrumentation and deterministic simulator, validate deployed migration state and test with current catalogue. No production data changes from this design.
2. Trial clock/market separation and starting progression in staging or isolated test worlds; preserve existing commitments and compare controls. Choose clock, price/XP strategy and hotel/automation model together, not a standalone speed nerf.
3. Ship scheduler parity, bounded planning, starter onboarding and recovery as a vertical slice with migration rollback/cutover tested. Only then activate revised economy after owner approves measured results.
4. Capacity-aware routes and economy ledger, local/online parity and versioned commitments. Maintenance and route/airport segmentation follow. Incremental scheduled route, reputation, base, staff, cabin and collection features.
5. Controlled rollout with flags and monitoring; ability to pause new bookings/features without invalidating accepted flights or player assets. Never roll back economic history by deleting ledger rows. Correct with traceable idempotent adjustments. Publish clear player-facing notes, monitor distributions/retention, revisit balance after comparable cohorts. No live salaries, real billing or permanent seasonal reset without separate approval.

Design goal: **short meaningful sessions, long ownership horizon, strategic choices, predictable recovery, fair competition**. The first release should be fun before international expansion exists.
