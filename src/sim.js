/* ========================================================================
   sim.js — the engine.

   THE CENTRAL IDEA
   ----------------
   Nothing in this world is "ticked". There is no loop advancing aircraft,
   no cron moving the market, no server process per player.

   A flight is a ROW: { from, to, departAt, arriveAt }.
   Its position is a PURE FUNCTION of the clock:
       position = greatCircle(from, to, (now - departAt) / (arriveAt - departAt))

   That single decision buys you, for free:
     * aircraft that keep flying while you are offline (nothing was running)
     * thousands of aircraft on screen at no server cost
     * every player seeing the identical world (same function, same clock)
     * instant rendering at any zoom, and time travel for debugging

   Background traffic is not stored at all. Aircraft #i is DERIVED from a
   seeded hash of i: its carrier, livery, route chain and schedule all fall
   out of the seed. 2,000 aircraft cost zero bytes and zero writes.

   The only things that touch a database are the things a human changed:
   claims on the market, your fleet, your buildings, your balance.
   ===================================================================== */

var Sim = (function () {

  /* ---- 1. CLOCK ------------------------------------------------------
     Game time is a pure function of wall-clock time. That is what makes
     offline progression free: come back in ten minutes and the world has
     moved ten game-hours, because the formula says so. Nothing ran. */

  var TIME_SCALE = 60;                       // an hour in the air takes one real minute
  var REAL_EPOCH = Date.UTC(2026, 11, 14);   // fixed anchor, baked into the build
  var GAME_EPOCH = Date.UTC(2031, 2, 1);

  function now() {
    return GAME_EPOCH + (Date.now() - REAL_EPOCH) * TIME_SCALE;
  }
  function hoursBetween(a, b) { return (b - a) / 3600000; }

  /* ---- 2. DETERMINISTIC RANDOM --------------------------------------
     Same seed, same answer, on every client, forever. This is the
     substitute for storing the world. */

  /* lowbias32. Chosen because Postgres can reproduce it exactly: every step
     is an unsigned 32-bit xor, shift or multiply, which maps 1:1 onto
     bigint arithmetic masked to 32 bits. The server regenerates the market
     from this same function, so it never has to trust a client's numbers.
     See supabase/migrations/0002_world.sql -> aerovia.h32(). */
  function hash32(x) {
    x = (x ^ (x >>> 16)) >>> 0;
    x = Math.imul(x, 0x7feb352d) >>> 0;
    x = (x ^ (x >>> 15)) >>> 0;
    x = Math.imul(x, 0x846ca68b) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    return x >>> 0;
  }
  function hash2(a, b) { return hash32((Math.imul(hash32(a), 0x9e3779b1) ^ hash32(b)) >>> 0); }
  function rnd(seed) { return hash32(seed) / 4294967296; }      // 0..1
  function rnd2(a, b) { return hash2(a, b) / 4294967296; }
  function pick(arr, seed) { return arr[Math.floor(rnd(seed) * arr.length) % arr.length]; }

  /* ---- 3. GEOMETRY ---------------------------------------------------
     Great-circle interpolation (slerp on the unit sphere). This is what
     gives the curved route arcs instead of straight lines on a map. */

  var RAD = Math.PI / 180;

  function toVec(lat, lon) {
    var p = lat * RAD, l = lon * RAD, c = Math.cos(p);
    return [c * Math.cos(l), c * Math.sin(l), Math.sin(p)];
  }
  function fromVec(v) {
    return { lat: Math.asin(v[2]) / RAD, lon: Math.atan2(v[1], v[0]) / RAD };
  }
  function gcDistance(a, b) {
    var p1 = a.lat * RAD, p2 = b.lat * RAD, dp = (b.lat - a.lat) * RAD, dl = (b.lon - a.lon) * RAD;
    var h = Math.sin(dp / 2) * Math.sin(dp / 2) +
            Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }
  /* Interpolate along the great circle. t in 0..1. */
  function gcPoint(a, b, t) {
    var va = toVec(a.lat, a.lon), vb = toVec(b.lat, b.lon);
    var dot = Math.max(-1, Math.min(1, va[0]*vb[0] + va[1]*vb[1] + va[2]*vb[2]));
    var om = Math.acos(dot);
    if (om < 1e-7) return { lat: a.lat, lon: a.lon };
    var s = Math.sin(om), k0 = Math.sin((1 - t) * om) / s, k1 = Math.sin(t * om) / s;
    return fromVec([va[0]*k0 + vb[0]*k1, va[1]*k0 + vb[1]*k1, va[2]*k0 + vb[2]*k1]);
  }
  function bearing(a, b) {
    var p1 = a.lat * RAD, p2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
    var y = Math.sin(dl) * Math.cos(p2);
    var x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return Math.atan2(y, x);
  }

  /* ---- 4. BACKGROUND TRAFFIC ----------------------------------------
     Aircraft #i flies an endless chain of legs. Leg k runs from
     city(hash(i,k)) to city(hash(i,k+1)) — so the destination of one leg
     is automatically the origin of the next, with nothing stored.

     Given `now`, we solve directly for which leg it is on. No stepping. */

  var AI_COUNT = 3200;
  var TURNAROUND_MS = 55 * 60000;            // game-minutes on the ground

  function aiCityIndex(i, k) {
    /* Weighted pick, so Frankfurt is busier than Kosice. */
    var r = rnd2(Math.imul(i, 2654435761) ^ 0x5f3a, k) * TOTAL_WEIGHT;
    for (var j = 0; j < AIRPORTS.length; j++) {
      r -= AIRPORTS[j].w;
      if (r <= 0) return j;
    }
    return 0;
  }
  var TOTAL_WEIGHT = 0;
  AIRPORTS.forEach(function (a) { TOTAL_WEIGHT += a.w; });

  function aiCarrier(i) {
    if (i >= AI_COUNT) return NPCS[npcOf(i)][0];
    var a = pick(CARRIER_A, i * 7 + 11), b = pick(CARRIER_B, i * 13 + 5);
    var nm = a + b;
    if (rnd(i * 31) < 0.55) nm += ' ' + pick(CARRIER_C, i * 17 + 3);
    return nm;
  }
  function aiType(i) {
    if (i >= AI_COUNT) return npcType(i);
    var r = rnd(i * 101 + 7);
    if (r < 0.34) return AIRCRAFT[1];
    if (r < 0.52) return AIRCRAFT[0];
    if (r < 0.64) return AIRCRAFT[2];
    if (r < 0.80) return AIRCRAFT[3];
    if (r < 0.93) return AIRCRAFT[4];
    if (r < 0.98) return AIRCRAFT[5];
    return AIRCRAFT[6];
  }

  /* ---- computer airlines ----
     Named rivals with a home city (NPCS in data.js). They grow with the real
     clock, quickly at first and slower later: some will always be behind a
     new player and some ahead. Their aircraft are the numbers after AI_COUNT,
     NPC_FLEET to an airline, and fly like the rest of the traffic. */
  var NPC_FLEET = 16, npcs = NPCS.length;
  function npcOf(i) { return Math.floor((i - AI_COUNT) / NPC_FLEET); }
  function npcSize(level) { return Math.min(NPC_FLEET, 1 + Math.floor(level * 0.7)); }
  var npcTypes = {};
  function npcType(i) { return npcTypes[i] || (npcTypes[i] = npcPick(i)); }
  function npcPick(i) {
    var had = 1 + ((i - AI_COUNT) % NPC_FLEET) / 0.7;                  // its level when this one joined the fleet
    var home = AIRPORT_BY_CODE[NPCS[npcOf(i)][1]];
    var fits = AIRCRAFT.filter(function (t) {                          // in a remote place small ones have nowhere to go
      return AIRPORTS.filter(function (b) { return gcDistance(home, b) <= t.range * 0.48; }).length >= 4;
    });
    var can = fits.filter(function (t) { return t.minLevel <= had; });
    if (!can.length) can = fits.slice(0, 1);
    return can[can.length - 1 - Math.floor(rnd(i * 101 + 7) * Math.min(3, can.length))];
  }
  function npc(r) {
    var days = Math.max(0, (Date.now() - REAL_EPOCH) / 86400000) + 2 + rnd(r * 389 + 41) * 14;
    var each = 150 + rnd(r * 613 + 17) * 250;                          // XP a flight
    var daily = 40 * Math.pow(100, rnd(r * 769 + 5)) / each;           // from 40 to 4,000 XP a day
    var flown = Math.floor(daily * 30 * Math.log(1 + days / 30)) + 1, xp = Math.round(flown * each), level = levelOf(xp);
    return { id: 'npc:' + r, npc: true, name: NPCS[r][0], home: NPCS[r][1], xp: xp, level: level, fleet_size: npcSize(level), flights_flown: flown,
             color: PAINTS[(r * 5 + 2) % PAINTS.length].id };
  }
  function npcList() { var out = []; for (var r = 0; r < npcs; r++) out.push(npc(r)); return out; }
  function setNpcs(n) { npcs = Math.max(0, Math.min(NPCS.length, Math.floor(n) || 0)); }
  /* The three based nearest to an airport; one of them takes its jobs.
     Mirrored in aerovia.npcs_near(). */
  var npcNear = {};
  function npcsNear(a) {
    var key = a.code + npcs;
    return npcNear[key] || (npcNear[key] = NPCS.slice(0, npcs).map(function (n, r) { return { n: n[0], r: r, d: gcDistance(a, AIRPORT_BY_CODE[n[1]]) }; })
      .sort(function (x, y) { return x.d - y.d || x.r - y.r; }).slice(0, 3).map(function (x) { return x.n; }));
  }

  /* Where aircraft i is on stop k. Each one works around a home base, and
     every stop lies within half its range of that base, so any two stops in
     a row are a leg it can really fly: turboprops stay regional, widebodies
     cross oceans. Still a pure function of (i, k), with nothing stored. */
  var stopCache = {};
  function aiStop(i, k) {
    var base = i >= AI_COUNT ? AIRPORT_BY_CODE[NPCS[npcOf(i)][1]] : AIRPORTS[aiCityIndex(i, 999983)], type = aiType(i), key = base.code + type.id;
    var pool = stopCache[key];
    if (!pool) {
      var list = AIRPORTS.filter(function (b) { return gcDistance(base, b) <= type.range * 0.48; });
      if (list.length < 4) list = [base].concat(nearby(base, 4));
      pool = stopCache[key] = { list: list, w: list.reduce(function (n, b) { return n + b.w; }, 0) };
    }
    var r = rnd2(Math.imul(i, 2654435761) ^ 0x5f3a, k) * pool.w;
    for (var j = 0; j < pool.list.length; j++) { r -= pool.list[j].w; if (r <= 0) return pool.list[j]; }
    return pool.list[0];
  }

  var aiCache = [];   // per-aircraft cached leg, recomputed only when the leg changes

  /* Solve: which leg is aircraft i on at time t, and where is it? */
  function aiState(i, t) {
    var c = aiCache[i];
    if (c && t >= c.legStart && t < c.legEnd) {
      /* same leg as last frame — just move along it */
    } else {
      var type = aiType(i);
      /* Walk forward from a phase-shifted anchor to find the current leg.
         Leg durations vary, so we march; in practice 0-2 iterations. */
      var phase = rnd(i * 977 + 3) * 36 * 3600000;
      var k = c ? c.k : 0, legStart = c ? c.legStart : GAME_EPOCH + phase;
      if (!c) {
        /* cold start: jump near `t` using an average leg length */
        var avg = 3.2 * 3600000;
        k = Math.max(0, Math.floor((t - legStart) / avg));
        legStart = GAME_EPOCH + phase + k * avg;
        while (legStart > t && k > 0) { k--; legStart -= avg; }
      }
      for (var guard = 0; guard < 400; guard++) {
        var A = aiStop(i, k), B = aiStop(i, k + 1);
        if (A === B) {                      // a short hold, then on to the next
          legStart += TURNAROUND_MS; k++;
          if (t < legStart) return null;
          continue;
        }
        var dist = gcDistance(A, B);
        var dur = (dist / type.speed) * 3600000 + 22 * 60000;
        var legEnd = legStart + dur + TURNAROUND_MS;
        if (t < legEnd) {
          c = aiCache[i] = { k:k, A:A, B:B, dist:dist, dur:dur, legStart:legStart, legEnd:legEnd, type:type };
          break;
        }
        legStart = legEnd; k++;
      }
      if (!c) return null;
    }
    var el = t - c.legStart;
    if (el > c.dur) return { air:false, c:c };          // on the ground, turning round
    var p = gcPoint(c.A, c.B, el / c.dur);
    return { air:true, c:c, t: el / c.dur, lat:p.lat, lon:p.lon,
             eta: c.legStart + c.dur - t };
  }

  /* How many background aircraft are airborne on a given city pair right
     now. This is what makes the market move: a crowded pair pays less. */
  /* Nearest airports to each one. Used to bias the market toward short
     regional hops, which is what keeps a day-one fleet employable. */
  var nearCache = {};
  function nearby(a, n) {
    var list = nearCache[a.code];
    if (!list) list = nearCache[a.code] = AIRPORTS.filter(function (b) { return b !== a; })
      .map(function (b) { return { b: b, d: gcDistance(a, b) }; })
      .sort(function (x, y) { return x.d - y.d; })
      .map(function (x) { return x.b; });
    return list.slice(0, n);
  }

  var congCache = { win:-1, map:null };
  function congestion(t) {
    var win = Math.floor(t / (15 * 60000));
    if (congCache.win === win) return congCache.map;
    var m = {};
    for (var i = 0; i < AI_COUNT; i += 3) {        // sample 1 in 3, scale up
      var s = aiState(i, t);
      if (s && s.air) {
        var key = s.c.A.code < s.c.B.code ? s.c.A.code + s.c.B.code : s.c.B.code + s.c.A.code;
        m[key] = (m[key] || 0) + 3;
      }
    }
    congCache = { win: win, map: m };
    return m;
  }
  function pairKey(a, b) { return a.code < b.code ? a.code + b.code : b.code + a.code; }

  /* ---- 5. THE MARKET -------------------------------------------------
     Every airport posts its own jobs, GENERATED from the window number and
     the airport. A job leaves from where it is posted, so what you can take
     depends on where your aircraft are.
     Everyone sees the same board. Only CLAIMS are stored — a tiny row
     { offerId, carrierId } with a unique index on offerId, which is what
     makes "first to accept gets the slot" correct under concurrency.

     Rivals claim on a seeded timer, so the board visibly empties even
     though no rival process exists. */

  var WINDOW_MS = 4 * 60 * 60000;   // 4 game-hours = 4 real minutes
  var OFFERS_PER_AIRPORT = 10;      // the most one airport posts in a window
  var MIN_HOP = 120;                // km; nobody books a flight shorter than this
  var MAX_FERRY = 500;              // km an aircraft may fly empty to a pick-up
  var FERRY_TURN = 15 * 60000;      // game time on the ground between the two

  /* The nearest 60 airports worth flying to. aerovia.near holds the same. */
  var nearJobs = {};
  function jobsNear(a) {
    return nearJobs[a.code] || (nearJobs[a.code] = nearby(a, AIRPORTS.length)
      .filter(function (b) { return gcDistance(a, b) >= MIN_HOP; }).slice(0, 60));
  }
  /* How many of those a first aircraft can reach. Two make a place to start. */
  function firstHops(a) {
    return jobsNear(a).filter(function (b) { return gcDistance(a, b) <= AIRCRAFT[0].range; }).length;
  }

  function windowOf(t) { return Math.floor(t / WINDOW_MS); }
  /* An offer lives through its own window and the next, then the server
     refuses it. The window is in the id, so any client can work this out. */
  function closesAt(offerId) { return (parseInt(offerId, 10) + 2) * WINDOW_MS; }

  /* The same for any offer in hand: a pop-up carries its own expiry. */
  function closes(o) { return o.popup ? o.expiresAt : closesAt(o.id); }

  function buildOffer(win, idx, t) {
    var seed = Math.imul(win, 0x85ebca77) ^ Math.imul(idx, 0xc2b2ae3d);
    var A = AIRPORTS[Math.floor(idx / OFFERS_PER_AIRPORT)], n = idx % OFFERS_PER_AIRPORT;
    if (!A || n >= 4 + Math.floor(A.w / 2)) return null;      // busier places post more
    var list = jobsNear(A), hop = n < 4, r0 = rnd(seed ^ 0x7777), B;
    /* The first four are hops a starting aircraft can fly, three of them
       always with passengers, or an aircraft could land somewhere and never
       find work again. The rest mix
       neighbours, the wider region and anywhere at all.
       Mirrored in aerovia.offer(). */
    var pool = hop ? Math.max(1, Math.min(3, firstHops(A))) : r0 < 0.45 ? 8 : r0 < 0.80 ? 60 : 0;
    if (pool) B = list[Math.floor(rnd(seed ^ 0x8888) * pool)];
    else B = AIRPORTS[aiCityIndex(seed, 2)];
    if (!B || gcDistance(A, B) < MIN_HOP) B = list[0];
    var dist = gcDistance(A, B);
    var cargo = n > 2 && rnd(seed ^ 0x1111) < 0.45;

    /* Congestion: how many aircraft are in the air on this pair right now.
       A crowded pair pays less — the market is coupled to the visible map. */
    var cong = congestion(t)[pairKey(A, B)] || 0;
    var congMult = 1 / (1 + 0.055 * cong);
    var load = 0.58 + rnd(seed ^ 0x2222) * 0.40;
    var urgency = rnd(seed ^ 0x3333) < 0.12 ? 1.45 : 1;

    /* The class of aircraft the job is sized for. */
    var want = wantFor(dist, cargo);

    var open    = win * WINDOW_MS + Math.floor(rnd(seed ^ 0x4444) * WINDOW_MS * 0.8);
    /* With fewer computer airlines about, they leave more of the jobs alone.
       Mirrored in aerovia.rival_ms(). */
    var rivals = npcsNear(A), rivalAt = rivals.length && rnd(seed ^ 0x9999) < npcs / NPCS.length
      ? open + 25000 + Math.floor(rnd(seed ^ 0x5555) * WINDOW_MS * 1.4) : Infinity;

    var o = {
      id: win + ':' + idx, win: win, A: A, B: B, dist: Math.round(dist),
      cargo: cargo, want: want, load: load, cong: cong, mult: congMult,
      congDrop: Math.round((1 - congMult) * 100), urgent: urgency > 1, urgency: urgency,
      openAt: open, rivalAt: rivalAt, rival: rivals[Math.floor(rnd(seed ^ 0x6666) * rivals.length)] || '',
      event: eventFor(A, B, cargo, open)
    };
    return o;
  }

  /* ---- 5b. WHAT IS HAPPENING IN THE WORLD ---- */

  var EVENT_STEP = EVENT_STEP_H * 3600000;
  var EVENT_MS = EVENT_LIVE * EVENT_STEP;
  var EVENT_WEIGHT = 0;
  EVENTS.forEach(function (e) { EVENT_WEIGHT += e.w; });

  var eventCache = {};
  function buildEvent(n) {
    var c = eventCache[n];
    if (c) return c;
    var seed = (Math.imul(n, 0x9e3779b1) ^ 0x4b1d) >>> 0;
    var r = rnd(seed ^ 0x2e45) * EVENT_WEIGHT, kind = EVENTS[EVENTS.length - 1];
    for (var i = 0; i < EVENTS.length; i++) { r -= EVENTS[i].w; if (r <= 0) { kind = EVENTS[i]; break; } }
    c = eventCache[n] = {
      n: n, kind: kind, at: AIRPORTS[aiCityIndex(seed, 3)],
      power: 0.80 + rnd(seed ^ 0x3d1f) * 0.50,
      from: n * EVENT_STEP, to: n * EVENT_STEP + EVENT_MS, near: {}
    };
    return c;
  }
  function eventsAt(t) {
    var last = Math.floor(t / EVENT_STEP), out = [];
    for (var n = Math.max(0, last - EVENT_LIVE + 1); n <= last; n++) out.push(buildEvent(n));
    if (out.length) {
      var floor = out[0].n - EVENT_LIVE;
      Object.keys(eventCache).forEach(function (k) { if (+k < floor) delete eventCache[k]; });
    }
    return out;
  }
  function eventReaches(e, a) {
    var v = e.near[a.code];
    if (v === undefined) v = e.near[a.code] = gcDistance(e.at, a) <= e.kind.km;
    return v;
  }
  function eventOn(e, A, B, cargo) {
    var fx = (cargo ? e.kind.cargo : e.kind.pax) * e.power;
    if (!fx) return 0;
    return eventReaches(e, A) || eventReaches(e, B) ? fx : 0;
  }
  function eventFor(A, B, cargo, t) {
    var list = eventsAt(t), best = null, bv = 0;
    for (var i = 0; i < list.length; i++) {
      var fx = eventOn(list[i], A, B, cargo);
      if (Math.abs(fx) > Math.abs(bv)) { bv = fx; best = list[i]; }
    }
    return best ? { e: best, fx: bv, mult: 1 + bv } : null;
  }
  function offerOpen(win, idx) {
    var seed = Math.imul(win, 0x85ebca77) ^ Math.imul(idx, 0xc2b2ae3d);
    return win * WINDOW_MS + Math.floor(rnd(seed ^ 0x4444) * WINDOW_MS * 0.8);
  }
  function offerEvent(id, A, B, cargo) {
    var bits = String(id).split(':');
    return eventFor(A, B, cargo, offerOpen(parseInt(bits[0], 10), parseInt(bits[1], 10)));
  }
  function eventsNear(where, t, km) {
    return eventsAt(t).filter(function (e) {
      return where.some(function (a) { return gcDistance(e.at, a) <= e.kind.km + (km || 0); });
    });
  }

  /* ---- 5c. WHAT KIND OF AIRLINE YOURS IS ---- */

  function focusFx(s, key) {
    var f = s && FOCUS_BY_ID[s.focus];
    return (f && f.fx[key]) || 0;
  }
  function focusPay(s, pay, dist, cargo, rush) {
    var m = 1 + focusFx(s, 'all') + (cargo ? focusFx(s, 'cargo') : focusFx(s, 'pax')) +
            (dist < SHORT_KM ? focusFx(s, 'short') : dist >= LONG_KM ? focusFx(s, 'long') : 0) +
            (rush ? focusFx(s, 'rush') : 0);
    return Math.round(pay * Math.max(0.25, m));
  }
  function focusFee(s) { return s.focus ? FOCUS_FEE * levelOf(s.xp) * levelOf(s.xp) : 0; }
  function setFocus(s, id) {
    if (!FOCUS_BY_ID[id]) return 'Unknown focus.';
    if (levelOf(s.xp) < FOCUS_GATE) return 'Needs level ' + FOCUS_GATE + '.';
    if (s.focus === id) return 'That is already what your airline does.';
    var fee = focusFee(s);
    if (fee > s.cash) return 'Not enough cash.';
    if (fee) {
      s.cash -= fee;
      record(s, { at: Date.now(), kind: 'focus', n: 1, amount: -fee, what: 'Became a ' + FOCUS_BY_ID[id].name.toLowerCase() });
    }
    s.focus = id; s.focusAt = Date.now();
    save(s);
    return null;
  }

  /* ---- POP-UP EVENTS ---- */

  function popupWindowOf(t) { return Math.floor(t / Events.POPUP.windowMs); }

  function popupSeed(key, win) {
    return (Math.imul(Events.airlineSeed(key), 0x85ebca77) ^ Math.imul(win, 0xc2b2ae3d)) >>> 0;
  }

  /* When this window's pop-up opens. It depends on the seed alone, not on
     the airport, so every origin agrees about when it closes. */
  function popupOpenAt(key, win) {
    return win * Events.POPUP.windowMs +
      Math.floor(rnd(popupSeed(key, win) ^ 0x0e06) * Events.POPUP.windowMs * 0.5);
  }

  /* `reach` is how far the aircraft standing at `code` can take each sort of
     job, in km: { pax, cargo }, 0 where none of them can. Only kinds that
     fit are drawn from, so a window is never spent on a job nobody could
     fly. Left out, everything fits. Mirrored by aerovia.popup(). */
  function buildPopup(key, win, code, home, t, reach) {
    var A = AIRPORT_BY_CODE[code];
    if (!A) return null;
    var seed = popupSeed(key, win);
    if (rnd(seed ^ 0x0e01) >= Events.POPUP.chance) return null;
    var list = jobsNear(A), fits = [];
    Events.POPUP.kinds.forEach(function (k) {
      var B;
      if (k.pool === 'home') {
        /* A lift toward base. At base, or next door to it, there is none:
           it must never be swapped for a flight the other way. */
        B = AIRPORT_BY_CODE[home];
        if (!B || B === A || gcDistance(A, B) < MIN_HOP) return;
      } else {
        if (k.pool === 0) B = AIRPORTS[aiCityIndex(seed ^ 0x0e03, 2)];
        else B = list[Math.floor(rnd(seed ^ 0x0e04) * Math.min(k.pool, list.length))];
        if (!B || B === A || gcDistance(A, B) < MIN_HOP) B = list[0];
        if (!B) return;
      }
      if (reach && Math.round(gcDistance(A, B)) > (k.cargo ? reach.cargo : reach.pax)) return;
      fits.push({ kind: k, B: B });
    });
    if (!fits.length) return null;
    var pick = fits[Math.floor(rnd(seed ^ 0x0e02) * fits.length) % fits.length];
    var kind = pick.kind, B = pick.B, dist = gcDistance(A, B);

    var span = Events.POPUP.premium - Events.POPUP.premiumMin;
    var premium = Math.min(Events.POPUP.premium,
      (Events.POPUP.premiumMin + rnd(seed ^ 0x0e05) * span) * kind.lift);

    var open = popupOpenAt(key, win);
    var cong = congestion(t)[pairKey(A, B)] || 0;

    /* Not `urgent`: the premium is the whole of the extra, so nothing that
       rewards rush jobs is stacked on top of it. */
    return {
      id: 'p' + win, win: win, popup: true, kind: kind.id, title: kind.title, blurb: kind.blurb,
      A: A, B: B, dist: Math.round(dist), cargo: !!kind.cargo, want: wantFor(dist, !!kind.cargo),
      load: 0.62 + rnd(seed ^ 0x0e07) * 0.33, cong: cong, mult: 1 / (1 + 0.055 * cong),
      congDrop: Math.round((1 - 1 / (1 + 0.055 * cong)) * 100),
      premium: premium, urgency: 1 + premium, urgent: false,
      openAt: open, expiresAt: open + Events.POPUP.lifeMs, rivalAt: Infinity, rival: ''
    };
  }

  /* How far a group of aircraft can take each sort of job. */
  function popupReach(s, planes) {
    var shed = (s.buildings && s.buildings.cargo || 1) >= 2, reach = { pax: 0, cargo: 0 };
    planes.forEach(function (a) {
      var ty = AC_BY_ID[a.type];
      if (ty.seats) reach.pax = Math.max(reach.pax, ty.range);
      if (shed && ty.cargoT >= 2) reach.cargo = Math.max(reach.cargo, ty.range);
    });
    return reach;
  }

  /* A new pop-up leaves from an airport where an aircraft is standing ready.
     The seed says where to start looking; the first airport with a job its
     aircraft can fly wins. Mirrored by public.aerovia_popup(). */
  function newPopup(s, key, win, t) {
    var ready = s.fleet.filter(function (a) {
      return !onFlight(s, a.id) && !nextUp(s, a.id) && a.freeAt <= t && !grounded(a);
    });
    var at = ready.map(function (a) { return whereIs(s, a).code; });
    at = at.filter(function (c, i) { return at.indexOf(c) === i; }).sort();
    if (!at.length) return null;
    var start = Math.floor(rnd(popupSeed(key, win) ^ 0x0e08) * at.length) % at.length;
    for (var i = 0; i < at.length; i++) {
      var from = at[(start + i) % at.length];
      var reach = popupReach(s, ready.filter(function (a) { return whereIs(s, a).code === from; }));
      var o = buildPopup(key, win, from, s.home, t, reach);
      if (o) return { o: o, pin: { id: o.id, from: from, reach: reach } };
    }
    return null;
  }

  /* The pop-up on offer right now, or null. Online stays dark until the
     server can accept one; local play has no server to disagree with. */
  function popupFor(s, t) {
    if (!Events.POPUP.enabled && !(Events.POPUP.local && !s.airlineId)) return null;
    var key = s.airlineId || ('local:' + s.carrier), win = popupWindowOf(t), id = 'p' + win;
    if (s.claims[id] || (s.popupsDeclined || {})[id]) return null;
    /* Not during the first session. A brand new airline is being walked
       through its first flight; a second, better-paying offer arriving
       mid-tutorial is a distraction, not a treat. One landed flight is
       the signal that the first session happened. */
    if (!flown(s)) return null;
    var open = popupOpenAt(key, win);
    if (t < open || t >= open + Events.POPUP.lifeMs) return null;
    /* Once shown, it is the same job until its window ends, wherever the
       fleet goes. What it was built from is all that has to be kept. */
    var seen = s.popupShown, o;
    if (seen && seen.id === id) o = buildPopup(key, win, seen.from, s.home, t, seen.reach);
    else {
      var made = newPopup(s, key, win, t);
      if (!made) return null;
      o = made.o; s.popupShown = made.pin;
      if (!s.airlineId) save(s);
    }
    if (!o) return null;
    o.state = 'open';
    return o;
  }

  /* Saying no is free: nothing is charged, nothing is remembered but the
     fact that this window's pop-up was declined, and it does not return. */
  function declinePopup(s, o) {
    (s.popupsDeclined || (s.popupsDeclined = {}))[o.id] = true;
    save(s);
  }

  /* Revenue for flying offer `o` with aircraft type `ty`.
     A bigger aircraft earns more, but only up to what the job is worth. */
  function grossFor(o, ty) {
    var rate = Math.min(ty.ratePerKm, o.want.ratePerKm * 1.12);
    return Math.round(o.dist * rate * (0.70 + 0.30 * o.load) * o.mult * o.urgency * (o.event ? o.event.mult : 1));
  }

  /* When an aircraft can next take off: now, or after it lands and turns round. */
  function readyAt(s, a) {
    var f = onFlight(s, a.id);
    return f ? f.arriveAt + effect(s, 'turnaround') : Math.max(a.freeAt, now());
  }
  /* Where an aircraft is, or will be once it lands. */
  function whereIs(s, a) {
    var f = onFlight(s, a.id);
    return AIRPORT_BY_CODE[f ? f.to : a.at] || AIRPORT_BY_CODE[s.home];
  }
  /* The airports within `radius` km of any of your aircraft. */
  function pickUps(s, radius) {
    var at = {};
    s.fleet.forEach(function (a) { at[whereIs(s, a).code] = 1; });
    at = Object.keys(at).map(function (c) { return AIRPORT_BY_CODE[c]; });
    return AIRPORTS.filter(function (p) { return at.some(function (a) { return gcDistance(a, p) <= radius; }); });
  }

  /* The board: everything posted at those airports, this window and the last. */
  function board(t, s, radius) {
    var win = windowOf(t), out = [];
    pickUps(s, radius).forEach(function (p) {
      for (var w = win - 1; w <= win; w++) for (var i = 0; i < OFFERS_PER_AIRPORT; i++) {
        var o = buildOffer(w, p.idx * OFFERS_PER_AIRPORT + i, t);
        if (!o || o.openAt > t) continue;                 // not posted
        o.state = s.claims[o.id] ? 'mine' : t > o.rivalAt ? 'gone' : 'open';
        out.push(o);
      }
    });
    return out.sort(function (a, b) { return b.openAt - a.openAt; });
  }

  /* What it takes for one aircraft to do one job: the empty leg to the
     pick-up, if it is not there already, then the job itself. `toward` is how
     many km nearer home that leaves it (less than nothing: farther off), and
     null for an aircraft already at home, which has no way back to find. */
  function quote(s, o, a) {
    var ty = AC_BY_ID[a.type], at = whereIs(s, a), ferry = Math.round(gcDistance(at, o.A));
    var pay = flightPay(s, o, ty), cost = flightCost(s, ty, o.dist + ferry, a), home = AIRPORT_BY_CODE[s.home];
    var toward = at.code === s.home ? null : Math.round(gcDistance(at, home)) - Math.round(gcDistance(o.B, home));
    var q = { ac: a, ty: ty, at: at, ferry: ferry, pay: pay, cost: cost, net: pay - cost, toward: toward,
              dur: (ferry + o.dist) / ty.speed * 3600000 * (1 - lotFx(s, 'weather')) + 22 * 60000 + (ferry ? FERRY_TURN : 0) };
    return o.popup ? popupQuote(s, o, q) : q;
  }
  /* A pop-up may net at most POPUP.premium more than the same leg would as
     an ordinary board job with this aircraft. A premium on the fare alone
     is a much bigger one on the profit, so the ceiling is put on the profit.
     `usual` is that ordinary profit, for the card to compare with. */
  function popupQuote(s, o, q) {
    var plain = Object.create(o); plain.urgency = 1;
    var base = flightPay(s, plain, q.ty);
    var most = q.cost + Math.floor((base - q.cost) * (1 + Events.POPUP.premium));
    q.pay = Math.min(q.pay, Math.max(base, most));        // a losing leg gets no premium at all
    q.net = q.pay - q.cost;
    q.usual = base - q.cost;
    return q;
  }
  /* Why this aircraft can never take this job from where it is, or ''. */
  function unfit(s, o, a, radius) {
    var ty = AC_BY_ID[a.type];
    if (nextUp(s, a.id)) return 'booked';
    if (band(a) && band(a).id === 'grounded') return 'grounded';
    if (gcDistance(whereIs(s, a), o.A) > Math.min(radius, MAX_FERRY)) return 'far';
    if (ty.range < o.dist) return 'range';
    if (o.cargo && (s.buildings.cargo || 1) < 2) return 'shed';      // the server refuses these too
    if (o.cargo && ty.cargoT < 2) return 'hold';
    if (!o.cargo && !ty.seats) return 'seats';
    if (readyAt(s, a) > closes(o)) return 'late';                 // the job is off the board before it could leave
    return '';
  }

  /* ---- 6. PLAYER STATE ----------------------------------------------- */

  var KEY = 'aerovia.save.v1';

  function freshSave(name, home, color) {
    var t = now();
    return staffUp({
      v: 1, clock: TIME_SCALE, carrier: name || 'Westermaat', home: home || 'AMS', color: paintOf(color).id, seen: {},
      cash: START_CASH, xp: 0,
      buildings: { office:1, gates:1, hangar:1, fuel:1, cargo:1 },
      lots: [], contracts: [], reps: {}, signed: [], focus: null, focusAt: 0,
      fleet: [ { id:'WE101', type:'do228', freeAt: t, at: home || 'AMS', since: Date.now(), cond: 100, hours: 0 } ],
      flights: [], claims: {}, log: [],
      book: [ { at: Date.now(), kind: 'grant', n: 1, amount: START_CASH } ], bookSince: Date.now(),
      seenAt: t, nextReg: 102, used: [],
      crew: [], nextCrew: 1, hired: []
    });
  }
  function hasSave() {
    try { return JSON.parse(localStorage.getItem(KEY)).v === 1; } catch (e) { return false; }
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return freshSave();
      var s = JSON.parse(raw);
      if (!s || s.v !== 1) return freshSave();
      if (!s.book) { s.book = []; s.log = []; s.bookSince = Date.now(); }     // older save: start the books now
      if (!s.lots) s.lots = [];                                              // from before there was land for sale
      if (!s.contracts) { s.contracts = []; s.reps = {}; s.signed = []; }
      if (!s.color) s.color = PAINTS[0].id;
      if (!s.used) s.used = [];
      s.fleet.forEach(function (a) { if (a.cond == null) { a.cond = 100; a.hours = 0; } });
      if (!s.seen) {
        s.seen = {}; s.book.concat(s.log).forEach(function (e) { if (e.to && !s.seen[e.to]) stamp(s, e); });
      }
      if (!s.crew) staffUp(s);                              // a save from before the airline had people
      if (s.focus === undefined) { s.focus = null; s.focusAt = 0; }     // from before an airline had a focus
      return newClock(s);
    } catch (e) { return freshSave(); }
  }
  /* A save from before the clock slowed from 120x to 60x. Its game times are
     counted from the same day at twice the pace, and it was founded on
     EUR 12,000 when everything was cheaper, so it gets the difference. */
  function newClock(s) {
    if (s.clock === TIME_SCALE) return s;
    var half = function (g) { return GAME_EPOCH + (g - GAME_EPOCH) * TIME_SCALE / 120; };
    s.fleet.forEach(function (a) { a.freeAt = half(a.freeAt); });
    s.flights.forEach(function (f) { f.departAt = half(f.departAt); f.arriveAt = half(f.arriveAt); });
    s.seenAt = half(s.seenAt); s.claims = {}; s.clock = TIME_SCALE;
    s.cash += START_CASH - 12000;
    record(s, { at: Date.now(), kind: 'grant', n: 1, amount: START_CASH - 12000 });
    return s;
  }
  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
  }
  /* ---- the books ------------------------------------------------------
     One entry per landing, purchase or upgrade, in real time because that
     is how a player thinks about "today". */
  var BOOK_MAX = 1500, DAY = 86400000;
  function toReal(g) { return Date.now() - (now() - g) / TIME_SCALE; }
  function record(s, e) {
    if (e.kind === 'flight') { s.flown = flown(s) + e.n; stamp(s, e); }
    s.book.push(e);
    s.log.unshift(e); s.log.length = Math.min(s.log.length, 60);
  }
  /* Every airport landed at: how often, and when first. */
  function stamp(s, e) {
    if (!e.to) return;
    var x = s.seen[e.to] = s.seen[e.to] || { n: 0, at: e.at };
    x.n += e.n; x.at = Math.min(x.at, e.at);
  }
  /* Flights ever landed; saves from before this was counted start from the book. */
  function flown(s) {
    return s.flown != null ? s.flown : s.book.reduce(function (n, e) { return n + (e.kind === 'flight' ? e.n : 0); }, 0);
  }
  /* When the book gets long, old entries are added together: per day once
     they are a day old, per hour if that is not enough. No sum changes. */
  function tidyBook(s) {
    if (s.book.length <= BOOK_MAX) return;
    var t = Date.now();
    [DAY, 3600000].forEach(function (age, pass) {
      if (pass && s.book.length <= BOOK_MAX * 0.8) return;
      var sums = {}, out = [];
      s.book.forEach(function (e) {
        if (t - e.at > 31 * DAY) return;
        if (t - e.at < age || e.kind !== 'flight') { out.push(e); return; }
        var d = new Date(e.at), k = [e.ac, e.cargo, e.by, d.getMonth(), d.getDate(), t - e.at > DAY ? '' : d.getHours()].join();
        var m = sums[k];
        if (!m) {
          m = sums[k] = { at: e.at, kind: 'flight', ac: e.ac, cargo: e.cargo, by: e.by, n: 0, pay: 0, cost: 0, fee: 0, dist: 0, ferry: 0, dur: 0 };
          out.push(m);
        }
        m.at = Math.max(m.at, e.at);
        ['n', 'pay', 'cost', 'fee', 'dist', 'ferry', 'dur'].forEach(function (f) { m[f] += e[f] || 0; });
      });
      s.book = out.sort(function (a, b) { return a.at - b.at; });
    });
  }

  function reset() { try { localStorage.removeItem(KEY); } catch (e) {} }

  function xpForLevel(n) { return Math.round(260 * Math.pow(n, 1.9)); }
  var MAX_LEVEL = 40;
  function levelOf(xp) {
    var n = 1; while (n < MAX_LEVEL && xp >= xpForLevel(n + 1)) n++; return n;
  }

  function effect(s, which) {
    var L = s.buildings;
    if (which === 'stands')     return [2,4,7,12,20,32][L.gates - 1];
    if (which === 'turnaround') return [45,35,28,22,18][L.hangar - 1] * 60000;
    if (which === 'careTime')   return [1,.85,.70,.60,.50][L.hangar - 1];
    if (which === 'carePrice')  return [1,.95,.90,.85,.80][L.hangar - 1];
    if (which === 'fuelCut')    return [0,.04,.08,.13,.18][L.fuel - 1];
    if (which === 'cargoBoost') return [0,.05,.11,.18,.26][L.cargo - 1];
    if (which === 'schedulers') return [0,1,3,5,8,12][L.office - 1];
    if (which === 'commission') return [0,.20,.16,.13,.10,.08][L.office - 1];
    return 0;
  }

  /* ---- condition ----
     a.cond is 0 to 100 and a.hours what it has flown. An aircraft from a
     server without 0014 has neither, and then none of this applies. */
  function band(a) { return a.cond == null ? null : BANDS.filter(function (b) { return a.cond >= b.from; })[0]; }
  function round2(x) { return Math.round(x * 100) / 100; }
  function wear(a, gameMs) {
    if (a.cond == null) return;
    var h = gameMs / 3600000;
    a.cond = Math.max(0, round2(a.cond - h * 0.9 * (1 + Math.min(1000, a.hours) / 1000)));
    a.hours = round2(a.hours + h); delete a.careAt;
  }
  function careQuote(s, a, code) {
    var gone = 100 - a.cond, home = code === s.home, mult = home ? effect(s, 'carePrice') : 2.4 - 0.08 * AIRPORT_BY_CODE[code].w;
    return { cost: Math.round(CARE[a.type] * gone * mult), dur: (45 + 2.5 * gone) * (home ? effect(s, 'careTime') : 1.5) * 60000 };
  }
  function inCare(a) { return !!a.careAt && a.freeAt > now(); }
  function grounded(a) { var b = band(a); return !!b && b.id === 'grounded'; }
  function doCare(s, a, at, by) {
    var q = careQuote(s, a, a.at);
    s.cash -= q.cost; a.cond = 100; a.careAt = at; a.freeAt = Math.max(a.freeAt, at + q.dur);
    return { at: toReal(at), kind: 'service', n: 1, amount: -q.cost, by: by, what: a.id + ' in ' + AIRPORT_BY_CODE[a.at].city };
  }
  function busy(s, a) {
    return !a ? 'No such aircraft.' : onFlight(s, a.id) ? a.id + ' is in the air.' : nextUp(s, a.id) ? 'Cancel the next flight of ' + a.id + ' first.' : inCare(a) ? a.id + ' is being serviced.' : null;
  }
  function service(s, acId) {
    var a = findAc(s, acId), no = busy(s, a);
    if (no) return no;
    if (a.cond > 95) return acId + ' does not need a service yet.';
    if (s.cash < careQuote(s, a, a.at).cost && !grounded(a)) return 'Not enough cash.';
    record(s, doCare(s, a, now(), 'you')); save(s);
    return null;
  }
  function homeQuote(s, a) {
    var ty = AC_BY_ID[a.type], d = Math.round(gcDistance(AIRPORT_BY_CODE[a.at], AIRPORT_BY_CODE[s.home]));
    return { dist: d, cost: flightCost(s, ty, d, a), dur: d / ty.speed * 3600000 * (1 - lotFx(s, 'weather')) + 22 * 60000, reach: d <= ty.range };
  }
  function flyHome(s, acId) {
    var a = findAc(s, acId), no = busy(s, a), q, go;
    if (no) return no;
    if (a.at === s.home) return acId + ' is already home.';
    q = homeQuote(s, a); go = Math.max(a.freeAt, now());
    if (!q.reach) return acId + ' cannot reach home in one flight.';
    if (s.cash < q.cost) return 'Not enough cash.';
    s.flights.push({ id: 'h' + acId + ':' + Math.round(go), acId: acId, from: a.at, to: s.home, dist: q.dist, ferry: 0, ferryFrom: null,
                     departAt: go, arriveAt: go + q.dur, pay: 0, cost: q.cost, cargo: false, by: 'you' });
    save(s);
    return null;
  }

  /* ---- second-hand ---- */
  var USED_WINDOW = 60 * 3600000, USED_SLOTS = [[0, 2], [2, 2], [4, 3]];
  function valueOf(type, hours, cond) {
    return Math.floor(AC_BY_ID[type].price * (0.35 + 0.65 * Math.max(0, 1 - hours / 2500)) * (0.6 + 0.4 * cond / 100) + 0.5);
  }
  function salePrice(a) { return Math.floor(valueOf(a.type, a.hours, a.cond) * 0.65); }
  function usedWin() { return Math.floor(now() / USED_WINDOW); }
  function buildUsed(win, idx) {
    var seed = Math.imul(win, 0x27d4eb2f) ^ Math.imul(idx, 0x165667b1) ^ 0x3d41, p = USED_SLOTS[idx % 3];
    var ty = AIRCRAFT[p[0] + Math.floor(rnd(seed ^ 0x1111) * p[1])], hours = 300 + Math.floor(rnd(seed ^ 0x2222) * 1201), cond = 35 + Math.floor(rnd(seed ^ 0x3333) * 46);
    return { id: win + ':' + idx, type: ty.id, hours: hours, cond: cond, price: Math.floor(valueOf(ty.id, hours, cond) * (0.9 + 0.15 * rnd(seed ^ 0x4444)) / 500 + 0.5) * 500 };
  }
  function usedBoard(s) {
    var at = AIRPORT_BY_CODE[s.home].idx * 3, win = usedWin();
    return USED_SLOTS.map(function (x, n) { var o = buildUsed(win, at + n); o.sold = (s.used || []).indexOf(o.id) >= 0; return o; });
  }
  function deliver(s, typeId, price, cond, hours) {
    var ty = AC_BY_ID[typeId];
    if (!ty) return 'Unknown type.';
    if (levelOf(s.xp) < ty.minLevel) return 'Needs level ' + ty.minLevel + '.';
    if (s.fleet.length >= effect(s, 'stands')) return 'No free stand. Upgrade Gates.';
    if (s.cash < price) return 'Not enough cash.';
    s.cash -= price;
    var reg = 'WE' + (s.nextReg++);
    s.fleet.push({ id: reg, type: typeId, freeAt: now(), at: s.home, since: Date.now(), cond: cond, hours: hours });
    record(s, { at: Date.now(), kind: 'purchase', n: 1, amount: -price, what: ty.name + ' ' + reg + (hours ? ', second-hand' : '') });
    return null;
  }
  function buyUsed(s, id) {
    var o = usedBoard(s).filter(function (x) { return x.id === id && !x.sold; })[0], err;
    if (levelOf(s.xp) < USED_GATE) return 'Needs level ' + USED_GATE + '.';
    if (!o) return 'That aircraft is no longer for sale.';
    err = deliver(s, o.type, o.price, o.cond, o.hours);
    if (!err) { s.used = s.used.filter(function (x) { return parseInt(x, 10) >= usedWin(); }).concat(id); save(s); }
    return err;
  }
  function sell(s, acId) {
    var a = findAc(s, acId), no = busy(s, a), p;
    if (no) return no;
    if (s.fleet.length < 2) return 'You cannot sell your last aircraft.';
    p = salePrice(a); s.cash += p; s.fleet.splice(s.fleet.indexOf(a), 1);
    crewList(s).forEach(function (c) { if (c.ac === acId) c.ac = null; });       // its crew stays with you
    record(s, { at: Date.now(), kind: 'sale', n: 1, amount: p, what: AC_BY_ID[a.type].name + ' ' + acId });
    save(s);
    return null;
  }

  /* ---- what everything you own actually adds ----
     One honest list, grouped by what it changes, so a player never has to
     add nine labels up themselves. Values are numbers; kind says how to
     read one: 'up' and 'cut' are shares, 'cash' is euros, 'time' is ms.
     A group with a cap reports what it would pay and what it does pay. */
  function bonuses(s) {
    var L = s.buildings, out = [];
    var row = function (name, scope, kind, value) { return value ? [{ name: name, scope: scope, kind: kind, value: value }] : []; };
    var group = function (title, rows, cap) {
      if (!rows.length) return;
      var g = { title: title, rows: rows };
      if (cap) { g.raw = cap.raw; g.cap = cap.cap; g.paid = cap.paid; g.capped = cap.raw > cap.cap + 1e-9; }
      out.push(g);
    };
    var raw = SURFACE_LOTS.reduce(function (n, k) { return n + lotFx(s, k); }, 0);
    group('Getting here from the ground',
      SURFACE_LOTS.reduce(function (r, k) { return r.concat(row(LOT_BY_ID[k].name, 'Every passenger flight', 'up', lotFx(s, k))); }, []),
      raw ? { raw: raw, cap: SURFACE_CAP, paid: surfaceFx(s) } : null);
    group('What else a passenger flight pays',
      row(LOT_BY_ID.shops.name, 'Passengers from or to home', 'up', lotFx(s, 'shops'))
        .concat(row(LOT_BY_ID.mail.name, 'Every passenger flight', 'cash', lotFx(s, 'mail'))));
    group('What a freight flight pays',
      row(BLD_BY_ID.cargo.name, 'Every freight flight', 'up', effect(s, 'cargoBoost'))
        .concat(row(LOT_BY_ID.cold.name, 'Freight from or to home', 'up', lotFx(s, 'cold'))));
    group('What a flight costs you',
      row(BLD_BY_ID.fuel.name, 'The fuel burnt on every flight', 'cut', effect(s, 'fuelCut'))
        .concat(row(LOT_BY_ID.solar.name, 'The fixed fee on every flight', 'cut', lotFx(s, 'solar')))
        .concat(row(BLD_BY_ID.office.name, 'Taken from flights a scheduler plans', 'fee', effect(s, 'commission'))));
    group('How long it takes',
      row(LOT_BY_ID.weather.name, 'Time in the air', 'cut', lotFx(s, 'weather'))
        .concat([{ name: BLD_BY_ID.hangar.name, scope: 'Turnaround between flights', kind: 'time', value: effect(s, 'turnaround') }]));
    group('Experience', row(LOT_BY_ID.school.name, 'Every flight you land', 'up', lotFx(s, 'school')));
    group('While you are away', row(LOT_BY_ID.hotel.name, 'Every real hour, eight at a time', 'cash', lotFx(s, 'hotel')));
    return out;
  }

  /* Cost of operating one flight, after your buildings. A worn aircraft
     burns more; without one this is what a good one costs. */
  function flightCost(s, acType, dist, a) {
    var b = a && band(a), fuel = dist * acType.burnPerKm * (1 - effect(s, 'fuelCut')) * (1 + (b ? b.fuel : 0));
    return Math.round(fuel + acType.fee * (1 - lotFx(s, 'solar')));
  }
  function flightPay(s, offer, ty) {
    var p = grossFor(offer, ty || offer.want);
    if (offer.cargo) p *= (1 + effect(s, 'cargoBoost'));
    var home = offer.A.code === s.home || offer.B.code === s.home;
    p = Math.round(p) * (1 + (offer.cargo ? (home ? lotFx(s, 'cold') : 0) : surfaceFx(s) + (home ? lotFx(s, 'shops') : 0)));
    return focusPay(s, Math.round(p + (offer.cargo ? 0 : lotFx(s, 'mail'))), offer.dist, offer.cargo, !!offer.urgent);
  }

  /* ---- the lots across the road ----
     s.lots[0..5] is nothing (not yours), {} (yours, empty) or
     { b: building, lv: level, at: when the hotel safe was last emptied }. */
  var LOTS = 6;
  function lotOf(s, kind) { return (s.lots || []).filter(function (l) { return l && l.b === kind; })[0] || null; }
  function lotFx(s, kind) { var l = lotOf(s, kind); return l ? LOT_BY_ID[kind].fx[l.lv - 1] : 0; }
  function landOwned(s) { return (s.lots || []).filter(Boolean).length; }
  /* How easily travellers reach you from the ground. The bus station and the
     train station add up, to no more than SURFACE_CAP: two ways to the same
     door are worth less than twice one way. Mirrored by aerovia.surface_fx(). */
  function surfaceFx(s) {
    return Math.min(SURFACE_CAP, SURFACE_LOTS.reduce(function (n, k) { return n + lotFx(s, k); }, 0));
  }
  function xpFor(s, dist) { return Math.round(Math.max(12, Math.round(dist / 3)) * (1 + lotFx(s, 'school')) * (1 + focusFx(s, 'xp'))); }
  /* What is in the hotel safe. Real time, like the books. */
  function rent(s) {
    var l = lotOf(s, 'hotel');
    return l ? Math.floor(Math.max(0, Math.min(HOTEL_HOURS, (Date.now() - l.at) / 3600000)) * lotFx(s, 'hotel')) : 0;
  }
  function refund(l) {                                  // half of what went into the building
    return LOT_BY_ID[l.b].levels.slice(0, l.lv).reduce(function (n, x) { return n + x.cost; }, 0) / 2;
  }
  /* buy, build, upgrade, clear or collect. Returns an error or null. */
  function lotAct(s, n, act, kind) {
    var l = s.lots[n], t = Date.now(), b, next;
    if (!(n >= 0 && n < LOTS)) return 'No such lot.';
    var pay = function (x, what) {
      if (levelOf(s.xp) < x.gate) return 'Needs level ' + x.gate + '.';
      if (s.cash < x.cost) return 'Not enough cash.';
      s.cash -= x.cost; record(s, { at: t, kind: 'lot', n: 1, amount: -x.cost, what: what });
      return null;
    };
    var empty = function () {
      var r = l.b === 'hotel' ? rent(s) : 0;
      if (r) { s.cash += r; record(s, { at: t, kind: 'rent', n: 1, amount: r, what: 'Collected from the hotel' }); }
      if (l.b === 'hotel') l.at = t;
      return r;
    };
    var err = null;
    if (act === 'buy') {
      if (l) return 'This lot is already yours.';
      err = pay(LAND_PRICES[landOwned(s)], 'Bought lot ' + (n + 1));
      if (!err) { while (s.lots.length <= n) s.lots.push(null); s.lots[n] = {}; }
    } else if (!l) return 'Buy this lot first.';
    else if (act === 'build') {
      b = LOT_BY_ID[kind];
      if (!b) return 'Unknown building.';
      if (l.b) return 'This lot is not empty.';
      if (lotOf(s, kind)) return 'You already have one.';
      err = pay(b.levels[0], 'Built the ' + b.name.toLowerCase());
      if (!err) s.lots[n] = { b: kind, lv: 1, at: t };
    } else if (!l.b) return 'This lot is empty.';
    else if (act === 'upgrade') {
      b = LOT_BY_ID[l.b]; next = b.levels[l.lv];
      if (!next) return 'Already at the top level.';
      var held = l.b === 'hotel' && levelOf(s.xp) >= next.gate && s.cash >= next.cost;
      if (held) empty();                                // what is in the safe was earned at the old rate
      err = pay(next, 'Upgraded the ' + b.name.toLowerCase() + ' to level ' + (l.lv + 1));
      if (!err) l.lv++;
    } else if (act === 'clear') {
      empty();
      s.cash += refund(l); record(s, { at: t, kind: 'refund', n: 1, amount: refund(l), what: 'Tore down the ' + LOT_BY_ID[l.b].name.toLowerCase() });
      s.lots[n] = {};
    } else if (act === 'collect') {
      if (l.b !== 'hotel') return 'There is nothing to collect here.';
      if (!empty()) return 'The safe is still empty.';
    } else return 'Unknown order.';
    if (!err) save(s);
    return err;
  }

  /* ---- contracts ----
     Your home airport gets a new list every CONTRACT_WINDOW, worked out from
     the clock like the job board. Signed ones are kept in s.contracts:
     { id, from, to, dist, cargo, tier, client, done, n, until, bonus }. */
  var CONTRACT_WINDOW = 120 * 3600000, CONTRACT_SLOTS = [0, 0, 1, 1, 2, 3];      // game time: 2 real hours
  function contractWin() { return Math.floor(now() / CONTRACT_WINDOW); }
  function wantFor(dist, cargo) {
    return dist < 700 ? (cargo ? AIRCRAFT[2] : AIRCRAFT[1]) : dist < 1800 ? (cargo ? AIRCRAFT[2] : AIRCRAFT[3]) : (cargo ? AIRCRAFT[5] : AIRCRAFT[4]);
  }
  /* Mirrored in aerovia.contract(). */
  function buildContract(win, idx) {
    var A = AIRPORTS[Math.floor(idx / CONTRACT_SLOTS.length)], n = idx % CONTRACT_SLOTS.length;
    if (!A) return null;
    var seed = Math.imul(win, 0x85ebca77) ^ Math.imul(idx, 0xc2b2ae3d) ^ 0x5c0a, tier = CONTRACT_SLOTS[n], T = CONTRACT_TIERS[tier];
    var client = Math.floor(rnd(seed ^ 0x1111) * CLIENTS.length), cargo = !!CLIENTS[client].cargo;
    var pool = tier ? tier * 20 : Math.max(1, Math.min(6, firstHops(A)));                     // the first ones suit a first aircraft
    var B = jobsNear(A)[Math.floor(rnd(seed ^ 0x8888) * pool)], d = gcDistance(A, B), dist = Math.round(d);
    return { id: win + ':' + idx, from: A.code, to: B.code, dist: dist, cargo: cargo, tier: tier, client: client, want: wantFor(d, cargo).id,
             bonus: Math.round(dist * wantFor(d, cargo).ratePerKm * T.legs * T.bonus / 100) * 100 };
  }
  function contractBoard(s) {
    var win = contractWin(), at = AIRPORT_BY_CODE[s.home].idx * CONTRACT_SLOTS.length;
    return CONTRACT_SLOTS.map(function (x, n) { return buildContract(win, at + n); });
  }
  function repOf(s, client) { return (s.reps || {})[client] || 0; }
  function signContract(s, id) {
    var c = contractBoard(s).filter(function (x) { return x.id === id; })[0];
    if (levelOf(s.xp) < CONTRACT_GATE) return 'Needs level ' + CONTRACT_GATE + '.';
    if (!c) return 'That contract is no longer on offer.';
    if ((s.signed || []).indexOf(id) >= 0) return 'You already signed this one.';
    if (s.contracts.length >= CONTRACT_MAX) return 'Finish one of your contracts first.';
    var T = CONTRACT_TIERS[c.tier];
    if (repOf(s, c.client) < T.need) return CLIENTS[c.client].name + ' does not know you well enough yet.';
    s.contracts.push(Object.assign(c, { done: 0, n: 0, until: Date.now() + T.hours * 3600000 }));
    s.signed = (s.signed || []).filter(function (x) { return parseInt(x, 10) >= contractWin(); }).concat(id);
    save(s);
    return null;
  }
  function reputation(s, client, by) { s.reps = s.reps || {}; s.reps[client] = Math.max(0, repOf(s, client) + by); }
  function endContract(s, c, done) {
    s.contracts.splice(s.contracts.indexOf(c), 1);
    reputation(s, c.client, done ? CONTRACT_TIERS[c.tier].rep : -CONTRACT_TIERS[c.tier].rep);
    if (done) s.kept = (s.kept || 0) + 1; else s.broken = (s.broken || 0) + 1;
  }
  function dropContract(s, id) {
    var c = s.contracts.filter(function (x) { return x.id === id; })[0];
    if (!c) return 'No such contract.';
    endContract(s, c, false); save(s);
    return null;
  }
  /* Flights of a contract that are booked or in the air. */
  function contractOut(s, c) { return s.flights.filter(function (f) { return f.contract === c.id; }).length; }
  /* The next flight of a contract for one aircraft, from whichever end is nearer. */
  function contractQuote(s, c, a) {
    var A = AIRPORT_BY_CODE[c.from], B = AIRPORT_BY_CODE[c.to], at = whereIs(s, a), x;
    if (gcDistance(at, B) < gcDistance(at, A)) { x = A; A = B; B = x; }
    var o = { id: 'k', A: A, B: B, dist: c.dist, cargo: c.cargo, want: AC_BY_ID[c.want], load: .85, urgency: 1 + CONTRACT_TIERS[c.tier].extra, mult: 1 };
    var q = quote(s, o, a), T = CONTRACT_TIERS[c.tier], go = readyAt(s, a);
    q.offer = o; q.go = go;
    q.no = unfit(s, o, a, MAX_FERRY) || (c.done + contractOut(s, c) >= T.legs ? 'full' : toReal(go + q.dur) > c.until ? 'deadline' : '');
    return q;
  }
  function flyContract(s, id, acId) {
    var c = s.contracts.filter(function (x) { return x.id === id; })[0], a = findAc(s, acId);
    if (!c) return 'No such contract.';
    if (!a) return 'No such aircraft.';
    var q = contractQuote(s, c, a), o = q.offer;
    if (q.no) return refusal(q.no, acId, o);
    var f = { id: 'k' + c.id + ':' + c.n++, contract: c.id, acId: acId, from: o.A.code, to: o.B.code, dist: c.dist, ferry: q.ferry, ferryFrom: q.ferry ? q.at.code : null,
              departAt: q.go, arriveAt: q.go + q.dur, pay: q.pay, cost: q.cost, cargo: c.cargo, by: 'you' };
    s.flights.push(f); save(s);
    return f;
  }
  function refusal(no, acId, offer) {
    return { booked: acId + ' already has a next flight.', grounded: acId + ' needs a service before it can fly again.', late: 'That job closes before ' + acId + ' is ready.', far: acId + ' is too far from ' + offer.A.city + '.', range: acId + ' cannot reach ' + offer.B.city + '.',
             shed: 'Freight needs a cargo shed.', hold: acId + ' cannot carry freight.', seats: acId + ' has no seats.',
             full: 'All flights of this contract are booked.', deadline: 'That flight would land after the deadline.' }[no];
  }

  /* What a scheduler may choose from for an aircraft that came free at `at`,
     best first: the jobs of this window and the one before at the airport
     where it stands, that were posted by then, not yet taken by a computer
     airline, not claimed, that it can fly and that make money. Mirrored in
     aerovia.sched_pick(). `flat` leaves the crowding of a route out, as the
     server does. */
  function schedPick(s, ac, at, flat) {
    var here = whereIs(s, ac), w = windowOf(at), out = [];
    for (var k = w - 1; k <= w; k++) for (var q = 0; q < OFFERS_PER_AIRPORT; q++) {
      var c = buildOffer(k, here.idx * OFFERS_PER_AIRPORT + q, at);
      /* 'late' asks whether it could still leave now, which is not the question for a moment that has passed */
      if (!c || c.openAt > at || c.rivalAt <= at || s.claims[c.id] || (unfit(s, c, ac, 0) || 'late') !== 'late') continue;
      if (flat) c.mult = 1;
      var x = quote(s, c, ac);
      if (x.net > 0) out.push({ o: c, pay: x.pay, cost: x.cost, dur: x.dur, worth: x.net / x.dur });
    }
    return out.sort(function (a, b) { return b.worth - a.worth || (a.o.id < b.o.id ? -1 : 1); });
  }

  /* ---- 7. RESOLVING TIME THAT PASSED --------------------------------
     Called on load and on every view. Walks forward through everything
     that *would have happened* since you were last here and applies it.
     This is the whole of "offline progression" — a catch-up pass, not a
     background job. */

  /* ---- 6c. THE PEOPLE -------------------------------------------------
     Pilots and cabin crew belong to an aircraft, mechanics to the hangar.
     Nothing about them is ticked either: the six people looking for work
     at your airport are a function of the clock, experience is added when
     a flight lands, and a course finishes because its end time has passed,
     not because anything ran while you were away.

     They change no money and no XP anywhere in this pass. See
     docs/PERSONNEL.md for what they are allowed to affect later. */

  var CREW_WINDOW_MS = CREW_WINDOW_H * 3600000;
  function crewWin() { return Math.floor(now() / CREW_WINDOW_MS); }
  /* One of the six people on offer in a window. Senior people are grown,
     not recruited: nobody turns up with more than three stars. */
  function candidate(win, idx) {
    var seed = hash2(win, idx + 1), star = 1 + Math.floor(rnd(hash2(seed, 7)) * 3);
    /* Age follows the stars: a one-star is somebody starting out, a
       three-star has a career behind them. */
    var age = 23 + (star - 1) * 6 + hash2(seed, 13) % 16;
    /* The six walk in with six different names: the steps 5 and 7 are prime
       to the two lists, so consecutive idx never land on the same one. */
    var first = CREW_FIRST[(hash2(win, 3) + idx * 5) % CREW_FIRST.length];
    var last  = CREW_LAST[(hash2(win, 5) + idx * 7) % CREW_LAST.length];
    return { id: win + ':' + idx, role: CREW_ROLES[idx % CREW_ROLES.length].id, name: first + ' ' + last,
             age: age, xp: CREW_STARS[star - 1] };
  }
  function crewBoard(s) {
    var win = crewWin(), out = [], i;
    for (i = 0; i < CREW_POOL; i++) out.push(candidate(win, i));
    return out.filter(function (c) { return (s.hired || []).indexOf(c.id) < 0; });
  }
  function crewStars(xp) {
    var n = 1, i;
    for (i = 1; i < CREW_STARS.length; i++) if (xp >= CREW_STARS[i]) n = i + 1;
    return n;
  }
  /* The rank is the star said out loud. Derived, never stored. */
  function crewRank(role, stars) { return CREW_RANKS[role][Math.max(1, Math.min(5, stars)) - 1]; }
  /* A hash of the person's own name, so where they come from and what they
     did before cost nothing to store and need no agreement with a server. */
  function nameSeed(c) {
    var h = 0x811c9dc5, t = (c.name || '') + '|' + c.role + '|' + (c.age || 0), i;
    for (i = 0; i < t.length; i++) h = hash2(h, t.charCodeAt(i));
    return h;
  }
  function crewPast(c) { return CREW_PAST[c.role][nameSeed(c) % CREW_PAST[c.role].length]; }
  function crewFrom(c) { return AIRPORTS[hash2(nameSeed(c), 91) % AIRPORTS.length].city; }
  function courseName(k, role) { return k.names[role]; }
  function courseDone(c, id) { return (c.done || []).indexOf(id) >= 0; }
  function crewNext(xp) {                                  // XP still to go, or 0 at the top
    var s = crewStars(xp);
    return s >= CREW_STARS.length ? 0 : CREW_STARS[s] - xp;
  }
  function crewList(s) { return s.crew || (s.crew = []); }
  function crewOfRole(s, role) { return crewList(s).filter(function (c) { return c.role === role; }); }
  function findCrew(s, id) { return crewList(s).filter(function (c) { return c.id === id; })[0] || null; }
  /* Who is on an aircraft, by role. */
  function crewOn(s, acId) {
    var out = {};
    crewList(s).forEach(function (c) { if (c.ac === acId) out[c.role] = c; });
    return out;
  }
  /* The roster is locked from the moment a flight is booked until it lands,
     so the people on board are the ones who were on board at the gate. */
  function crewBusy(s, acId) { return !!(onFlight(s, acId) || nextUp(s, acId)); }
  function crewCap(s, role) { return role === 'mech' ? s.buildings.hangar + 1 : s.fleet.length + 2; }
  function crewFull(s, role) {
    return role === 'mech'
      ? 'Your hangar has room for ' + crewCap(s, 'mech') + '. Upgrade it to take on more.'
      : 'You have as many as your fleet needs. Another aircraft makes room for more.';
  }
  function hire(s, id) {
    if (levelOf(s.xp) < CREW_GATE) return 'You can take people on from level ' + CREW_GATE + '.';
    var c = crewBoard(s).filter(function (x) { return x.id === id; })[0];
    if (!c) return 'They have taken another job.';
    if (crewOfRole(s, c.role).length >= crewCap(s, c.role)) return crewFull(s, c.role);
    s.nextCrew = s.nextCrew || 1;
    crewList(s).push({ id: 'p' + s.nextCrew++, role: c.role, name: c.name, age: c.age, xp: c.xp,
                       ac: null, until: 0, course: null, done: [], legs: 0, hired: Date.now() });
    s.hired = (s.hired || []).filter(function (x) { return parseInt(x, 10) >= crewWin(); }).concat(c.id);
    return null;
  }
  function dismiss(s, crewId) {
    var c = findCrew(s, crewId);
    if (!c) return 'No such person.';
    if (c.until) return c.name + ' is away on a course you paid for.';
    if (c.ac && crewBusy(s, c.ac)) return c.name + ' is rostered on ' + c.ac + ' until it lands.';
    s.crew = crewList(s).filter(function (x) { return x !== c; });
    return null;
  }
  /* Put somebody on an aircraft, or pass '' to take them off. One pilot and
     one cabin crew per aircraft; whoever held the seat steps aside. */
  function assign(s, crewId, acId) {
    var c = findCrew(s, crewId);
    if (!c) return 'No such person.';
    if (c.role === 'mech') return 'Mechanics look after the whole fleet from your hangar.';
    if (c.until) return c.name + ' is away on a course.';
    if (c.ac && crewBusy(s, c.ac)) return c.name + ' is rostered on ' + c.ac + ' until it lands.';
    if (!acId) { c.ac = null; return null; }
    if (!findAc(s, acId)) return 'No such aircraft.';
    if (crewBusy(s, acId)) return acId + ' has a flight booked. Change its roster once it is back.';
    var held = crewOn(s, acId)[c.role];
    if (held && held !== c) held.ac = null;
    c.ac = acId;
    return null;
  }
  function train(s, crewId, courseId) {
    var c = findCrew(s, crewId), k = CREW_COURSE_BY_ID[courseId];
    if (!c || !k) return 'No such course.';
    if (c.until) return c.name + ' is already on a course.';
    if (courseDone(c, k.id)) return c.name + ' has taken that course.';
    if (crewStars(c.xp) < k.star) return 'That course is for ' + k.star + ' stars and up.';
    if (!crewNext(c.xp)) return c.name + ' has nothing left to learn here.';
    if (c.ac && crewBusy(s, c.ac)) return c.name + ' cannot leave while ' + c.ac + ' is flying.';
    if (s.cash < k.cost) return 'Not enough cash.';
    s.cash -= k.cost;
    c.ac = null; c.until = now() + k.hours * 3600000; c.course = k.id;
    record(s, { at: Date.now(), kind: 'crew', n: 1, amount: -k.cost, what: courseName(k, c.role) + ' for ' + c.name });
    return null;
  }
  /* A flight landed: the two on board learned something, and the mechanics
     who turned it round learned a little from every one. */
  function crewLanded(s, acId, dist) {
    var gain = Math.max(6, Math.round(dist / 12));
    crewList(s).forEach(function (c) {
      if (c.until) return;
      if (c.role === 'mech') c.xp += 3;
      else if (c.ac === acId) { c.xp += gain; c.legs = (c.legs || 0) + 1; }
    });
  }
  /* Courses end because their end time has passed. */
  function crewBack(s) {
    var t = now();
    crewList(s).forEach(function (c) {
      if (!c.until || c.until > t) return;
      var k = CREW_COURSE_BY_ID[c.course];
      c.xp += k ? k.xp : 0; c.until = 0; c.course = null;
      if (k) c.done = (c.done || []).concat(k.id);
    });
  }
  /* Somebody for each seat of a new airline, and for the fleet of a save
     from before there were people. Nobody starts out unstaffed. */
  function staffUp(s) {
    crewList(s);
    s.nextCrew = s.nextCrew || 1;
    s.hired = s.hired || [];
    s.fleet.forEach(function (a, n) {
      ['pilot', 'cabin'].forEach(function (role, i) {
        if (crewOn(s, a.id)[role]) return;
        var seed = hash2(hash32(n * 7 + (s.home || 'AMS').charCodeAt(0) * 101), s.nextCrew);
        var name = CREW_FIRST[(hash2(seed, 11) + i * 5) % CREW_FIRST.length] + ' ' +
                   CREW_LAST[(hash2(seed, 29) + i * 7) % CREW_LAST.length];
        s.crew.push({ id: 'p' + s.nextCrew++, role: role, name: name, age: 29 + hash2(seed, 17 + i) % 16,
                      xp: CREW_STARS[1], ac: a.id, until: 0, course: null, done: [], legs: 0, hired: Date.now() });
      });
    });
    return s;
  }

  /* Who went up a star while that pass ran. Flying and courses both lead
     here, so a promotion is noticed once however it was earned. */
  function crewWas(s) {
    var was = {};
    crewList(s).forEach(function (c) { was[c.id] = crewStars(c.xp); });
    return was;
  }
  function crewRisen(s, was, t) {
    var out = [];
    crewList(s).forEach(function (c) {
      var now2 = crewStars(c.xp);
      if (was[c.id] && now2 > was[c.id]) {
        out.push({ at: t, kind: 'crew', amount: 0, by: 'you',
                   text: c.name + ' is now ' + (/^[AEIOU]/.test(crewRank(c.role, now2)) ? 'an ' : 'a ') + crewRank(c.role, now2).toLowerCase() });
      }
    });
    return out;
  }

  var OFFLINE_CAP_MS = 48 * 3600000;        // at most 48 game-hours of catch-up

  function resolve(s) {
    var t = now(), events = [], landed = [];
    var stars = crewWas(s);
    crewBack(s);                                          // courses whose end time has passed
    /* An aircraft idle since before the cap is treated as having sat on the
       apron: it starts earning from the edge of the window, not from 1970. */
    var floorT = t - OFFLINE_CAP_MS;
    s.fleet.forEach(function (a) { if (a.freeAt < floorT) a.freeAt = floorT; });

    /* 7a. land every flight whose arrival time has passed, in order: the
       second may be the follow-up of the first */
    var still = [];
    s.flights.sort(function (a, b) { return a.arriveAt - b.arriveAt; }).forEach(function (f) {
      if (f.arriveAt <= t) {
        s.cash += f.pay - f.cost;
        s.xp += xpFor(s, f.dist);
        var ac = findAc(s, f.acId);
        if (ac) { ac.freeAt = f.arriveAt + effect(s, 'turnaround'); ac.at = f.to; wear(ac, f.arriveAt - f.departAt); }
        crewLanded(s, f.acId, f.dist);
        events.push({ at: f.arriveAt, kind: 'landed', text: f.acId + ' ' + f.from + '→' + f.to,
                      amount: f.pay - f.cost, by: f.by || 'you', ac: f.acId, to: f.to });
        landed.push({ at: toReal(f.arriveAt), kind: 'flight', n: 1, ac: f.acId, from: f.from, to: f.to, cargo: !!f.cargo, by: 'you',
                      pay: f.pay, cost: f.cost, fee: 0, dist: f.dist, ferry: f.ferry || 0, dur: (f.arriveAt - f.departAt) / TIME_SCALE });
        var c = f.contract && s.contracts.filter(function (x) { return x.id === f.contract; })[0], T = c && CONTRACT_TIERS[c.tier];
        if (c && ++c.done >= T.legs) {
          endContract(s, c, true);
          s.cash += c.bonus; s.xp += Math.round(T.legs * xpFor(s, c.dist) / 2);
          events.push({ at: f.arriveAt, kind: 'contract', text: 'Contract with ' + CLIENTS[c.client].name + ' finished', amount: c.bonus, by: 'you' });
          landed.push({ at: toReal(f.arriveAt), kind: 'contract', n: 1, amount: c.bonus, what: 'Finished a contract with ' + CLIENTS[c.client].name });
        }
      } else still.push(f);
    });
    s.flights = still;
    /* contracts that ran out; the flights that made it were counted above */
    s.contracts.filter(function (c) { return c.until <= Date.now(); }).forEach(function (c) {
      endContract(s, c, false);
      events.push({ at: t, kind: 'missed', text: 'You missed the deadline of ' + CLIENTS[c.client].name, amount: 0, by: 'you' });
    });

    /* 7b. schedulers fill the gap you were away for */
    var seats = effect(s, 'schedulers');
    if (seats > 0) {
      var comm = effect(s, 'commission');
      var guard = 0;
      while (guard++ < 300) {
        var idle = s.fleet.filter(function (a) { return a.freeAt <= t && !onFlight(s, a.id) && !nextUp(s, a.id); })
                          .sort(function (a, b) { return a.freeAt - b.freeAt; });
        if (!idle.length) break;
        var used = Math.min(seats, idle.length), did = false;
        for (var n = 0; n < used; n++) {
          var ac = idle[n];
          if (ac.freeAt >= t) continue;
          var type = AC_BY_ID[ac.type];
          /* they send it to the hangar in time: at home sooner than elsewhere */
          if (ac.cond < (ac.at === s.home ? 60 : 30) && (s.cash >= careQuote(s, ac, ac.at).cost || grounded(ac))) {
            var sv = doCare(s, ac, ac.freeAt, 'scheduler');
            landed.push(sv); did = true;
            events.push({ at: ac.careAt, kind: 'service', text: ac.id + ' serviced in ' + AIRPORT_BY_CODE[ac.at].city, amount: sv.amount, by: 'scheduler' });
            continue;
          }
          /* the best job it could have taken where it stands, at the moment it came free */
          var w = windowOf(ac.freeAt), o = (schedPick(s, ac, ac.freeAt)[0] || {}).o;
          if (!o) { ac.freeAt = Math.min(t, (w + 1) * WINDOW_MS); did = true; continue; }
          var dur = (o.dist / type.speed) * 3600000 * (1 - lotFx(s, 'weather')) + 22 * 60000;
          if (ac.freeAt + dur > t) { ac.freeAt = t; continue; }
          var gross = flightPay(s, o, type), pay = Math.round(gross * (1 - comm));
          var cost = flightCost(s, type, o.dist, ac);
          s.claims[o.id] = true;
          s.cash += pay - cost;
          s.xp += xpFor(s, o.dist);
          landed.push({ at: toReal(ac.freeAt + dur), kind: 'flight', n: 1, ac: ac.id, from: o.A.code, to: o.B.code, cargo: !!o.cargo,
                        by: 'scheduler', pay: gross, cost: cost, fee: gross - pay, dist: o.dist, ferry: 0, dur: dur / TIME_SCALE });
          ac.freeAt = ac.freeAt + dur + effect(s, 'turnaround');
          ac.at = o.B.code; wear(ac, dur);
          crewLanded(s, ac.id, o.dist);
          events.push({ at: ac.freeAt, kind: 'landed', text: ac.id + ' ' + o.A.code + '→' + o.B.code,
                        amount: pay - cost, by: 'scheduler' });
          did = true;
        }
        if (!did) break;
      }
    }

    /* 7c. drop claims on windows that have rolled past */
    /* Board claims are 'window:index', pop-ups 'p' and their own window. */
    var win = windowOf(t), popWin = popupWindowOf(t), no = s.popupsDeclined || {};
    Object.keys(s.claims).forEach(function (k) {
      if (k.charAt(0) === 'p' ? +k.slice(1) < popWin : parseInt(k, 10) < win - 2) delete s.claims[k];
    });
    Object.keys(no).forEach(function (k) { if (+k.slice(1) < popWin) delete no[k]; });
    if (s.popupShown && s.popupShown.id !== 'p' + popWin) delete s.popupShown;

    events = events.concat(crewRisen(s, stars, t));
    events.sort(function (a, b) { return b.at - a.at; });
    landed.sort(function (a, b) { return a.at - b.at; }).forEach(function (e) { record(s, e); });
    tidyBook(s);
    s.seenAt = t;
    return events;
  }

  function findAc(s, id) {
    for (var i = 0; i < s.fleet.length; i++) if (s.fleet[i].id === id) return s.fleet[i];
    return null;
  }
  /* A follow-up is a flight whose departure is still to come. It needs no
     step to set it off: the moment passes, and it is the one in the air. */
  function onFlight(s, acId) {
    var t = now(), on = null;
    s.flights.forEach(function (f) { if (f.acId === acId && f.departAt <= t && (!on || f.departAt > on.departAt)) on = f; });
    return on;
  }
  function nextUp(s, acId) {
    var t = now();
    return s.flights.filter(function (f) { return f.acId === acId && f.departAt > t; })[0] || null;
  }
  function isFree(s, a) { return !onFlight(s, a.id) && !nextUp(s, a.id) && a.freeAt <= now(); }

  /* Claim an offer, to fly now or as soon as the aircraft is ready again.
     Returns the created flight, or an error string. */
  function accept(s, offer, acId) {
    if (offer.state !== 'open') return 'That job has gone.';
    /* A pop-up in hand may be stale: the card can outlive the offer, and
       nothing marks the object when it is taken or declined. */
    if (offer.popup && (now() >= offer.expiresAt || s.claims[offer.id] || (s.popupsDeclined || {})[offer.id])) {
      return 'That job has gone.';
    }
    var ac = findAc(s, acId);
    if (!ac) return 'No such aircraft.';
    var no = unfit(s, offer, ac, MAX_FERRY);
    if (no) return refusal(no, acId, offer);
    var q = quote(s, offer, ac), go = readyAt(s, ac);
    var f = {
      id: offer.id, acId: acId, from: offer.A.code, to: offer.B.code,
      dist: offer.dist, ferry: q.ferry, ferryFrom: q.ferry ? q.at.code : null,
      departAt: go, arriveAt: go + q.dur, pay: q.pay, cost: q.cost,
      cargo: offer.cargo, by: 'you'
    };
    s.claims[offer.id] = true;
    s.flights.push(f);
    save(s);
    return f;
  }

  /* Give a booked follow-up back; the job is on the board again. */
  function cancelNext(s, acId) {
    var f = nextUp(s, acId);
    if (!f) return 'There is no next flight to cancel.';
    s.flights.splice(s.flights.indexOf(f), 1);
    delete s.claims[f.id];
    save(s);
    return null;
  }

  /* Position of a flight, any player's. With an empty leg in front it is two
     hops end to end; A and B are the ends of the one it is on. */
  function flightPos(f, t) {
    var A = AIRPORT_BY_CODE[f.from], B = AIRPORT_BY_CODE[f.to], whole;
    whole = Math.max(0, Math.min(1, (t - f.departAt) / (f.arriveAt - f.departAt)));
    var p = whole, cut = f.ferry && f.ferryFrom ? f.ferry / (f.ferry + f.dist) : 0;
    if (cut && p < cut) { B = A; A = AIRPORT_BY_CODE[f.ferryFrom]; p = p / cut; }
    else p = (p - cut) / (1 - cut);
    var g = gcPoint(A, B, p);
    return { lat: g.lat, lon: g.lon, t: p, whole: whole, empty: !!cut && whole < cut, A: A, B: B };
  }

  function buy(s, typeId) {
    var err = deliver(s, typeId, AC_BY_ID[typeId] ? AC_BY_ID[typeId].price : 0, 100, 0);
    if (!err) save(s);
    return err;
  }
  function upgrade(s, bid) {
    var b = BLD_BY_ID[bid], lv = s.buildings[bid];
    if (lv >= b.levels.length) return 'Already at the top level.';
    var next = b.levels[lv];
    if (levelOf(s.xp) < next.gate) return 'Needs level ' + next.gate + '.';
    if (s.cash < next.cost) return 'Not enough cash.';
    s.cash -= next.cost;
    s.buildings[bid] = lv + 1;
    record(s, { at: Date.now(), kind: 'upgrade', n: 1, amount: -next.cost, what: b.name + ' to level ' + (lv + 1) });
    save(s);
    return null;
  }

  return {
    now:now, hoursBetween:hoursBetween, TIME_SCALE:TIME_SCALE,
    rnd:rnd, rnd2:rnd2, hash32:hash32, hash2:hash2,
    gcPoint:gcPoint, gcDistance:gcDistance, bearing:bearing,
    AI_COUNT:AI_COUNT, aiState:aiState, aiCarrier:aiCarrier,
    NPC_FLEET:NPC_FLEET, npc:npc, npcOf:npcOf, npcList:npcList, setNpcs:setNpcs, flown:flown,
    board:board, buildOffer:buildOffer, windowOf:windowOf, closesAt:closesAt, congestion:congestion, pairKey:pairKey,
    buildPopup:buildPopup, popupFor:popupFor, popupWindowOf:popupWindowOf, popupSeed:popupSeed, declinePopup:declinePopup,
    WINDOW_MS:WINDOW_MS, OFFERS_PER_AIRPORT:OFFERS_PER_AIRPORT, MAX_FERRY:MAX_FERRY, MIN_HOP:MIN_HOP,
    firstHops:firstHops, whereIs:whereIs, quote:quote, unfit:unfit, isFree:isFree,
    load:load, hasSave:hasSave, freshSave:freshSave, save:save, reset:reset, resolve:resolve,
    levelOf:levelOf, xpForLevel:xpForLevel, effect:effect, MAX_LEVEL:40,
    findAc:findAc, onFlight:onFlight, nextUp:nextUp, readyAt:readyAt, cancelNext:cancelNext,
    accept:accept, flightPos:flightPos, buy:buy, upgrade:upgrade,
    EVENT_LIVE:EVENT_LIVE, EVENT_STEP:EVENT_STEP, EVENT_MS:EVENT_MS, buildEvent:buildEvent, eventsAt:eventsAt, eventsNear:eventsNear,
    eventFor:eventFor, eventOn:eventOn, eventReaches:eventReaches, offerEvent:offerEvent, offerOpen:offerOpen,
    focusFx:focusFx, focusPay:focusPay, focusFee:focusFee, setFocus:setFocus, FOCUS_GATE:FOCUS_GATE,
    band:band, grounded:grounded, inCare:inCare, busy:busy, careQuote:careQuote, service:service, homeQuote:homeQuote, flyHome:flyHome,
    valueOf:valueOf, salePrice:salePrice, sell:sell, USED_WINDOW:USED_WINDOW, buildUsed:buildUsed, usedBoard:usedBoard, usedWin:usedWin, buyUsed:buyUsed,
    LOTS:LOTS, lotAct:lotAct, lotOf:lotOf, lotFx:lotFx, surfaceFx:surfaceFx, SURFACE_CAP:SURFACE_CAP, SURFACE_LOTS:SURFACE_LOTS,
    landOwned:landOwned, rent:rent, refund:refund, xpFor:xpFor, bonuses:bonuses,
    CONTRACT_WINDOW:CONTRACT_WINDOW, CONTRACT_SLOTS:CONTRACT_SLOTS, buildContract:buildContract, contractBoard:contractBoard, contractWin:contractWin, repOf:repOf, contractOut:contractOut,
    contractQuote:contractQuote, signContract:signContract, flyContract:flyContract, dropContract:dropContract, refusal:refusal,
    schedPick:schedPick, flightCost:flightCost, flightPay:flightPay, grossFor:grossFor, nearby:nearby,
    CREW_WINDOW_MS:CREW_WINDOW_MS, crewWin:crewWin, candidate:candidate, crewBoard:crewBoard, crewStars:crewStars, crewNext:crewNext,
    crewList:crewList, crewOfRole:crewOfRole, findCrew:findCrew, crewOn:crewOn, crewBusy:crewBusy, crewCap:crewCap, crewFull:crewFull,
    hire:hire, dismiss:dismiss, assign:assign, train:train, crewBack:crewBack, staffUp:staffUp, crewWas:crewWas, crewRisen:crewRisen,
    crewRank:crewRank, crewPast:crewPast, crewFrom:crewFrom, courseName:courseName, courseDone:courseDone
  };
})();
