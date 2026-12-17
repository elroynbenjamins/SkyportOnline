# Mobile-first usability and first-flight guide (P0)

Owner feedback, 17 December 2026: phone layout needs improvement and the beginning must teach the game in order. Both are release-blocking for public alpha / marketing expansion.

## This development pass

- Phone browser: fixed safe-area-aware bottom tab bar, more compact top bar, full-height jobs and fleet by default, optional split route preview, progressive disclosure of job filters, responsive cards, less dense simulated traffic on phone and improved founding/airport panel sizing. Desktop keeps its original job expansion preference.
- Guide: compact non-modal, ordered ten-step sequence. Every new starter airline (no earned flight XP and one aircraft) starts on its home map. Players may explore other tabs or pause, but out-of-order visits cannot complete future steps.
- Sequence: welcome → map → Jobs → actual dispatch → Fleet → Airport → inspect Gates → Contracts → Accounts and actual first landing → completion. No seeded jobs, tutorial-only money, temporary time speed, forced purchase, contract commitment, or artificial completion. Ordinary market and settlement remain authoritative. If the board is empty, the normal wider-radius and refreshed board paths remain available.
- On reload, steps persist per airline locally; the guide remains paused or complete when appropriate. Settings and the balance menu can resume or replay. Previously progressed airlines are not forced to restart. Existing flight history may satisfy the real-flight steps during replay. Progress is browser-local for this pass, not synchronized across devices; server-side onboarding version and coarse funnel telemetry are separate P0 follow-up tasks.
- Actual flight submission locks its aircraft's Fly controls while the request is pending to reduce repeat taps. The guide advances only after actual state evidence, never a click in isolation. Landing waits for XP or a flight log entry, not a local timer.
- No changes to aircraft prices, the flight clock, contract gates, starting economy, XP, RPCs or existing airline data.

## Next onboarding phases

1. Founding: clarify airport selection, starter aircraft, opening capital and guest account recovery; choose a name and a valid first hub. Ensure search, keyboard and city list remain usable.
2. First session: test every tutorial step and collect consent-aware anonymous aggregate funnel counts (guide start, step, flight dispatch success/failure, landed, completed, pause/resume). No forced spend. Persist progress in the authoritative account before cross-device launch.
3. Return loop: after first landing, teach selecting the next profitable job and future planning, introduce the accounts logbook, give explicit longer-term goals. Allow later tutorials after actual level unlocks (contracts, building benefits, second aircraft, routes and scheduling, cosmetic identity); do not teach unavailable features as though they can be used.
4. Contextual help: short hints on unlock, searchable handbook and action inbox; no repetition after dismissal, no mandatory daily tutorial, no cash/XP farming.
5. Economy and time balance: ensure beginner flight and settlement can occur in the first session at any selected opening airport under proposed slower clock. Tune actual route durations, offers and first-session objectives with the simulator rather than tutorial-specific rewards. For a longer flight, permit leave/reload and continue; never force waiting with the app open.

## Release acceptance

- Test on 320/360/390/412 CSS-pixel portrait and landscape, safe-area inset and browser address bar changes. Physically validate Android Chrome (including the reported device) and iOS Safari; test dynamic viewport, keyboard, dark/light, reduced motion, accessibility/keyboard, touch targets, scrolling, map pinch, bottom nav, compact money and long airline names, route preview and Fleet Follow, building bar/details, account tables, settings and guest claim.
- Fresh guests: name/select airport, map centered on home, navigate in order, actual positive-profit dispatch through normal API, rival claims/timeout/error recovery, empty board/widen radius, first landing, Accounts history and completion. Repeat online and local; inspect failed dispatch and duplicate tap. Tutorial must never grant money/XP or commit purchases.
- Test pause/resume/reload mid-flight, after landing while offline, finished/replay, signing out then different airline, returning established airlines, desktop, no WebGL fallback, and connection loss. Check the first-flight guide browser-local limitation explicitly until account sync lands.
- Record screenshots / video and physical test results before claiming readiness. Browser emulator is useful but not equivalent to iOS Safari or actual devices.
- Current regression: `npm run test:guide` runs the ordered state machine with a real local-market dispatch and settlement, out-of-order rejection, pause/reload, replay and airline isolation. The existing world parity suite remains unchanged. This test is not a DOM visual layout test or production multiplayer verification. The separate PR browser-smoke workflow installs isolated Chromium tooling, tests the local game at 320×568, 390×720, 412×820 and 1280×800 including layout bounds and the first-session path, and uploads screenshots. It does not connect to Supabase or replace physical phone tests.
