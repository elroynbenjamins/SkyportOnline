/* ========================================================================
   world.js — the world map underneath everything else.

   Projection, panning and zooming, coastlines and city lights. The live
   map and the pick-your-city screen are both one of these with their own
   things drawn on top. Coastlines come from land.js.
   ===================================================================== */

var World = (function () {
  'use strict';
  var RAD = Math.PI / 180;
  function mercY(lat) { return Math.log(Math.tan(Math.PI / 4 + Math.max(-84, Math.min(84, lat)) * RAD / 2)) / RAD; }
  function invMercY(y) { return (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD; }
  /* the short way round: any difference in longitude as -180..180 */
  function wrap(d) { return ((d + 180) % 360 + 360) % 360 - 180; }
  var TOP = mercY(81), BOT = mercY(-57);

  /* The sun, from the game clock: how high it stands, as a sine. The date
     counts too, so a polar winter is dark at noon. */
  function sun(t) {
    var d = -23.44 * Math.cos((t - Date.UTC(2030, 11, 22)) / 86400000 / 365.25 * 2 * Math.PI) * RAD;
    return { s: Math.sin(d), c: Math.cos(d), lon: 180 - (t / 3600000 % 24) * 15 };
  }
  function sunAlt(t, lat, lon) {
    var u = sun(t);
    return Math.sin(lat * RAD) * u.s + Math.cos(lat * RAD) * u.c * Math.cos((lon - u.lon) * RAD);
  }
  var sky = 'real';                       // or the player wants it always 'day' or 'night'
  function setSky(v) { sky = v; }
  function dark(t, lat, lon) { return sky === 'real' ? sunAlt(t, lat, lon) < -0.04 : sky === 'night'; }

  /* Coastlines as one path in map units, so the canvas can scale it. */
  var paths = {};
  function land(which) {
    if (paths[which]) return paths[which];
    var p = new Path2D();
    LAND[which].forEach(function (r) {
      var x = 0, y = 0;
      for (var i = 0; i < r.length; i += 2) {
        x += r[i]; y += r[i + 1];
        if (i) p.lineTo(x / 100, -mercY(y / 100)); else p.moveTo(x / 100, -mercY(y / 100));
      }
      p.closePath();
    });
    return (paths[which] = p);
  }

  /* City lights: a tight core and a wide halo round every airport. */
  var lights = null;
  function buildLights() {
    lights = [];
    AIRPORTS.forEach(function (a, i) {
      var n = Math.round(a.w * a.w * 4.2), spread = 0.16 + a.w * 0.042;
      for (var j = 0; j < n; j++) {
        /* Independent draws per axis, or the halo collapses onto a diagonal. */
        var s1 = Sim.rnd2(i * 7919 + 1, j * 31 + 1), s2 = Sim.rnd2(i * 104729 + 3, j * 17 + 5);
        var s3 = Sim.rnd2(i * 1299721 + 7, j * 13 + 9), s4 = Sim.rnd2(i * 2654435 + 11, j * 29 + 3);
        var rad = Math.pow(s3, 2.2) * spread * 4.2, th = s4 * 6.28318;
        lights.push([a.lon + (s1 - 0.5) * spread * 1.1 + Math.cos(th) * rad * 1.6,
                     mercY(a.lat + (s2 - 0.5) * spread * 0.8 + Math.sin(th) * rad),
                     0.3 + Sim.rnd2(i * 40503 + 13, j * 23 + 7) * 0.7]);
      }
    });
  }

  function create(canvas, onTap) {
    var canvases = [0, 0, 0, 0].map(function () { return document.createElement('canvas'); });
    var day = canvases[0], night = canvases[1], dusk = canvases[2], mask = canvases[3], baseKey = '', duskAt = 0, dpr = 1, CELL = 8;
    var w = { W: 0, H: 0, pad: { l: 0, r: 0, t: 0, b: 0 }, cx: 10, cy: mercY(30), k: 4, g: null };

    w.sx = function (lon) { return wrap(lon - w.cx) * w.k + w.W / 2; };
    w.sy = function (lat) { return (w.cy - mercY(lat)) * w.k + w.H / 2; };
    /* never zoomed out past one whole world, so nothing is seen twice */
    w.minK = function () { return Math.max(w.W / 360, w.H / (TOP - BOT)); };

    function clamp() {
      w.k = Math.max(w.minK(), Math.min(260, w.k));
      w.cx = wrap(w.cx);
      var half = w.H / 2 / w.k;
      w.cy = Math.max(BOT + half, Math.min(TOP - half, w.cy));
    }
    function zoomAt(mx, my, f) {
      var lon = w.cx + (mx - w.W / 2) / w.k, y = w.cy - (my - w.H / 2) / w.k;
      w.k = Math.max(w.minK(), Math.min(260, w.k * f));
      w.cx = lon - (mx - w.W / 2) / w.k; w.cy = y + (my - w.H / 2) / w.k;
      clamp();
    }
    w.focus = function (lat, lon, k) { w.cx = lon; w.cy = mercY(lat); if (k) w.k = k; clamp(); };
    w.zoom = function (f) { zoomAt((w.W + w.pad.l - w.pad.r) / 2, (w.H + w.pad.t - w.pad.b) / 2, f); };
    /* show all of these points in the part no panel covers */
    w.fit = function (pts, most) {
      var ref = pts[0].lon, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      pts.forEach(function (p) {
        var x = wrap(p.lon - ref), y = mercY(p.lat);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      });
      var p = w.pad, wide = Math.max(60, w.W - p.l - p.r), tall = Math.max(60, w.H - p.t - p.b);
      w.k = Math.max(w.minK(), Math.min(most || 40, wide / (x1 - x0 + 0.5), tall / (y1 - y0 + 0.5)));
      w.cx = ref + (x0 + x1) / 2 - (p.l - p.r) / 2 / w.k; w.cy = (y0 + y1) / 2 + (p.t - p.b) / 2 / w.k;
      clamp();
    };
    w.whole = function (lon) { w.k = 0; w.focus(30, lon == null ? w.cx : lon); };

    w.resize = function () {
      var r = canvas.parentElement.getBoundingClientRect();
      w.W = Math.max(10, r.width); w.H = Math.max(10, r.height); dpr = Math.min(2, window.devicePixelRatio || 1);
      [canvas, day, night, dusk].forEach(function (c) { c.width = w.W * dpr; c.height = w.H * dpr; });
      mask.width = Math.ceil(w.W / CELL) + 1; mask.height = Math.ceil(w.H / CELL) + 1;
      canvas.style.width = w.W + 'px'; canvas.style.height = w.H + 'px';
      w.g = canvas.getContext('2d'); baseKey = ''; clamp();
    };

    /* The world by day and the world by night are each drawn once and kept
       until the view moves. The shadow between them moves on by itself. */
    function paint(c, sea, ground, coast, lit) {
      var g = c.getContext('2d'), p = land(w.k < 7 ? 'far' : 'near');
      var each = function (fn) {                       // the world, and its neighbours across the date line
        [-360, 0, 360].forEach(function (o) {
          var x = (o - w.cx) * w.k + w.W / 2;
          if (x - 200 * w.k > w.W || x + 200 * w.k < 0) return;
          g.setTransform(dpr * w.k, 0, 0, dpr * w.k, dpr * x, dpr * (w.cy * w.k + w.H / 2));
          fn();
        });
      };
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, c.width, c.height);
      each(function () { g.fillStyle = ground; g.fill(p); });
      if (lit) {                                       // painted onto land only, never out at sea
        if (!lights) buildLights();
        g.globalCompositeOperation = 'source-atop'; g.setTransform(dpr, 0, 0, dpr, 0, 0);
        var size = w.k < 9 ? 1.2 : w.k < 22 ? 1.6 : 2.4;
        for (var i = 0; i < lights.length; i++) {
          var L = lights[i], x = w.sx(L[0]), y = (w.cy - L[1]) * w.k + w.H / 2;
          if (x < -4 || y < -4 || x > w.W + 4 || y > w.H + 4) continue;
          g.fillStyle = 'rgba(255,212,128,' + (w.k < 9 ? 0.15 + L[2] * 0.45 : 0.2 + L[2] * 0.6) + ')';
          g.fillRect(x, y, size, size);
        }
      }
      g.globalCompositeOperation = 'destination-over';
      each(function () { g.lineWidth = 5 / w.k; g.lineJoin = 'round'; g.strokeStyle = coast; g.stroke(p); });   // shallows
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = sea; g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = 'source-over';
    }
    function shade(t) {
      var m = mask.getContext('2d'), d = m.createImageData(mask.width, mask.height), u = sun(t), cols = [], n = 3;
      for (var i = 0; i < mask.width; i++) cols.push(Math.cos((w.cx + (i * CELL - w.W / 2) / w.k - u.lon) * RAD) * u.c);
      for (var j = 0; j < mask.height; j++) {
        var la = invMercY(w.cy - (j * CELL - w.H / 2) / w.k) * RAD, s = Math.sin(la) * u.s, c = Math.cos(la);
        for (i = 0; i < mask.width; i++, n += 4) {
          var v = Math.max(0, Math.min(1, (0.07 - s - c * cols[i]) / 0.26)); d.data[n] = v * v * (3 - 2 * v) * 255;
        }
      }
      m.putImageData(d, 0, 0);
      var g = dusk.getContext('2d');
      g.globalCompositeOperation = 'copy'; g.drawImage(night, 0, 0);
      g.globalCompositeOperation = 'destination-in'; g.imageSmoothingEnabled = true;
      g.drawImage(mask, -CELL / 2 * dpr, -CELL / 2 * dpr, mask.width * CELL * dpr, mask.height * CELL * dpr);
    }
    w.draw = function (lit, t) {
      var key = [w.cx.toFixed(3), w.cy.toFixed(3), w.k.toFixed(3), lit].join(), now = Date.now();
      if (key !== baseKey) {
        baseKey = key; duskAt = 0;
        paint(day, '#a9d3e6', '#e9edda', '#bfe0ec'); paint(night, '#16294a', '#2c4365', '#1d3458', lit);
      }
      if (sky === 'real' && now - duskAt > 200) { duskAt = now; shade(t); }
      w.g.setTransform(dpr, 0, 0, dpr, 0, 0);
      w.g.drawImage(sky === 'night' ? night : day, 0, 0, w.W, w.H); if (sky === 'real') w.g.drawImage(dusk, 0, 0, w.W, w.H);
      taken = [];
      return w.g;
    };

    /* Is there room for a label here? First come, first served, per frame. */
    var taken = [];
    w.room = function (x, y, wide, force) {
      var hit = taken.some(function (b) { return x < b[0] + b[2] && x + wide > b[0] && Math.abs(y - b[1]) < 14; });
      if (hit && !force) return false;
      taken.push([x, y, wide]); return true;
    };

    /* A great-circle arc, kept in one piece across the date line and hung
       on the copy of the world where the aircraft itself is drawn. */
    w.arc = function (pts, t, lonNow) { w.trace(pts, t, lonNow); w.g.stroke(); };
    w.trace = function (pts, t, lonNow) {
      var lon = [pts[0].lon];
      for (var i = 1; i < pts.length; i++) lon.push(lon[i - 1] + wrap(pts[i].lon - lon[i - 1]));
      var near = lon[Math.round(t * (pts.length - 1))], here = w.cx + wrap(lonNow - w.cx);
      var off = Math.round((here - near) / 360) * 360;
      w.g.beginPath();
      for (i = 0; i < pts.length; i++) {
        var x = (lon[i] + off - w.cx) * w.k + w.W / 2, y = w.sy(pts[i].lat);
        if (i) w.g.lineTo(x, y); else w.g.moveTo(x, y);
      }
    };

    /* ---- mouse, touch and wheel ---- */
    var ps = {}, moved = 0;
    var xy = function (e) { var r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', function (e) {
      if (!Object.keys(ps).length) moved = 0;
      ps[e.pointerId] = xy(e);
      try { canvas.setPointerCapture(e.pointerId); } catch (x) { /* already released */ }
    });
    canvas.addEventListener('pointermove', function (e) {
      var o = ps[e.pointerId], n = xy(e), ids = Object.keys(ps);
      if (!o) return;
      var dx = n[0] - o[0], dy = n[1] - o[1];
      moved += Math.abs(dx) + Math.abs(dy);
      if (ids.length === 2) {
        var z = ps[ids[0] === String(e.pointerId) ? ids[1] : ids[0]];
        zoomAt((n[0] + z[0]) / 2, (n[1] + z[1]) / 2, Math.hypot(n[0] - z[0], n[1] - z[1]) / (Math.hypot(o[0] - z[0], o[1] - z[1]) || 1));
        dx /= 2; dy /= 2;
      }
      w.cx -= dx / w.k; w.cy += dy / w.k; clamp();
      ps[e.pointerId] = n;
    });
    canvas.addEventListener('pointerup', function (e) {
      var n = xy(e); if (ps[e.pointerId] && moved < 6) onTap(n[0], n[1]);
      delete ps[e.pointerId];
    });
    canvas.addEventListener('pointercancel', function (e) { delete ps[e.pointerId]; });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault(); var n = xy(e); zoomAt(n[0], n[1], Math.exp(-e.deltaY * 0.0012));
    }, { passive: false });
    return w;
  }

  return { create: create, wrap: wrap, sunAlt: sunAlt, dark: dark, setSky: setSky };
})();
