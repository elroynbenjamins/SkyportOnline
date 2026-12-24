# Aerovia — long-term airline game design

Status: proposed design, 17 December 2026. Companion to [community-feedback roadmap](COMMUNITY_FEEDBACK_ROADMAP.md) and [economy, progression and technical balance](LONG_TERM_BALANCE.md). These are hypotheses for staging and playtesting, not promises, live changes or a replacement for the 174 external feedback references. The owner wants a slower, persistent game with months of development, meaningful investments and no pressure to remain online. Target the current browser game, not archived Godot.

## Design direction

Aerovia should be an airline you build, not a series of unrelated jobs you click. The active loop is finding an attractive flight, choosing a suitable aircraft, monitoring operations and reinvesting. The persistent loop is developing networks, staff, airports, reputation, collections and community relationships. Preserve the flight exchange as a useful starting point and opportunistic supplement indefinitely. Avoid a mandatory daily grind, artificial waiting gates, rapidly exponential money, resets, paid acceleration or competitive advantages for supporters. Progress through better decisions, regular short sessions and time spent operating, not click speed. Time to a meaningful first flight must be short; time to an international carrier must be long.

### Three operating modes

| Mode | Purpose | Trade-off |
| --- | --- | --- |
| Exchange (existing) | Pick live passenger/cargo jobs; fill idle aircraft, test regions, reposition profitably | Active choice and opportunistic higher returns; availability varies |
| Scheduled services (new) | Establish recurring owned routes with assigned aircraft and a timetable | Predictable, lower-touch income; limited demand, capacity, reliability and frequency |
| Client contracts (existing, expand) | Finite series of legs or volume with deadline and reputation | Higher potential return for coordination and completion risk, not guaranteed bonuses |

Never double count one flight as two economic operations. A contract may designate a scheduled departure only after a dedicated allocation model; first iteration keeps them mutually exclusive. Alliance contributions are tracked on the underlying eligible leg, not extra flight revenue.

## A. Scheduled routes and airline networks (P1 foundation → P2)

Existing single follow-up and exchange scheduler are not a permanent network. Add **Routes** after the P0 scheduling, market availability and economy work. Start with one regional return service and a single aircraft; later increase slots by operator licence/office and base capacity. Suggested unlock at level 4, once a player has demonstrated the first few flights; no large upfront charge for the first route.

- Route detail: directional demand, distance, airport and aircraft restrictions, expected passengers/cargo, load factor, estimated costs, frequency, route history and projected operating profit, with explicit real/game-time units. Preview both directions and repositioning. Bidirectional service means two distinct legs, not teleportation.
- Define route identity by airline, origin, destination, product and schedule version. Origin and destination demand differ. Publish a finite rolling itinerary, with departure/arrival/turnaround, aircraft assignment and fuel/cost snapshot. Assign aircraft or a bounded group; never overlap with exchange jobs, training or maintenance. Show actual versus forecast. Freeze accepted legs; edits affect future unreserved legs. Pause immediately after committed legs; don't delete airborne legs.
- Demand uses a bounded per-route/window pool or deterministic server-reserved quota across exchange and scheduled services, so twenty airlines cannot each sell the same passengers. Reserve actual passengers/cargo, not just an unlimited abstract job; release eligible cancellations atomically. Use a staged shadow model before replacing today's normalized job pricing. Allocate active/manual and scheduled capacity fairly; reserve a starter service floor and give smaller airports viable regional niches.
- Frequency affects load and reliability; a route with weak demand may lose money. Use a suggested frequency, bounded fare strategy (value/standard/premium) rather than micromanaging every ticket. Cap frequency and future reservations; no infinite compounding. Route familiarity improves forecast precision or small capped service benefits, not permanent exponential demand. Do not penalize taking a break.
- Later: connecting itineraries, through baggage and codeshares, with unique passenger journeys to prevent counting every connection as a new passenger. Add connection-bank planning only after direct services work.

Acceptance: identical quotes and settlement local/online; route pause/resume, aircraft substitution, stranded fleet recovery, double-claim/oversell resistance, cancellation/release, both-way demand, mid-flight edits, return schedule and cash reserves tested. Measure net profit per real-hour and per committed aircraft-hour by mode; protect exchange viability.

## B. Cabin products, service and airline reputation (P2)

Begin with simple aircraft-specific presets: dense economy, standard, mixed business/economy. Later add premium economy and first class for appropriate types. Configurations use integer seat-space units and a validated layout envelope, not real aircraft certification claims. A seat-space example for a hypothetical 180-unit aircraft: 1 economy, 1.4 premium economy, 2.5 business; 20 business and 20 premium leaves 102 economy (142 passengers); actual type-specific rounding, exit limits and cargo constraints required. Preserve purchase model and existing seats until opt-in retrofit. Refits cost and take time on ground; do not modify capacity of accepted legs. No need to choose menus per flight.

Demand segments: leisure, regional commuter, business, premium and cargo. Higher fares trade off against load and cost; avoid every player choosing premium as dominant. Flight academy and cabin crew service, lounges and catering can affect a small bounded service score, but do not stack direct revenue multipliers indefinitely.

