/* ========================================================================
   ui.js — everything on screen.

   The world map is always there; jobs and fleet are panels floating on it,
   and the home airport is its own 3D view. All of it draws state that
   sim.js DERIVES; nothing here is stored except a few view preferences.
   ===================================================================== */

var UI = (function () {
  'use strict';
  var S = null;                              // the save
  var mode = 'jobs';
  var sel = null;                            // selected aircraft on the map
  var map, solid = false, guide = null, advanced = false;
  function phone() { return window.innerWidth <= 860; }
  function jobWide() { return phone() ? prefs.mobileWide : prefs.wide; }
  var RADII = [0, 100, 200, 300, 500];       // km from an aircraft to a pick-up
  var prefs = Prefs.p;
  if (RADII.indexOf(prefs.radius) < 0) prefs.radius = 300;
  function savePrefs() { Prefs.set('radius', prefs.radius); }
  var kind = '', find = '', homeOnly = false, profitOnly = false;                  // filters of the large job list
  var VIEWS = ['map', 'jobs', 'contracts', 'airport', 'fleet', 'crew', 'accounts', 'settings'];

  /* ---- formatting ---- */
  function el(id) { return document.getElementById(id); }
  function all(q, fn) { Array.prototype.forEach.call(document.querySelectorAll(q), fn); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function num(n) { return Math.round(n).toLocaleString('en-GB'); }
  function money(n) {
    var a = Math.abs(n), s = n < 0 ? '−' : '';
    return s + '€' + (a >= 1e6 ? (a / 1e6).toFixed(a >= 1e7 ? 1 : 2) + 'M' : num(a));
  }
  function clock(t) {
    var d = new Date(t);
    return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
  }
  /* Game time as the player will feel it: real minutes and seconds. */
  function wait(gameMs) {
    var s = Math.max(0, Math.ceil(gameMs / Sim.TIME_SCALE / 1000));
    return s < 60 ? s + ' s' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ' min';
  }
  function put(node, txt) { if (node && node.textContent !== txt) node.textContent = txt; }
  function html(node, h) { if (node._h !== h) { node._h = h; node.innerHTML = h; return true; } return false; }

  /* For players who want to be asked: the first click only arms a button. */
  function sure(b, text, always) {
    if ((!prefs.confirm && !always) || b.dataset.armed) return true;
    var was = b.textContent; b.dataset.armed = 1; b.textContent = text;
    setTimeout(function () { delete b.dataset.armed; b.textContent = was; }, 3500);
    return false;
  }

  var toastT = 0;
  function toast(msg, kind) {
    var t = el('toast');
    t.textContent = msg; t.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastT); toastT = setTimeout(function () { t.className = 'toast'; }, 2800);
  }

  /* ====================================================================
     MAP
     ================================================================== */
  var hits = [], byWeight = null, lit = null;     // lit: the job being pointed at
  var OWN = PAINTS[0].hex, YELLOW = '#ffc629', INK = '#14283c';

  /* one aircraft seen from above, added to the current path */
  function mark(g, x, y, a, s) {
    var c = Math.cos(a) * s, n = Math.sin(a) * s;
    g.moveTo(x + c, y + n); g.lineTo(x - c * 0.7 - n * 0.62, y - n * 0.7 + c * 0.62);
    g.lineTo(x - c * 0.3, y - n * 0.3); g.lineTo(x - c * 0.7 + n * 0.62, y - n * 0.7 - c * 0.62); g.closePath();
  }
  function arcOf(A, B, n) { var p = []; for (var q = 0; q <= n; q++) p.push(Sim.gcPoint(A, B, q / n)); return p; }
  /* which way it points on the map, across the date line included */
  function heading(A, B, t, at) {
    var n = Sim.gcPoint(A, B, Math.min(1, t + 0.012));
    return Math.atan2(map.sy(n.lat) - map.sy(at.lat), World.wrap(n.lon - at.lon) * map.k);
  }
  function circle(a, km) {
    var R = Math.PI / 180, d = km / 6371, la = a.lat * R, p = [];
    for (var i = 0; i <= 64; i++) {
      var b = i / 64 * 2 * Math.PI, y = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
      p.push({ lat: y / R, lon: a.lon + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(y)) / R });
    }
    return p;
  }
  function tag(g, x, y, txt, bg, ink) {             // a gate sign
    g.font = '800 11px Figtree, sans-serif';
    var w = g.measureText(txt).width + 12;
    g.fillStyle = bg; g.beginPath(); g.roundRect(x - w / 2, y - 9, w, 18, 5); g.fill();
    g.fillStyle = ink; g.textAlign = 'center'; g.fillText(txt, x, y + 4); g.textAlign = 'left';
  }

  function drawMap() {
    var t = Sim.now(), g = map.draw(prefs.lights, t), W = map.W, H = map.H, sx = map.sx, sy = map.sy, k = map.k;
    var off = function (x, y, m) { return x < -m || y < -m || x > W + m || y > H + m; };
    hits.length = 0;

    /* ---- other airlines. One path for all of them, thinned out when the
       whole world is in view; routes only where they read as traffic. ---- */
    var stride = k < 5 ? 3 : k < 12 ? 2 : 1, size = k < 9 ? 3.2 : k < 34 ? 4.6 : 6.5, air = 0, marks = [];
    if (mode === 'jobs' && k > 5) stride *= 2;
    if (phone()) { stride *= 3; size = Math.min(size, 4.5); }
    for (var i = 0; i < Sim.AI_COUNT; i++) {
      var st = Sim.aiState(i, t);
      if (!st || !st.air) continue;
      air++;
      if (preview || i % stride || prefs.others !== 'all') continue;
      var x = sx(st.lon), y = sy(st.lat);
      if (off(x, y, 20)) continue;
      marks.push(x, y, heading(st.c.A, st.c.B, st.t, st));
      if (prefs.routes && k > 26 && mode === 'map') {
        g.strokeStyle = 'rgba(90,130,160,.28)'; g.lineWidth = 1;
        map.arc(st.c.path || (st.c.path = arcOf(st.c.A, st.c.B, 14)), st.t, st.lon);
      }
      if (k > 7) hits.push({ x: x, y: y, kind: 'ai', i: i, st: st });
    }
    g.beginPath();
    for (i = 0; i < marks.length; i += 3) mark(g, marks[i], marks[i + 1], marks[i + 2], size);
    g.globalAlpha = mode === 'map' ? 1 : 0.6;
    g.lineWidth = 1.6; g.strokeStyle = 'rgba(28,58,84,.75)'; g.lineJoin = 'round'; g.stroke(); g.fillStyle = '#fff'; g.fill();
    g.globalAlpha = 1;

    /* ---- what is going on, and where you can pick jobs up ---- */
    if (!preview) drawEvents(g, k, t);
    if (mode === 'jobs' && !preview) drawJobs(g, k);

    /* ---- airports; one with a ring is where another airline lives ---- */
    var bases = {};
    if (prefs.others !== 'none') Store.airlines().forEach(function (n) { (bases[n.home] = bases[n.home] || []).push(n); });
    var floor = k < 5 ? 9 : k < 8 ? 7 : k < 14 ? 5 : k < 30 ? 4 : 0;
    byWeight = byWeight || AIRPORTS.slice().sort(function (a, b) { return b.w - a.w; });
    byWeight.forEach(function (a) {
      var home = a.code === S.home;
      var base = !home && bases[a.code];
      if (a.w < floor && !home && !(base && k > 3) && !(prefs.visited && Stamps.ready() && Stamps.been(a.code))) return;
      var x = sx(a.lon), y = sy(a.lat);
      if (off(x, y, 40)) return;
      var ink = World.dark(t, a.lat, a.lon) ? '#e6eff8' : INK;
      var trod = prefs.visited && Stamps.ready() && Stamps.been(a.code);
      g.fillStyle = home || trod ? OWN : ink; if (prefs.visited && !trod) g.globalAlpha = 0.45;
      g.beginPath(); if (trod && !home) g.roundRect(x - 4, y - 4, 8, 8, 2); else g.arc(x, y, home ? 5 : 2.4, 0, 6.2832);       // a stamp is square
      g.fill(); g.globalAlpha = 1;
      if (trod && !home) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke(); }
      if (home) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
      if (base) {
        g.beginPath(); g.arc(x, y, 4.5, 0, 6.2832); g.fillStyle = paintOf(base[0].color).hex; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
        hits.push({ x: x, y: y, kind: 'base', code: a.code, list: base });
      }
      if (!prefs.labels) return;
      g.font = (home ? '800 13px' : '600 12px') + ' Figtree, sans-serif';
      if (!map.room(x + 8, y, g.measureText(a.city).width + 6, home)) return;
      g.fillStyle = ink; g.fillText(a.city, x + 9, y + 4);
      if (base && k > 14 && mode === 'map') {
        g.font = '600 11px Figtree, sans-serif'; var who = base[0].name + (base.length > 1 ? ' +' + (base.length - 1) : '');
        if (map.room(x + 8, y + 14, g.measureText(who).width + 6)) { g.globalAlpha = 0.8; g.fillText(who, x + 9, y + 18); g.globalAlpha = 1; }
      }
    });

    /* ---- computer airlines: drawn exactly like real ones ---- */
    var wings = {}, join = function (color, x, y, a) { var c = paintOf(color).hex; (wings[c] = wings[c] || []).push(x, y, a); };
    if (prefs.others !== 'none') Store.airlines().forEach(function (n) {
      if (!n.npc) return;
      var first = Sim.AI_COUNT + n.id.slice(4) * Sim.NPC_FLEET;
      for (var i = first; i < first + n.fleet_size; i++) {
        var st = Sim.aiState(i, t); if (!st || !st.air) continue;
        air++;
        if (preview || (phone() && i % 3)) continue;
        var x = sx(st.lon), y = sy(st.lat); if (off(x, y, 20)) continue;
        join(n.color, x, y, heading(st.c.A, st.c.B, st.t, st));
        hits.push({ x: x, y: y, kind: 'ai', i: i, st: st });
      }
    });

    /* ---- real carriers: same timestamps, same interpolation ---- */
    if (prefs.others !== 'none') Store.traffic().forEach(function (f) {
      if (t < f.departAt || t > f.arriveAt) return;
      var p = Sim.flightPos(f, t), x = sx(p.lon), y = sy(p.lat);
      if (off(x, y, 20)) return;
      join(f.color, x, y, heading(p.A, p.B, p.t, p));
      hits.push({ x: x, y: y, kind: 'other', f: f });
    });
    Object.keys(wings).forEach(function (c) {
      g.beginPath(); for (var i = 0; i < wings[c].length; i += 3) mark(g, wings[c][i], wings[c][i + 1], wings[c][i + 2], k < 5 ? 5 : 7.5);
      g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = c; g.fill();
    });

    if (preview) drawJobs(g, k);
    /* ---- yours ---- */
    S.flights.forEach(function (f) {
      if (f.departAt > t) {                       // booked: where it goes next
        g.strokeStyle = OWN; g.globalAlpha = 0.6; g.lineWidth = 2; g.setLineDash([1, 6]); g.lineCap = 'round';
        if (f.ferry) map.arc(arcs({ A: AIRPORT_BY_CODE[f.ferryFrom], B: AIRPORT_BY_CODE[f.from] }), 0, AIRPORT_BY_CODE[f.ferryFrom].lon);
        map.arc(arcs({ A: AIRPORT_BY_CODE[f.from], B: AIRPORT_BY_CODE[f.to] }), 0, AIRPORT_BY_CODE[f.from].lon);
        g.setLineDash([]); g.lineCap = 'butt'; g.globalAlpha = 1; return;
      }
      var p = Sim.flightPos(f, t), x = sx(p.lon), y = sy(p.lat);
      if (!f.path) Object.defineProperty(f, 'path', { value: {} });          // not saved
      var key = p.A.code + p.B.code, path = f.path[key] || (f.path[key] = arcOf(p.A, p.B, 40));
      g.strokeStyle = 'rgba(255,255,255,.65)'; g.lineWidth = 5; map.arc(path, p.t, p.lon);
      g.strokeStyle = OWN; g.lineWidth = 2.5; if (p.empty) g.setLineDash([5, 6]);
      map.arc(path, p.t, p.lon); g.setLineDash([]);
      g.beginPath(); mark(g, x, y, heading(p.A, p.B, p.t, p), 11);
      g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = OWN; g.fill();
      tag(g, x, y - 20, f.acId, OWN, '#fff');
      hits.push({ x: x, y: y, kind: 'mine', f: f });
    });
    if (k > 3.4) parked(function (a, list) {
      var x = sx(a.lon), y = sy(a.lat); if (off(x, y, 30)) return;
      tag(g, x, y - 18, list.length > 1 ? list.length + ' aircraft' : list[0].id, YELLOW, INK);
    });

    put(el('hudCount'), num(air) + ' aircraft in the air');
    put(el('hudClock'), clock(t) + ' UTC');
  }
  function parked(fn) {
    var at = {};
    S.fleet.forEach(function (a) { if (!Sim.onFlight(S, a.id)) { var c = Sim.whereIs(S, a).code; (at[c] = at[c] || []).push(a); } });
    Object.keys(at).forEach(function (c) { fn(AIRPORT_BY_CODE[c], at[c]); });
  }

  function drawJobs(g, k) {
    var t = Sim.now(), seen = {};
    crew().forEach(function (a) { var w = Sim.whereIs(S, a); if (!Sim.nextUp(S, a.id)) seen[w.code] = w; });
    Object.keys(seen).forEach(function (c) {
      if (preview || !prefs.radius) return;
      var a = seen[c]; a.ring = a.ring && a.ring.km === prefs.radius ? a.ring : { km: prefs.radius, pts: circle(a, prefs.radius) };
      map.trace(a.ring.pts, 0, a.ring.pts[0].lon);
      g.fillStyle = 'rgba(255,198,41,.16)'; g.fill();
      g.strokeStyle = 'rgba(255,198,41,.95)'; g.lineWidth = 2; g.stroke();
    });
    var list = preview ? [] : shown.slice(0, phone() ? 12 : 60), hot = preview && preview.match;
    list.forEach(function (m) {
      if (m.o.id === lit) { hot = m; return; }
      g.strokeStyle = World.dark(t, m.o.A.lat, m.o.A.lon) ? 'rgba(224,238,250,.42)' : 'rgba(20,40,60,.2)'; g.lineWidth = 1.2;
      map.arc(m.o.arc || (m.o.arc = arcs(m.o)), 0, m.o.A.lon);
    });
    if (hot) {
      var o = hot.o, q = hot.q;
      if (q && q.ferry) { g.setLineDash([4, 6]); g.strokeStyle = YELLOW; g.lineWidth = 3; map.arc(arcOf(q.at, o.A, 16), 0, q.at.lon); g.setLineDash([]); }
      g.strokeStyle = '#fff'; g.lineWidth = 6; map.arc(arcs(o), 0, o.A.lon);
      g.strokeStyle = INK; g.lineWidth = 3; map.arc(arcs(o), 0, o.A.lon);
      tag(g, map.sx(o.A.lon), map.sy(o.A.lat) + 18, o.A.code, YELLOW, INK);
      tag(g, map.sx(o.B.lon), map.sy(o.B.lat) + 18, o.B.code, INK, '#fff');
    }
  }
  var arcCache = {};
  function arcs(o) { var c = o.A.code + o.B.code; return arcCache[c] || (arcCache[c] = arcOf(o.A, o.B, 32)); }

  /* ---- what is going on in the world ----
     Every live event gets a ring the size of the area it reaches: green
     where it pays more, red where it pays less. Nothing is stored for
     this; the ring is the same on every screen in the world. */
  var evRings = {};
  function evUp(e) { return e.kind.pax + e.kind.cargo > 0; }
  function evPct(ev) { return (ev.fx > 0 ? '+' : '\u2212') + Math.round(Math.abs(ev.fx) * 100) + '%'; }
  function evLeft(e, t) { return wait(e.to - t); }
  function drawEvents(g, k, t) {
    Sim.eventsAt(t).forEach(function (e) {
      var x = map.sx(e.at.lon), y = map.sy(e.at.lat), r = e.kind.km / 111 * k, up = evUp(e);
      if (x + r < -40 || y + r < -40 || x - r > map.W + 40 || y - r > map.H + 40) return;
      map.trace(evRings[e.n] || (evRings[e.n] = circle(e.at, e.kind.km)), 0.5, e.at.lon);
      g.setLineDash([6, 6]); g.lineWidth = 1.4;
      g.strokeStyle = up ? 'rgba(12,154,102,.6)' : 'rgba(190,60,60,.55)';
      g.fillStyle = up ? 'rgba(12,154,102,.06)' : 'rgba(190,60,60,.06)';
      g.fill(); g.stroke(); g.setLineDash([]);
      if (r > 26 && map.room(x - 40, y - 20, 80)) tag(g, x, y - 20, e.kind.name, up ? '#0c9a66' : '#be3c3c', '#fff');
      hits.push({ x: x, y: y - 20, kind: 'event', e: e });     // the sign, not the airport under it
    });
    var oldest = Math.floor(t / Sim.EVENT_STEP) - Sim.EVENT_LIVE;        // rings of events that are over
    Object.keys(evRings).forEach(function (n) { if (+n < oldest) delete evRings[n]; });
  }

  function tapMap(mx, my) {
    var best = null, bd = 18 * 18;
    hits.forEach(function (h) {
      var d = (h.x - mx) * (h.x - mx) + (h.y - my) * (h.y - my);
      if (d < bd) { bd = d; best = h; }
    });
    sel = best; renderSelection();
  }

  /* Keep whatever is being shown clear of the panels floating on the map. */
  function padMap() {
    var small = window.innerWidth <= 860, open = mode === 'jobs' || mode === 'fleet';
    if (preview) {
      map.pad = { l: 34, r: 34, t: el('flightGuide').hidden ? 90 : el('flightGuide').getBoundingClientRect().bottom + 34,
        b: window.innerHeight - el('routeBrief').getBoundingClientRect().top + 40 };
      return;
    }
    var left = open ? Math.min(el('panel-' + mode).offsetWidth + 50, window.innerWidth - 260) : 40;
    var top = el('flightGuide').hidden ? 76 : el('flightGuide').getBoundingClientRect().bottom + 12;
    var panel = open && el('panel-' + mode), split = mode === 'jobs' && !jobWide();
    var bottom = small && split ? window.innerHeight - panel.getBoundingClientRect().top + 12 : 130;
    map.pad = small ? { l: 20, r: 30, t: Math.min(top, 0.4 * window.innerHeight), b: Math.min(bottom, 0.6 * window.innerHeight) }
                    : { l: left, r: 70, t: top + 24, b: 100 };
  }
  function frameFleet() {
    padMap();
    var pts = [];
    crew().forEach(function (a) { pts = pts.concat(circle(Sim.whereIs(S, a), Math.max(prefs.radius, 250) * 1.5)); });
    if (pts.length) map.fit(pts, 24);
  }
  function showFlight(f) {
    if (mode === 'airport' || (phone() && (mode === 'fleet' || (mode === 'jobs' && jobWide())))) setMode('map');
    padMap();
    map.fit([AIRPORT_BY_CODE[f.ferryFrom || f.from], AIRPORT_BY_CODE[f.from], AIRPORT_BY_CODE[f.to]], 20);
    sel = { kind: 'mine', f: f }; renderSelection();
  }

  function hop(f) { return esc(AIRPORT_BY_CODE[f.from].city + ' to ' + AIRPORT_BY_CODE[f.to].city); }
  function about(n) { return 'Level ' + n.level + ', ' + n.fleet_size + ' aircraft'; }
  function renderSelection() {
    var box = el('selBox');
    if (sel && sel.kind === 'mine' && S.flights.indexOf(sel.f) < 0) {       // landed, or refreshed from the server
      sel.f = S.flights.filter(function (f) { return f.id === sel.f.id; })[0]; if (!sel.f) sel = null;
    }
    if (!sel || ['airport', 'contracts', 'crew', 'accounts', 'settings'].indexOf(mode) >= 0) { box.hidden = true; return; }
    var X = '<button class="icon x" id="selX" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
    if (sel.kind === 'event') {
      var e = sel.e, over = e.to <= Sim.now();
      if (over) { sel = null; box.hidden = true; return; }
      box.hidden = false;
      if (html(box, X + '<h3>' + esc(e.kind.name) + '</h3><p>' + esc(e.at.city) + ', ' + esc(e.kind.what) + '</p>' +
        '<p class="split"><span>Within ' + Prefs.dist(e.kind.km) + '</span><b class="' + (evUp(e) ? 'good' : 'bad') + '">' +
        esc(evPct({ fx: (evUp(e) ? Math.max(e.kind.pax, e.kind.cargo) : Math.min(e.kind.pax, e.kind.cargo)) * e.power })) + '</b></p>' +
        '<p>' + evLeft(e, Sim.now()) + ' to go</p>')) el('selX').onclick = function () { sel = null; renderSelection(); };
      return;
    }
    if (sel.kind === 'base') {
      box.hidden = false;
      if (html(box, X + '<h3>' + esc(AIRPORT_BY_CODE[sel.code].city) + '</h3>' + sel.list.slice(0, 5).map(function (n) {
        return '<p><b>' + esc(n.name) + '</b><br>' + about(n) + '</p>';
      }).join('') + (sel.list.length > 5 ? '<p>And ' + (sel.list.length - 5) + ' more</p>' : ''))) el('selX').onclick = function () { sel = null; renderSelection(); };
      return;
    }
    var t = Sim.now(), ai = sel.kind === 'ai' ? Sim.aiState(sel.i, t) : null;
    if (ai && !ai.air) { sel = null; box.hidden = true; return; }
    var f = sel.f, p = ai ? null : Sim.flightPos(f, t);
    var A = ai ? ai.c.A : AIRPORT_BY_CODE[f.from], B = ai ? ai.c.B : AIRPORT_BY_CODE[f.to], left = ai ? ai.eta : f.arriveAt - t;
    if (left <= 0) { sel = null; box.hidden = true; return; }
    var ty = ai ? ai.c.type : sel.kind === 'mine' ? AC_BY_ID[Sim.findAc(S, f.acId).type] : f.type;
    var who = ai ? Sim.aiCarrier(sel.i) : sel.kind === 'mine' ? f.acId : f.carrier;
    box.hidden = false;
    var own = ai ? sel.i >= Sim.AI_COUNT && Sim.npc(Sim.npcOf(sel.i)) : sel.kind === 'other' && Store.airlines().filter(function (n) { return n.name === f.carrier; })[0];
    if (html(box, X +
      '<h3>' + esc(who) + '</h3><p>' + esc(ty ? ty.name : 'Aircraft') + (own ? '<br>' + about(own) + ', based in ' + esc(AIRPORT_BY_CODE[own.home].city) : '') + '</p>' +
      '<div class="hop"><b>' + esc(A.city) + '</b><i></i><b>' + esc(B.city) + '</b></div>' +
      '<div class="bar"><i></i></div><p class="split"><span data-l></span>' +
      (sel.kind === 'mine' ? '<b class="' + (f.pay < f.cost ? 'bad' : 'good') + '">' + money(f.pay - f.cost) + '</b>' : '') + '</p>' +
      (sel.kind === 'mine' && Sim.nextUp(S, f.acId) ? '<p>Then ' + hop(Sim.nextUp(S, f.acId)) + '</p>' : '')))
      el('selX').onclick = function () { sel = null; renderSelection(); };
    box.querySelector('.bar i').style.width = ((ai ? ai.t : p.whole) * 100).toFixed(1) + '%';
    put(box.querySelector('[data-l]'), p && p.empty ? 'Flying empty to ' + A.city : 'Lands in ' + wait(left));
  }

  /* ====================================================================
     JOBS
     Rows are keyed by offer and patched in place, never rebuilt: replacing
     a button between mousedown and mouseup swallows the click.
     ================================================================== */
  var preview = null, recommended = null;
  var rows = {}, shown = [], held = false, only = null, showLocked = false, pendingFly = {};

  function crew() {
    var one = only && Sim.findAc(S, only);
    return one ? [one] : S.fleet;
  }
  var WHY = { late: 'Closes before your aircraft is ready', range: 'Needs an aircraft with more range', shed: 'Needs a cargo shed at level 2', hold: 'Needs an aircraft that carries freight', seats: 'Needs an aircraft with seats', grounded: 'Your aircraft needs a service first' };

  /* Match each job with the aircraft that would do it best: a free one that
     earns most from where it stands, else the one that is free soonest. Sorted
     toward home, it is the one the job brings furthest back instead, or a plane
     already at home would hide what the job does for one that is away. */
  function match(o, t) {
    var best = null, why = null;
    crew().forEach(function (a) {
      var no = Sim.unfit(S, o, a, prefs.radius);
      if (no) { if (no !== 'far' && no !== 'booked') why = why || no; return; }
      var q = Sim.quote(S, o, a);
      q.free = Sim.isFree(S, a);
      q.ready = q.free ? 0 : Sim.readyAt(S, a) - t;
      var back = prefs.sort === 'home' && best ? wayBack(q) - wayBack(best) : 0;
      if (!best || back > 0 || (!back && ((q.free && !best.free) || (q.free === best.free && (q.free ? q.net > best.net : q.ready < best.ready))))) best = q;
    });
    return best ? { o: o, q: best, why: '' } : why ? { o: o, q: null, why: WHY[why] } : null;
  }
  /* Worth changing aircraft for: only a flight that both brings one back and
     earns. Otherwise the usual choice stands. */
  function wayBack(q) { return q.toward > 0 && q.net > 0 ? q.toward : 0; }
  function homeward(q) { return q.toward === null ? -1e9 : q.toward; }         // at home already: last
  /* The words for it. The table has a column head to say "home", so is shorter. */
  function homeText(o, q, short) {
    if (!q || q.toward === null) return '';
    if (o.B.code === S.home) return 'Lands at home';
    if (!q.toward) return short ? 'No closer' : 'No closer to home';
    return Prefs.dist(Math.abs(q.toward)) + (q.toward > 0 ? ' closer' : ' farther') + (short ? '' : q.toward > 0 ? ' to home' : ' from home');
  }
  var SORT = {
    rate: function (m) { return -m.q.net / m.q.dur; },
    net:  function (m) { return -m.q.net; },
    near: function (m) { return m.q.ferry * 1e5 + m.o.dist; },
    time: function (m) { return m.q.dur; },
    home: function (m) { return -homeward(m.q); },
    /* only in the large list, by its column heads */
    from: function (m) { return m.o.A.city; }, to: function (m) { return m.o.B.city; }, dist: function (m) { return m.o.dist; },
    ready: function (m) { return m.q.ready; }, close: function (m) { return Sim.closesAt(m.o.id); }
  };
  var SHORT = ['rate', 'net', 'near', 'time', 'home'], DOWN = { rate: 1, net: 1, home: 1 };          // best first means high to low
  function table() { return prefs.wide && window.innerWidth > 860; }
  function order(a, b) {
    var f = SORT[prefs.sort], x = f(a), y = f(b), d = typeof x === 'string' ? x.localeCompare(y) : x - y, big = table();
    /* toward home: aircraft already there go last whichever way it is turned,
       and jobs that bring one equally far back go by what they earn */
    var home = prefs.sort === 'home';
    return (home && (a.q.toward === null) - (b.q.toward === null)) || (big ? 0 : b.q.free - a.q.free) || (big && prefs.flip ? -d : d) ||
      (home && SORT.rate(a) - SORT.rate(b)) || (a.o.id < b.o.id ? -1 : 1);
  }
  function wanted(o) {
    if (!jobWide()) return true;
    if (homeOnly && o.B.code !== S.home) return false;
    if (kind && (kind === 'freight') !== !!o.cargo) return false;
    return !find || [o.A.city, o.B.city, o.A.code, o.B.code].some(function (x) { return x.toLowerCase().indexOf(find) >= 0; });
  }
  function drawWide() {
    var on = jobWide(), b = el('jobWide'), t = on ? 'Show map with jobs' : 'Expand job list';
    el('panel-jobs').classList.toggle('advanced', advanced);
    el('jobHome').setAttribute('aria-pressed', homeOnly);
    el('jobProfit').setAttribute('aria-pressed', profitOnly);
    put(el('jobHome'), 'To ' + S.home);
    put(el('jobAdvanced'), advanced ? 'Done' : kind || find || homeOnly || profitOnly ? 'Filters •' : 'Filters');
    el('jobAdvanced').setAttribute('aria-expanded', advanced);
    el('panel-jobs').classList.toggle('wide', on); document.body.classList.toggle('widejobs', on);
    b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', t); b.title = t;
    if (!table() && SHORT.indexOf(prefs.sort) < 0) prefs.sort = 'rate';
    el('jobSort').value = prefs.sort; Drop.sync(el('jobSort'));
    all('#jobKind button', function (x) { x.setAttribute('aria-pressed', x.getAttribute('data-kind') === kind); });
    all('#jobHeads button', function (x) {
      var k = x.getAttribute('data-sort'), me = k === prefs.sort;
      x.className = (k === 'rate' ? 'c-rate ' : '') + (me ? (!!DOWN[k] === !!prefs.flip ? 'up' : 'down') : '');
      x.setAttribute('aria-pressed', me);
    });
  }

  function makeRow(o) {
    var n = document.createElement('article');
    n.className = 'job'; n.setAttribute('data-id', o.id);
    n.innerHTML =
      '<button class="go" data-see aria-label="Show ' + esc(o.A.city + ' to ' + o.B.city) + ' on the map">' +
        '<span class="sign">' + o.A.code + '</span><span class="way"><i></i></span><span class="sign to">' + o.B.code + '</span>' +
        '<span class="from">' + esc(o.A.city) + '</span><span class="dest">' + esc(o.B.city) + '</span></button>' +
      '<div class="pay"><b data-p="net"></b><button class="btn fly" data-fly></button></div>' +
      '<button class="cells" data-see><span><i class="sign">' + o.A.code + '</i><b>' + esc(o.A.city) + '</b><small data-p="first"></small></span>' +
        '<span><i class="sign to">' + o.B.code + '</i><b>' + esc(o.B.city) + '</b><small data-p="tag"></small><small data-p="back"></small></span>' +
        '<span data-p="dist"></span><span class="c-kind">' + (o.cargo ? 'Freight' : 'Passengers') + '</span><span data-p="time"></span>' +
        '<span><b data-p="ac"></b><small data-p="when"></small></span><span data-p="left"></span><span class="c-rate" data-p="rate"></span></button>' +
      '<p class="facts"><span data-p="facts"></span> <em data-p="note"></em><span data-p="home"></span></p>' +
      '<p class="ferry" data-p="ferry"></p><div class="fuse"><i data-p="fuse"></i></div>';
    var r = { el: n, btn: n.querySelector('[data-fly]'), p: {}, gone: 0 };
    Array.prototype.forEach.call(n.querySelectorAll('[data-p]'), function (x) { r.p[x.getAttribute('data-p')] = x; });
    return r;
  }

  /* ---- pop-up event ------------------------------------------------
     One offer, above the board, never a dialog: it must not take a click
     meant for a flight control. Saying no is a plain button and costs
     nothing; letting it expire costs nothing either. */
  var popOffer = null;
  function renderPopup(t) {
    var box = el('popup');
    if (!box) return;
    var o = Store.popup ? Store.popup() : null;
    var m = o ? match(o, t) : null;
    var next = m && m.q ? o : null;                   // only offer what can be flown
    if (held && box.hidden === !!next) return;        // no rows moving under the pointer
    popOffer = next;
    box.hidden = !popOffer;
    if (!popOffer) return;
    var q = m.q, left = o.expiresAt - t;
    put(el('popupKind'), o.title);
    put(el('popupLeft'), 'Open for ' + wait(left));
    put(el('popupWhere'), o.A.city + ' → ' + o.B.city);
    put(el('popupBlurb'), o.blurb);
    put(el('popupFacts'), Prefs.dist(o.dist) + ', ' + (o.cargo ? 'freight' : 'passengers') + ', ' + wait(q.dur) +
      (q.usual > 0 && q.net > q.usual ? ' · ' + Math.round((q.net / q.usual - 1) * 100) + '% more profit than usual' : '') +
      (q.ferry ? ' · ' + q.ac.id + ' flies ' + Prefs.dist(q.ferry) + ' empty from ' + q.at.city + ' first' : ' · ' + q.ac.id));
    var net = el('popupNet');
    put(net, (q.net > 0 ? '+' : '') + money(q.net));
    net.className = q.net <= 0 ? 'bad' : '';
    var fly = el('popupFly');
    put(fly, q.free ? 'Take it' : 'Take it next');
    fly.disabled = !!pendingFly[q.ac.id];
    fly.setAttribute('aria-label', (q.free ? 'Take ' : 'Queue ') + o.A.city + ' to ' + o.B.city + ' with ' + q.ac.id);
  }

  function takePopup() {
    var o = popOffer, t = Sim.now(), m = o && match(o, t);
    if (!o || !m || !m.q) return;
    pendingFly[m.q.ac.id] = 1;
    Store.acceptPopup(o, m.q.ac.id).then(function () {
      delete pendingFly[m.q.ac.id];
      Prefs.play('sndFly');
      if (prefs.msgFly) toast(m.q.ac.id + (m.q.free ? ' is off' : ' flies next') + ' to ' + o.B.city, 'good');
      popOffer = null; renderAll();
    }).catch(function (e) { delete pendingFly[m.q.ac.id]; toast(e.message, 'bad'); renderAll(); });
  }

  function renderJobs() {
    var t = Sim.now(), now = Date.now(), here = {}, locked = [], live = [], goneN = {};
    renderPopup(t);
    Store.board(prefs.radius).forEach(function (o) {
      if (o.state !== 'open') { goneN[o.id] = o; return; }
      if (!wanted(o)) return;
      var m = match(o, t); if (!m) return;
      if (jobWide() && profitOnly && (!m.q || m.q.net <= 0)) return;
      here[o.id] = m; (m.why ? locked : live).push(m);
    });
    live.sort(order);
    var best = live.filter(function (m) { return m.q.free && m.q.net > 0; })
                   .sort(function (a, b) { return SORT.rate(a) - SORT.rate(b); })[0];
    locked.sort(function (a, b) { return a.o.dist - b.o.dist; });
    shown = live;
    var list = live.slice(0, 80).concat(showLocked ? locked.slice(0, 40) : []), want = {};

    list.forEach(function (m) {
      var o = m.o, q = m.q, r = rows[o.id] || (rows[o.id] = makeRow(o));
      want[o.id] = 1;
      var left = Sim.closesAt(o.id) - t, rival = o.rivalAt && o.rivalAt - t < 15000 * Sim.TIME_SCALE;
      r.el.className = 'job' + (o.id === lit ? ' lit' : '') + (m.why ? ' no' : '') + (rival || left < 30000 * Sim.TIME_SCALE ? ' soon' : '');
      put(r.p.net, q ? (q.net > 0 ? '+' : '') + money(q.net) : '');
      r.p.net.className = q && q.net <= 0 ? 'bad' : '';
      put(r.p.facts, Prefs.dist(o.dist) + ', ' + (o.cargo ? 'freight' : 'passengers') + (q ? ', ' + wait(q.dur) : ''));
      var fresh = Stamps.ready() && !Stamps.been(o.B.code), usual = m === best ? Pace.ratio(S, q.net, q.dur) : 0;
      var evNote = o.event ? o.event.e.kind.name + ', ' + evPct(o.event) : '';
      put(r.p.note, rival ? 'A rival wants it' : [evNote, m === best ? 'Best earner' + (usual >= 1.15 ? ', ' + (usual >= 2 ? (usual >= 10 ? Math.round(usual) : usual.toFixed(1)) + ' times' : Math.round((usual - 1) * 100) + '% above') + ' your usual' : usual && usual <= 0.85 ? ', but under your usual' : '') : o.urgent ? 'Rush, pays 45% more' : '', fresh ? 'New place for you' : ''].filter(Boolean).join('. '));
      r.p.note.className = o.event && !rival ? (o.event.fx > 0 ? 'up' : 'down') : '';
      var lands = q && q.toward !== null && o.B.code === S.home ? 'lands' : '';
      put(r.p.home, homeText(o, q)); r.p.home.className = lands;
      put(r.p.ferry, m.why || (!q.free ? q.ac.id + ' leaves in ' + wait(q.ready) + (q.ferry ? ', first ' + Prefs.dist(q.ferry) + ' empty from ' + q.at.city : '')
        : q.ferry ? q.ac.id + ' flies ' + Prefs.dist(q.ferry) + ' empty from ' + q.at.city + ' first'
        : S.fleet.length > 1 ? q.ac.id + ' is at this airport' : ''));
      if (table()) {
        put(r.p.tag, rival ? 'Rival waiting' : o.event ? o.event.e.kind.name + ' ' + evPct(o.event)
          : m === best ? 'Best earner' : fresh ? 'New place' : o.urgent ? 'Rush, +45%' : ''); put(r.p.dist, Prefs.dist(o.dist)); put(r.p.left, wait(left));
        put(r.p.first, q && q.ferry ? Prefs.dist(q.ferry) + ' empty' : '');
        r.p.first.title = q && q.ferry ? r.p.ferry.textContent : '';
        put(r.p.back, homeText(o, q, true)); r.p.back.className = lands; r.p.back.title = homeText(o, q);
        put(r.p.time, q ? wait(q.dur) : ''); put(r.p.rate, q ? money(q.net / (q.dur / Sim.TIME_SCALE / 60000)) : '');
        put(r.p.ac, q ? q.ac.id : ''); put(r.p.when, !q ? m.why : q.free ? 'Ready' : 'In ' + wait(q.ready));
      }
      r.btn.hidden = !q; if (q) {
        r.btn.setAttribute('aria-label',(q.free ? 'Fly ' : 'Queue ') + o.A.city + ' to ' + o.B.city + ' with ' + q.ac.id);
        r.btn.disabled = !!pendingFly[q.ac.id]; r.ac = q.ac.id;
        r.btn.classList.toggle('later', !q.free); put(r.btn, q.free ? 'Fly' : 'Fly next');
      }
      r.p.fuse.style.transform = 'scaleX(' + Math.max(0, Math.min(1, left / (2 * Sim.WINDOW_MS))).toFixed(3) + ')';
    });

    /* what left the board says so for a moment, then goes */
    Object.keys(rows).forEach(function (id) {
      if (want[id]) return;
      var r = rows[id], o = goneN[id];
      if (o && !r.gone && o.state === 'gone') {
        r.gone = now; r.el.className = 'job gone'; r.btn.hidden = true;
        put(r.p.ferry, 'Taken by ' + o.rival); put(r.p.note, ''); put(r.p.home, ''); if (r.p.back) { put(r.p.back, ''); r.p.back.title = ''; }
      }
      if (r.gone && now - r.gone < 2400) return;
      if (held && !here[id] && r.el.matches(':hover')) return;
      r.el.remove(); delete rows[id];
    });
    /* re-order only while the pointer is elsewhere, so no Fly button moves
       under someone's cursor */
    var box = el('jobList'), prev = null;
    list.forEach(function (m) {
      var n = rows[m.o.id].el;
      if (!n.parentNode) box.insertBefore(n, prev ? prev.nextSibling : box.firstChild);
      else if (!held && (prev ? prev.nextElementSibling !== n : box.firstElementChild !== n)) box.insertBefore(n, prev ? prev.nextSibling : box.firstChild);
      prev = n;
    });

    recommended = live.slice(0, 80).filter(function (m) {
      return m.q.free && m.q.net > 0 && !pendingFly[m.q.ac.id] && Sim.closesAt(m.o.id) > t;
    }).sort(function (a,b) {
      return Number(!!a.q.ferry) - Number(!!b.q.ferry) || SORT.rate(a) - SORT.rate(b);
    })[0];
    if (recommended) rows[recommended.o.id].el.classList.add('recommended');
    if (preview) refreshBrief(here[preview.id]);
    var ready = live.filter(function (m) { return m.q.free; }).length;
    var full = crew().every(function (a) { return Sim.nextUp(S, a.id); });
    put(el('jobSum'), Store.boardFailed && Store.boardFailed() ? 'Connection lost · Retrying…' : !Store.boardReady() ? 'Loading jobs…'
      : live.length ? (ready || live.length) + (ready ? ' ready to fly' : ' to fly next') : '');
    el('jobNone').hidden = !!live.length || !Store.boardReady();
    var picky = jobWide() && (kind || find || homeOnly || profitOnly), sick = !full && crew().every(Sim.grounded) && crew()[0];       // looking further away would not help
    put(el('jobNoneHead'), sick ? (crew().length > 1 ? 'Every aircraft' : sick.id) + ' needs a service' : picky && !full ? 'No jobs match your filters' : full ? (crew().length > 1 ? 'Every aircraft has' : crew()[0].id + ' has') + ' a next flight' : 'No jobs here right now');
    put(el('jobNoneTxt'), sick ? (crew().length > 1 ? 'They are' : 'It is') + ' too worn to take a job. You can pay for a service later if you are short of money.' : full ? 'You can plan another one as soon as that flight has left.' : picky ? 'Clear filters or widen the pickup radius to see other routes.' : 'New jobs are posted within ' + wait((Sim.windowOf(t) + 1) * Sim.WINDOW_MS - t) +
      (prefs.radius < 500 ? '. You can also look further from your aircraft.' : '.'));
    el('jobHeads').hidden = !live.length && !showLocked;
    el('jobWider').hidden = !sick && (full || prefs.radius >= 500);
    el('jobWider').dataset.sick = sick ? sick.id : '';
    put(el('jobWider'), sick ? 'Look after ' + sick.id : 'Look further away');
    el('jobLocked').hidden = !locked.length || full;
    put(el('jobLocked'), showLocked ? 'Hide jobs you can’t fly yet' : 'Show ' + locked.length + ' you can’t fly yet');

    renderEvents();
    /* which aircraft, once there is a choice */
    var pick = el('jobCrew'); pick.hidden = S.fleet.length < 2;
    html(pick, '<button data-ac="" aria-pressed="' + !only + '">All aircraft</button>' + S.fleet.map(function (a) {
      return '<button data-ac="' + a.id + '" aria-pressed="' + (only === a.id) + '">' + a.id + ' <small>' + esc(Sim.whereIs(S, a).city) + '</small></button>';
    }).join(''));
  }

  /* What is going on within reach of your aircraft, soonest to end first.
     Tapping one puts it on the map. */
  function renderEvents() {
    var box = el('jobEvents'), t = Sim.now();
    var where = crew().map(function (a) { return Sim.whereIs(S, a); });
    var live = where.length ? Sim.eventsNear(where, t, prefs.radius) : [];
    box.hidden = !live.length;
    if (!live.length) return;
    html(box, live.sort(function (a, b) { return a.to - b.to; }).map(function (e) {
      return '<button data-ev="' + e.n + '" class="' + (evUp(e) ? 'up' : 'down') + '"><b>' + esc(e.kind.name) +
             '</b> <small>' + esc(e.at.city) + ', ' + evLeft(e, t) + ' left</small></button>';
    }).join(''));
  }
  function showEvent(n) {
    var e = Sim.buildEvent(+n);
    if (mode !== 'jobs' && mode !== 'map') setMode('map');
    padMap(); map.fit(circle(e.at, e.kind.km * 1.2), 24);
    sel = { kind: 'event', e: e }; renderSelection();
  }

  function clearRows() { Object.keys(rows).forEach(function (id) { rows[id].el.remove(); delete rows[id]; }); }
  function setRadius(km) {
    prefs.radius = km; savePrefs(); clearRows();
    all('#jobRadius button', function (b) { b.setAttribute('aria-pressed', +b.getAttribute('data-km') === km); });
    renderJobs(); frameFleet();
  }
  function setCrew(id) { only = id || null; clearRows(); renderJobs(); frameFleet(); }

  function drawRadius() {
    html(el('jobRadius'), RADII.map(function (r) {
      return '<button data-km="' + r + '" aria-pressed="' + (r === prefs.radius) + '">' + (r ? Prefs.dist(r) : 'At airport') + '</button>';
    }).join(''));
  }
  function closeBrief(focus) {
    if (!preview) return;
    var old = preview;
    preview = null; lit = null;
    document.body.classList.remove('previewing');
    el('routeBrief').hidden = true;
    el('panel-jobs').hidden = mode !== 'jobs';
    if (guide && focus) guide.update('return');
    padMap();
    if (focus && mode === 'jobs') {
      frameFleet();
      var row = rows[old.id];
      var target = row && !row.gone && row.el.querySelector(table() ? '.cells' : '.go');
      (target || el('jobWide')).focus({preventScroll:true});
    }
  }
  function refreshBrief(m) {
    var b = el('briefFly'), t = Sim.now();
    b.disabled = true;
    if (!m || !m.q || m.q.ac.id !== preview.ac || Sim.closesAt(preview.id) <= t) {
      put(el('briefTime'), 'Offer unavailable. Return to Jobs for a fresh quote.');
      return;
    }
    var q = m.q, o = m.o;
    preview.match = m;
    put(el('briefRoute'), o.A.code + ' → ' + o.B.code);
    put(el('briefLeg'), q.ac.id + ' · ' + (q.ferry ? Prefs.dist(q.ferry) + ' empty from ' + q.at.city + ' · ' : '') +
        o.A.city + ' → ' + o.B.city + ' · ' + Prefs.dist(o.dist));
    var ev = el('briefEvent');
    ev.hidden = !o.event;
    if (o.event) {
      ev.className = o.event.fx > 0 ? 'up' : 'down';
      put(ev, o.event.e.kind.name + ' in ' + o.event.e.at.city + ': this job pays ' + evPct(o.event) + ', ' + evLeft(o.event.e, t) + ' to go');
    }
    put(el('briefPay'), money(q.pay)); put(el('briefCost'), money(q.cost));
    put(el('briefNet'), money(q.net)); el('briefNet').className = q.net > 0 ? 'good' : 'bad';
    put(el('briefTime'), (q.free ? 'Ready now' : 'Departs in ' + wait(q.ready)) + ' · ' + wait(q.dur) + ' trip · Offer closes in ' + wait(Sim.closesAt(o.id) - t));
    put(b, pendingFly[preview.ac] ? 'Booking…' : q.free ? 'Fly' : 'Fly next');
    b.disabled = !!pendingFly[preview.ac];
  }
  function wireJobs() {
    el('backJobs').onclick = function () { closeBrief(true); };
    el('briefFly').onclick = function () {
      renderJobs();
      if (!preview || this.disabled) return;
      this.disabled = true; pendingFly[preview.ac] = true; fly(preview.id, preview.ac);
    };
    drawRadius();
    el('jobRadius').onclick = function (e) { var b = e.target.closest('button'); if (b) setRadius(+b.getAttribute('data-km')); };
    el('jobCrew').onclick = function (e) { var b = e.target.closest('button'); if (b) setCrew(b.getAttribute('data-ac')); };
    el('jobEvents').onclick = function (e) { var b = e.target.closest('button'); if (b) showEvent(b.getAttribute('data-ev')); };
    el('jobSort').value = SORT[prefs.sort] ? prefs.sort : (prefs.sort = 'rate');
    el('jobSort').onchange = function () { prefs.sort = this.value; prefs.flip = false; savePrefs(); drawWide(); renderJobs(); };
    Drop.wire(el('panel-jobs')); drawWide();
    el('jobWide').onclick = function () {
      var k = phone() ? 'mobileWide' : 'wide';
      Prefs.set(k, !prefs[k]); homeOnly = profitOnly = advanced = false; kind = find = el('jobFind').value = ''; drawWide(); renderJobs(); frameFleet();
    };
    el('jobHome').onclick = function () { homeOnly = !homeOnly; drawWide(); renderJobs(); };
    el('jobProfit').onclick = function () { profitOnly = !profitOnly; drawWide(); renderJobs(); };
    el('jobClear').onclick = function () {
      homeOnly = profitOnly = false; kind = find = el('jobFind').value = ''; drawWide(); renderJobs();
    };
    el('jobAdvanced').onclick = function () {
      advanced = !advanced;
      drawWide(); renderJobs();
    };
    el('jobKind').onclick = function (e) { var b = e.target.closest('button'); if (b) { kind = b.getAttribute('data-kind'); drawWide(); renderJobs(); } };
    el('jobFind').oninput = function () { find = this.value.trim().toLowerCase(); renderJobs(); };
    el('jobHeads').onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var k = b.getAttribute('data-sort'); prefs.flip = k === prefs.sort && !prefs.flip; prefs.sort = k;
      savePrefs(); drawWide(); renderJobs();
    };
    el('jobWider').onclick = function () { if (this.dataset.sick) lookAfter(this.dataset.sick); else setRadius(RADII[RADII.indexOf(prefs.radius) + 1]); };
    el('jobLocked').onclick = function () { showLocked = !showLocked; renderJobs(); };
    el('popupFly').onclick = takePopup;
    el('popupNo').onclick = function () {
      if (!popOffer || !Store.declinePopup) return;
      var o = popOffer; popOffer = null; el('popup').hidden = true;
      Store.declinePopup(o).then(function () { renderJobs(); });
    };
    var box = el('jobList');
    box.addEventListener('click', function (e) {
      var n = e.target.closest('.job'), b = e.target.closest('[data-fly]'); if (!n) return;
      var id = n.getAttribute('data-id'), r = rows[id]; if (!r || r.gone) return;
      if (b) { if (!b.disabled && !pendingFly[r.ac]) { pendingFly[r.ac] = true; b.disabled = true; fly(id, r.ac); } return; }
      var m = shown.filter(function (x) { return x.o.id === id; })[0];
      lit = id; renderJobs(); if (!m) return;
      preview = { id:id, ac:m.q.ac.id, match:m };
      sel = null; held = false;
      el('panel-jobs').hidden = true;
      el('routeBrief').hidden = false;
      document.body.classList.add('previewing');
      refreshBrief(m);
      if (guide) guide.update('preview');
      el('backJobs').focus({preventScroll:true});
      padMap(); map.fit([m.q.at, m.o.A, m.o.B], 45);
    });
    box.addEventListener('pointerover', function (e) {
      if (e.pointerType !== 'mouse') return;
      held = true; var n = e.target.closest('.job'); if (n) lit = n.getAttribute('data-id');
    });
    box.addEventListener('pointerleave', function () { held = false; });
    box.addEventListener('focusin', function (e) { var n = e.target.closest('.job'); if (n) lit = n.getAttribute('data-id'); });
  }
  function fly(id, ac) {
    Store.accept(id, ac).then(function (res) {
      delete pendingFly[ac];
      var m = shown.filter(function (x) { return x.o.id === id; })[0];
      Prefs.play('sndFly'); if (prefs.msgFly) toast(ac + (m && !m.q.free ? ' flies next' : ' is off') + (m ? ' to ' + (m.q.ferry ? m.o.A.city + ', then ' : '') + m.o.B.city : ''), 'good');
      if (rows[id]) { rows[id].el.remove(); delete rows[id]; }
      if (preview && preview.id === id) closeBrief(true);
      if (lit === id) lit = null;
      renderAll(); if (guide) guide.update('dispatch'); return res;
    }).catch(function (e) { delete pendingFly[ac]; toast(e.message, 'bad'); renderAll(); });
  }

  /* ====================================================================
     FLEET
     ================================================================== */
  var shop = '', spread = '';                // '', 'new' or 'used'; spread: the aircraft whose care is open
  function photo(id, cond) {
    Field.use(S); var u = solid && Field.portrait(id, cond);
    return '<span class="photo">' + (u ? '<img alt="" src="' + u + '">' : '<span aria-hidden="true">✈</span>') + '</span>';
  }
  function carries(ty) { return ty.seats ? ty.seats + ' seats' : ty.cargoT + ' t freight'; }

  function renderFleet() {
    var t = Sim.now(), lvl = Sim.levelOf(S.xp), cap = Sim.effect(S, 'stands');
    var free = S.fleet.filter(function (a) { return Sim.isFree(S,a); }).length;
    var flying = S.fleet.filter(function (a) { return Sim.onFlight(S,a.id); }).length;
    put(el('fleetPulse'), free + ' ready   ·   ' + flying + ' flying   ·   ' + (S.fleet.length-free-flying) + ' preparing');
    put(el('fleetSum'), S.fleet.length + ' of ' + cap + ' stands used');
    var box = el('fleetList'), care = Care.on(S);
    if (shop === 'used' && !care) shop = 'new';
    [['fleetMine', ''], ['fleetShop', 'new'], ['fleetUsed', 'used']].forEach(function (x) { el(x[0]).setAttribute('aria-pressed', shop === x[1]); });
    el('fleetUsed').hidden = !care; put(el('fleetShop'), care ? 'New' : 'Buy an aircraft');
    if (shop === 'used') { if (!el('fleetList').querySelector('[data-armed]')) html(box, Care.market(S, photo, carries)); return; }
    if (!shop) {
      if (!box.querySelector('.care [data-armed]')) html(box, S.fleet.map(function (a) {
        var ty = AC_BY_ID[a.type], on = Sim.crewOn(S, a.id);
        var who = ['pilot', 'cabin'].map(function (r) { return on[r] && on[r].name; }).filter(Boolean);
        var missing = ['pilot', 'cabin'].filter(function (r) { return !on[r]; })
                        .map(function (r) { return 'no ' + CREW_BY_ROLE[r].name.toLowerCase(); });
        return '<article class="plane">' + photo(a.type, a.cond) + '<div><h3>' + a.id + '</h3><p>' + ty.name + ' · ' + carries(ty) + ' · ' + Prefs.dist(ty.range) + ' range</p>' +
               '<p class="aboard">' + (who.length ? esc(who.join(' and ')) : '') +
                 (missing.length ? (who.length ? ' · ' : '') + '<span>' + missing.join(', ') + '</span>' : '') + '</p>' +
               '<p class="state" data-ac="' + a.id + '"></p><p class="then" hidden></p><div class="acts"><button class="btn" data-find="' + a.id + '"></button><button class="quiet" data-follow="' + a.id + '">Follow</button>' +
               (care ? '<button class="quiet" data-spread="' + a.id + '" aria-expanded="' + (spread === a.id) + '">Look after</button>' : '') + '</div></div>' + (spread === a.id ? Care.panel(S, a) : Care.low(a) ? Care.meter(a) : '') + '</article>';
      }).join(''));
      all('#fleetList .state', function (n) {
        var a = Sim.findAc(S, n.getAttribute('data-ac')), f = Sim.onFlight(S, a.id), at = Sim.whereIs(S, a).city;
        put(n, f ? 'Flying to ' + at + ', lands in ' + wait(f.arriveAt - t) : a.freeAt > t ? (Sim.inCare(a) ? 'Being serviced in ' : 'Turning round in ') + at + ', ready in ' + wait(a.freeAt - t) : Sim.grounded(a) ? 'Needs a service in ' + at : 'Ready in ' + at);
        n.className = 'state ' + (f ? 'air' : a.freeAt > t ? 'turn' : Sim.grounded(a) ? 'bad' : 'ready');
        var next = Sim.nextUp(S, a.id), then = n.nextSibling, find = then.nextSibling.firstChild;
        then.hidden = !next; put(then, next ? 'Then ' + AIRPORT_BY_CODE[next.from].city + ' to ' + AIRPORT_BY_CODE[next.to].city + ', leaves in ' + wait(next.departAt - t) : '');
        if (!find.dataset.armed) { put(find, next ? 'Cancel next' : f || a.freeAt > t ? 'Plan next' : 'Find a job'); find.className = next ? 'quiet' : 'btn'; }
        find.nextSibling.hidden = !f; find.hidden = !next && Sim.grounded(a);
      });
      return;
    }
    html(box, AIRCRAFT.map(function (ty) {
      var why = lvl < ty.minLevel ? 'Unlocks at level ' + ty.minLevel
        : S.fleet.length >= cap ? 'No free stand. Upgrade your gates'
        : S.cash < ty.price ? 'You need ' + money(ty.price - S.cash) + ' more' : '';
      return '<article class="plane' + (why ? ' no' : '') + '">' + photo(ty.id) + '<div><h3>' + ty.name + '</h3>' +
             '<p>' + carries(ty) + ', ' + Prefs.dist(ty.range) + ' range, ' + Prefs.speed(ty.speed) + '</p>' +
             '<p class="state">' + (why || 'Earns about ' + money((ty.ratePerKm - ty.burnPerKm) * (prefs.units === 'mi' ? 1609 : 1000)) + ' per 1,000 ' + prefs.units) + '</p>' +
             '<button class="btn" data-buy="' + ty.id + '"' + (why ? ' disabled' : '') + '>Buy for ' + money(ty.price) + '</button></div></article>';
    }).join(''));
  }
  function lookAfter(id) {
    shop = ''; spread = id; setMode('fleet');
    var b = el('fleetList').querySelector('[data-spread="' + id + '"]'); if (b) b.closest('.plane').scrollIntoView({ block: 'nearest' });
  }
  function wireFleet() {
    [['fleetMine', ''], ['fleetShop', 'new'], ['fleetUsed', 'used']].forEach(function (x) { el(x[0]).onclick = function () { shop = x[1]; html(el('fleetList'), ''); el('fleetList').scrollTop = 0; renderFleet(); }; });
    el('fleetList').addEventListener('click', function (e) {
      if (Care.click(e, function (did) { if (did === 'used') shop = ''; renderAll(); })) return;
      var more = e.target.closest('[data-spread]');
      if (more) { more = more.getAttribute('data-spread'); spread = spread === more ? '' : more; html(el('fleetList'), ''); renderFleet(); return; }
      var b = e.target.closest('button'); if (!b) return;
      var find = b.getAttribute('data-find'), follow = b.getAttribute('data-follow'), buy = b.getAttribute('data-buy');
      if (follow) { var f = Sim.onFlight(S, follow); if (f) showFlight(f); }
      if (find && Sim.nextUp(S, find)) {
        Store.cancelNext(find).then(function () { toast('The next flight of ' + find + ' is cancelled'); renderAll(); })
          .catch(function (x) { toast(x.message, 'bad'); renderAll(); });
      } else if (find) { only = S.fleet.length > 1 ? find : null; setMode('jobs'); }
      if (buy && sure(b, 'Click again to buy')) {
        b.disabled = true;
        Store.buy(buy).then(function () {
          Prefs.play('sndBuy'); toast(AC_BY_ID[buy].name + ' delivered to ' + AIRPORT_BY_CODE[S.home].city, 'good'); shop = ''; renderAll();
        }).catch(function (x) { toast(x.message, 'bad'); b.disabled = false; });
      }
    });
  }

  /* ====================================================================
     HOME AIRPORT
     ================================================================== */
  var bld = 'office';
  function sizeField() {
    if (!solid) return;
    var small = phone(), top = el('flightGuide').hidden ? 60 : el('flightGuide').getBoundingClientRect().bottom + 8;
    var bottom = window.innerHeight - el('bldList').getBoundingClientRect().top;
    Field.resize(small ? { l: 0, r: 0, t: Math.min(top, window.innerHeight * 0.45), b: Math.min(bottom, window.innerHeight * 0.55) } : { l: 10, r: 376, t: top + 10, b: 96 });
  }
  /* bld is a building, 'lots' for the overview of your land, or 'lot1' to
     'lot6'. draft is what you are thinking of putting on an empty lot, and
     peek is on while the airport shows something you have not paid for. */
  var draft = '', peek = false;
  function pickBld(id) {
    if (guide && mode === 'airport' && id === 'gates') guide.update('gates');
    if (id === bld && !draft && !peek && id !== 'lots') { Field.overview(); return; }        // a second click steps back
    bld = id; draft = ''; peek = false;
    if (id === 'focus') { Field.preview(null); Field.overview(); } else Field.select(id, true);
    renderAirport(); el('bldDetail').scrollTop = 0;
    var on = el('bldList').querySelector('[aria-pressed=true]'), bar = el('bldList');
    if (on) bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;      // the bar slides on a phone
  }
  function lotNo() { return /^lot\d$/.test(bld) ? +bld.slice(3) - 1 : -1; }
  function needs(x) {
    return Sim.levelOf(S.xp) < x.gate ? 'Unlocks at level ' + x.gate : S.cash < x.cost ? 'You need ' + money(x.cost - S.cash) + ' more' : '';
  }
  function ladder(b, cur) {
    return '<details' + (el('bldDetail').querySelector('details[open]') ? ' open' : '') + '><summary>All levels</summary><ol>' + b.levels.map(function (L, i) {
      return '<li' + (i + 1 === cur ? ' class="on"' : '') + '><span>' + L.label + '</span><small>' +
             (i + 1 < cur ? 'Done' : i + 1 === cur ? 'Current' : money(L.cost) + ', level ' + L.gate) + '</small></li>';
    }).join('') + '</ol></details>';
  }
  /* Bus station and train station share one capped bonus, so say plainly what
     the two of them are paying together once a player has both. */
  function surfaceNote(kind) {
    if (Sim.SURFACE_LOTS.indexOf(kind) < 0) return '';
    var raw = Sim.SURFACE_LOTS.reduce(function (n, k) { return n + Sim.lotFx(S, k); }, 0);
    var others = Sim.SURFACE_LOTS.filter(function (k) { return k !== kind && Sim.lotOf(S, k); });
    if (!others.length) return '<p class="why">The ' + LOT_BY_ID[Sim.SURFACE_LOTS.filter(function (k) { return k !== kind; })[0]].name.toLowerCase() +
      ' brings travellers to the same door, so the two together pay at most +' + pct(Sim.SURFACE_CAP) + '%.</p>';
    return '<p class="why">With the ' + LOT_BY_ID[others[0]].name.toLowerCase() + ', the ways here from the ground pay +' +
      pct(Sim.surfaceFx(S)) + '% on every passenger flight' + (raw > Sim.SURFACE_CAP ? ', held at the +' + pct(Sim.SURFACE_CAP) + '% cap' : '') + '.</p>';
  }
  function pct(n) { return (Math.round(n * 1000) / 10).toString(); }
  function payBtn(x, words, act) {
    var why = needs(x);
    return '<button class="btn main" data-act="' + act + '"' + (why ? ' disabled' : '') + '>' + words + ' for ' + money(x.cost) + '</button>' + (why ? '<p class="why">' + why + '</p>' : '');
  }
  /* one building, what it does now and what comes next */
  function card(b, cur, extra) {
    var next = b.levels[cur], worth = next ? Pace.worth(S, b.id, cur, next.cost, money) : '';
    return '<h2>' + b.name + '</h2><p>' + b.blurb + '</p>' + (extra || '') +
      '<dl class="now"><div><dt>Now, level ' + cur + '</dt><dd>' + b.levels[cur - 1].label + '</dd></div>' +
      (next ? '<div class="next"><dt>Next, level ' + (cur + 1) + '</dt><dd>' + next.label + '</dd></div>' : '') + '</dl>' +
      (next ? (solid ? '<button class="quiet" data-act="peek" aria-pressed="' + peek + '">' + (peek ? 'Back to level ' + cur : 'See level ' + (cur + 1) + ' first') + '</button>' : '') + payBtn(next, 'Upgrade', 'upgrade') + (worth ? '<p class="worth">' + worth + '</p>' : '')
            : '<p class="why">This is as good as it gets.</p>') + ladder(b, cur);
  }
  function landRow(l, i) {
    var b = l && l.b && LOT_BY_ID[l.b];
    return '<button data-lot="' + (i + 1) + '"><span><b>' + (b ? b.name : 'Lot ' + (i + 1)) + '</b><small>' +
           (b ? (l.b === 'hotel' && Sim.rent(S) >= Sim.lotFx(S, 'hotel') ? 'Money to collect' : 'Level ' + l.lv + ' of 3') : l ? 'Yours, ready to build on' : 'For sale') + '</small></span>' + ARROW + '</button>';
  }
  var ARROW = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 4.5 13 10l-5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function back(to, words) { return '<button class="back" data-back="' + to + '">' + ARROW + words + '</button>'; }
  function landPanel() {
    var own = Sim.landOwned(S), next = LAND_PRICES[own], n = lotNo(), l = S.lots[n], i, b;
    if (n < 0) {
      var rows = ''; for (i = 0; i < Sim.LOTS; i++) rows += landRow(S.lots[i], i);
      return '<h2>Your land</h2><p>Six lots across the road. Buy one, then choose what to build. There are more buildings than lots, so pick what suits your airline.</p><div class="rows">' + rows + '</div>' +
             (next ? '<p class="why">The next lot costs ' + money(next.cost) + (needs(next) ? '. ' + needs(next) : '') + '</p>' : '');
    }
    var top = back('lots', 'All lots');
    if (!l) return top + '<h2>Lot ' + (n + 1) + '</h2><p>An empty field, for sale. Every next lot costs more, whichever one you pick.</p>' + payBtn(next, 'Buy this lot', 'buy');
    if (l.b) {
      b = LOT_BY_ID[l.b];
      return top + card(b, l.lv, l.b === 'hotel' ? '<div class="safe"><span>In the safe<b id="safe"></b></span><button class="btn" data-act="collect">Collect</button></div>' : surfaceNote(l.b)) +
             '<button class="quiet danger" data-act="clear">Tear down, get ' + money(Sim.refund(l)) + ' back</button>';
    }
    if (draft) {
      b = LOT_BY_ID[draft];
      return back('', 'All buildings') + '<h2>' + b.name + '</h2><p>' + b.blurb + '</p>' + surfaceNote(draft) +
             '<dl class="now"><div class="next"><dt>At level 1</dt><dd>' + b.levels[0].label + '</dd></div></dl>' + payBtn(b.levels[0], 'Build', 'build') + (Pace.worth(S, b.id, 0, b.levels[0].cost, money) ? '<p class="worth">' + Pace.worth(S, b.id, 0, b.levels[0].cost, money) + '</p>' : '') + ladder(b, 0);
    }
    return top + '<h2>Lot ' + (n + 1) + '</h2><p>What do you want to build here? Pick one to see it stand on the lot.</p><div class="rows">' + LOT_BUILDINGS.map(function (b) {
      var have = Sim.lotOf(S, b.id), x = b.levels[0], why = needs(x);
      return '<button data-kind="' + b.id + '"' + (have ? ' disabled' : '') + '><span><b>' + b.name + '</b><small>' + (have ? 'You already have one' : x.label) + '</small></span><em' + (why ? ' class="no"' : '') + '>' +
             (have ? '' : Sim.levelOf(S.xp) < x.gate ? 'Level ' + x.gate : money(x.cost)) + '</em></button>';
    }).join('') + '</div>';
  }
  /* one of your aircraft, picked off the apron */
  function craft(id) {
    var a = Sim.findAc(S, id), t = Sim.now(); if (!a) return '';
    var ty = AC_BY_ID[a.type], f = Sim.onFlight(S, id), next = Sim.nextUp(S, id), day = Pace.of(S, id), home = !f && a.at === S.home;
    return '<h2>' + a.id + '</h2><p>' + ty.name + ', ' + carries(ty) + '</p>' +
      '<div class="doing"><b id="acDoing"></b><i class="bar"><i id="acBar"></i></i><small id="acLeft"></small></div>' +
      (next ? '<dl class="now"><div><dt>Next flight</dt><dd>' + hop(next) + '</dd></div></dl>' : '') +
      (day ? '<dl class="now"><div><dt>Last 24 hours</dt><dd>' + (day.n ? money(day.net) + ' from ' + day.n + (day.n === 1 ? ' flight' : ' flights') : 'No landings yet') + '</dd></div></dl>' : '') +
      (f ? '<button class="btn main" data-ac-do="show">Show on the map</button>' : next || Sim.grounded(a) ? '' : '<button class="btn main" data-ac-do="job">' + (home && a.freeAt <= t ? 'Find a job' : 'Plan next flight') + '</button>') + Care.panel(S, a);
  }
  function craftNow(id) {
    var a = Sim.findAc(S, id), t = Sim.now(), f = Sim.onFlight(S, id), at = Sim.whereIs(S, a).city, now = !f && Field.doing(id), turn = Sim.effect(S, 'turnaround');
    put(el('acDoing'), f ? 'Flying to ' + at : Sim.inCare(a) ? 'Being serviced in ' + at : Sim.grounded(a) ? 'Needs a service in ' + at : a.freeAt > t ? (now ? now.text : a.at === S.home ? 'Rolling to the gate' : 'Turning round in ' + at) : a.at === S.home ? 'Parked and ready' : 'Ready in ' + at);
    put(el('acLeft'), f ? 'Lands in ' + wait(f.arriveAt - t) : a.freeAt > t ? 'Ready in ' + wait(a.freeAt - t) : Sim.grounded(a) ? 'It cannot take a job like this' : 'Waiting for a job');
    el('acBar').style.width = (f ? Sim.flightPos(f, t).whole * 100 : Sim.inCare(a) ? (t - a.careAt) / (a.freeAt - a.careAt) * 100 : a.freeAt > t ? Math.max(0, Math.min(100, (1 - (a.freeAt - t) / turn) * 100)) : 100).toFixed(1) + '%';
  }
  /* ---- what kind of airline this is ----
     Not a building and not an unlock: one trade, chosen once for free and
     chargeable to undo, that makes the same board worth a different amount
     to you than to the airline next door. */
  function fxWord(k) {
    return k === 'short' ? 'Under ' + Prefs.dist(SHORT_KM) : k === 'long' ? Prefs.dist(LONG_KM) + ' and over'
      : { pax: 'Passenger jobs', cargo: 'Freight jobs', rush: 'Rush jobs', all: 'Every job', xp: 'Experience from flying' }[k];
  }
  function fxList(f) {
    return '<ul class="fx">' + Object.keys(f.fx).map(function (k) {
      var v = f.fx[k];
      return '<li class="' + (v > 0 ? 'up' : 'down') + '">' + fxWord(k) + ' ' + (v > 0 ? '+' : '\u2212') + Math.round(Math.abs(v) * 100) + '%</li>';
    }).join('') + '</ul>';
  }
  function focusPanel() {
    var lvl = Sim.levelOf(S.xp), cur = FOCUS_BY_ID[S.focus], fee = Sim.focusFee(S);
    var why = lvl < FOCUS_GATE ? 'An airline settles on what it is good at from level ' + FOCUS_GATE + '. You are level ' + lvl + '.' : '';
    return '<h2>Airline focus</h2><p>What your airline is known for. It unlocks nothing and costs nothing to run \u2014 it only changes what the same job on the board is worth to you. The first one is free' +
      (cur ? ', and changing now costs ' + money(fee) : '') + '.</p>' + (why ? '<p class="why">' + why + '</p>' : '') +
      '<div class="focuses">' + FOCUSES.map(function (f) {
        var mine = f.id === S.focus, poor = !!cur && fee > S.cash;
        return '<article' + (mine ? ' class="on"' : '') + '><b>' + esc(f.name) + '</b><p>' + esc(f.blurb) + '</p>' + fxList(f) +
          (mine ? '<em>What you are today</em>'
                : '<button class="btn" data-focus="' + f.id + '"' + (why || poor ? ' disabled' : '') + '>' +
                  (cur ? 'Become this for ' + money(fee) : 'Choose this') + '</button>' +
                  (poor ? '<p class="why">You need ' + money(fee - S.cash) + ' more</p>' : '')) + '</article>';
      }).join('') + '</div>';
  }

  function renderAirport() {
    if (/^ac:/.test(bld) && !Sim.findAc(S, bld.slice(3))) bld = 'office';
    var ac = /^ac:/.test(bld) && bld.slice(3);
    var lvl = Sim.levelOf(S.xp), b = BLD_BY_ID[bld], own = Sim.landOwned(S), n = lotNo();
    var empty = S.lots.some(function (l) { return l && !l.b; }), safe = Sim.lotFx(S, 'hotel') && Sim.rent(S) >= Sim.lotFx(S, 'hotel');
    html(el('bldList'), BUILDINGS.map(function (x) {
      var n = S.buildings[x.id], nx = x.levels[n], up = nx && lvl >= nx.gate && S.cash >= nx.cost;
      return '<button data-b="' + x.id + '" aria-pressed="' + (x.id === bld) + '"><b>' + x.name + '</b><small>' +
             (up ? 'Upgrade ready' : 'Level ' + n + ' of ' + x.levels.length) + '</small></button>';
    }).join('') + '<button data-b="focus" aria-pressed="' + (bld === 'focus') + '"><b>Focus</b><small>' +
      (FOCUS_BY_ID[S.focus] ? FOCUS_BY_ID[S.focus].name : lvl >= FOCUS_GATE ? 'Choose one, free' : 'From level ' + FOCUS_GATE) + '</small></button>' +
      '<button data-b="lots" aria-pressed="' + (!b && !ac && bld !== 'focus') + '"><b>Land</b><small>' +
      (safe ? 'Money to collect' : empty ? 'Ready to build' : LAND_PRICES[own] && !needs(LAND_PRICES[own]) ? 'Lot for sale' : own + ' of ' + Sim.LOTS + ' lots') + '</small></button>');
    el('bldDetail').classList.toggle('land', !b && !ac && bld !== 'focus'); el('bldDetail').classList.toggle('craft', !!ac);
    if (!el('bldDetail').querySelector('.care [data-armed]')) html(el('bldDetail'), ac ? craft(ac) : b ? card(b, S.buildings[bld]) : bld === 'focus' ? focusPanel() : landPanel());
    if (ac) { craftNow(ac); return; }
    if (el('safe')) {
      var r = Sim.rent(S), full = r >= Sim.lotFx(S, 'hotel') * HOTEL_HOURS;
      put(el('safe'), money(r) + (full ? ', full' : '')); el('safe').closest('.safe').querySelector('button').disabled = r < 1;
    }
  }
  function wireAirport() {
    el('bldList').onclick = function (e) { var b = e.target.closest('button'); if (b) pickBld(b.getAttribute('data-b')); };
    el('bldDetail').addEventListener('click', function (e) {
      var t = e.target.closest('button'); if (!t || Care.click(e, renderAll)) return;
      var act = t.dataset.act, n = lotNo(), l = S.lots[n], kind = draft;
      if (t.dataset.acDo) {
        var who = bld.slice(3), f = Sim.onFlight(S, who);
        if (t.dataset.acDo === 'show' && f) showFlight(f); else { only = S.fleet.length > 1 ? who : null; clearRows(); setMode('jobs'); }
        return;
      }
      if (t.dataset.focus) {
        var fee = Sim.focusFee(S);
        if (fee && !t.dataset.armed) {
          var said = t.textContent; t.dataset.armed = 1; t.textContent = 'Click again to pay ' + money(fee);
          setTimeout(function () { delete t.dataset.armed; t.textContent = said; }, 3500);
          return;
        }
        delete t.dataset.armed;
        t.disabled = true;
        Store.focus(t.dataset.focus).then(function () {
          Prefs.play('sndBuy');
          toast('Your airline is now a ' + FOCUS_BY_ID[t.dataset.focus].name.toLowerCase(), 'good');
          renderAll();
        }).catch(function (x) { toast(x.message, 'bad'); t.disabled = false; renderAll(); });
        return;
      }
      if (t.dataset.lot) { pickBld('lot' + t.dataset.lot); return; }
      if (t.dataset.back !== undefined) { if (t.dataset.back) pickBld(t.dataset.back); else { draft = ''; Field.preview(null); renderAirport(); } return; }
      if (t.dataset.kind) {
        draft = t.dataset.kind; Field.preview({ id: bld, kind: draft, lv: 1, text: LOT_BY_ID[draft].name });
        renderAirport(); el('bldDetail').scrollTop = 0; return;
      }
      if (act === 'peek') {
        peek = !peek;
        var lv = (l ? l.lv : S.buildings[bld]) + 1;
        Field.preview(peek ? { id: bld, kind: l && l.b, lv: lv, text: 'Level ' + lv } : null); renderAirport(); return;
      }
      if (act === 'clear') {                              // always asks: half of what it cost is gone for good
        if (!t.dataset.armed) { var was = t.textContent; t.dataset.armed = 1; t.textContent = 'Click again to tear it down'; setTimeout(function () { delete t.dataset.armed; t.textContent = was; }, 3500); return; }
      } else if (act !== 'collect' && !sure(t, 'Click again to ' + act)) return;
      var id = bld, got = act === 'collect' ? Sim.rent(S) : 0, gone = act === 'clear' && LOT_BY_ID[l.b].name;
      t.disabled = true;
      (n < 0 ? Store.upgrade(id) : Store.lot(n, act, act === 'build' ? kind : undefined)).then(function () {
        var now = S.lots[n]; draft = ''; peek = false; Field.preview(null);
        Prefs.play('sndBuy');
        toast(n < 0 ? BLD_BY_ID[id].name + ' is now level ' + S.buildings[id] : act === 'buy' ? 'Lot ' + (n + 1) + ' is yours' : act === 'build' ? 'The ' + LOT_BY_ID[now.b].name.toLowerCase() + ' is open'
          : act === 'collect' ? money(got) + ' collected' : act === 'clear' ? gone + ' torn down' : LOT_BY_ID[now.b].name + ' is now level ' + now.lv, 'good');
        renderAll();
      }).catch(function (x) { toast(x.message, 'bad'); t.disabled = false; renderAll(); });
    });
  }

  /* ====================================================================
     CHROME
     ================================================================== */
  function renderHeader() {
    var lvl = Sim.levelOf(S.xp), top = lvl >= Sim.MAX_LEVEL;
    /* level 1 starts from nothing, whatever the curve says */
    var from = lvl === 1 ? 0 : Sim.xpForLevel(lvl), to = Sim.xpForLevel(lvl + 1);
    var pct = top ? 100 : Math.max(0, Math.min(100, (S.xp - from) / (to - from) * 100));
    var own = paintOf(S.color).hex; if (own !== OWN || !document.body.style.getPropertyValue('--livery')) { OWN = own; document.body.style.setProperty('--livery', own); }
    put(el('hName'), S.carrier); put(el('hHome'), AIRPORT_BY_CODE[S.home].city);
    put(el('hCash'), money(S.cash)); put(el('hLevel'), String(lvl));
    el('hRing').style.setProperty('--p', pct.toFixed(1) + '%');
    el('hRing').title = top ? 'Top level' : num(S.xp) + ' of ' + num(to) + ' XP to level ' + (lvl + 1);
    put(el('hXp'), top ? 'Top level' : num(to - S.xp) + ' XP to level ' + (lvl + 1));
    put(el('hNet'), money(S.cash + S.fleet.reduce(function (s, a) { return s + (a.cond == null ? AC_BY_ID[a.type].price * 0.65 : Sim.salePrice(a)); }, 0)));
  }

  function renderTrips() {
    var t = Sim.now(), box = el('trips');
    var idle = S.fleet.filter(function (a) { return Sim.isFree(S, a) && !Sim.grounded(a); }), sick = S.fleet.filter(function (a) { return Sim.isFree(S, a) && Sim.grounded(a); })[0];
    box.hidden = mode === 'airport' && window.innerWidth <= 860;
    var list = S.flights.filter(function (f) { return f.departAt <= t || !Sim.onFlight(S, f.acId); });
    html(box, list.sort(function (a, b) { return a.arriveAt - b.arriveAt; }).map(function (f) {
      return '<button data-f="' + esc(f.id) + '"><span class="top"><b>' + f.acId + '</b><em></em></span><span class="bar"><i></i></span>' +
             '<span class="top"><span>' + AIRPORT_BY_CODE[f.from].city + ' to ' + AIRPORT_BY_CODE[f.to].city + '</span><b class="' + (f.pay < f.cost ? 'bad' : 'good') + '">' + money(f.pay - f.cost) + '</b></span>' +
             (f.departAt <= t && Sim.nextUp(S, f.acId) ? '<span class="then">Then ' + hop(Sim.nextUp(S, f.acId)) + '</span>' : '') + '</button>';
    }).join('') + (sick && mode !== 'fleet' ? '<button class="idle" data-sick="' + sick.id + '"><b>' + sick.id + ' needs a service</b><span>Look after it</span></button>' : '') + (idle.length && mode !== 'jobs' ? '<button class="idle" data-idle="' + idle[0].id + '"><b>' +
      (idle.length > 1 ? idle.length + ' aircraft are waiting' : idle[0].id + ' is waiting in ' + esc(Sim.whereIs(S, idle[0]).city)) + '</b><span>Find a job</span></button>' : ''));
    all('#trips [data-f]', function (b) {
      var f = S.flights.filter(function (x) { return x.id === b.getAttribute('data-f'); })[0]; if (!f) return;
      var p = Sim.flightPos(f, t);
      b.querySelector('i').style.width = (p.whole * 100).toFixed(1) + '%';
      put(b.querySelector('em'), f.departAt > t ? 'leaves in ' + wait(f.departAt - t) : p.empty ? 'flying to pick-up' : wait(f.arriveAt - t));
    });
  }

  function setMode(m) {
    closeBrief(false);
    var was = mode; mode = m;
    document.body.setAttribute('data-mode', m);
    VIEWS.forEach(function (v) { el('tab-' + v).setAttribute('aria-current', v === m ? 'page' : 'false'); });
    el('view-airport').hidden = m !== 'airport'; el('view-world').hidden = m === 'airport';
    el('panel-jobs').hidden = m !== 'jobs'; el('panel-fleet').hidden = m !== 'fleet';
    el('panel-accounts').hidden = m !== 'accounts'; el('panel-contracts').hidden = m !== 'contracts';
    el('panel-crew').hidden = m !== 'crew'; el('panel-settings').hidden = m !== 'settings';
    if (m === 'settings' && was !== m) Settings.render();
    if (m !== 'jobs') lit = null;
    if (m === 'jobs' && was !== 'jobs' && phone() && (kind || find || homeOnly || profitOnly)) drawWide();
    if (was === 'airport' && m !== was) { draft = ''; peek = false; Field.preview(null); }
    held = false;
    renderAll();
    if (m === 'airport') sizeField(); else {
      if (was === 'airport') map.resize();
      if (m === 'jobs') frameFleet(); else padMap();
    }
    if (guide) guide.update('view:' + m);
  }
  function renderAll() {
    renderHeader(); renderTrips(); renderSelection();
    if (mode === 'jobs') renderJobs();
    if (mode === 'airport') renderAirport();
    if (mode === 'fleet') renderFleet();
    if (mode === 'accounts') Accounts.refresh(S, true);
    if (mode === 'contracts') Contracts.render(S);
    if (mode === 'crew') Crew.render(S);
    if (Store.mode === 'local') Sim.save(S);
    if (guide) guide.update('sync');
  }

  /* ---- welcome back ---- */
  function showCatchUp(gapMs, events) {
    if (!events.length || gapMs < 25000) return;
    var cared = events.filter(function (e) { return e.kind === 'service'; });
    var earned = events.reduce(function (s, e) { return s + (e.amount || 0); }, 0);
    /* online one line stands for several flights */
    var count = function (list) { return list.reduce(function (s, e) { return s + (e.n || 1); }, 0); };
    var paid = -cared.reduce(function (s, e) { return s + e.amount; }, 0); cared = count(cared);
    var risen = events.filter(function (e) { return e.kind === 'crew'; });
    events = events.filter(function (e) { return e.kind === 'landed'; });
    var auto = count(events.filter(function (e) { return e.by === 'scheduler'; })), flown = count(events);
    el('cuBody').innerHTML = '<p class="big' + (earned < 0 ? '' : ' good') + '">' + money(earned) + '</p><p>' + flown + (flown === 1 ? ' flight' : ' flights') +
      (auto && auto === flown ? ' planned by your schedulers' : '') + ' landed while you were away' + (auto && auto < flown ? ', ' + auto + ' of them planned by your schedulers' : '') + '.</p>' +
      (cared ? '<p>' + (auto ? 'They also' : 'Your schedulers') + ' had ' + (cared === 1 ? 'one aircraft' : cared + ' aircraft') + ' serviced, for ' + money(paid) + '.</p>' : '') +
      (risen.length ? '<p>' + risen.map(function (e) { return esc(e.text); }).join('. ') + '.</p>' : '');
    el('catchup').hidden = false; el('cuClose').focus();
  }

  /* ====================================================================
     BOOT
     ================================================================== */
  var closing = false;
  function begin() {
    return Store.init().then(function (state) {
      S = state;
      var gap = Sim.now() - (S.seenAt || Sim.now());
      return Store.settle().then(function (events) { startUp(gap, events); });
    });
  }
  function boot() {
    /* Single player has nobody to be: a first visit goes straight to
       founding an airline, and later visits straight to the game.
       Multiplayer asks who you are first; Auth.start calls us back once
       there is both a session and an airline. */
    var first = Store.isRemote
      ? new Promise(function (go) { Auth.start(go); }).then(begin)
      : Sim.hasSave() ? begin()
      : Start.open({ found: Store.found }).then(begin);
    first.catch(function (e) {
      console.error(e);
      document.body.innerHTML = '<div class="modal"><div class="card"><h2>The game could not start</h2><p>' + esc(e.message) +
        '</p><p>Check your connection and reload the page.</p></div></div>';
    });
  }

  function startUp(gap, events) {
    map = World.create(el('map'), tapMap);
    map.resize();
    solid = Field.init(el('field'), el('fieldLab'), pickBld);
    Field.use(S); el('noField').hidden = solid;
    wireJobs(); wireFleet(); wireAirport();
    var tools = { money: money, num: num, esc: esc, toast: toast, wait: wait, sure: sure }, get = function () { return S; };
    Accounts.wire(el('panel-accounts'), tools, get, function (code) {
      var a = AIRPORT_BY_CODE[code]; if (!prefs.visited) { Prefs.set('visited', true); syncLayers(); }
      setMode('map'); map.fit(circle(a, 450), 30);
    });
    Care.wire(el('levelup'), tools, get);
    Levels.wire(el('levelup'), tools, function (to) {
      if (/^care:/.test(to)) lookAfter(to.slice(5)); else if (to === 'shop' || to === 'used') { shop = to === 'used' ? to : 'new'; setMode('fleet'); } else if (to === 'contracts' || to === 'crew') setMode(to); else { setMode('airport'); pickBld(to); }
    });
    Stamps.init(tools, get);
    Contracts.wire(el('conBody'), tools, get, renderAll);
    Crew.wire(el('crewBody'), tools, get, renderAll);
    Settings.wire(el('panel-settings'), tools, get, {
      changed: function (k) {
        if (k === 'units') drawRadius();
        if (k === 'color') rows = (clearRows(), {});
        if (k === 'wide' || k === 'mobileWide') { homeOnly = profitOnly = advanced = false; kind = find = el('jobFind').value = ''; drawWide(); }
        syncLayers(); renderHeader();
      },
      guide: function () { if (guide) guide.resume(); },
      replace: function (save) {             // null starts over
        closing = true;                      // or the next frame would write the old one back
        if (save) Sim.save(save); else Sim.reset();
        location.reload();
      }
    });
    el('menuAcc').onclick = function () { el('menu').open = false; setMode('accounts'); };
    el('menuSet').onclick = function () { el('menu').open = false; setMode('settings'); };
    el('menuGuide').onclick = function () { el('menu').open = false; if (guide) guide.resume(); };
    VIEWS.forEach(function (v) { el('tab-' + v).onclick = function () { setMode(v); }; });
    el('goWorld').onclick = function () { map.whole(AIRPORT_BY_CODE[S.home].lon); };
    el('goHome').onclick = function () { padMap(); map.fit(circle(AIRPORT_BY_CODE[S.home], 700), 24); };
    el('zoomIn').onclick = function () { map.zoom(1.6); };
    el('zoomOut').onclick = function () { map.zoom(1 / 1.6); };
    var syncLayers = function () { all('[data-layer]', function (b) { b.checked = !!prefs[b.getAttribute('data-layer')]; }); };
    syncLayers();
    all('[data-layer]', function (b) { b.onchange = function () { Prefs.set(b.getAttribute('data-layer'), b.checked); }; });
    el('trips').onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-sick')) { lookAfter(b.getAttribute('data-sick')); return; }
      if (b.hasAttribute('data-idle')) { only = null; setMode('jobs'); return; }
      var f = S.flights.filter(function (x) { return x.id === b.getAttribute('data-f'); })[0]; if (f) { if (f.departAt > Sim.now()) setMode('fleet'); else showFlight(f); }
    };
    el('cuClose').onclick = function () { el('catchup').hidden = true; };
    el('wnClose').onclick = function () { el('whatsnew').hidden = true; };
    document.addEventListener('pointerdown', function (e) {                  // menus close when you look away
      all('details.pop[open]', function (d) { if (!d.contains(e.target)) d.open = false; });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (preview) closeBrief(true);
      all('details.pop[open]', function (d) { d.open = false; }); el('catchup').hidden = true; el('whatsnew').hidden = true;
      if (sel) { sel = null; renderSelection(); }
    });
    window.addEventListener('resize', function () { if (mode === 'airport') sizeField(); else { map.resize(); drawWide(); padMap(); if (preview) { var m = preview.match; map.fit([m.q.at,m.o.A,m.o.B],45); } } });

    function guideLayout() {
      var root = el('flightGuide'), space = root.hidden ? 0 : Math.ceil(root.getBoundingClientRect().height + 8);
      var value = space + 'px';
      if (document.body.style.getPropertyValue('--guide-space') !== value) {
        document.body.style.setProperty('--guide-space', value);
        if (mode === 'airport') sizeField(); else {
          padMap();
          if (preview) { var q = preview.match; map.fit([q.q.at,q.o.A,q.o.B],45); }
        }
      }
    }
    el('guideRoute').onclick = function () {
      if (!recommended || mode !== 'jobs' || preview) return;
      var row = rows[recommended.o.id];
      if (row && !row.gone) row.el.querySelector(table() ? '.cells' : '.go').click();
    };
    function guideLive(step) {
      var line = el('guideLive'), f = S.flights[0], msg = '';
      if (step === 0) msg = S.home + ' · ' + S.fleet.length + ' aircraft' + ' · ' + money(S.cash);
      if (step === 2 && mode === 'jobs' && !preview && Store.boardReady()) {
        var m = recommended;
        msg = m ? m.o.A.code + ' → ' + m.o.B.code + ' · +' + money(m.q.net) + ' · ' + wait(m.q.dur) :
          (prefs.radius < 500 ? 'Try a wider pickup radius or wait for fresh jobs.' : 'Clear filters or wait for fresh jobs.');
      }
      if ((step === 3 || step === 8) && f) msg = f.acId + ' → ' + f.to + ' · ' + (f.arriveAt > Sim.now() ? 'Lands in ' + wait(f.arriveAt - Sim.now()) : 'Confirming arrival…');
      if (step === 9) {
        var entry = S.log.find(function (l) { return l.kind === 'flight'; });
        if (entry) msg = 'Last flight · ' + money(entry.amount == null ? entry.pay - entry.cost - (entry.fee || 0) : entry.amount) + ' net';
      }
      if (step === 2 && preview) msg = '';
      var showRoute = step === 2 && mode === 'jobs' && !preview && recommended && msg;
      el('guideRoute').hidden = !showRoute;
      if (showRoute) put(el('guideRoute'), 'Preview ' + msg + ' ›');
      line.hidden = !msg || !!showRoute; put(line,msg);
    }
    function guideNavigate(m) {
      setMode(m);
      if (m === 'map') { padMap(); map.fit(circle(AIRPORT_BY_CODE[S.home], 700), 24); }
    }
    guide = Guide.create(S, { state: get, mode: function () { return mode; }, navigate: guideNavigate, layout: guideLayout, live: guideLive, preview: function () { return !!preview; } });
    if (window.ResizeObserver) new ResizeObserver(guideLayout).observe(el('flightGuide'));
    if (guide.initialView()) guideNavigate(guide.initialView()); else setMode(prefs.open);
    showCatchUp(gap, events);
    /* after the guide, so that it knows whether a walkthrough is showing */
    if (typeof News !== 'undefined') News.check(function () { return guide.active(); }, Guide.fresh(S));

    var lastSettle = 0, lastDraw = 0, lastFrame = 0;
    var settle = function () {
      lastSettle = Date.now();
      return Store.settle().then(function (ev) {
        var mine = (ev || []).filter(function (e) { return e.by === 'you'; });
        mine.forEach(function (e) {
          var txt = (e.to ? e.ac + ' landed in ' + AIRPORT_BY_CODE[e.to].city : e.text) + (e.amount ? ', ' + money(e.amount) : '');
          if (!(guide && guide.active() && e.kind === 'landed' && mode === 'accounts') && (prefs.msgFly || !e.to)) toast(txt, e.amount >= 0 && e.kind !== 'missed' ? 'good' : 'bad');
          Prefs.notify(txt);
        });
        if (mine.length) Prefs.play('sndLand');
        if (ev && ev.length) { Stamps.landed(); renderAll(); }
        Stamps.refresh().then(function (fresh) { if (fresh.length) setTimeout(function () { toast(Stamps.words(fresh), 'good'); }, mine.length && prefs.msgFly ? 2600 : 0); });
      }).catch(function () { /* offline for a moment; the next one catches up */ });
    };
    /* Browsers stop drawing a page in the background or behind another window, so the clock that
       counts play time also lands flights there. */
    setInterval(function () { if (closing) return; Prefs.tick(); if (document.hidden || Date.now() - lastSettle > 9000) settle(); }, 5000);
    (function loop() {
      if (closing) return;
      var n = Date.now();
      if (prefs.saver && n - lastFrame < 120 && (mode === 'airport' || !map.moving())) { requestAnimationFrame(loop); return; }
      lastFrame = n;
      if (mode === 'airport') {
        if (solid) Field.draw(Sim.now());
        var home = AIRPORT_BY_CODE[S.home];
        put(el('localTime'), clock(Field.hourAt(Sim.now(), home) * 3600000)); put(el('localCity'), home.city);
        if (n - lastDraw > 250) { var wx = prefs.weather && solid && Field.weather(Sim.now()); put(el('localSky'), wx ? wx.name + ', ' + String(wx.temp).replace('-', '−') + '°' : ''); }
      } else drawMap();
      if (n - lastSettle > (Store.mode === 'local' ? 1000 : 4000)) {
        settle();
      }
      if (n - lastDraw > 250) {
        lastDraw = n; renderHeader(); Levels.check(S, !el('catchup').hidden); Care.check(S, !el('catchup').hidden); renderTrips(); renderSelection();
        if (mode === 'jobs') renderJobs();
        if (mode === 'fleet') renderFleet();
        if (mode === 'airport') renderAirport();
        if (mode === 'accounts') Accounts.refresh(S);
        if (mode === 'contracts') Contracts.render(S);
        if (mode === 'crew') Crew.render(S);
        if (guide) guide.update('sync');
      }
      requestAnimationFrame(loop);
    })();
  }

  return { boot: boot };
})();
