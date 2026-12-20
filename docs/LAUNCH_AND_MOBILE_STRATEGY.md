# Aerovia — market positioning, community launch and mobile strategy

Status: proposed direction, 17 December 2026. Companion to [community roadmap](COMMUNITY_FEEDBACK_ROADMAP.md), [game design](LONG_TERM_AIRLINE_DESIGN.md), [balance](LONG_TERM_BALANCE.md) and [cosmetics](COSMETIC_PROGRESSION.md). Owner identifies Skyrama as the main inspiration, with Lastavia and other airport/airline managers as further inspirations. This is a strategy, not an announcement, app-store submission or verified release date.

## Positioning

Working public name: Aerovia (repository SkyportOnline). Before committing public brand, check name/domain, relevant trademark classes and store listing conflicts; use one consistent name across landing page, community and eventual apps. Do not imply endorsement, partnership, official successor, shared accounts or use of competitors' art/logos. Mention inspirations naturally in developer posts, not as the main search keyword or product name.

Core promise: **Build your airline. Grow your airport. Connect the world, at your own pace.** Audience: nostalgic airport-builder players, aviation/tycoon fans, browser/incremental management players and people who enjoy persistent multiplayer without all-day clicking. Skyrama is the primary inspiration for airport growth, aircraft collection and social airport visits; Lastavia is inspiration for the shared logistics market, long-term management and community feedback loop. Original differentiators to develop: persistent aviation-specific network, route economics, crew, airport identity, cosmetic progression, shared team operations and transparent no-pay-to-win design. Do not claim these future systems are already shipped.

## Example showcase post (draft, verify current live build before publishing)

**I'm building Aerovia — a multiplayer airport and airline management game inspired by Skyrama**

I've always liked the idea of starting with a small airport and watching it develop into something much bigger. Skyrama is my main inspiration for that experience, and games such as Lastavia have inspired the shared world and long-term management side.

Aerovia is an early browser-based prototype where you start with one aircraft, choose a home airport, accept passenger and cargo flights, grow your fleet and develop your airport. You can follow aircraft across a live world map and see your airport grow in 3D.

My goal is a game you can enjoy for months or years: check in, make meaningful decisions, and build an airline with its own identity without feeling pressured to play constantly.

Planned features include scheduled routes, visiting players' aircraft, airline teams and alliances, personnel training, aircraft liveries, airport decorations and an in-game suggestions board. Mobile-friendly play and optional cosmetic-only support are part of the direction.

It's still early, and I'd love feedback from people who enjoy airport managers, airline tycoons and idle management games. What would make you want to keep building your airline?

Try the prototype: https://elroynbenjamins.github.io/SkyportOnline/

## Launch readiness and channel strategy

Do not send mass traffic to an untested first session. Start with a small transparent prototype test; next invite an opt-in closed alpha and then an open beta when core progression and mobile UX work. No artificial signup barrier: guest first, then secure account claim; do not make real-money support a launch dependency. Use a single community home (in-game board when available, optional Discord), official site/landing page with short explanation and play link, concise FAQ, privacy/terms, development roadmap summary, feedback/contact and status information. Use original screenshots and actual gameplay footage with test-build labels; clearly label mockups and planned features. No fake player counts, staged real-player activity, purchased reviews, unsolicited DMs or misleading competitor comparisons.

| Stage | Channels / assets | Gate |
| --- | --- | --- |
| Prototype | Authentic developer introduction, small invitation-only tests, 20–40 sec footage of first flight → map → airport growth | verify live guest founding, flight completion, return/reload and feedback contact |
| Alpha | Discord, relevant indie/tycoon/aviation and idle communities, itch.io browser listing, small creators | verify each community's current self-promotion rules; mobile touch, stable settlement, reasonable starter economy |
| Open beta | Landing page with short trailer, 4–6 representative screenshots, searchable FAQ, press kit and changelog, community feature board | measured D1/D7 retention and market stability, secure guest recovery, bug handling and moderation |
| Broader launch | creator outreach, web directories, search, optional native store distribution, small capped paid test | demonstrable retention and reliable mobile UX; no paid growth before funnel and unit economics understood |