Separate airline-wide **reputation** from existing per-client contract trust. Use rolling completed services, punctuality relative to published schedule, fulfilled demand and service quality; display component breakdown and uncertainty on small samples. Start neutral, use sample-size shrinkage, cap change per real day, no automatic reputation decay for inactivity. Cancellations before commitment/maintenance pauses and unavoidable simulated world events should not count as player misconduct. Reputation may unlock prestigious opportunities and improve willingness-to-pay within a cap; don't permanently starve newcomers or make recovery impossible. Contract trust remains a distinct metric.

## C. Multiple airports and airport identity (P2 → P3)

Current home airport and six lots are valuable. Retain the headquarters and let players establish a modest **operating base**, then upgrade a hub. Proposed first base gate level 15 plus affordable reserve and operational milestones (not only XP); second additional base around level 25; global expansion later. Start at two to four stands, limited local services and bounded office capacity; avoid duplicating all HQ upgrades globally. Aircraft has one assigned base, may visit elsewhere; transfer requires feasible repositioning and available destination stand. Guests can appear visually without consuming those stands (issue #233). Actual service-market revenue is later, opt-in and balanced.

Model **airport characteristics** using curated game data, not unverified real-world claims: runway/aircraft class, airport size, regional/business/tourism/industrial demand, service availability, noise/seasonal limits and landing/handling fees. Tag simulated values as game abstractions. When restrictions change, honor reserved flights and offer relocation/alternate type instead of grounding old fleets. Starter home selection needs viable nearby destinations and recovery options. Maintain airport identity and data licensing/provenance; new airports trigger seed, nearest-neighbor and parity regeneration.

Add buildings by purpose; don't fill every land plot with passive money:
| Candidate | Unlock/role | Priority |
| --- | --- | --- |
| Operations centre | Route overview; use office extension before separate building | P1/P2 |
| Lounge and catering | Premium/service product; explicit local service | P2 |
| Paint hangar | Cosmetic liveries/refits, no extra economic multiplier | P2 |
| Recruitment/training | Extend existing academy and hangar (issue #234), no duplicate mandatory centre | P2 |
| Observation deck/museum | Airport photo/legacy collection; mostly cosmetic | P2 |
| Business terminal | VIP charters after regular network validated | P3 |
| De-icing facility | Optional winter reliability, not a must-buy tax | P3 |
| ATC tower/fire and rescue | Airport expansion certification and visual identity; no simulated safety incidents needed | P3 |
| Crew hotel | Only if crew rest is introduced; distinguish from existing income hotel | P3 |

A facility may unlock functionality, improve a bounded component or provide cosmetics; upgrades need an understandable reason, local vs global scope, cost, maintenance impact and payback. Existing fuel farm, hangar, school, solar, shops, mail, hotel, cold store, bus and coach station and train station are not new features. Ground access already has two rungs sharing one capped bonus, so a third landside facility needs a different job than selling the same arriving passenger twice.

## D. Aircraft lifecycle, ownership and collection (P1 → P3)

Expand the planned maintenance/resale foundation with immutable aircraft career history: unique airframe ID, registration history, acquisition date, model, hours/cycles, distance, passengers/cargo, visited airports, maintenance/overhauls, previous airline names if public. Persist lifetime aggregates separately from paginated logbook; never disclose prior owners' private finances. Retirement into museum creates a non-operating collectible; no flight income or repeated refund. Let players preserve starter aircraft. Classic aircraft and iconic large types can be earned via long-term milestones or purchased with in-game funds, not loot boxes. Historical types may have niche charter value and realistic game tradeoffs, not universally better stats. Aircraft maker milestones, liveries and airline branding are cosmetic collection goals.

Leasing is optional after cash-reserve model: fixed contract term, deposit and capped affordable periodic payment; show effective total cost and residual ownership, no instant resale, no surprise compounding debt. Pause/repossess safely on inability to pay rather than taking an airborne aircraft. Use grounded replacement purchase reservations and delivery date to simplify fleet renewal; gate large aircraft by capital, compatible airport/route and certifications, not XP alone. No mandatory real money.

Private aviation, business jets, helicopters and offshore/island charters are distinct products, not a new game mode for every vehicle class. Prototype one small aircraft category and niche demand after core scheduled services and airport characteristics. No mandatory rail/factory sim.

## E. Living world, events and social identity (P1/P2 → P3)

Add airport arrivals/departures board from authoritative flights (reuse visiting-aircraft projection, #233): flight code, airline, origin/destination, estimated time, boarding/landed/turnaround/departed, click to map or safe profile. Real time and game-time labels; bounded cached reads; distinguish real players, NPCs and ambient art. Public airline profile: home, fleet composition, route network, founded date, public achievements, optional stats and badge. Respect privacy and moderation. Airport photo mode, hide UI and deterministic camera presets; showcase only consenting public information. Airline team and alliances remain separate systems (#232 and existing roadmap), with roles, audit and contribution caps.

[Dedicated events design](EVENTS_DESIGN.md) specifies the three event families (airline-scoped pop-ups, scheduled world events and cooperative alliance events), the versioned event calendar mirrored in JavaScript and SQL, bounded modifiers inside the existing bonus budget, contribution accounting and staged delivery gates. In summary: world events use deterministic windows with versioned schedules and clear start/end in real UTC. Examples: summer tourism, Christmas parcels, airport opening, sports charters, airshows, aviation anniversary, humanitarian supply missions. Initial events offer extra capacity/demand or cosmetics, not penalties for offline players. Later price/weather variations can be bounded, previewed, honor existing commitments and have viable fallback routes; no catastrophic debt. Cooperative goals aggregate verified contributions once, limit one airline's dominance and recognize smaller contributors without needing competitive bidding. No exclusive paid participation; optional catch-up for cosmetics. Avoid event-only profit inflation and repeated passive bonus stacking.

## F. Progression, onboarding and return reasons (P0/P1 → P2)

- Guided onboarding: select viable airport, inspect net quote, accept flight, queue return flight, collect, see ledger, understand first expansion. Interactive map and small parallel goals while a flight is airborne. Contextual handbook explains offer expiration, ferry, units, range, real time versus game time, reserve, crew and contracts. Skippable, replayable; no unnecessary tutorial currency flood.
- Achievements: first flight, first new aircraft, airports and countries visited, regional network, passengers/cargo, service reliability, lifetime km, fleet expansion, manufacturer milestones and legacy aircraft. Count real settled activity; separate one-time unlocks from repeatable rewards. Avoid unbounded cash rewards, trivial route spam, streak loss and seasonal reset. Weekly optional goals over daily obligations; reward mainly cosmetics/recognition plus bounded modest credits. Daily goals are currently not built per README.
- Progression map: clear next unlocks, multi-week and multi-month goals, sidegrades at each tier, post-cap career mastery and cosmetics rather than uncapped revenue multipliers. Actual level/growth targets in [balance design](LONG_TERM_BALANCE.md). Airport/country discovery should reward meaningful destinations once; do not encourage flying unprofitable routes solely for repetitive XP.
- Lifetime statistics and annual airline recap: snapshots of flights, distance, passengers, cargo, longest route, top destinations, net operating result and aircraft career, distinguishing estimates from counted totals and real from in-game time. Retain immutable annual snapshots and private/public opt-in summaries. Founding/anniversary recognition cosmetic; no legacy permanent profit bonus.
- Operations inbox: actionable categories idle aircraft, unassigned routes, maintenance, funds at risk, contracts expiring; acknowledge/snooze and compact summary. Optional suggestions based on verifiable net quotes, never automatically spend money. Route P&L, network heatmap, capacity utilization, runway/airport viability and marginal upgrade payback. Use existing Accounts ledger instead of a second wallet/stat system.
- Responsive installable PWA, safe app shell/cache versioning, offline read-only shared state and explicit separate local play. Never queue offline purchases as if accepted or mix local saves with online money. User-controlled push/alerts only after opt-in. News, feature board and supporter page use existing issues; no paywalls on normal tools.

## G. Visual progression and customization (P1 → P3)

[Dedicated cosmetic design](COSMETIC_PROGRESSION.md) defines the collection, airline identity and tag, aircraft livery and individual overrides, functional building-level visuals, airport decoration sockets, manager suits and role-specific personnel uniforms. Give basic high-quality options at founding, then earn increasingly distinctive styles through settled-flight, destination, fleet, airport, contract, anniversary and mastery achievements. Keep all existing structural capabilities independent of cosmetics. Shared airline appearance requires explicit permission; personal avatar is per user. Reuse existing renderer, finite templates and cached previews; supporter looks remain optional and purely visual. Cosmetic progression is a long-term goal in its own right rather than a way to increase income.

## Delivery sequence / gates

| Track | First playable result | Required foundation |
| --- | --- | --- |
| P0 progression/clock/economy audit | Measured starter journey, safe clock candidate, onboarding, market and scheduler parity | Baseline telemetry, test fixtures, no live rate changes |
| P1 route foundation | Capacity ledger, simple round trip, preview and manual route schedule | Atomic flight reservations, bounded demand, cash reserves |
| P1 world/UX | Public airport arrivals and departures, operation inbox, lifetime stats, handbook | Safe public flight read projection, ledger correctness |
| P1 parallel community | Feature board, changelog, support design, visitor aircraft, referral review | Independent flags, moderation/billing safeguards as appropriate |
| P2 airline depth | Recurring routes, bases, service presets, staff, reputation, alliances/team, collections | Real-world operating benchmarks and positive recovery paths |
| P3 extensions | Connecting networks, leasing, advanced cabins, niche aircraft, economic weather and optional payroll | Separate simulation, explicit approval, evidence of player demand |

Each candidate needs acceptance checks, reversible migration, economic impact, workload estimate, player value and own feedback before implementation. Smaller vertical slices are preferable to simultaneous releases of all new systems. Keep versioned data definitions, feature flags, additive SQL and local/online parity. Long-term progression comes from breadth and meaningful capital decisions, not making every interaction slow.
