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
     moved twenty game-hours, because the formula says so. Nothing ran. */

  var TIME_SCALE = 120;                      // 1 real second = 120 game seconds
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

  var AI_COUNT = 2200;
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
    var a = pick(CARRIER_A, i * 7 + 11), b = pick(CARRIER_B, i * 13 + 5);
    var nm = a + b;
    if (rnd(i * 31) < 0.55) nm += ' ' + pick(CARRIER_C, i * 17 + 3);
    return nm;
  }
  function aiType(i) {
    var r = rnd(i * 101 + 7);
    if (r < 0.34) return AIRCRAFT[1];
    if (r < 0.52) return AIRCRAFT[0];
    if (r < 0.64) return AIRCRAFT[2];
    if (r < 0.80) return AIRCRAFT[3];
    if (r < 0.93) return AIRCRAFT[4];
    if (r < 0.98) return AIRCRAFT[5];
    return AIRCRAFT[6];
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
        var A = AIRPORTS[aiCityIndex(i, k)], B = AIRPORTS[aiCityIndex(i, k + 1)];
        if (A === B) B = AIRPORTS[(A.idx + 7) % AIRPORTS.length];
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
    if (nearCache[a.code]) return nearCache[a.code];
    var list = AIRPORTS.filter(function (b) { return b !== a; })
      .map(function (b) { return { b: b, d: gcDistance(a, b) }; })
      .sort(function (x, y) { return x.d - y.d; })
      .slice(0, n || 20).map(function (x) { return x.b; });
    nearCache[a.code] = list;
    return list;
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
     Offers are GENERATED per 15-minute window from the window number.
     Everyone sees the same board. Only CLAIMS are stored — a tiny row
     { offerId, carrierId } with a unique index on offerId, which is what
     makes "first to accept gets the slot" correct under concurrency.

     Rivals claim on a seeded timer, so the board visibly empties even
     though no rival process exists. */

  var WINDOW_MS = 4 * 60 * 60000;   // 4 game-hours = 2 real minutes at 120x
  var OFFERS_PER_WINDOW = 16;

  function windowOf(t) { return Math.floor(t / WINDOW_MS); }

  function buildOffer(win, idx, t) {
    var seed = Math.imul(win, 0x85ebca6b) ^ Math.imul(idx, 0xc2b2ae35);
    var A = AIRPORTS[aiCityIndex(seed, 1)];
    var B;
    /* Half the board is short regional work. Without this bias a random
       pair averages ~1,500 km and a starting aircraft can fly none of it. */
    if (rnd(seed ^ 0x7777) < 0.55) {
      var near = nearby(A, 20);
      B = near[Math.floor(rnd(seed ^ 0x8888) * near.length) % near.length];
    } else {
      B = AIRPORTS[aiCityIndex(seed, 2)];
    }
    if (!B || A === B) B = AIRPORTS[(A.idx + 11) % AIRPORTS.length];
    var dist = gcDistance(A, B);
    var cargo = rnd(seed ^ 0x1111) < 0.34;

    /* Congestion: how many aircraft are in the air on this pair right now.
       A crowded pair pays less — the market is coupled to the visible map. */
    var cong = congestion(t)[pairKey(A, B)] || 0;
    var congMult = 1 / (1 + 0.055 * cong);
    var load = 0.58 + rnd(seed ^ 0x2222) * 0.40;
    var urgency = rnd(seed ^ 0x3333) < 0.12 ? 1.45 : 1;

    /* The class of aircraft the job is sized for. */
    var want = dist < 700 ? (cargo ? AIRCRAFT[2] : AIRCRAFT[1])
             : dist < 1800 ? (cargo ? AIRCRAFT[2] : AIRCRAFT[3])
             : (cargo ? AIRCRAFT[5] : AIRCRAFT[4]);

    var open    = win * WINDOW_MS + Math.floor(rnd(seed ^ 0x4444) * WINDOW_MS * 0.8);
    var rivalAt = open + 25000 + rnd(seed ^ 0x5555) * WINDOW_MS * 1.4;

    var o = {
      id: win + ':' + idx, win: win, A: A, B: B, dist: Math.round(dist),
      cargo: cargo, want: want, load: load, cong: cong, mult: congMult,
      congDrop: Math.round((1 - congMult) * 100), urgent: urgency > 1, urgency: urgency,
      openAt: open, rivalAt: rivalAt, rival: aiCarrier(seed ^ 0x6666)
    };
    /* Headline figure on the board: what the job pays the aircraft it is
       sized for. `board` overwrites this with what YOUR fleet would earn,
       so the number on screen is the number you get. */
    o.pay = grossFor(o, want);
    return o;
  }

  /* Revenue for flying offer `o` with aircraft type `ty`.
     A bigger aircraft earns more, but only up to what the job is worth. */
  function grossFor(o, ty) {
    var rate = Math.min(ty.ratePerKm, o.want.ratePerKm * 1.12);
    return Math.round(o.dist * rate * (0.70 + 0.30 * o.load) * o.mult * o.urgency);
  }

  /* The best aircraft we own that can actually reach `dist`. Whether it is
     free right now is a separate matter the fleet view already shows; the
     board answers "what is this worth to my airline". */
  function bestFor(fleet, dist) {
    var best = null;
    for (var i = 0; fleet && i < fleet.length; i++) {
      var ty = AC_BY_ID[fleet[i].type];
      if (!ty || ty.range < dist) continue;
      if (!best || ty.ratePerKm > best.ty.ratePerKm) best = { ty: ty, reg: fleet[i].id };
    }
    return best;
  }

  /* The board = this window and the one before, minus anything taken. */
  function board(t, claims, fleet) {
    var win = windowOf(t), out = [];
    for (var w = win - 1; w <= win; w++) {
      for (var i = 0; i < OFFERS_PER_WINDOW; i++) {
        var o = buildOffer(w, i, t);
        if (o.openAt > t) continue;                       // not posted yet
        if (claims[o.id]) { o.state = 'mine'; }
        else if (t > o.rivalAt) { o.state = 'gone'; }
        else { o.state = 'open'; }
        var b = bestFor(fleet, o.dist);
        if (b) { o.pay = grossFor(o, b.ty); o.pricedFor = b.ty.id; o.pricedReg = b.reg; }
        else   { o.pricedFor = o.want.id; o.pricedReg = null; }
        out.push(o);
      }
    }
    out.sort(function (a, b) { return b.openAt - a.openAt; });
    return out;
  }

  /* ---- 6. PLAYER STATE ----------------------------------------------- */

  var KEY = 'aerovia.save.v1';

  function freshSave() {
    var t = now();
    return {
      v: 1, carrier: 'Westermaat', home: 'AMS',
      cash: 12000, xp: 0,
      buildings: { office:1, gates:1, hangar:1, fuel:1, cargo:1 },
      fleet: [ { id:'WE101', type:'do228', freeAt: t, at:'AMS' } ],
      flights: [], claims: {}, log: [],
      seenAt: t, nextReg: 102
    };
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return freshSave();
      var s = JSON.parse(raw);
      if (!s || s.v !== 1) return freshSave();
      return s;
    } catch (e) { return freshSave(); }
  }
  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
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
    if (which === 'fuelCut')    return [0,.04,.08,.13,.18][L.fuel - 1];
    if (which === 'cargoBoost') return [0,.05,.11,.18,.26][L.cargo - 1];
    if (which === 'schedulers') return [0,1,2,4,8,12][L.office - 1];
    if (which === 'commission') return [0,.15,.12,.10,.08,.07][L.office - 1];
    return 0;
  }

  /* Cost of operating one flight, after your buildings. */
  function flightCost(s, acType, dist) {
    var fuel = dist * acType.burnPerKm * (1 - effect(s, 'fuelCut'));
    return Math.round(fuel + acType.fee);
  }
  function flightPay(s, offer, ty) {
    var p = grossFor(offer, ty || offer.want);
    if (offer.cargo) p *= (1 + effect(s, 'cargoBoost'));
    return Math.round(p);
  }

  /* ---- 7. RESOLVING TIME THAT PASSED --------------------------------
     Called on load and on every view. Walks forward through everything
     that *would have happened* since you were last here and applies it.
     This is the whole of "offline progression" — a catch-up pass, not a
     background job. */

  var OFFLINE_CAP_MS = 48 * 3600000;        // at most 48 game-hours of catch-up

  function resolve(s) {
    var t = now(), events = [];
    /* An aircraft idle since before the cap is treated as having sat on the
       apron: it starts earning from the edge of the window, not from 1970. */
    var floorT = t - OFFLINE_CAP_MS;
    s.fleet.forEach(function (a) { if (a.freeAt < floorT) a.freeAt = floorT; });

    /* 7a. land every flight whose arrival time has passed */
    var still = [];
    s.flights.forEach(function (f) {
      if (f.arriveAt <= t) {
        s.cash += f.pay - f.cost;
        s.xp += Math.max(12, Math.round(f.dist / 3));
        var ac = findAc(s, f.acId);
        if (ac) { ac.freeAt = f.arriveAt + effect(s, 'turnaround'); ac.at = f.to; }
        events.push({ at: f.arriveAt, kind: 'landed', text: f.acId + ' ' + f.from + '→' + f.to,
                      amount: f.pay - f.cost, by: f.by || 'you' });
      } else still.push(f);
    });
    s.flights = still;

    /* 7b. schedulers fill the gap you were away for */
    var seats = effect(s, 'schedulers');
    if (seats > 0) {
      var comm = effect(s, 'commission');
      var guard = 0;
      while (guard++ < 300) {
        var idle = s.fleet.filter(function (a) { return a.freeAt <= t && !onFlight(s, a.id); })
                          .sort(function (a, b) { return a.freeAt - b.freeAt; });
        if (!idle.length) break;
        var used = Math.min(seats, idle.length), did = false;
        for (var n = 0; n < used; n++) {
          var ac = idle[n];
          if (ac.freeAt >= t) continue;
          var type = AC_BY_ID[ac.type];
          /* pick a plausible job from the window the aircraft became free in */
          var w = windowOf(ac.freeAt);
          var o = buildOffer(w, (hash2(w, ac.freeAt | 0) % OFFERS_PER_WINDOW), ac.freeAt);
          var dur = (o.dist / type.speed) * 3600000 + 22 * 60000;
          if (ac.freeAt + dur > t) { ac.freeAt = t; continue; }
          var pay = Math.round(flightPay(s, o, type) * (1 - comm));
          var cost = flightCost(s, type, o.dist);
          s.cash += pay - cost;
          s.xp += Math.max(12, Math.round(o.dist / 3));
          ac.freeAt = ac.freeAt + dur + effect(s, 'turnaround');
          ac.at = o.B.code;
          events.push({ at: ac.freeAt, kind: 'landed', text: ac.id + ' ' + o.A.code + '→' + o.B.code,
                        amount: pay - cost, by: 'scheduler' });
          did = true;
        }
        if (!did) break;
      }
    }

    /* 7c. drop claims on windows that have rolled past */
    var win = windowOf(t);
    Object.keys(s.claims).forEach(function (k) {
      if (parseInt(k, 10) < win - 2) delete s.claims[k];
    });

    events.sort(function (a, b) { return b.at - a.at; });
    s.log = events.concat(s.log).slice(0, 60);
    s.seenAt = t;
    return events;
  }

  function findAc(s, id) {
    for (var i = 0; i < s.fleet.length; i++) if (s.fleet[i].id === id) return s.fleet[i];
    return null;
  }
  function onFlight(s, acId) {
    for (var i = 0; i < s.flights.length; i++) if (s.flights[i].acId === acId) return s.flights[i];
    return null;
  }
  /* Aircraft that can take a job right now. */
  function availableAircraft(s, offer) {
    var t = now();
    return s.fleet.filter(function (a) {
      if (onFlight(s, a.id)) return false;
      if (a.freeAt > t) return false;
      var ty = AC_BY_ID[a.type];
      if (offer && ty.range < offer.dist) return false;
      if (offer && offer.cargo && ty.cargoT < 2) return false;
      /* The server refuses freight without a cargo shed, so do not offer
         an Accept button that is certain to come back as an error. */
      if (offer && offer.cargo && (s.buildings.cargo || 1) < 2) return false;
      return true;
    });
  }

  /* Claim an offer. Returns the created flight, or an error string. */
  function accept(s, offer, acId) {
    var t = now();
    if (offer.state !== 'open') return 'That slot has gone.';
    var ac = findAc(s, acId);
    if (!ac) return 'No such aircraft.';
    if (onFlight(s, acId) || ac.freeAt > t) return 'That aircraft is busy.';
    var type = AC_BY_ID[ac.type];
    if (type.range < offer.dist) return type.name + ' cannot reach ' + offer.B.code + '.';

    var dur = (offer.dist / type.speed) * 3600000 + 22 * 60000;
    var f = {
      id: offer.id, acId: acId, from: offer.A.code, to: offer.B.code,
      dist: offer.dist, departAt: t, arriveAt: t + dur,
      pay: flightPay(s, offer, type),
      cost: flightCost(s, type, offer.dist),
      cargo: offer.cargo, by: 'you'
    };
    s.claims[offer.id] = true;
    s.flights.push(f);
    ac.at = offer.A.code;
    save(s);
    return f;
  }

  /* Position of one of YOUR flights — same pure function as the AI. */
  function flightPos(f, t) {
    var A = AIRPORT_BY_CODE[f.from], B = AIRPORT_BY_CODE[f.to];
    var p = Math.max(0, Math.min(1, (t - f.departAt) / (f.arriveAt - f.departAt)));
    var g = gcPoint(A, B, p);
    return { lat: g.lat, lon: g.lon, t: p, A: A, B: B };
  }

  function buy(s, typeId) {
    var ty = AC_BY_ID[typeId];
    if (!ty) return 'Unknown type.';
    if (levelOf(s.xp) < ty.minLevel) return 'Needs level ' + ty.minLevel + '.';
    if (s.fleet.length >= effect(s, 'stands')) return 'No free stand. Upgrade Gates.';
    if (s.cash < ty.price) return 'Not enough cash.';
    s.cash -= ty.price;
    var reg = 'WE' + (s.nextReg++);
    s.fleet.push({ id: reg, type: typeId, freeAt: now(), at: s.home });
    save(s);
    return null;
  }
  function upgrade(s, bid) {
    var b = BLD_BY_ID[bid], lv = s.buildings[bid];
    if (lv >= b.levels.length) return 'Already at the top level.';
    var next = b.levels[lv];
    if (levelOf(s.xp) < next.gate) return 'Needs level ' + next.gate + '.';
    if (s.cash < next.cost) return 'Not enough cash.';
    s.cash -= next.cost;
    s.buildings[bid] = lv + 1;
    save(s);
    return null;
  }

  return {
    now:now, hoursBetween:hoursBetween, TIME_SCALE:TIME_SCALE,
    rnd:rnd, rnd2:rnd2, hash32:hash32, hash2:hash2,
    gcPoint:gcPoint, gcDistance:gcDistance, bearing:bearing,
    AI_COUNT:AI_COUNT, aiState:aiState, aiCarrier:aiCarrier,
    board:board, windowOf:windowOf, congestion:congestion, pairKey:pairKey,
    WINDOW_MS:WINDOW_MS, OFFERS_PER_WINDOW:OFFERS_PER_WINDOW,
    load:load, save:save, reset:reset, resolve:resolve,
    levelOf:levelOf, xpForLevel:xpForLevel, effect:effect, MAX_LEVEL:40,
    findAc:findAc, onFlight:onFlight, availableAircraft:availableAircraft,
    accept:accept, flightPos:flightPos, buy:buy, upgrade:upgrade,
    flightCost:flightCost, flightPay:flightPay, grossFor:grossFor, nearby:nearby
  };
})();
