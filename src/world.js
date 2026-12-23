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

  /* Coastlines in map units, with no more detail than the zoom can show. */
  var DETAIL = [[5, 'far', 0.07], [7, 'far', 0.03], [14, 'near', 0.03], [40, 'near', 0.01], [1e9, 'near', 0]], rings = {};
  function land(k) {
    var n = 0; while (k >= DETAIL[n][0]) n++;
    if (rings[n]) return rings[n];
    var tol = DETAIL[n][2];
    return (rings[n] = LAND[DETAIL[n][1]].map(function (r) {
      var x = 0, y = 0, all = [], few = [], b = [1e9, -1e9, 1e9, -1e9];
      for (var i = 0; i < r.length; i += 2) {
        x += r[i]; y += r[i + 1];
        var X = x / 100, Y = mercY(y / 100), l = few.length;
        b[0] = Math.min(b[0], X); b[1] = Math.max(b[1], X); b[2] = Math.min(b[2], Y); b[3] = Math.max(b[3], Y);
        all.push(X, Y);
        if (!l || Math.abs(few[l - 2] - X) + Math.abs(few[l - 1] - Y) >= tol) few.push(X, Y);
      }
      return { p: new Float32Array(few.length < 8 ? all : few), b: b };
    }));
  }

  var globe = {};                         // one small picture of the whole world, by day and by night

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
        var glow = Math.ceil(Sim.rnd2(i * 40503 + 13, j * 23 + 7) * 8) / 8;
        lights.push([a.lon + (s1 - 0.5) * spread * 1.1 + Math.cos(th) * rad * 1.6,
                     mercY(a.lat + (s2 - 0.5) * spread * 0.8 + Math.sin(th) * rad),
                     0.3 + glow * 0.7]);
      }
    });
    lights.sort(function (a, b) { return a[2] - b[2]; });           // same colour together paints faster
  }

  function create(canvas, onTap) {
    var make = function () { return document.createElement('canvas'); };
    var dusk = make(), mask = make(), duskAt = 0, dpr = 1, CELL = 8;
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
    w.focus = function (lat, lon, k) { still(); w.cx = lon; w.cy = mercY(lat); if (k) w.k = k; clamp(); };
    w.zoom = function (f) { ease((w.W + w.pad.l - w.pad.r) / 2, (w.H + w.pad.t - w.pad.b) / 2, f); };
    /* show all of these points in the part no panel covers */
    w.fit = function (pts, most) {
      still();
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

    /* Movement that carries on by itself: a drag glides to a stop, a turn of
       the wheel zooms in over a few frames. Both go by the time passed. */
    var glide = null, zooming = null, stepAt = 0, movedAt = 0, calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    function still() { glide = zooming = null; }
    function ease(x, y, f) {
      if (calm.matches) { zoomAt(x, y, f); return; }
      glide = null; zooming = { x: x, y: y, left: Math.log(f) + (zooming ? zooming.left : 0) };
    }
    function step(now) {
      var dt = Math.min(150, now - stepAt), q; stepAt = now;
      if (zooming) {
        q = Math.abs(zooming.left) < 0.004 ? zooming.left : zooming.left * (1 - Math.exp(-dt / 55));
        zoomAt(zooming.x, zooming.y, Math.exp(q)); zooming.left -= q;
        if (!zooming.left) zooming = null;
      }
      if (glide) {
        q = Math.exp(-dt / 190);
        w.cx -= glide.x * 190 * (1 - q) / w.k; w.cy += glide.y * 190 * (1 - q) / w.k; clamp();
        glide.x *= q; glide.y *= q;
        if (Math.hypot(glide.x, glide.y) < 0.02) glide = null;
      }
    }
    w.moving = function () { return Object.keys(ps).length > 0 || performance.now() - movedAt < 150; };

    w.resize = function () {
      var r = canvas.parentElement.getBoundingClientRect();
      w.W = Math.max(10, r.width); w.H = Math.max(10, r.height); dpr = Math.min(2, window.devicePixelRatio || 1);
      [canvas, dusk].forEach(function (c) { c.width = w.W * dpr; c.height = w.H * dpr; });
      mask.width = Math.ceil(w.W / CELL) + 1; mask.height = Math.ceil(w.H / CELL) + 1;
      canvas.style.width = w.W + 'px'; canvas.style.height = w.H + 'px';
      w.g = canvas.getContext('2d'); day = night = job = null; duskAt = 0; clamp();
    };

    /* The world by day and the world by night are each painted once, a little
       larger than the screen, and then slid about. A new one is painted out of
       sight, a bit per frame, so a drag never waits for it; a small picture of
       the whole world fills in wherever the old one falls short. */
    var EDGE = 160, spare = make(), job = null, day = null, night = null;
    var DAY = { sea: '#a9d3e6', ground: '#e9edda', coast: '#bfe0ec' }, NIGHT = { sea: '#16294a', ground: '#2c4365', coast: '#1d3458' };

    function paint(c, v, look, lit, dpr) { begin(c, v, look, lit, dpr); while (!v.more(1e9)) { /* all at once */ } return v; }
    function begin(c, v, look, lit, dpr) {             // v: the part of the world to show
      var g = c.getContext('2d'), kx = v.k;
      c.width = Math.round(v.W * dpr); c.height = Math.round(v.H * dpr);          // also wipes it
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      var each = function (fn) {                       // the world, and its neighbours across the date line
        [-360, 0, 360].forEach(function (o) {
          var x = (o - v.cx) * kx + v.W / 2;
          if (x - 200 * kx < v.W && x + 200 * kx > 0) fn(x);
        });
      };
      var y0 = v.cy * kx + v.H / 2, coast = new Path2D();
      each(function (x0) {
        land(kx).forEach(function (r) {
          var b = r.b, p = r.p;
          if (x0 + b[1] * kx < -9 || x0 + b[0] * kx > v.W + 9 || y0 - b[2] * kx < -9 || y0 - b[3] * kx > v.H + 9) return;
          coast.moveTo(x0 + p[0] * kx, y0 - p[1] * kx);
          for (var i = 2; i < p.length; i += 2) coast.lineTo(x0 + p[i] * kx, y0 - p[i + 1] * kx);
          coast.closePath();
        });
      });
      v.c = c; v.lit = lit; v.look = look;
      if (lit && !lights) buildLights();
      var at = 0, part = 0, worlds = []; each(function (x0) { worlds.push(x0); });
      /* paints the next part, or up to this many more lights, and says whether that was all */
      v.more = function (most) {
        if (!part) { part = 1; g.fillStyle = look.ground; g.fill(coast); return false; }
        if (!lit || at >= lights.length) {             // the sea goes in last, underneath
          g.globalCompositeOperation = 'destination-over';
          g.lineWidth = 5; g.lineJoin = 'bevel'; g.strokeStyle = look.coast; g.stroke(coast);     // shallows
          g.fillStyle = look.sea; g.fillRect(0, 0, v.W, v.H);
          return true;
        }
        var size = kx < 9 ? 1.2 : kx < 22 ? 1.6 : 2.4, was = 0;
        g.globalCompositeOperation = 'source-atop';    // on land only, never out at sea
        for (; at < lights.length && most > 0; at++) {
          var L = lights[at], y = y0 - L[1] * kx;
          if (y < -4 || y > v.H + 4) continue;
          for (var i = 0; i < worlds.length; i++) {
            var x = worlds[i] + L[0] * kx;
            if (x < -4 || x > v.W + 4) continue;
            if (L[2] !== was) { was = L[2]; g.fillStyle = 'rgba(255,212,128,' + (kx < 9 ? 0.15 + was * 0.45 : 0.2 + was * 0.6) + ')'; }
            g.fillRect(x, y, size, size); most--;
          }
        }
        return false;
      };
    }
    /* how far this picture still reaches past the screen, in pixels of the screen */
    function reach(v) {
      var s = w.k / v.k;
      return Math.min(v.W * s / 2 - w.W / 2 - Math.abs(wrap(v.cx - w.cx)) * w.k, v.H * s / 2 - w.H / 2 - Math.abs(v.cy - w.cy) * w.k);
    }
    function view() { return { cx: w.cx, cy: w.cy, k: w.k, W: Math.round(w.W) + EDGE * 2, H: Math.round(w.H) + EDGE * 2 }; }
    function small() { return { cx: 0, cy: (TOP + BOT) / 2, k: 4, W: 1440, H: Math.ceil((TOP - BOT) * 4), whole: true }; }
    function swap(v) {
      if (v.whole) { globe[v.look === DAY ? 'day' : 'night'] = v; job = null; return; }
      if (v.look === DAY) { spare = day ? day.c : make(); day = v; } else { spare = night ? night.c : make(); night = v; duskAt = 0; }
      job = null;
    }
    function due(v, lit, now) {                        // 2: cannot wait, 1: when there is time
      if (!v || v.lit !== lit) return 2;
      var s = w.k / v.k;
      if (now - movedAt > 110) return s !== 1 || reach(v) < 0 ? 1 : 0;
      return s > 1.7 || s < 0.75 || reach(v) < (s === 1 ? 90 : -60) ? 1 : 0;
    }
    function lay(g, v, look, lit) {
      var s = w.k / v.k, x = wrap(v.cx - w.cx) * w.k + w.W / 2 - v.W * s / 2, y = (w.cy - v.cy) * w.k + w.H / 2 - v.H * s / 2;
      if (reach(v) < 0) {
        var o = look === DAY ? 'day' : 'night', e = globe[o];
        if (!e || e.lit !== lit) e = globe[o] = paint(make(), small(), look, lit, 1);
        var q = w.k / 4, left = wrap(-w.cx) * w.k + w.W / 2 - 720 * q, top = (w.cy - e.cy) * w.k + w.H / 2 - e.H * q / 2;
        [-1440 * q, 0, 1440 * q].forEach(function (o) { if (left + o < w.W && left + o + 1440 * q > 0) g.drawImage(e.c, left + o, top, 1440 * q, e.H * q); });
      }
      if (s === 1) { x = Math.round(x * dpr) / dpr; y = Math.round(y * dpr) / dpr; }            // whole pixels stay sharp
      g.drawImage(v.c, x, y, v.W * s, v.H * s);
    }
    /* How dark it is across the screen. Often it is day, or night, everywhere. */
    function darkness(t) {
      var lo = 1, hi = 0, m = mask.getContext('2d'), d = m.createImageData(mask.width, mask.height), u = sun(t), cols = [], n = 3;
      for (var i = 0; i < mask.width; i++) cols.push(Math.cos((w.cx + (i * CELL - w.W / 2) / w.k - u.lon) * RAD) * u.c);
      for (var j = 0; j < mask.height; j++) {
        var la = invMercY(w.cy - (j * CELL - w.H / 2) / w.k) * RAD, s = Math.sin(la) * u.s, c = Math.cos(la);
        for (i = 0; i < mask.width; i++, n += 4) {
          var v = Math.max(0, Math.min(1, (0.07 - s - c * cols[i]) / 0.26)); d.data[n] = v * v * (3 - 2 * v) * 255;
          if (v < lo) lo = v; if (v > hi) hi = v;
        }
      }
      if (hi < 0.004) return 'day';
      if (lo > 0.996) return 'night';
      m.putImageData(d, 0, 0); return 'both';
    }
    function shade(lit) {
      var g = dusk.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalCompositeOperation = 'source-over'; lay(g, night, NIGHT, lit);
      g.globalCompositeOperation = 'destination-in'; g.imageSmoothingEnabled = true;
      g.drawImage(mask, -CELL / 2, -CELL / 2, mask.width * CELL, mask.height * CELL);
    }
    var was = '', hour = 'day';
    w.draw = function (lit, t) {
      var now = performance.now(); step(now);
      var key = w.cx + ' ' + w.cy + ' ' + w.k;
      if (key !== was) { was = key; movedAt = now; duskAt = 0; }
      var dim = sky === 'real' && now - duskAt > 200;
      if (dim) { duskAt = now; hour = darkness(t); } else if (sky !== 'real') hour = sky;
      /* on the move, the one nobody sees can wait */
      var rest = now - movedAt > 110, a = sky === 'night' || hour === 'night' && day && !rest ? 0 : due(day, false, now);
      var b = sky === 'day' || hour === 'day' && night && !rest ? 0 : due(night, lit, now);
      if (a === 2) swap(paint(spare, view(), DAY, false, dpr));
      if (b === 2) swap(paint(spare, view(), NIGHT, lit, dpr));
      if (job && !job.whole && now - movedAt > 110 && job.k !== w.k) job = null;                 // meant for a zoom long gone
      if (job) { if (job.more(2500)) swap(job); }
      else if (a === 1 || b === 1) { job = view(); begin(spare, job, b === 1 ? NIGHT : DAY, b === 1 && lit, dpr); }
      else if (sky !== 'night' && !globe.day) { job = small(); begin(make(), job, DAY, false, 1); }
      else if (sky !== 'day' && (!globe.night || globe.night.lit !== lit)) { job = small(); begin(make(), job, NIGHT, lit, 1); }
      if (hour === 'both' && (dim || duskAt === 0)) { duskAt = now; shade(lit); }
      var g = w.g; g.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (hour === 'night') lay(g, night, NIGHT, lit); else lay(g, day, DAY, false);
      if (hour === 'both') g.drawImage(dusk, 0, 0, w.W, w.H);
      taken = [];
      return g;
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
    var ps = {}, moved = 0, rect = null, trail = [];
    var xy = function (e) { return [e.clientX - rect.left, e.clientY - rect.top]; };
    canvas.addEventListener('pointerdown', function (e) {
      rect = canvas.getBoundingClientRect(); still(); trail = [];
      if (!Object.keys(ps).length) moved = 0;
      ps[e.pointerId] = xy(e);
      try { canvas.setPointerCapture(e.pointerId); } catch (x) { /* already released */ }
    });
    canvas.addEventListener('pointermove', function (e) {
      var o = ps[e.pointerId]; if (!o) return;
      var n = xy(e), ids = Object.keys(ps), dx = n[0] - o[0], dy = n[1] - o[1];
      moved += Math.abs(dx) + Math.abs(dy);
      if (ids.length === 2) {
        var z = ps[ids[0] === String(e.pointerId) ? ids[1] : ids[0]];
        zoomAt((n[0] + z[0]) / 2, (n[1] + z[1]) / 2, Math.hypot(n[0] - z[0], n[1] - z[1]) / (Math.hypot(o[0] - z[0], o[1] - z[1]) || 1));
        dx /= 2; dy /= 2; trail = [];
      } else { trail.push([performance.now(), n[0], n[1]]); if (trail.length > 12) trail.shift(); }
      w.cx -= dx / w.k; w.cy += dy / w.k; clamp();
      ps[e.pointerId] = n;
    });
    canvas.addEventListener('pointerup', function (e) {
      if (!ps[e.pointerId]) return;
      var n = xy(e), now = performance.now(); delete ps[e.pointerId];
      if (moved < 6) { onTap(n[0], n[1]); return; }
      /* how fast it was going in the last tenth of a second; held still means stop here */
      var tr = trail.filter(function (p) { return now - p[0] < 100; }), a = tr[0], b = tr[tr.length - 1];
      if (tr.length < 2 || now - b[0] > 50 || calm.matches || Object.keys(ps).length) return;
      var dt = Math.max(16, b[0] - a[0]), vx = (b[1] - a[1]) / dt, vy = (b[2] - a[2]) / dt, v = Math.hypot(vx, vy);
      if (v > 0.15) { v = Math.min(1, 3 / v); glide = { x: vx * v, y: vy * v }; stepAt = now; }
    });
    canvas.addEventListener('pointercancel', function (e) { delete ps[e.pointerId]; });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault(); rect = canvas.getBoundingClientRect(); var n = xy(e);
      ease(n[0], n[1], Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0012)));
    }, { passive: false });
    return w;
  }

  return { create: create, wrap: wrap, sunAlt: sunAlt, dark: dark, setSky: setSky };
})();
