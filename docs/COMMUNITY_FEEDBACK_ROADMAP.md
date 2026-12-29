# Aerovia / SkyportOnline — community-feedback roadmap

**Status:** product discovery and prioritized development candidates, not a release commitment.  
**Snapshot:** 17 December 2026; current browser-game `main` (tree `79e1831715eb79bd0acd78fe6c195c1fe996e0fe`); the archived Godot game is not the implementation target.

## Why this exists

Players of [Lastavia](https://lastavia.eu/#/wuensche/9ca9760b231e448786dd), an adjacent logistics-management game, have provided real feedback about friction, automation, progression and economic design. The supplied Ctrl+A capture contains 174 visible suggestion entries (including a pinned request). Votes below are **Lastavia net votes**, not Aerovia feedback, user counts or proof of demand for any particular aviation feature. Multiple suggestions overlap. The original board may change or require login. This document paraphrases the feedback and adapts it to aviation; it does not reproduce player identities, comments or account information.

Treat this as a durable source of ideas and validation questions. Do not implement every request literally. Keep the existing Aerovia architecture and flight loop; validate hypotheses with our own player feedback and instrumentation.

## Existing foundations — don't rebuild them

| Area | Current repository evidence | Implication |
| --- | --- | --- |
| Market | [sim.js](../src/sim.js), [ui.js](../src/ui.js), [0012](../supabase/migrations/0012_computer_airlines.sql) | Deterministic airport offers, passenger/freight, NPC competition, 500 km hard ferry cap, market search/sort/radius. Offers carry a counted payload and are paid for the share an aircraft lifts; see [supply chain design](SUPPLY_CHAIN_DESIGN.md) Pass 0. Extend filtering and balance. |
| Scheduling | [sim.js](../src/sim.js), [net.js](../src/net.js), [0009](../supabase/migrations/0009_follow_up.sql) | One follow-up and cancellation work in the client/API; multi-leg planning and online automatic schedulers are outstanding. |
| Automation | [ARCHITECTURE.md](ARCHITECTURE.md), [data.js](../src/data.js) | Office has 0/1/3/5/8/12 scheduler seats and commission ladder. Local offline catch-up only; online office automation is a documented gap. |
| Infrastructure | [data.js](../src/data.js), [0010](../supabase/migrations/0010_lots.sql) | Office, gates, hangar, fuel farm, cargo shed; six optional lots and eight building types including solar, mail, shops, academy, weather, hotel, cold store and station. Extend, not duplicate. |
| Contracts | [contracts.js](../src/contracts.js), [0011](../supabase/migrations/0011_contracts.sql) | Reputation, deadline, multiple legs, progress, on-way counts and two active contracts exist. README says contracts tested locally only; verify live deployment separately. Competitive bids and alliances not built. |
| Fleet and progression | [ui.js](../src/ui.js), [accounts.js](../src/accounts.js), [prefs.js](../src/prefs.js) | Aircraft art, current/next flight, XP progress, fleet economics, saved market sort, configurable notifications and ranking exist. Level cap 40. No wear, resale market or alliances identified in current implementation. |
| World events | [data.js](../src/data.js), [sim.js](../src/sim.js), [0019](../supabase/migrations/0019_world_events_and_focus.sql) | Twelve clock-derived regional events (trade fair, cup final, festival, harvest, airlift, holiday season, summit, strike, fog, runway works) move the pay of jobs within reach of a host airport, shown on the board, the map and the flight preview. Build demand-feedback and world projects on this, don't duplicate it. |
| Strategic identity | [data.js](../src/data.js), [sim.js](../src/sim.js), [0019](../supabase/migrations/0019_world_events_and_focus.sql) | Airline focus from level 5: regional network, freight division, long haul, charter and tours, training airline. Pay and XP trade-offs only, no unlocks; first choice free, later changes cost 25,000 × level². Research and specialist staff should extend this, not replace it. |
| Clock and authority | [ARCHITECTURE.md](ARCHITECTURE.md), [README](../README.md) | 60× clock, timestamp-derived movement, private schema/RPC writes, atomic claims and JS/SQL parity. Offline catch-up limited to 48 game-hours. |

This is a repository/documentation review, not a deployment or end-to-end playtest. “Implemented” does not guarantee current production availability.

## Long-term airline design and balance

Owner direction, 17 December 2026: long-term progression, slower game pace and meaningful airline growth. See the detailed companion specifications:
- [Long-term airline design](LONG_TERM_AIRLINE_DESIGN.md): recurring scheduled routes alongside exchange/contracts, aircraft cabins and service reputation, secondary bases, airport characteristics and facilities, airframe history and museum, [events](EVENTS_DESIGN.md), arrival/departure boards, achievements/lifetime recap, onboarding, operations inbox, analytics and installable web app.
- [Long-term economy, level progression and technical balance](LONG_TERM_BALANCE.md): current formula audit and worked example, clock candidates (8–12× versus current 60×, 10× initial experiment), independent offer refresh, bounded offline operations, target progression from first session to 8–12+ month legacy carrier, XP and asset gates, marginal ROI, demand/capacity, bonus caps, hotel/automation risks, cash recovery, deterministic simulation and telemetry, versioned technical architecture and rollout.

These specifications refine implementation priorities, not external vote totals. No numeric balance recommendation is live or final. Complete P0 baseline simulation/telemetry and scheduler/market authority before deploying revised rates. Never retroactively reduce booked flight payouts, revoke assets, reset established airlines or introduce mandatory salaries/pay-to-win.

## Visual identity and cosmetic progression

Owner direction, 17 December 2026: make visual progression a permanent parallel track, from a recognizable starter airline to a unique international airport. See [visual progression and customization design](COSMETIC_PROGRESSION.md) for brand palettes, emblems, airline tags, liveries and individual aircraft, airport skins and decorations, manager suits and crew uniforms, earned collections, milestone ladder, supporter boundaries, rendering and permission design. Basic identity is available at founding; advanced visual sets unlock throughout career and mastery. Cosmetic style never changes economics, XP, capacity, personnel skill or role authority. Reuse procedural 3D rendering, separate decorative sockets from economic lots, and preserve operational building levels. P1 branding/liveries and starter decorations, P2 personnel outfits and showcases, P2/P3 deeper collections, events and legacy.

## Pop-up, world and alliance events

Owner direction, 23 December 2026: treat events as a track of their own rather than a late add-on to the living world. See [pop-up, world and alliance events](EVENTS_DESIGN.md) for the three event families, the versioned event calendar mirrored in JavaScript and SQL, deterministic airline-scoped pop-up offers claimed exactly once, bounded demand and price modifiers inside the existing bonus budget, participation tiers and event cosmetics, alliance cooperative goals with dominance caps and anti-collusion rules, UI surfaces and the E0–E5 delivery stages. Events are opportunities, never offline punishment, and never the most efficient way to earn.

## Market launch and mobile distribution

Owner direction: Skyrama is the main inspiration, with Lastavia and other airport managers informing the shared-world management design. See [market positioning, launch and mobile strategy](LAUNCH_AND_MOBILE_STRATEGY.md) for honest prototype showcase copy, staged community launch, gameplay capture, retention funnel and cross-platform plan. Prioritize a fully tested mobile browser experience and installable PWA before wider marketing; **owner elevated responsive phone UX and ordered first-play onboarding to P0 launch blockers.** See [mobile and first-session acceptance checklist](MOBILE_FIRST_SESSION.md). Evaluate Android/iOS store apps on the same backend after mobile validation. No public release, marketing spend or store availability is implied by the plan.

## Recommended delivery sequence

| Priority | Candidate | Why now / acceptance signal |
| --- | --- | --- |
| P0.0 | Economy and progression baseline | Simulate clock, XP, prices, passive income and offline schedules together; establish calendar milestones before live changes. |
| P0 (launch blocker) | Mobile web launch readiness | Full-height phone jobs/fleet, portrait-first controls, physical Android/iOS browser tests, touch navigation, refresh and account continuity, 2D fallback. |
| P0.1 | Online scheduler parity | Office purchase delivers advertised benefit online; deterministic catch-up, commission accounting and no duplicated claims or settlements. |
| P0.2 | Market coverage & return-to-hub discovery | Players can reliably find meaningful routes and see ferry cost, distance toward hub, net earnings and ETA before choosing. |
| P0.3 | Fleet planning & market UX | Extend one follow-up into safe bounded scheduling; quick filters, mobile usability and clear booking conflicts. |
| P1 parallel | Community launch and PWA | Honest prototype showcase, feedback funnel, installable web app and release-readiness gates; native store apps later. |
| P1 parallel | What's new panel | Publish shipped changes and show a nonintrusive unread release indicator. |
| P1 parallel | Visual identity and starter cosmetics | Free brand/tag/emblem, aircraft livery studio, airport signage and early earned cosmetics; no operating bonuses. |
| P1 parallel | Support page design | Optional cosmetic membership and one-time support; real payments gated on owner approval and verified billing. |
| P1 parallel | Community feature board | Capture first-party suggestions, votes and threads early; link accepted feedback to development decisions. |
| P1.1 | Contracts and economy validation | Verify live migrations; test realistic completion, net profit/hour, capacity and regional variety before adding tender auctions. |
| P1.2 | Maintenance and used aircraft foundation | Wear/cycles/service economics, service scheduling and residual value before a resale marketplace. |
| P0 (launch blocker) | Guided onboarding | Ordered, action-based first flight, first settlement, fleet, airport, contracts and accounts; resumable without rewards or forced spend; first-session acceptance and testing. |
| P1 parallel | Handbook and telemetry | Contextual unlock guides, action inbox, safe first-party progression measurement. |
| P1.3 | Airport/fleet UX and balance | Unified bonus and operating-cost overview, building ROI, fleet groups, mobile fallback and maps. |
| P1/P2 | Referrals and visiting aircraft | Reward meaningful new-player activity after balance validation; make airports feel multiplayer without changing capacity. |
| P1/P2 | Scheduled airline routes and capacity | Permanent services alongside exchange and contracts; versioned timetable, bounded demand and atomic reservations. |
| P2 | Airport styles, uniforms and cosmetic collections | Earnable airport decoration, manager/crew appearance, public showcases and late-game legacy looks. |
| P2 | Cabin, reputation, secondary bases and collections | Distinct airline identity, stage-gated regional/global networks, crew/service and long-term airframe history. |
| P2 | Airline team and personnel | Shared airline roles with safe membership migration; staged crew progression without salaries. |
| P2 | Alliances, research, tenders and specializations | Add cooperative play and distinct business strategies on top of stable operations; order depends on player evidence. |
| P1 parallel | Event calendar foundation and pop-up events | Versioned calendar with JS/SQL parity and settlement provenance; short airline-scoped opportunities with idempotent claims and no offline loss. See [events design](EVENTS_DESIGN.md). |
| P2/P3 | World events, alliance events, airport services and legacy | Opportunities rather than offline punishment; cooperative goals with capped dominance and participation rewards; long-term achievements, museum and annual recap. |
| P3 | Supply chains, multimodal feeders, world projects | Optional expansions; avoid bloating core airline gameplay. Staged passes and prerequisites in [supply chain design](SUPPLY_CHAIN_DESIGN.md). |

P0/P1/P2/P3 are proposed priorities based on existing gaps, player friction, dependencies and votes; not promises or dates.

## Community evidence and implementation candidates

Highest-voted requests:

| Source ID | Votes | Feedback / aviation interpretation |
| ---: | ---: | --- |
| 1 | 50 | Solar park: already exists; deepen renewable energy and specialization choices. |
| 2 | 42 | Paid routes back toward a repair/home hub rather than empty returns. |
| 3 | 26 | More available jobs; low demand should influence price rather than leave players stuck. |
| 4 | 15 | Better advance scheduling. |
| 5 | 14 | Inventory limits and controlled excess sales for future airport supply systems. |
| 6 | 14 | Destination-country filters. |
| 7 | 14 | More tender opportunities/multiple winners. |
| 8 | 13 | Incremental automation seats instead of expensive bundles. |
| 9 | 12 | Mixed aircraft capacities for contract fulfillment. Partly addressed: an undersized aircraft may now take a share of a job or contract leg and is paid for that share. |
| 10 | 11 | More useful late-game building upgrades. |
| 11–12 | 11 each | Expandable alliances and better recruitment. |
| 13–14 | 10 each | Dispatcher regional rules and alliance tenders. |
| 15–16 | 9 each | More offline automation and immediately operational facilities. |
| 17–20 | 8 each | Bonus overview, shipment sizes, alliance contribution tracking, electric vehicles. |

The source IDs refer to the order in the supplied capture (pinned first). The groups below cover every visible entry, with overlaps where useful. They are not independent vote totals.

### Dispatch and offline scheduling

**Priority:** P0 · **Status:** Partial / online gap  
**Source IDs (net votes):** #4 (15), #8 (13), #13 (10), #15 (9), #28 (6), #29 (6), #30 (6), #40 (5), #44 (5), #69 (4), #92 (3), #93 (3), #114 (2), #116 (2), #138 (1), #140 (1), #147 (1), #158 (0), #163 (-1), #168 (-2), #174 (-18).

Finish server-authoritative scheduler operation first; then add per-aircraft/group policies (region allow/deny lists, passenger/cargo/express, hub radius, net profit, max ferry), incremental seats, dedicated modes, ETA for every leg and 2–3 leg planning. Existing one follow-up, Cancel next and fleet Plan next must be extended rather than recreated. Keep basic planning available to all; supporter-only proposal had −18 votes. Make unstarted cancellation/reassignment atomic; never make airborne flights disappear.

### Market availability, filters and fair claims

**Priority:** P0 · **Status:** Partial  
**Source IDs (net votes):** #2 (42), #3 (26), #6 (14), #25 (7), #32 (6), #33 (6), #35 (5), #39 (5), #48 (5), #49 (5), #73 (4), #75 (4), #83 (3), #100 (3), #101 (3), #107 (3), #120 (2), #131 (2), #132 (2), #133 (2), #149 (1), #160 (0), #166 (-1).

Use current generated market, profit/time/destination sorting, search, radius and ferry cap. Add hub-distance improvement and bearing; destination country, region, min net, aircraft compatibility, actual ready time, maximum empty distance, favourites, swap and visible-map filters. Show ETA, duration, reserved load, ferry cost and reasons offers cannot be booked. Audit low-demand airports and NPC competition before raising supply; preserve meaningful demand/price differences. Measure claim latency/loss and evaluate short fair allocation windows only for genuinely scarce lots.

### Aircraft maintenance and lifecycle

**Priority:** P1 · **Status:** New beyond turnaround  
**Source IDs (net votes):** #24 (7), #34 (5), #82 (3), #110 (3), #144 (1), #170 (-2).

Hangar currently reduces turnaround, not tracked wear. Introduce hours/cycles, condition, scheduled line/heavy maintenance, home and premium external service, automatic service rules, cost forecasts, airport link, paid overhaul and residual value. Keep servicing deterministic and avoid unsafe in-flight cancellation; model maintenance as timed availability rather than a tick.

### Contracts, tenders and capacity

**Priority:** P1 · **Status:** Partial  
**Source IDs (net votes):** #7 (14), #9 (12), #27 (6), #37 (5), #45 (5), #56 (4), #66 (4), #76 (4), #79 (4), #118 (2), #119 (2), #130 (2), #165 (-1), #171 (-2).

Existing reputation-gated repeated-route contracts, deadlines and landed/on-way counters are the foundation; verify migration 0011/0012 live before expansion. Add viable capacity-based jobs, mixed fleets, specialized cargo requirements, regional variety, smaller tiers and optional competitive charter tenders with multiple lots/winners and visible bid results. Avoid impossible all-fleet contracts and race-to-bottom awards; do not make high-level aircraft automatically dominate every route.

### Alliance collaboration

**Priority:** P2 · **Status:** New  
**Source IDs (net votes):** #11 (11), #12 (11), #14 (10), #19 (8), #46 (5), #47 (5), #53 (4), #60 (4), #62 (4), #65 (4), #67 (4), #68 (4), #97 (3), #102 (3), #115 (2), #124 (2), #145 (1), #146 (1), #153 (0), #161 (-1), #162 (-1), #164 (-1), #173 (-3).

Start with searchable alliances, invites, roles, member cap, public hubs and rank; add shared contracts, reserved/airborne/delivered contributions and relevant supplemental offers. Later add alliance facilities, shared feeder access, member-only marketplace, optional treasury and auditable permissions. Scale rewards against contribution and prevent collusion/alt abuse; show net worth consistently and respect presence privacy. Weekly cooperative alliance events sit on top of this foundation once contributions are counted exactly once; the dominance cap, participation-threshold rewards, goal scaling by recent activity and anti-alt rules are specified in [events design](EVENTS_DESIGN.md).

### Airport facilities and land trade-offs

**Priority:** P1 · **Status:** Partial  
**Source IDs (net votes):** #5 (14), #10 (11), #16 (9), #18 (8), #21 (7), #22 (7), #41 (5), #52 (4), #54 (4), #58 (4), #85 (3), #87 (3), #99 (3), #103 (3), #109 (3), #117 (2), #121 (2), #125 (2), #134 (2), #155 (0), #172 (-3), #123 (2).

Current five core ladders and six lots with eight building types already create trade-offs. Add aggregate effects, later upgrades only where ROI warrants, mobile list fallback, affordable reconfiguration, operational first unit, and more service-specific metrics. Cargo/warehouse stock, batches, minimum reserves, disposal and dispatch modes require a real inventory economy; stage passengers/bags/cargo and support belly capacity only after capacity modeling. The staging, prerequisites and kill conditions for that inventory economy are in [supply chain design](SUPPLY_CHAIN_DESIGN.md). Avoid adding plots just to let everyone build everything.

### Renewables and alternative propulsion

**Priority:** P2 · **Status:** Partial  
**Source IDs (net votes):** #1 (50), #20 (8), #26 (6).

Solar field already cuts flight fees 25/45/65%; the 50-vote request is an extension, not a new solar feature. Evaluate rooftop upgrades, battery storage, wind and optional surplus income versus energy savings, with land and stacking caps. Electric/hybrid regional aircraft and chargers are a later niche; balance range, capital cost, energy cost and infrastructure.

### Fleet usability, resale and finance

**Priority:** P1 · **Status:** Partial  
**Source IDs (net votes):** #23 (7), #42 (5), #61 (4), #77 (4), #78 (4), #86 (3), #91 (3), #96 (3), #128 (2), #141 (1), #154 (0).

Current fleet cards already show aircraft art, status and Plan next. Add saved groups, ETA/type/condition/profit sorting, projected income vs actual ledger, inactive delivery/lease slot if balanced. Add NPC buyback and second-hand aircraft only after wear/residual value; later counteroffers, editable listings, condition disclosure, anti-alt price protections and limited trial leases.

### World map and airport data

**Priority:** P1 · **Status:** Partial  
**Source IDs (net votes):** #31 (6), #50 (5), #55 (4), #70 (4), #84 (3), #88 (3), #105 (3), #106 (3), #111 (3), #122 (2), #126 (2), #139 (1), #143 (1), #148 (1), #156 (0).

Extend existing global map, route previews and airport selection. Test pan at edges/antimeridian, map fit, mobile interaction, parked fleet bubbles, queued dashed paths, arrows, airport data/service filters and distance ruler. Expand airport catalogue using geographic coverage and viable aircraft reach; rebuild near cache, generated seed and parity checks. Show public hubs when multi-base exists. Consider underserved hub incentives; satellite imagery only if licensed and worthwhile.

### Progression, research and strategic identity

**Priority:** P2 · **Status:** Partial — specialization shipped  
**Source IDs (net votes):** #17 (8), #64 (4), #71 (4), #80 (4), #81 (3), #89 (3), #94 (3), #129 (2), #135 (2), #137 (1), #151 (0), #159 (0), #169 (-2).

Existing XP progress, level cap 40 and flight academy are not new work, and neither is specialization: airline focus (regional network, freight division, long haul, charter and tours, training airline) ships in [0019](../supabase/migrations/0019_world_events_and_focus.sql) as pay and XP trade-offs with no unlocks. The central effective bonus breakdown is **done**: Accounts → Statistics → What your airport adds lists every building and lot bonus once, grouped by what it changes, with capped groups showing both the raw total and what is actually paid (Sim.bonuses() in src/sim.js). Still to add: specialist staff, activity milestones and research with time/cost; extend the existing focus trade-offs rather than adding a second, parallel set (low-cost, premium and hub are the obvious next ones). Review late-game ladder and cosmetics before raising cap. Do not copy the other game's exam or skill gates blindly; ensure accessible research tree pan/zoom.

### Community, accessibility and statistics

**Priority:** P1/P2 · **Status:** Partial  
**Source IDs (net votes):** #36 (5), #43 (5), #51 (4), #57 (4), #59 (4), #63 (4), #72 (4), #74 (4), #90 (3), #104 (3), #108 (3), #112 (2), #127 (2), #136 (2), #150 (1), #157 (0), #167 (-2).

Existing accounts show scheduler commission category locally, ranking (up to 100), XP and notification preferences. Online fee handling currently maps fee to zero; reconcile actual charges when implementing server schedulers. Add forecast/breakdown, own rank, top airport competitors, accessible touch tooltips, clear result tags, less intrusive notifications and community link/localization. Prioritize the dedicated first-party feature board in the early P1 parallel track below; staff permissions only with shared company model.

### Connected networks, feeder and multimodal operations

**Priority:** P3 · **Status:** Exploration  
**Source IDs (net votes):** #38 (5), #98 (3), #107 (3), #115 (2), #152 (0), #173 (-3).

Existing train station and bus and coach station are passenger-pay bonuses, not a transport simulation. Together they are a single capped surface-access budget (+15% at most, SURFACE_CAP in src/data.js), with the bus station as the mid-game rung at level 5 and the train station as the late one at level 12. Prefer airline-native connecting passengers and cargo, dedicated feeder filters, route radius and no double booking. Consider intermodal only if it improves core airline decisions, with explicit internal/alliance/public release settings. Feeders and consolidation are staged as Pass 2 of the [supply chain design](SUPPLY_CHAIN_DESIGN.md), after counted payload and warehouse stock; intermodal stays out of scope there.

### Player-driven demand and world projects

**Priority:** P3 · **Status:** Exploration — world events shipped  
**Source IDs (net votes):** #95 (3), #113 (2), #142 (1).

Clock-derived world events ([0019](../supabase/migrations/0019_world_events_and_focus.sql)) already move regional demand without storing anything, and are the place to hang further demand work. Investigate bounded passenger/cargo demand feedback and cooperative airport runway, terminal or regional connectivity projects. Recognize materials/logistics as well as cash contributions. Avoid a full factory/rail economy until the core flight loop is strong; keep regional projects appropriate to aviation. Specified as Pass 3 of the [supply chain design](SUPPLY_CHAIN_DESIGN.md), gated on alliances and on a working stock economy.

## First-party community feature board — early P1, parallel track

**Owner request, 17 December 2026:** Build a native suggestions page/forum like Lastavia's feature board, so Aerovia players can influence development directly. [Implementation issue #228](https://github.com/elroynbenjamins/SkyportOnline/issues/228). This is a new first-party requirement, not an additional Lastavia vote entry. The current browser game has no dedicated community board identified in its navigation, frontend modules or migrations.

**MVP experience:** Community → Feature board. Desktop list and pinned developer requests on the left, submission form on the right; stacked mobile layout. Open / Planned / Done / Declined / Mine tabs with counts, Top / New sorting, search and categories (features, balance, UI/QoL, bugs, other). Each request shows a reversible up/down vote, net score, airline name, real-world age, comments, expandable text and a stable share link. Add a title/description form, English and no-duplicates guidance, similar-request search, own-post management and discussion threads. Staff can pin, update status with reasons, link/merge duplicates and moderate reports. The board remains a feedback signal, not a binding popularity contest.

**Security and delivery:** Private community tables and validated authenticated RPCs, one vote per airline/request, rate limits, atomic score updates, staff authorization independent of client flags, moderation audit, escaped plain text and safe public display fields. Guest access should remain welcoming while server-verified posting eligibility deters spam. No economy rewards or NPC votes; no public email/auth ID. Real-world timestamps independent of accelerated game time. Local-only play explains that a shared board requires online access. Test two-account concurrency, permissions, spam/XSS, deep links, mobile/desktop accessibility, and existing flight settlement unaffected before enabling production.

**Later:** Comment likes, official polls and history, following/notifications, links to release notes and a general discussion forum if demand warrants. Any developer-imported proposals must be clearly staff-authored with zero votes; never represent Lastavia votes as Aerovia votes. Keep this early rather than waiting until alliances or late-game systems are ready.

## Support Aerovia — optional monetization, P1 design / gated activation

Owner reference, 17 December 2026: Lastavia supporter subscription and selectable one-time support. [Issue #229](https://github.com/elroynbenjamins/SkyportOnline/issues/229). Create an aviation-themed Support us page with proposed €2.99/month cosmetic membership and five one-time amounts (€5, €10, €15, €20, €25; default €10). Show a dynamic title, thank-you message and checkout amount. The one-time tiers provide the same non-gameplay thank-you heart.

| One-time amount | Title | Message |
| --- | --- | --- |
| €5 | Boarding pass | A little lift for the next update. |
| €10 | Full tank | Fuel for another night of development. |
| €15 | Cleared for takeoff | Help the next feature leave the runway. |
| €20 | Cruising altitude | Keep Aerovia flying a little further. |
| €25 | First-class support | An extra boost for the skies we share. |

Monthly perks: optional supporter star, company-color aircraft glow, cosmetic registration/liveries, illuminated airport sign and flag, supporter plaque, decorative mascot/ground staff and optional Discord role; preview cosmetics before purchase. Guestbook and extra decoration can follow. No gameplay perks, exclusive scheduling, essential history/alerts, vote weight, cash or efficiency advantages. Counts must reflect verified supporters only. Use hosted checkout with authenticated server-created sessions, verified idempotent webhooks, private entitlements and cancellation/refund reconciliation. Guest account claim preserves airline ownership. No real payment activation before owner review of pricing/provider, billing terms, tax/privacy/consumer obligations and sandbox tests. Don't copy withdrawal-waiver language blindly. Keep feature flag off by default; no billing integration identified in current main.

## What's new — early P1 quick win

Owner reference, 17 December 2026: small corner news popup with a release timeline. [Issue #230](https://github.com/elroynbenjamins/SkyportOnline/issues/230). Add a lightweight footer with current deployed version, News, Support us and Suggest something; mobile More-menu equivalents. News opens a compact bottom-right scrollable panel with current badge, version, date, headline and concise change bullets, older entries below, close/Escape and subtle unread marker. Respect light/dark theme, focus and small screens; avoid covering flight controls or repeating notifications. Use source-controlled release notes shipped by GitHub Pages and actual build version (package currently 0.1.0); never invent historic releases. Persist seen release ID via local preferences, with account sync optional later. No backend migration needed for initial notes. Link completed community requests to changelog entries when available.

## Invite friends — P1/P2 growth
[Issue #231](https://github.com/elroynbenjamins/SkyportOnline/issues/231). Owner reference: invite-link page with five lifetime rewards and real participation requirements. Add personal link/code, copy/share, progress milestones and claim tracking. Proposed qualification: new airline attributed at founding, verified claimed account, level 4 and meaningful settled flights on three distinct real-world days. Preserve attribution across guest claim, no self referrals or shared-management invites as new airlines. The current €150,000 starter aircraft is a large reward relative to €100,000 starting cash: evaluate one bound starter-aircraft voucher per qualified invite (max five) versus smaller purchase credit before activation. Redeem only with an available stand, no resale/cash arbitrage. Server-side unique attribution, exactly-once grants, abuse review, privacy-preserving signals and no blanket shared-network ban. Never expose private account data. Reward details are proposals, not live economics.

## Airline team management — P2 multiplayer foundation
[Issue #232](https://github.com/elroynbenjamins/SkyportOnline/issues/232). Use **Airline** rather than Company in navigation. Separate player identities share one airline, fleet, airport and treasury; never share passwords. Office upgrades also unlock team desks, independently of existing scheduler seats. Proposed total desks 1/3/4/5/6/8. Airline page shows occupied desks, members, role, invitations and activity history. Single-use role-scoped links expire after three real days. Owner manages roles, invitations, billing, ownership and sensitive settings; Partner runs operations and invests within configured spending limits; Planner manages flights, scheduling and service but cannot spend on aircraft/buildings or change roles. Optional observer later. Current user_id ownership/my_airline()/RLS/RPC assumptions require explicit membership migration, per-action authorization, selected airline context, actor audit, concurrent spending/settlement protections and immediate revocation. Test all roles and owner migration before enabling. This is separate from alliances; votes and referral caps remain airline-scoped.

## Visiting aircraft — P1/P2 living airport
[Issue #233](https://github.com/elroynbenjamins/SkyportOnline/issues/233). Extend procedural 3D airport renderer and public live traffic with real-player aircraft arriving, standing at guest apron positions and departing, derived from flight times and bounded ground dwell. Display a few visitors without consuming own stands or changing economics. Hover/focus/tap a compact card with airline, aircraft type/registration, origin/destination, status and ETA, public passenger/cargo summary, later fictional crew name/rating if enabled. Use scoped, cached safe traffic projection; existing active flight view alone does not model ground dwell. No private finance or account data, no per-frame requests or tick writes. Clearly distinguish simulated ambience from real visitors, cap rendering and support mobile, reduced motion and hide-visitors option. Low traffic may naturally mean no visitors.

## Flight Academy and personnel — P2 staged progression, P3 optional economy

Shipped 23 December 2026 in two passes: roster, hiring, rostering onto aircraft, timed courses and experience from settled flights; then ranks per role, one-course-per-person, promotions and a recruitment market with varied ages and backgrounds. No economic effect yet, by design. See [personnel design and the bonus budget for the next pass](PERSONNEL.md).
[Issue #234](https://github.com/elroynbenjamins/SkyportOnline/issues/234). Expand existing three-level academy (+10/20/30% flight XP) without invalidating existing investment. Add pilots, cabin crew and mechanics with fictional names, adult ages, portraits, role, experience, 1–5 star qualifications and optional rarity representing recruitment potential rather than automatic strength. Start with crew groups, assignments, roster and timed training/settled-flight XP; default qualified crew for existing aircraft and no mandatory staffing gates. Mechanics can train at hangar or academy. Later add aircraft-type certifications and bounded role-specific benefits; lock assignment at departure, no overlapping crews or duplicate progression; budget bonuses against existing fuel/weather/hangar/academy effects. No paid random packs or paid operational advantage. Optional aging/retirement uses slow real-world progression rather than 60× clock, fictional game rules, notice and easy replacement/mentoring. Salaries, recruitment fees, fatigue/rest and other recurring expenses are **deferred** until a full economy model covers offline cash, profitability and starter protection; never surprise players with debt or grounded fleets. Preserve no-tick design and local/online parity. Crew names/ratings may later appear on visiting-aircraft cards with consent.

## Architecture and acceptance gates

- Keep movement and availability timestamp-derived; no per-aircraft background tick. Use bounded, deterministic settlement, explicit real/game-time conversions and a documented offline horizon.
- Never let client-supplied payout, capacity, wear, deadline or condition become authoritative. Use private state, validated RPCs, authenticated ownership, exactly-once settlement and atomic reservation. Online automation must obey market/NPC claims and cannot retroactively steal offers from real players. Design fair offline allocation explicitly (e.g. bounded pre-reservations or a separately modeled dispatch supply); do not silently mint ordinary public claims in the past.
- New balances/catalogues must stay in sync between JavaScript and SQL; update generated seed/bundle procedures where relevant and run `scripts/check-parity.mjs`, SQL security tests and local/online integration tests.
- Multi-leg queue acceptance: check time/range/turnaround/capacity/funds at reservation and execution, prevent overlap, release cancelled future claims, settle each leg once across refresh/two tabs, handle stale offers and changed policies, and respect contract deadlines. Present time units clearly.
- Economy: measure gross and net profit/hour, active utilization, empty km, market starvation, claim failure rate, contract fulfillment, building payback and aircraft class ROI. Compare entry/mid/late cohorts and underserved regions. Never invent permanent revenue multipliers without a budget/stacking model.
- Accessibility: test narrow mobile layout, map edge panning, touch controls, stable sorting during refresh, and lightweight building management even without WebGL.
- Validate each candidate against actual Aerovia feedback, existing implementation, open PRs and metrics before assigning a milestone. Preserve partial/implemented distinctions; do not treat external bug reports as bugs in our game.

## Feedback maintenance

For each future input, capture source, date, exact problem, vote snapshot if available, Aerovia equivalent, existing evidence, status, proposed priority, acceptance criteria and owning issue/PR. Group duplicates, preserve negative feedback and record why something is deferred or rejected. Direct Aerovia player reports and measured friction outweigh adjacent-game votes. Keep the roadmap linked from README; review it as new systems ship.
