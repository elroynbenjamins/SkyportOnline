/* ========================================================================
   events.js — the event calendar, and the only place that decides what an
   event does to a number.

   An event is NOT a process. Nothing starts it and nothing stops it. It is
   a row in a versioned calendar with two real-UTC timestamps, exactly the
   way a flight is two timestamps: whether it is running is a question you
   ask the clock, not state anybody has to maintain.

   The calendar is mirrored in supabase/migrations/0020_events.sql and
   scripts/check-parity.mjs asserts the two agree. They must. The browser
   shows a board the server validates against; if the two sides disagreed
   about which event was running, they would price the same offer
   differently and every accept would be rejected.

   Stage E0 of docs/EVENTS_DESIGN.md: the format, the parity check and the
   provenance columns. Every entry below is a DRAFT (live: false), so
   modifiers() returns the neutral result for every airport at every time
   and no quote in the game changes. Making one live is a later, separate
   decision.
   ===================================================================== */

/* Bumped whenever the shape of an entry or the resolution rule changes.
   Stored on a flight next to the event id, so an old payment can always
   be reconstructed with the rules it was priced under. */
const EVENT_CALENDAR_VERSION = 1;

/* Caps, from docs/EVENTS_DESIGN.md. These are enforced here rather than
   trusted: an entry that asks for more is clamped, and check-events.mjs
   fails the build so nobody finds out from a player. */
const EVENT_CAPS = { demandMin: 0.8, demandMax: 1.6, priceMax: 0.20 };

/* Window length and crowding rules, also enforced by check-events.mjs. */
const EVENT_MIN_DAYS = 5, EVENT_MAX_DAYS = 14, EVENT_MAX_OVERLAP = 2;

/* ---- pop-up events (stage E1) --------------------------------------
   A pop-up is one short-lived job offered to one airline. Like the slot
   board it is not stored: an id says which airline, which window and
   which airport, and both sides regenerate the rest. Sim.buildPopup()
   does the generating, because it needs the world; the numbers live here
   with the rest of the event rules.

   The design document says "at most one per 90 real minutes". At the 60x
   clock that is nearly four game-days, which is a different game from the
   one with a four-minute market window, so the cadence is written in game
   time instead: one window every 12 game-hours, which is 12 real minutes,
   and roughly half of those windows are empty.

   POPUP_PREMIUM is the hard ceiling from the design: a pop-up may pay at
   most this much more than the ordinary job it sits beside. A good
   pop-up is a nice afternoon, not a strategy. */
/* Stage flags. Online is dark until the accept path exists server side:
   booking a pop-up has to run the same range, turnaround, funds and
   stand checks as an ordinary accept, and those live in
   aerovia.accept_slot(). Local play has no server to disagree with, so
   it gets them now — which is also how the design gets played before it
   is committed to in the shared world. */
const POPUP_ENABLED = false;                       // everywhere, including online
const POPUP_LOCAL = true;                          // single-player only
const POPUP_WINDOW_MS = 12 * 60 * 60000;           // 12 game-hours = 12 real minutes
const POPUP_LIFE_MS = 6 * 60 * 60000;              // how long one stays open
const POPUP_CHANCE = 0.55;                         // windows that hold anything at all
const POPUP_PREMIUM = 0.40;                        // ceiling over a comparable job
const POPUP_PREMIUM_MIN = 0.15;

/* Each kind shapes where the job goes and how much of the premium it
   carries. 'pool' is how many of the origin's nearest airports it draws
   from; 0 means anywhere in the world, 'home' means fly toward base. */
const POPUP_KINDS = [
  { id: 'charter',     title: 'Late charter',    pool: 8,      cargo: false, lift: 1.00,
    blurb: 'A group needs a lift from where your aircraft already stands.' },
  { id: 'positioning', title: 'Positioning deal', pool: 'home', cargo: false, lift: 0.55,
    blurb: 'Someone pays for a leg you were going to fly empty.' },
  { id: 'freight',     title: 'Diverted cargo',  pool: 60,     cargo: true,  lift: 0.85,
    blurb: "Freight stranded by another carrier's cancellation." },
  { id: 'survey',      title: 'Survey flight',   pool: 0,      cargo: false, lift: 0.70,
    blurb: 'One-off work on an unusual routing.' }
];