Content themes: airport before/after, aircraft fly-by, world map, first aircraft vs regional fleet, personalization previews, devlogs on technical/economic design, feature-board poll and milestone stories. Reuse 9:16 clips for Shorts/Reels/TikTok and horizontal captures for community posts. Show playable state honestly. Respect community rules and disclose being developer; invite specific feedback rather than repeatedly reposting. No claim to be Skyrama 2 or use another game's official community without permission.

Measure privacy-preserving funnel: landing → start → found → first flight accepted/completed → second session → D1/D7/D30; first aircraft purchase, mobile vs desktop, failed claim/connection and opt-in feedback. Use coarse campaign source, no raw personal IDs in analytics exports. Track retention and median progression before acquisition spending; if testing paid promotion, set separate test budget, cost per activated/retained player and stop criteria with owner approval. Do not buy installations or incentivize reviews.

## Mobile-first cross-platform plan

Current repository: static GitHub Pages HTML/JS/CSS, WebGL2 procedural airport, responsive breakpoint at 860px and touch map controls; guest/auth and shared backend already exist. No PWA manifest/service-worker or Android/iOS native project identified at reviewed main. This is responsive web foundation, not a validated mobile app or app-store release.

1. **Mobile web (P0 launch blocker).** Full game in phone browser, not desktop-only. Portrait-first core operations with bottom navigation or compact equivalent, map/airport fullscreen when useful, touch and keyboard-safe cards, responsive tables, tap instead of hover, pinch/pan without trapping page scroll, 44px touch targets, safe areas and keyboard inputs. Test physical Android Chrome and iOS Safari, narrow screens, low-memory devices, background/resume, connectivity loss, battery, WebGL2 loss and 2D/list fallback. Same functionality/account/world as desktop for essential operations.
2. **Installable PWA (P1).** Add web manifest, original icons, standalone display, scoped service worker and cache versioning, offline shell/read-only last-known shared state, explicit install guidance for supported iOS/Android browsers and desktop. Respect subpath deployment, OAuth redirect, auth/session continuity across browser and installed context, guest recovery and update/reload handling. Do not cache private shared responses unsafely or treat offline purchases/claims as completed. Server remains authority. Optional opt-in notifications only for useful arrivals/idle/contract updates; no nagging.
3. **Android and iOS app candidates (P2).** Evaluate a maintained native wrapper such as Capacitor after responsive/PWA testing; reuse web UI/backend and one account, not a separate economy or codebase rewrite. Native value: smoother app-shell integration, push where allowed, deep links, secure account flow, accessibility and platform lifecycle. Check current App Store/Google Play rules at implementation, including minimum functionality, privacy disclosures, account deletion, sign-in, user-generated content moderation and digital-goods/support billing. Do not assume web donations or external payment links are permitted in native app. Feature flag checkout by distribution channel; avoid promises until compliant build, tester feedback and store review. No store launch date committed. Steam/desktop packaging optional after evidence.

Owner feedback from a real Android portrait screenshot elevated phone usability and guided first-time play to P0. See [mobile and first-session acceptance checklist](MOBILE_FIRST_SESSION.md) for the concrete staged implementation and remaining validation. Do not start broad acquisition while either blocker is unmet.

Acceptance for web alpha: same online airline across desktop and phone after account claim, actual mobile layout usable, first-flight and return loop without lost progress, offline/reconnect preserves exactly-once settlement, no essential feature hover-only. Measure rendering and latency against [technical balance](LONG_TERM_BALANCE.md) targets; report actual physical device test results. Installed app and native store builds are distinct milestones. Market as "browser prototype, mobile support in development" until mobile tests pass; "mobile web" is not equivalent to App Store availability.

## Dependencies and decisions

P0 first-session, mobile responsiveness, market/scheduler and long-term economy stability before broad launch. P1 community board (#228), changelog (#230), PWA and branding/liveries; referrals (#231) only after reward economy/abuse review; support (#229) optional gated activation. P2 native app evaluation, broader campaigns, deeper shared airline functionality and collection content. Keep prototype/alpha honest; update status with actual release notes. Owner must approve final public name, launch post, channels, any spend, supporter price and store submission. No publication or spending authorized by this document.
