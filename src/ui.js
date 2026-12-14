/* ========================================================================
   ui.js — views and the map renderer.
   The map draws state that sim.js DERIVES; it stores nothing itself.
   ===================================================================== */

var UI = (function () {
  var RAD = Math.PI / 180;
  var S = null;               // the save
  var mode = 'map';
  var sel = null;             // selected aircraft on the map
  var toastT = 0;

  /* ---- formatting ---- */
  function money(n) {
    var a = Math.abs(n);
    if (a >= 1e6) return (n < 0 ? '-' : '') + '€' + (a / 1e6).toFixed(a >= 1e7 ? 1 : 2) + 'M';
    return (n < 0 ? '-' : '') + '€' + Math.round(a).toLocaleString('en-GB');
  }
  function clock(t) {
    var d = new Date(t);
    return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
  }
  function dur(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
  }
  function el(id) { return document.getElementById(id); }
  function toast(msg, kind) {
    var t = el('toast');
    t.textContent = msg;
    t.className = 'toast show' + (kind ? ' ' + kind : '');
    toastT = Date.now();
    setTimeout(function () { if (Date.now() - toastT >= 2400) t.className = 'toast'; }, 2500);
  }

  /* ====================================================================
     MAP
     ================================================================== */
  var cv, cx, W = 0, H = 0, dpr = 1;
  var view = { cx: 12, cy: 0, k: 14 };     // centre lon, centre mercY, px per degree
  var lights = null, lightCv = null, lightKey = '';
  var hits = [];                            // screen positions for click tests
  var layers = { lights: true, routes: true, labels: true };

  function mercY(lat) { return Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2)) / RAD; }
  function invMercY(y) { return (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD; }
  function sx(lon) { return (lon - view.cx) * view.k + W / 2; }
  function sy(lat) { return (view.cy - mercY(lat)) * view.k + H / 2; }

  function buildLights() {
    lights = [];
    AIRPORTS.forEach(function (a, i) {
      var n = Math.round(a.w * a.w * 4.2);
      var spread = 0.16 + a.w * 0.042;
      for (var j = 0; j < n; j++) {
        /* Independent draws per axis, or the halo collapses onto a diagonal. */
        var s1 = Sim.rnd2(i * 7919 + 1, j * 31 + 1);
        var s2 = Sim.rnd2(i * 104729 + 3, j * 17 + 5);
        var s3 = Sim.rnd2(i * 1299721 + 7, j * 13 + 9);
        var s4 = Sim.rnd2(i * 2654435 + 11, j * 29 + 3);
        var s5 = Sim.rnd2(i * 40503 + 13, j * 23 + 7);
        /* Box-Muller-ish: a tight core plus a wide, independent halo. */
        var rad = Math.pow(s3, 2.2) * spread * 4.2;
        var th  = s4 * 6.28318;
        var dx = (s1 - 0.5) * spread * 1.1 + Math.cos(th) * rad * 1.6;
        var dy = (s2 - 0.5) * spread * 0.8 + Math.sin(th) * rad;
        lights.push([a.lon + dx, a.lat + dy, 0.3 + s5 * 0.7]);
      }
    });
  }
  function drawLights() {
    var key = view.cx.toFixed(3) + ',' + view.cy.toFixed(3) + ',' + view.k.toFixed(3) + ',' + W + ',' + H;
    if (key === lightKey && lightCv) { cx.drawImage(lightCv, 0, 0, W, H); return; }
    if (!lightCv) lightCv = document.createElement('canvas');
    lightCv.width = Math.max(1, W * dpr); lightCv.height = Math.max(1, H * dpr);
    var g = lightCv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    var size = view.k < 9 ? 1 : view.k < 22 ? 1.4 : 2.2;
    for (var i = 0; i < lights.length; i++) {
      var L = lights[i], x = sx(L[0]), y = sy(L[1]);
      if (x < -4 || y < -4 || x > W + 4 || y > H + 4) continue;
      g.fillStyle = 'rgba(255,214,150,' + (0.14 + L[2] * 0.55) + ')';
      g.fillRect(x, y, size, size);
    }
    lightKey = key;
    cx.drawImage(lightCv, 0, 0, W, H);
  }

  function carrierHue(i) { return Math.floor(Sim.rnd(i * 2654435761 + 17) * 360); }

  function drawMap() {
    var t = Sim.now();
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx.fillStyle = '#121620';
    cx.fillRect(0, 0, W, H);

    if (layers.lights && lights) drawLights();

    hits.length = 0;
    /* Level of detail. Zoomed out, Europe holds ~1,800 aircraft and drawing
       every one with its route arc costs more than it shows: thin the marks
       out and keep the routes for close zoom, where they read as traffic. */
    var k = view.k;
    var stride     = k < 9 ? 3 : k < 16 ? 2 : 1;
    var showRoutes = layers.routes && k > 26;
    var acSize     = k < 9 ? 2.2 : k < 16 ? 3 : k < 34 ? 4.2 : 6;
    var acLight    = k < 16 ? 58 : 62;
    var acAlpha    = k < 9 ? 0.62 : k < 16 ? 0.78 : 1;

    var l0 = view.cx - (W / 2) / k, l1 = view.cx + (W / 2) / k;
    var latTop = invMercY(view.cy + (H / 2) / k);
    var latBot = invMercY(view.cy - (H / 2) / k);

    var airborne = 0;
    cx.globalAlpha = acAlpha;
    for (var i = 0; i < Sim.AI_COUNT; i++) {
      var st = Sim.aiState(i, t);
      if (!st || !st.air) continue;
      airborne++;                       // count them all, draw only some
      if (i % stride) continue;
      var c = st.c;
      /* cheap reject on the leg's bounding box before any projection */
      if (Math.max(c.A.lon, c.B.lon) + 6 < l0 || Math.min(c.A.lon, c.B.lon) - 6 > l1) continue;
      if (Math.max(c.A.lat, c.B.lat) + 6 < latBot || Math.min(c.A.lat, c.B.lat) - 6 > latTop) continue;

      var x = sx(st.lon), y = sy(st.lat);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      var hue = carrierHue(i);

      if (showRoutes) {
        /* The arc only changes when the leg changes, so build it once and
           hang it on the cached leg instead of re-slerping every frame. */
        if (!c.path) {
          c.path = [];
          for (var q = 0; q <= 10; q++) c.path.push(Sim.gcPoint(c.A, c.B, q / 10));
        }
        cx.strokeStyle = 'hsla(' + hue + ',58%,60%,0.13)';
        cx.lineWidth = 1;
        cx.beginPath();
        for (var r2 = 0; r2 < c.path.length; r2++) {
          var pp = c.path[r2];
          if (r2) cx.lineTo(sx(pp.lon), sy(pp.lat)); else cx.moveTo(sx(pp.lon), sy(pp.lat));
        }
        cx.stroke();
      }

      var ahead = Sim.gcPoint(c.A, c.B, Math.min(1, st.t + 0.012));
      var ang = Math.atan2(sy(ahead.lat) - y, sx(ahead.lon) - x);
      var sz = acSize;
      cx.save(); cx.translate(x, y); cx.rotate(ang);
      cx.fillStyle = 'hsl(' + hue + ',54%,' + acLight + '%)';
      cx.beginPath();
      cx.moveTo(sz, 0); cx.lineTo(-sz * 0.7, sz * 0.6); cx.lineTo(-sz * 0.3, 0); cx.lineTo(-sz * 0.7, -sz * 0.6);
      cx.closePath(); cx.fill();
      cx.restore();
      if (k > 7) hits.push({ x: x, y: y, kind: 'ai', i: i, st: st });
    }
    cx.globalAlpha = 1;

    /* ---- airports ---- */
    var labelMin = view.k < 7 ? 8 : view.k < 14 ? 6 : view.k < 30 ? 4 : 0;
    AIRPORTS.forEach(function (a) {
      var x = sx(a.lon), y = sy(a.lat);
      if (x < -30 || y < -30 || x > W + 30 || y > H + 30) return;
      if (a.w < labelMin) return;
      var home = a.code === S.home;
      cx.strokeStyle = home ? '#2f6bff' : 'rgba(236,235,230,0.30)';
      cx.lineWidth = home ? 1.6 : 1;
      cx.beginPath(); cx.arc(x, y, home ? 7 : 3.2, 0, 6.2832); cx.stroke();
      if (layers.labels && a.w >= labelMin + 1) {
        cx.fillStyle = home ? '#8aa9ff' : 'rgba(236,235,230,0.68)';
        cx.font = (home ? '600 ' : '') + '10px "DM Mono", monospace';
        cx.fillText(a.code, x + 8, y + 3.5);
      }
    });

    /* ---- other real carriers, straight from the server ----
       Same two timestamps, same interpolation: the renderer cannot tell
       a real player from a derived one. */
    var others = Store.traffic();
    for (var oi = 0; oi < others.length; oi++) {
      var of = others[oi];
      var op = Math.max(0, Math.min(1, (t - of.departAt) / (of.arriveAt - of.departAt)));
      if (op <= 0 || op >= 1) continue;
      var og = Sim.gcPoint(of.A, of.B, op);
      var ox = sx(og.lon), oy = sy(og.lat);
      if (ox < -20 || oy < -20 || ox > W + 20 || oy > H + 20) continue;
      var oa = Sim.gcPoint(of.A, of.B, Math.min(1, op + 0.012));
      var oang = Math.atan2(sy(oa.lat) - oy, sx(oa.lon) - ox);
      cx.save(); cx.translate(ox, oy); cx.rotate(oang);
      cx.fillStyle = '#ffd089';
      cx.beginPath(); cx.moveTo(6, 0); cx.lineTo(-4.4, 4); cx.lineTo(-2, 0); cx.lineTo(-4.4, -4);
      cx.closePath(); cx.fill(); cx.restore();
      cx.strokeStyle = 'rgba(255,208,137,0.45)'; cx.lineWidth = 1;
      cx.beginPath(); cx.arc(ox, oy, 7.5, 0, 6.2832); cx.stroke();
      hits.push({ x: ox, y: oy, kind: 'other', f: of, t: op });
    }

    /* ---- your aircraft: same maths, louder paint ---- */
    S.flights.forEach(function (f) {
      var p = Sim.flightPos(f, t);
      var x = sx(p.lon), y = sy(p.lat);
      cx.strokeStyle = 'rgba(47,107,255,0.55)';
      cx.lineWidth = 1.5;
      cx.beginPath();
      cx.moveTo(sx(p.A.lon), sy(p.A.lat));
      for (var q = 1; q <= 14; q++) {
        var g = Sim.gcPoint(p.A, p.B, q / 14);
        cx.lineTo(sx(g.lon), sy(g.lat));
      }
      cx.stroke();
      var ah = Sim.gcPoint(p.A, p.B, Math.min(1, p.t + 0.01));
      var ang = Math.atan2(sy(ah.lat) - y, sx(ah.lon) - x);
      var pulse = 9 + Math.sin(Date.now() / 320) * 2.5;
      cx.strokeStyle = 'rgba(47,107,255,0.5)'; cx.lineWidth = 1.2;
      cx.beginPath(); cx.arc(x, y, pulse, 0, 6.2832); cx.stroke();
      cx.save(); cx.translate(x, y); cx.rotate(ang);
      cx.fillStyle = '#5b89ff';
      cx.beginPath(); cx.moveTo(8, 0); cx.lineTo(-5.5, 5); cx.lineTo(-2.5, 0); cx.lineTo(-5.5, -5);
      cx.closePath(); cx.fill(); cx.restore();
      cx.fillStyle = '#ecebe6'; cx.font = '600 11px "DM Mono", monospace';
      cx.fillText(f.acId, x + 12, y - 8);
      hits.push({ x: x, y: y, kind: 'mine', f: f });
    });

    el('hudCount').textContent = airborne.toLocaleString('en-GB') + ' aircraft airborne, ';
    el('hudMine').textContent = S.flights.length;
    el('hudClock').textContent = clock(t);
  }

  function resizeMap() {
    if (!cv) return;
    var r = cv.parentElement.getBoundingClientRect();
    W = Math.max(10, r.width); H = Math.max(10, r.height);
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    cx = cv.getContext('2d');
    lightKey = '';
  }

  function wireMap() {
    var drag = null;
    cv.addEventListener('pointerdown', function (e) {
      drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: 0 };
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      view.cx = drag.cx - dx / view.k;
      view.cy = drag.cy + dy / view.k;
      clampView();
    });
    cv.addEventListener('pointerup', function (e) {
      var wasDrag = drag && drag.moved > 5;
      drag = null;
      if (wasDrag) return;
      var r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      var best = null, bd = 16 * 16;
      for (var i = 0; i < hits.length; i++) {
        var h = hits[i], d = (h.x - mx) * (h.x - mx) + (h.y - my) * (h.y - my);
        if (d < bd) { bd = d; best = h; }
      }
      sel = best;
      renderSelection();
    });
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      var r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      var lon = view.cx + (mx - W / 2) / view.k, myy = view.cy - (my - H / 2) / view.k;
      var f = Math.exp(-e.deltaY * 0.0012);
      view.k = Math.max(3.2, Math.min(260, view.k * f));
      view.cx = lon - (mx - W / 2) / view.k;
      view.cy = myy + (my - H / 2) / view.k;
      clampView();
    }, { passive: false });
  }
  function clampView() {
    view.cx = Math.max(-35, Math.min(55, view.cx));
    view.cy = Math.max(mercY(32), Math.min(mercY(70), view.cy));
  }
  function focusOn(lat, lon, k) {
    view.cx = lon; view.cy = mercY(lat); if (k) view.k = k; clampView();
  }

  function renderSelection() {
    var box = el('selBox');
    if (!sel) { box.className = 'selbox'; box.innerHTML = ''; return; }
    var t = Sim.now(), h = '';
    if (sel.kind === 'ai') {
      var c = sel.st.c, name = Sim.aiCarrier(sel.i);
      h = '<button class="x" id="selX" aria-label="Close">×</button>' +
          '<div class="sel-name">' + esc(name) + '</div>' +
          '<div class="sel-sub"><span class="tag">' + esc(c.type.name) + '</span>' +
          '<span class="muted">' + (c.type.seats ? c.type.seats + ' seats' : c.type.cargoT + ' t') + '</span></div>' +
          '<div class="sel-route"><b>' + c.A.city + '</b> <span class="muted">(' + c.A.cc + ')</span> → <b>' + c.B.city + '</b> <span class="muted">(' + c.B.cc + ')</span></div>' +
          '<div class="sel-bar"><div style="width:' + (sel.st.t * 100).toFixed(1) + '%"></div></div>' +
          '<div class="sel-row"><span>Distance</span><b>' + Math.round(c.dist).toLocaleString('en-GB') + ' km</b></div>' +
          '<div class="sel-row"><span>Lands in</span><b>' + dur(sel.st.eta) + '</b></div>' +
          '<div class="sel-note">Another carrier. In a live game this is a real player.</div>';
    } else if (sel.kind === 'other') {
      var of2 = sel.f;
      h = '<button class="x" id="selX" aria-label="Close">\u00d7</button>' +
          '<div class="sel-name">' + esc(of2.carrier) + '</div>' +
          '<div class="sel-sub"><span class="tag">' + esc(of2.type ? of2.type.name : 'Aircraft') + '</span>' +
          '<span class="muted">real player</span></div>' +
          '<div class="sel-route"><b>' + esc(of2.A.city) + '</b> \u2192 <b>' + esc(of2.B.city) + '</b></div>' +
          '<div class="sel-bar"><div style="width:' + (sel.t * 100).toFixed(1) + '%"></div></div>' +
          '<div class="sel-row"><span>Lands in</span><b>' + dur(of2.arriveAt - t) + '</b></div>' +
          '<div class="sel-note">A live carrier on this server, read from aerovia_live_traffic.</div>';
    } else {
      var f = sel.f, p = Sim.flightPos(f, t);
      h = '<button class="x" id="selX" aria-label="Close">×</button>' +
          '<div class="sel-name">' + f.acId + ' <span class="muted">yours</span></div>' +
          '<div class="sel-sub"><span class="tag mine">' + esc(AC_BY_ID[Sim.findAc(S, f.acId).type].name) + '</span></div>' +
          '<div class="sel-route"><b>' + p.A.city + '</b> → <b>' + p.B.city + '</b></div>' +
          '<div class="sel-bar mine"><div style="width:' + (p.t * 100).toFixed(1) + '%"></div></div>' +
          '<div class="sel-row"><span>Pays</span><b class="good">' + money(f.pay - f.cost) + ' net</b></div>' +
          '<div class="sel-row"><span>Lands in</span><b>' + dur(f.arriveAt - t) + '</b></div>';
    }
    box.className = 'selbox show';
    box.innerHTML = h;
    var x = el('selX'); if (x) x.onclick = function () { sel = null; renderSelection(); };
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' })[c]; }); }

  /* ====================================================================
     SLOT BOARD
     ================================================================== */
  function renderBoard() {
    var t = Sim.now();
    var offers = Store.board(t, S.claims);
    var rows = offers.map(function (o) {
      var elig = Sim.availableAircraft(S, o);
      var best = elig.sort(function (a, b) {
        return AC_BY_ID[b.type].ratePerKm - AC_BY_ID[a.type].ratePerKm;
      })[0];
      /* Multiplayer: the server already priced this row against our fleet
         and its figure is the one we will be paid, so show that. We must
         not recompute it here -- a server row carries no load/urgency/
         congestion, and multiplying by those undefineds yields NaN. */
      var payNow, costNow;
      if (Store.isRemote) {
        var payTy = AC_BY_ID[best ? best.type : o.pricedFor];
        payNow  = o.pay;
        costNow = payTy ? Sim.flightCost(S, payTy, o.dist) : 0;
      } else {
        payNow  = best ? Sim.flightPay(S, o, AC_BY_ID[best.type]) : o.pay;
        costNow = best ? Sim.flightCost(S, AC_BY_ID[best.type], o.dist) : 0;
      }
      var chip = o.state === 'mine' ? '<span class="chip mine">Yours</span>'
               : o.state === 'gone' ? '<span class="chip gone">Taken</span>'
               : o.cong > 6 ? '<span class="chip hot">Crowded −' + o.congDrop + '%</span>'
               : o.urgent ? '<span class="chip urg">Rush +45%</span>'
               : '<span class="chip open">Open</span>';
      var sub = o.state === 'gone' ? 'Taken by ' + esc(o.rival)
              : o.cargo ? (o.want.cargoT.toFixed(1) + ' t freight') : (o.want.seats + ' pax');
      var btn = o.state === 'open'
        ? (best ? '<button class="take" data-id="' + o.id + '">Accept</button>'
                : '<button class="take" disabled title="No aircraft free that can reach it">—</button>')
        : '<button class="take" disabled>—</button>';
      return '<tr class="' + (o.state === 'gone' ? 'dim' : '') + '">' +
        '<td class="pair"><b>' + o.A.code + ' → ' + o.B.code + '</b>' +
        '<small>' + esc(o.A.city) + ' to ' + esc(o.B.city) + ' · ' + sub + '</small></td>' +
        '<td class="num">' + o.dist.toLocaleString('en-GB') + ' km</td>' +
        '<td class="num">' + esc(o.want.name) + '</td>' +
        '<td class="num pay">' + money(payNow) + '</td>' +
        '<td class="num ' + (best ? 'good' : 'muted') + '">' + (best ? money(payNow - costNow) : '—') + '</td>' +
        '<td>' + chip + '</td><td class="act">' + btn + '</td></tr>';
    }).join('');

    /* Repainting on a timer swallows clicks: the node you pressed can be
       replaced between mousedown and mouseup. Only touch the DOM when the
       board has actually changed. */
    var sig = offers.map(function (o) { return o.id + o.state; }).join('|') + '#' + S.fleet.length;
    if (sig !== lastBoardSig) {
      lastBoardSig = sig;
      el('boardBody').innerHTML = rows;
      Array.prototype.forEach.call(document.querySelectorAll('#boardBody .take[data-id]'), function (b) {
        b.onclick = function () { doAccept(b.getAttribute('data-id')); };
      });
    }
    el('boardWin').textContent = 'WINDOW ' + Sim.windowOf(t) + ' · ' + clock(t);
    var free = Sim.availableAircraft(S, null).length;
    el('boardFree').textContent = free + ' of ' + S.fleet.length + ' aircraft free';
    Array.prototype.forEach.call(document.querySelectorAll('#boardBody .take[data-id]'), function (b) {
      b.onclick = function () { doAccept(b.getAttribute('data-id')); };
    });
  }
  function doAccept(id) {
    Store.accept(id).then(function (res) {
      var reg = res && res.aircraft ? res.aircraft.id : 'Aircraft';
      toast(reg + ' is away', 'good');
      renderAll();
    }).catch(function (e) { toast(e.message, 'bad'); });
  }

  /* ====================================================================
     HOME AIRPORT
     ================================================================== */
  var lastBoardSig = '';
  var apCv, apCx, selBld = 'office';

  /* The plan is not decoration: each block is sized and lit by the level of
     the building it stands for, and the selected one is outlined. Upgrade
     the fuel farm and you see another tank appear. */
  function drawAirport() {
    if (!apCv) return;
    var r = apCv.parentElement.getBoundingClientRect();
    var w = Math.max(10, r.width), h = Math.max(10, r.height);
    var d = Math.min(2, window.devicePixelRatio || 1);
    apCv.width = w * d; apCv.height = h * d;
    apCv.style.width = w + 'px'; apCv.style.height = h + 'px';
    var g = apCx = apCv.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    var mono = '"DM Mono", monospace';

    g.fillStyle = '#0e1117'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#141d17'; g.fillRect(0, h * 0.10, w, h * 0.86);   // airfield grass

    var L = w * 0.05, R = w * 0.95, span = R - L;

    /* ---- runway ---- */
    var ry = h * 0.17, rh = Math.max(13, h * 0.062);
    g.fillStyle = '#272c35'; g.fillRect(L, ry, span, rh);
    g.strokeStyle = 'rgba(236,235,230,0.5)'; g.lineWidth = 2; g.setLineDash([18, 15]);
    g.beginPath(); g.moveTo(L + 26, ry + rh / 2); g.lineTo(R - 26, ry + rh / 2); g.stroke();
    g.setLineDash([]);
    g.fillStyle = 'rgba(236,235,230,0.55)'; g.font = '600 10px ' + mono;
    g.fillText('09', L + 4, ry + rh + 13); g.fillText('27', R - 18, ry + rh + 13);
    g.fillStyle = 'rgba(255,214,150,0.45)';
    for (var q = 1; q <= 7; q++) g.fillRect(L - 6 - q * 9, ry + rh / 2 - 1, 5, 2);

    /* ---- taxiway ---- */
    var ty = h * 0.335, th2 = Math.max(8, h * 0.032);
    g.fillStyle = '#20252e'; g.fillRect(L + span * 0.06, ty, span * 0.88, th2);
    g.fillStyle = '#20252e';
    g.fillRect(L + span * 0.46, ry + rh, span * 0.055, ty - ry - rh);   // link to runway

    /* ---- apron and stands ---- */
    var ay = h * 0.44, ah = h * 0.235;
    g.fillStyle = '#1b202a'; g.fillRect(L + span * 0.04, ay, span * 0.92, ah);

    var stands = Sim.effect(S, 'stands');
    var shown = Math.min(stands, 16);
    var parked = S.fleet.filter(function (a) { return !Sim.onFlight(S, a.id); });
    var aw = span * 0.92, ax = L + span * 0.04, gap = aw / shown;
    var selG = selBld === 'gates';
    if (selG) {
      g.strokeStyle = '#2f6bff'; g.lineWidth = 1.5;
      g.strokeRect(ax - 2, ay - 2, aw + 4, ah + 4);
    }
    for (var i = 0; i < shown; i++) {
      var x = ax + gap * (i + 0.5);
      g.strokeStyle = 'rgba(236,235,230,0.16)'; g.lineWidth = 1;
      g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(x, ay + 5); g.lineTo(x, ay + ah - 16); g.stroke();
      g.setLineDash([]);
      var ac = parked[i];
      g.textAlign = 'center';
      if (ac) {
        var tyd = AC_BY_ID[ac.type];
        var sc = Math.min(gap * 0.40, 20) * (0.62 + Math.min(1, tyd.speed / 900) * 0.55);
        g.save(); g.translate(x, ay + ah * 0.45);
        g.fillStyle = '#5b89ff';
        g.beginPath();
        g.moveTo(0, -sc * 0.95); g.lineTo(sc * 0.15, -sc * 0.2);
        g.lineTo(sc * 0.95, sc * 0.08); g.lineTo(sc * 0.95, sc * 0.26);
        g.lineTo(sc * 0.13, sc * 0.3); g.lineTo(sc * 0.09, sc * 0.72);
        g.lineTo(sc * 0.4, sc * 0.9); g.lineTo(sc * 0.4, sc * 1.0);
        g.lineTo(0, sc * 0.92); g.lineTo(-sc * 0.4, sc * 1.0);
        g.lineTo(-sc * 0.4, sc * 0.9); g.lineTo(-sc * 0.09, sc * 0.72);
        g.lineTo(-sc * 0.13, sc * 0.3); g.lineTo(-sc * 0.95, sc * 0.26);
        g.lineTo(-sc * 0.95, sc * 0.08); g.lineTo(-sc * 0.15, -sc * 0.2);
        g.closePath(); g.fill(); g.restore();
        g.fillStyle = 'rgba(236,235,230,0.82)'; g.font = '9px ' + mono;
        g.fillText(ac.id, x, ay + ah - 4);
      } else {
        g.fillStyle = 'rgba(236,235,230,0.26)'; g.font = '9px ' + mono;
        g.fillText('0' + (i + 1), x, ay + ah - 4);
      }
      g.textAlign = 'left';
    }

    /* ---- terminal ---- */
    var tby = h * 0.70, tbh = h * 0.07;
    g.fillStyle = '#333b47'; g.fillRect(ax, tby, aw, tbh);
    g.fillStyle = 'rgba(255,214,150,0.7)';
    var wn = Math.floor(aw / 18);
    for (var j = 0; j < wn; j++) g.fillRect(ax + 8 + j * 18, tby + tbh * 0.35, 7, 4);
    g.fillStyle = 'rgba(236,235,230,0.9)'; g.font = '600 11px "Instrument Sans", sans-serif';
    g.textAlign = 'right';
    g.fillText(AIRPORT_BY_CODE[S.home].city + ' \u00b7 ' + S.home, ax + aw - 10, tby + tbh * 0.68);
    g.textAlign = 'left';

    /* ---- the upgradeable buildings, drawn to their level ---- */
    var plots = [
      { id:'office', name:'Office',     col:'#3a4250' },
      { id:'hangar', name:'Hangar',     col:'#39414d' },
      { id:'fuel',   name:'Fuel farm',  col:'#3d3a32' },
      { id:'cargo',  name:'Cargo shed', col:'#36404a' }
    ];
    var by = h * 0.80, bh = h * 0.145, pw = aw / 4;
    plots.forEach(function (p, n) {
      var lv = S.buildings[p.id], max = BLD_BY_ID[p.id].levels.length;
      var frac = lv / max;
      var px = ax + n * pw + 7, pwd = pw - 14;
      var ph = bh * (0.42 + frac * 0.58);
      var py = by + bh - ph;
      g.fillStyle = p.col; g.globalAlpha = 0.45 + frac * 0.55;
      g.fillRect(px, py, pwd, ph);
      g.globalAlpha = 1;

      if (p.id === 'fuel') {                       // tanks, one per level
        g.fillStyle = 'rgba(224,161,51,0.75)';
        for (var tI = 0; tI < lv; tI++) {
          var cxp = px + 11 + tI * 15;
          if (cxp < px + pwd - 7) { g.beginPath(); g.arc(cxp, py + ph * 0.45, 5.5, 0, 6.2832); g.fill(); }
        }
      } else {                                      // lit windows, more per level
        g.fillStyle = 'rgba(255,214,150,' + (0.35 + frac * 0.5) + ')';
        var rowsN = Math.min(3, lv), perRow = Math.max(2, Math.floor(pwd / 15));
        for (var rr = 0; rr < rowsN; rr++)
          for (var cc2 = 0; cc2 < perRow; cc2++)
            g.fillRect(px + 7 + cc2 * 14, py + 8 + rr * 11, 6, 4);
      }
      if (selBld === p.id) {
        g.strokeStyle = '#2f6bff'; g.lineWidth = 1.5;
        g.strokeRect(px - 2, py - 2, pwd + 4, ph + 4);
      }
      g.fillStyle = selBld === p.id ? '#8aa9ff' : 'rgba(236,235,230,0.6)';
      g.font = '9.5px ' + mono;
      g.fillText(p.name + ' ' + lv, px, by + bh + 12);
    });
  }

  function renderDepot() {
    var lvl = Sim.levelOf(S.xp);
    el('bldList').innerHTML = BUILDINGS.map(function (b) {
      var cur = S.buildings[b.id], max = b.levels.length;
      var pips = '';
      for (var i = 0; i < max; i++) pips += '<i class="' + (i < cur ? 'on' : '') + '"></i>';
      return '<button class="bld' + (b.id === selBld ? ' sel' : '') + '" data-b="' + b.id + '">' +
             '<span>' + b.name + '</span><span class="pips">' + pips + '</span></button>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('#bldList .bld'), function (btn) {
      btn.onclick = function () { selBld = btn.getAttribute('data-b'); renderDepot(); };
    });

    var b = BLD_BY_ID[selBld], cur = S.buildings[selBld];
    var rows = b.levels.map(function (L, i) {
      var n = i + 1;
      var state = n < cur ? 'done' : n === cur ? 'current' : 'future';
      var right = n === cur ? '<span class="cur">CURRENT</span>'
        : n > cur ? '<span class="cost">' + (L.cost ? money(L.cost) : '—') + '</span>' +
                    '<span class="gate">FROM LEVEL ' + L.gate + '</span>'
        : '';
      return '<li class="' + state + '"><i>' + String(n).padStart(2, '0') + '</i>' +
             '<span class="lab">' + L.label + '</span><span class="rt">' + right + '</span></li>';
    }).join('');

    var next = b.levels[cur];
    var can = next && lvl >= next.gate && S.cash >= next.cost;
    var why = !next ? 'Top level reached'
      : lvl < next.gate ? 'Needs level ' + next.gate
      : S.cash < next.cost ? 'Needs ' + money(next.cost)
      : 'Upgrade for ' + money(next.cost);

    el('bldDetail').innerHTML =
      '<div class="eyebrow">BUILDING</div>' +
      '<h2>' + b.name + '</h2>' +
      '<div class="lvline"><span class="bar"><i style="width:' + (cur / b.levels.length * 100) + '%"></i></span>' +
      '<span class="muted">Level ' + cur + ' / ' + b.levels.length + '</span></div>' +
      '<p>' + b.blurb + '</p>' +
      '<ul class="levels">' + rows + '</ul>' +
      '<button class="btn accent wide" id="upBtn"' + (can ? '' : ' disabled') + '>' + why + '</button>';
    var ub = el('upBtn');
    if (ub && can) ub.onclick = function () {
      Store.upgrade(selBld).then(function () {
        toast(b.name + ' upgraded to level ' + S.buildings[selBld], 'good'); renderAll();
      }).catch(function (e) { toast(e.message, 'bad'); });
    };
    drawAirport();
  }

  /* ====================================================================
     FLEET
     ================================================================== */
  function renderFleet() {
    var t = Sim.now(), lvl = Sim.levelOf(S.xp);
    el('fleetBody').innerHTML = S.fleet.map(function (a) {
      var ty = AC_BY_ID[a.type], f = Sim.onFlight(S, a.id);
      var status = f ? '<span class="chip mine">' + f.from + ' → ' + f.to + ' · ' + dur(f.arriveAt - t) + '</span>'
        : a.freeAt > t ? '<span class="chip hot">Turnaround ' + dur(a.freeAt - t) + '</span>'
        : '<span class="chip open">Ready at ' + (a.at || S.home) + '</span>';
      return '<tr><td class="pair"><b>' + a.id + '</b><small>' + ty.name + ' · ' + ty.cls + '</small></td>' +
             '<td class="num">' + (ty.seats ? ty.seats + ' seats' : ty.cargoT + ' t') + '</td>' +
             '<td class="num">' + ty.speed + ' km/h</td>' +
             '<td class="num">' + ty.range.toLocaleString('en-GB') + ' km</td>' +
             '<td>' + status + '</td></tr>';
    }).join('');
    el('fleetCount').textContent = S.fleet.length + ' / ' + Sim.effect(S, 'stands') + ' stands used';

    el('marketBody').innerHTML = AIRCRAFT.map(function (ty) {
      var locked = lvl < ty.minLevel, poor = S.cash < ty.price;
      var noStand = S.fleet.length >= Sim.effect(S, 'stands');
      var label = locked ? 'Level ' + ty.minLevel : noStand ? 'No stand' : poor ? money(ty.price) : 'Buy ' + money(ty.price);
      return '<tr><td class="pair"><b>' + ty.name + '</b><small>' + ty.cls + ' · ' +
             (ty.seats ? ty.seats + ' seats' : ty.cargoT + ' t') + '</small></td>' +
             '<td class="num">' + ty.speed + ' km/h</td>' +
             '<td class="num">' + ty.range.toLocaleString('en-GB') + ' km</td>' +
             '<td class="num">' + (ty.ratePerKm - ty.burnPerKm).toFixed(2) + ' /km</td>' +
             '<td class="num">' + money(ty.price) + '</td>' +
             '<td class="act"><button class="take" data-t="' + ty.id + '"' +
             (locked || poor || noStand ? ' disabled' : '') + '>' + label + '</button></td></tr>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('#marketBody .take[data-t]'), function (b) {
      b.onclick = function () {
        Store.buy(b.getAttribute('data-t')).then(function () {
          toast('Aircraft delivered to ' + S.home, 'good'); renderAll();
        }).catch(function (e) { toast(e.message, 'bad'); });
      };
    });
  }

  /* ====================================================================
     CHROME
     ================================================================== */
  function renderHeader() {
    var lvl = Sim.levelOf(S.xp);
    var maxed = lvl >= Sim.MAX_LEVEL;
    var cur = Sim.xpForLevel(lvl), nxt = Sim.xpForLevel(lvl + 1);
    var pct = maxed ? 100 : Math.max(0, Math.min(100, (S.xp - cur) / (nxt - cur) * 100));
    el('hCash').textContent = money(S.cash);
    el('hLevel').textContent = lvl;
    el('hXpBar').style.width = pct + '%';
    el('hXpTxt').textContent = maxed ? 'Top level'
      : Math.round(S.xp).toLocaleString('en-GB') + ' / ' + nxt.toLocaleString('en-GB') + ' XP';
    el('hNet').textContent = money(S.cash + S.fleet.reduce(function (s, a) { return s + AC_BY_ID[a.type].price * 0.8; }, 0));
  }
  function renderStrip() {
    var t = Sim.now();
    if (!S.flights.length) {
      el('stripBody').innerHTML = '<span class="muted">Nothing in the air. Take a slot from the board.</span>';
      return;
    }
    el('stripBody').innerHTML = S.flights.slice().sort(function (a, b) { return a.arriveAt - b.arriveAt; })
      .map(function (f) {
        var p = Math.max(0, Math.min(1, (t - f.departAt) / (f.arriveAt - f.departAt)));
        return '<button class="trip" data-ac="' + f.acId + '"><span class="reg">' + f.acId + '</span>' +
          '<span class="rt">' + f.from + ' → ' + f.to + '</span>' +
          '<span class="pb"><i style="width:' + (p * 100).toFixed(1) + '%"></i></span>' +
          '<span class="eta">' + dur(f.arriveAt - t) + '</span>' +
          '<span class="amt good">+' + money(f.pay - f.cost) + '</span></button>';
      }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('#stripBody .trip'), function (b) {
      b.onclick = function () {
        var f = Sim.onFlight(S, b.getAttribute('data-ac'));
        if (!f) return;
        setMode('map');
        var p = Sim.flightPos(f, Sim.now());
        focusOn(p.lat, p.lon, 34);
        sel = { kind: 'mine', f: f }; renderSelection();
      };
    });
  }
  function setMode(m) {
    mode = m;
    ['map', 'board', 'depot', 'fleet'].forEach(function (v) {
      el('view-' + v).hidden = (v !== m);
      var tb = el('tab-' + v);
      if (tb) { tb.classList.toggle('on', v === m); tb.setAttribute('aria-selected', v === m); }
    });
    if (m === 'map') { resizeMap(); }
    if (m === 'depot') drawAirport();
    renderAll();
  }
  function renderAll() {
    renderHeader(); renderStrip();
    if (mode === 'board') renderBoard();
    if (mode === 'depot') renderDepot();
    if (mode === 'fleet') renderFleet();
    if (Store.mode === 'local') Sim.save(S);
  }

  /* ---- welcome back ---- */
  function showCatchUp(gapMs, events) {
    var earned = events.reduce(function (s, e) { return s + (e.amount || 0); }, 0);
    if (events.length === 0 || gapMs < 25000) return;
    var byS = events.filter(function (e) { return e.by === 'scheduler'; }).length;
    el('cuBody').innerHTML =
      '<p>You were away <b>' + Math.round(gapMs / 60000) + ' real minutes</b>, which is <b>' +
      Math.round(gapMs * Sim.TIME_SCALE / 3600000) + ' hours</b> in Aerovia.</p>' +
      '<div class="cu-grid">' +
      '<div><span>' + events.length + '</span>flights landed</div>' +
      '<div><span class="good">' + money(earned) + '</span>earned</div>' +
      '<div><span>' + byS + '</span>flown by schedulers</div></div>' +
      '<p class="muted small">Nothing ran while you were gone. Arrival times were already written down when each flight departed, so the game simply read the clock and applied what was due.</p>';
    el('catchup').hidden = false;
  }

  /* ====================================================================
     ACCOUNT
     ================================================================== */
  /* Shows who you are, and nags a guest -- gently, once they have
     something worth losing rather than the moment they arrive. */
  function wireAccount() {
    if (!Store.isRemote) return;
    var box = el('acct');
    box.hidden = false;
    el('acctOut').onclick = function () {
      Store.auth.signOut().then(function () { location.reload(); });
    };
    el('acctClaim').onclick = function () { Auth.openClaim(); };

    Store.auth.user().then(function (u) {
      if (!u) return;
      var guest = !!u.is_anonymous;
      el('acctWho').textContent = guest ? 'Guest' : (u.email || 'Signed in');
      el('acctWho').classList.toggle('guest', guest);
      el('acctClaim').hidden = !guest;
      if (guest) el('acctWho').title =
        'This airline lives on the server but only this browser can reach it. ' +
        'Save it to sign in from anywhere.';
    });
  }

  /* ====================================================================
     BOOT
     ================================================================== */
  function begin() {
    return Store.init().then(function (state) {
      S = state;
      var gap = Store.mode === 'local' ? Sim.now() - (S.seenAt || Sim.now()) : 0;
      return Store.settle().then(function (events) { startUp(gap, events); });
    });
  }

  function boot() {
    /* Single player has nobody to be, so it starts straight away.
       Multiplayer asks who you are first; Auth.start calls us back once
       there is both a session and an airline. */
    var first = Store.isRemote
      ? new Promise(function (go) { Auth.start(go); }).then(begin)
      : begin();
    first.catch(function (e) {
      document.body.innerHTML =
        '<div class="modal"><div class="card"><div class="eyebrow">COULD NOT START</div>' +
        '<h2>Backend unreachable</h2><p>' + esc(e.message) + '</p>' +
        '<p class="small muted">Remove the Supabase settings from index.html to play ' +
        'the single-player build, which needs no server.</p></div></div>';
    });
  }

  function startUp(gap, events) {
    cv = el('map'); apCv = el('apron');
    buildLights();
    resizeMap(); wireMap();
    focusOn(50.5, 12, 14);

    ['map', 'board', 'depot', 'fleet'].forEach(function (v) {
      el('tab-' + v).onclick = function () { setMode(v); };
    });
    el('cuClose').onclick = function () { el('catchup').hidden = true; };
    if (Store.mode !== 'local') el('resetBtn').hidden = true;
    wireAccount();
    el('resetBtn').onclick = function () {
      if (!el('resetBtn').dataset.armed) {
        el('resetBtn').dataset.armed = '1';
        el('resetBtn').textContent = 'Sure? Click again';
        setTimeout(function () {
          var b = el('resetBtn'); if (b) { delete b.dataset.armed; b.textContent = 'Reset airline'; }
        }, 3000);
        return;
      }
      Sim.reset(); location.reload();
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-layer]'), function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-layer');
        layers[k] = !layers[k];
        b.classList.toggle('off', !layers[k]);
        lightKey = '';
      };
    });
    window.addEventListener('resize', function () { resizeMap(); if (mode === 'depot') drawAirport(); });

    setMode('map');
    showCatchUp(gap, events);

    var lastResolve = 0, lastBoard = 0, lastChrome = 0;
    (function loop() {
      var n = Date.now();
      if (mode === 'map') { drawMap(); if (sel) renderSelection(); }
      if (n - lastResolve > (Store.mode === 'local' ? 1000 : 4000)) {
        lastResolve = n;
        Store.settle().then(function (ev) {
          if (ev && ev.length) {
            ev.forEach(function (e) {
              if (e.by === 'you') toast(e.text + ', ' + money(e.amount), 'good');
            });
            renderAll();
          }
        }).catch(function () {});
      }
      if (n - lastChrome > 500) { lastChrome = n; renderHeader(); renderStrip(); }
      if (mode === 'board' && n - lastBoard > 2000) { lastBoard = n; renderBoard(); }
      if (mode === 'fleet' && n - lastBoard > 1000) { lastBoard = n; renderFleet(); }
      requestAnimationFrame(loop);
    })();
  }

  return { boot: boot };
})();