/* The calendar.

   scope   {kind:'world'} | {kind:'country', cc:[...]} | {kind:'airport', codes:[...]}
   product 'pax' | 'cargo' | 'both'  — which half of the board it touches
   from/to real UTC, not game time: a player's week is a real week
   demand  multiplier on offers generated in scope, 0.8..1.6
   price   uplift on the pay of those offers, 0..0.20
   live    false = draft. Drafts are shipped, parity-checked and visible to
           nobody; only a live entry can ever change a number.

   The five below are the starter set the design names, written out so the
   format is exercised by real data rather than by a hypothetical. */
/* Not EVENTS: that name is the world events in data.js, and two top-level
   consts of one name stop the second script from loading at all. */
const CALENDAR = [
  { id: 'summer-coast-2027',   v: 1, title: 'Summer coast',
    blurb: 'Leisure traffic to the southern coast and the islands.',
    scope: { kind: 'country', cc: ['ES', 'PT', 'IT', 'GR', 'HR', 'MT'] }, product: 'pax',
    from: '2027-07-02T00:00:00Z', to: '2027-07-12T00:00:00Z',
    demand: 1.35, price: 0.12, reward: 'summer-coast-2027', live: false },

  { id: 'parcel-peak-2027',    v: 1, title: 'Parcel peak',
    blurb: 'Everybody ships at once and the freight board fills up.',
    scope: { kind: 'world' }, product: 'cargo',
    from: '2027-12-06T00:00:00Z', to: '2027-12-13T00:00:00Z',
    demand: 1.30, price: 0.10, reward: 'parcel-peak-2027', live: false },

  { id: 'airport-opening-kef', v: 1, title: 'Reykjavik opening week',
    blurb: 'A quiet airport wants its first scheduled services.',
    scope: { kind: 'airport', codes: ['KEF'] }, product: 'both',
    from: '2027-03-08T00:00:00Z', to: '2027-03-13T00:00:00Z',
    demand: 1.50, price: 0.15, reward: 'first-service-kef', live: false },

  { id: 'air-show-fra-2027',   v: 1, title: 'Frankfurt air show',
    blurb: 'Charters in, spectators out, stands at a premium.',
    scope: { kind: 'airport', codes: ['FRA'] }, product: 'pax',
    from: '2027-09-14T00:00:00Z', to: '2027-09-19T00:00:00Z',
    demand: 1.40, price: 0.15, reward: 'air-show-2027', live: false },

  { id: 'relief-airlift-2027', v: 1, title: 'Relief airlift',
    blurb: 'A cooperative goal: tonnes delivered into the region.',
    scope: { kind: 'country', cc: ['GR', 'TR', 'BG', 'AL', 'MK'] }, product: 'cargo',
    from: '2027-05-10T00:00:00Z', to: '2027-05-17T00:00:00Z',
    demand: 1.25, price: 0.08, reward: 'relief-airlift-2027', live: false }
];

var Events = (function () {

  var BY_ID = {};
  CALENDAR.forEach(function (e) { BY_ID[e.id] = e; });

  function startMs(e) { return Date.parse(e.from); }
  function endMs(e) { return Date.parse(e.to); }

  /* Running at this real-UTC instant. Half-open: [from, to), so an event
     that ends at midnight and one that starts there never both apply. */
  function runningAt(at, includeDrafts) {
    var out = [];
    for (var i = 0; i < CALENDAR.length; i++) {
      var e = CALENDAR[i];
      if (!e.live && !includeDrafts) continue;
      if (at >= startMs(e) && at < endMs(e)) out.push(e);
    }
    return out;
  }

  /* Announced but not started yet, nearest first. */
  function upcoming(at, days, includeDrafts) {
    var until = at + days * 86400000, out = [];
    for (var i = 0; i < CALENDAR.length; i++) {
      var e = CALENDAR[i], s = startMs(e);
      if (!e.live && !includeDrafts) continue;
      if (s > at && s <= until) out.push(e);
    }
    return out.sort(function (a, b) { return startMs(a) - startMs(b); });
  }

  function productMatches(e, product) {
    return e.product === 'both' || product === 'both' || e.product === product;
  }

  /* Does this event touch this airport? Country scope reads the airport's
     country from the same table the generator uses, so an event can never
     name a place that does not exist. */
  function covers(e, code) {
    var s = e.scope;
    if (s.kind === 'world') return true;
    if (s.kind === 'airport') return s.codes.indexOf(code) >= 0;
    var a = AIRPORT_BY_CODE[code];
    return !!a && s.cc.indexOf(a.cc) >= 0;
  }

  function clampDemand(x) {
    return Math.min(EVENT_CAPS.demandMax, Math.max(EVENT_CAPS.demandMin, x));
  }
  function clampPrice(x) {
    return Math.min(EVENT_CAPS.priceMax, Math.max(0, x));
  }

  /* The resolution rule, and the reason it is a rule rather than a sum:
     two overlapping events must not multiply. Per component, the single
     largest deviation from neutral wins. One event at +35% demand and one
     at +25% give +35%, not +69%.

     Returns the neutral result when nothing applies, which — while every
     entry is a draft — is every airport at every time. */
  function modifiers(code, product, at) {
    var live = runningAt(at, false), demand = 1, price = 0, ids = [];
    for (var i = 0; i < live.length; i++) {
      var e = live[i];
      if (!covers(e, code) || !productMatches(e, product)) continue;
      ids.push(e.id);
      var d = clampDemand(e.demand), p = clampPrice(e.price);
      if (Math.abs(d - 1) > Math.abs(demand - 1)) demand = d;
      if (p > price) price = p;
    }
    ids.sort();
    return { demand: demand, price: price, ids: ids, v: EVENT_CALENDAR_VERSION };
  }

  /* What a settled flight records: which event priced it, under which
     version of the rules. Null when none did, which is the normal case. */
  function provenance(code, product, at) {
    var m = modifiers(code, product, at);
    return m.ids.length ? { id: m.ids[0], v: m.v } : null;
  }

  /* A pop-up is seeded from the airline, so two carriers standing on the
     same apron are not offered the same job. An airline is a uuid online
     and a name locally, so the seed folds the characters of whichever it
     is through the same hash the world uses. aerovia.airline_seed() does
     this character for character. */
  function airlineSeed(key) {
    var h = 0x9e3779b1 >>> 0, s = String(key);
    for (var i = 0; i < s.length; i++) h = Sim.hash32((h ^ s.charCodeAt(i)) >>> 0);
    return h >>> 0;
  }

  var KIND_BY_ID = {};
  POPUP_KINDS.forEach(function (k) { KIND_BY_ID[k.id] = k; });

  return {
    VERSION: EVENT_CALENDAR_VERSION,
    POPUP: {
      enabled: POPUP_ENABLED, local: POPUP_LOCAL, windowMs: POPUP_WINDOW_MS, lifeMs: POPUP_LIFE_MS,
      chance: POPUP_CHANCE, premium: POPUP_PREMIUM, premiumMin: POPUP_PREMIUM_MIN,
      kinds: POPUP_KINDS, kindById: KIND_BY_ID
    },
    airlineSeed: airlineSeed,
    CAPS: EVENT_CAPS,
    MIN_DAYS: EVENT_MIN_DAYS, MAX_DAYS: EVENT_MAX_DAYS, MAX_OVERLAP: EVENT_MAX_OVERLAP,
    all: CALENDAR, byId: BY_ID,
    startMs: startMs, endMs: endMs,
    runningAt: runningAt, upcoming: upcoming,
    covers: covers, productMatches: productMatches,
    clampDemand: clampDemand, clampPrice: clampPrice,
    modifiers: modifiers, provenance: provenance
  };
})();
