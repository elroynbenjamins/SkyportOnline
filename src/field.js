/* ========================================================================
   field.js — the home airport as a 3D model, built entirely from code.

   No image files, no model files, no library: every building, aircraft and
   tree is assembled below from boxes, tubes and slabs, lit by one sun with
   real shadows, and drawn with the browser's own WebGL.

   Like the rest of the game it is a function of the clock. Daylight follows
   local solar time at your airport, and a take-off is read off the flight's
   departure time rather than played back from anywhere.

   Axes: x runs along the runway, y away from the viewer, z up.
   ===================================================================== */

var Field = (function () {
  'use strict';
  var TAU = Math.PI * 2;
  var cv, gl, lab, lx, onPick = function () {}, S = null;
  var W = 0, H = 0, dpr = 1;
  var cam = { x: 0, y: -6, yaw: -0.62, pitch: 0.60, k: 5 }, inset = { l: 0, r: 0, t: 0, b: 0 };
  var site = null, siteKey = '', selected = 'office', framed = 0;
  var planeMesh = {}, prog, shProg, shTex, shFbo, SH = 3072;
  var there = [], chase = false;                        // your aircraft on the ground, and whether the view follows one
  var idea = null, glide2 = null, rise = null, sky0 = '', calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------- colour ---------------- */
  function rgb(h) {
    return [(h >> 16) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255].map(function (v) { return Math.pow(v, 2.2); });
  }
  var C = {
    grass: 0x7f9c63, grass2: 0x8aa66c, soil: 0x6e5a45, soil2: 0x54453a, tar: 0x3b4245, tar2: 0x4a5255,
    slab: 0x9ea29a, slab2: 0x8d928b, paint: 0xf1eee0, yellow: 0xe5b73b, wall: 0xe9e3d3, wall2: 0xcfc9b9,
    roof: 0xb9bcb2, dark: 0x2b3335, glass: 0x4b6f78, steel: 0xa9b0ae, sand: 0xc9b48c, brand: 0x2fa870,
    wood: 0x6b5138, red: 0xc9503a, orange: 0xd98736, blue: 0x3f7f96,
    leaf: [0x5f8a4b, 0x6d9855, 0x547d48, 0x7ba35c]
  };

  /* ---------------- mesh builder ----------------
     11 floats a vertex: position, normal, colour, glow, part.
     glow 0..1 is a lit window after dark, 1.2 a lit sign; 2 burns in its own colour.
     part says which building a triangle belongs to, for the highlight. */
  function Mesh() { this.d = []; this.part = 0; this.m = [1, 0, 0, 0]; }   // cos, sin, dx, dy
  Mesh.prototype = {
    at: function (x, y, rot) { this.m = [Math.cos(rot || 0), Math.sin(rot || 0), x || 0, y || 0]; return this; },
    /* place something inside whatever is being placed already */
    sub: function (x, y, rot) {
      var a = this.m, c = Math.cos(rot || 0), s = Math.sin(rot || 0);
      this.m = [a[0] * c - a[1] * s, a[1] * c + a[0] * s, a[2] + x * a[0] - y * a[1], a[3] + x * a[1] + y * a[0]];
      return this;
    },
    v: function (p, n, c, e) {
      var m = this.m;
      this.d.push(p[0] * m[0] - p[1] * m[1] + m[2], p[0] * m[1] + p[1] * m[0] + m[3], p[2],
                  n[0] * m[0] - n[1] * m[1], n[0] * m[1] + n[1] * m[0], n[2],
                  c[0], c[1], c[2], e || 0, this.part);
    },
    /* a flat face; `from` is any point behind it, which settles the normal */
    face: function (pts, col, e, from) {
      var a = pts[0], b = pts[1], c = pts[2], k = typeof col === 'number' ? rgb(col) : col;
      var u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      var n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      var s = 1 / (Math.hypot(n[0], n[1], n[2]) || 1);
      if (from ? (a[0] - from[0]) * n[0] + (a[1] - from[1]) * n[1] + (a[2] - from[2]) * n[2] < 0 : n[2] < 0) s = -s;
      n = [n[0] * s, n[1] * s, n[2] * s];
      for (var i = 2; i < pts.length; i++) { this.v(a, n, k, e); this.v(pts[i - 1], n, k, e); this.v(pts[i], n, k, e); }
    },
    flat: function (x0, y0, x1, y1, z, col, e) {
      this.face([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], col, e);
    },
    /* eight corners: a ring of four below, the matching four above */
    hexa: function (b, t, side, top, e) {
      var o = [0, 0, 0];
      b.concat(t).forEach(function (p) { o[0] += p[0] / 8; o[1] += p[1] / 8; o[2] += p[2] / 8; });
      for (var i = 0; i < 4; i++) { var j = (i + 1) % 4; this.face([b[i], b[j], t[j], t[i]], side, e, o); }
      this.face(t, top == null ? side : top, e, o);
      this.face(b, side, e, o);
    },
    box: function (x0, y0, z0, x1, y1, z1, side, top, e) {
      var q = function (z) { return [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]; };
      this.hexa(q(z0), q(z1), side, top, e);
    },
    /* a smooth tube through a list of stations: along z, or along x if `lie` */
    tube: function (stations, seg, col, lie, e) {
      var self = this;
      for (var i = 0; i < stations.length - 1; i++) {
        var A = stations[i], B = stations[i + 1];
        var slope = (A.r - B.r) / ((B.p - A.p) || 1e-6), l = Math.hypot(1, slope), ka = rgb(A.c || col);
        var pt = function (s, a) {
          var u = Math.cos(a) * s.r, w = Math.sin(a) * s.r;
          return lie ? [s.p, (s.y || 0) + u, (s.z || 0) + w] : [(s.x || 0) + u, (s.y || 0) + w, s.p];
        };
        var nm = function (a) {
          var u = Math.cos(a) / l, w = Math.sin(a) / l;
          return lie ? [slope / l, u, w] : [u, w, slope / l];
        };
        for (var j = 0; j < seg; j++) {
          var a0 = j / seg * TAU, a1 = (j + 1) / seg * TAU;
          [[A, a0], [B, a0], [B, a1], [A, a0], [B, a1], [A, a1]].forEach(function (q) {
            self.v(pt(q[0], q[1]), nm(q[1]), ka, e);
          });
        }
      }
    },
    cyl: function (x, y, z0, z1, r, seg, col, top, r1) {
      if (r1 == null) r1 = r;
      this.tube([{ p: z0, r: r, x: x, y: y }, { p: z1, r: r1, x: x, y: y }], seg, col);
      if (!r1) return;
      var ring = [];
      for (var i = 0; i < seg; i++) ring.push([x + Math.cos(i / seg * TAU) * r1, y + Math.sin(i / seg * TAU) * r1, z1]);
      this.face(ring, top == null ? col : top);
    },
    /* low-poly foliage: a faceted ball */
    blob: function (x, y, z, r, rz, col, seed) {
      var R = [], n = 7, m = 4, i, j;
      for (j = 0; j <= m; j++) {
        R.push([]);
        for (i = 0; i < n; i++) {
          var ph = j / m * Math.PI, th = (i + (j % 2) / 2) / n * TAU, q = 0.9 + 0.2 * Sim.rnd2(seed + j, i);
          R[j].push([x + Math.sin(ph) * Math.cos(th) * r * q, y + Math.sin(ph) * Math.sin(th) * r * q, z - Math.cos(ph) * rz]);
        }
      }
      for (j = 0; j < m; j++) for (i = 0; i < n; i++) {
        var i2 = (i + 1) % n;
        if (j) this.face([R[j][i], R[j][i2], R[j + 1][i2]], col, 0, [x, y, z]);
        if (j < m - 1) this.face([R[j][i], R[j + 1][i2], R[j + 1][i]], col, 0, [x, y, z]);
      }
    }
  };

  /* Read a word back as pixels, so lettering can be built out of bars. */
  function bitmap(text, px) {
    var c = document.createElement('canvas'), font = '800 ' + px + 'px Figtree, sans-serif';
    var g = c.getContext('2d'); g.font = font;
    var gap = text.length > 2 ? 1.4 : 0, wide = function (x) { return Math.round(g.measureText(x).width + gap); };      // or L and I read as a U
    var w = text.split('').reduce(function (n, x) { return n + wide(x); }, 0) + 3, h = px + 4;
    c.width = w; c.height = h;
    g = c.getContext('2d'); g.font = font; g.fillStyle = '#fff';
    var at = 1; text.split('').forEach(function (x) { g.fillText(x, at, px); at += wide(x); });
    var d = g.getImageData(0, 0, w, h).data;
    return { w: w, h: h, on: function (q, r) { return d[(r * w + q) * 4 + 3] >= 120; } };
  }
  /* standing letters, facing the viewer */
  function letters(m, text, cx, y, z, h, maxW, col, e) {
    if (e > 0 && e <= 1) e = 1.2;                                   // lit at night, but not made of glass
    var px = 14, b = bitmap(text, px), u = Math.min(h / 10, maxW / b.w), x0 = cx - b.w * u / 2;
    for (var r = 0; r < b.h; r++) for (var q = 0; q < b.w; q++) {
      if (!b.on(q, r)) continue;
      var s = q; while (q < b.w && b.on(q, r)) q++;
      m.box(x0 + s * u, y - u * 0.7, z + (px - r - 1) * u, x0 + q * u, y, z + (px - r) * u, col, col, e);
    }
  }
  /* runway numbers, upright for someone landing in direction `dir` */
  function numbers(m, text, cx, cy, h, z, dir) {
    var b = bitmap(text, 18), u = h / 14;
    for (var r = 0; r < b.h; r++) for (var q = 0; q < b.w; q++) if (b.on(q, r)) {
      var x = cx - dir * (r - 11) * u, y = cy - dir * (q - b.w / 2) * u;
      m.flat(x, y, x - dir * u, y - dir * u, z, C.paint);
    }
  }

  /* ---------------- aircraft ---------------- */
  var SHAPE = {
    do228: { len: 8.6,  span: 9.2,  r: 0.62, high: 1, prop: 1 },
    at72:  { len: 11.4, span: 11.4, r: 0.80, high: 1, prop: 1, tee: 1 },
    dh8f:  { len: 12.6, span: 11.8, r: 0.80, high: 1, prop: 1, tee: 1, freight: 1 },
    e190:  { len: 13.4, span: 11.6, r: 0.92, sweep: 1 },
    a20n:  { len: 14.4, span: 13.4, r: 1.06, sweep: 1 },
    b75f:  { len: 16.6, span: 14.0, r: 1.08, sweep: 1, freight: 1 },
    a333:  { len: 18.6, span: 16.2, r: 1.46, sweep: 1 }
  };
  function buildPlane(id, col, worn) {
    var s = SHAPE[id], m = new Mesh(), L = s.len, r = s.r, h = L / 2, zc = r + (s.high ? 0.5 : 0.95);
    var body = worn ? 0xcfc6ae : 0xf2eee2, trim = C.dark, pale = worn ? 0xbdb59f : 0xdedacd;

    /* fuselage, nose at +x, tail cone in company colour */
    m.tube([
      { p: h,            r: 0.04,     z: zc - r * 0.25 },
      { p: h - r * 0.5,  r: r * 0.55, z: zc - r * 0.14 },
      { p: h - r * 1.5,  r: r * 0.90, z: zc - r * 0.03 },
      { p: h - r * 2.5,  r: r,        z: zc },
      { p: -h * 0.36,    r: r,        z: zc },
      { p: -h * 0.72,    r: r * 0.68, z: zc + r * 0.26, c: col },
      { p: -h * 0.97,    r: r * 0.16, z: zc + r * 0.62 }
    ], 14, body, true);

    /* windscreen */
    m.hexa([[h - r * 1.75, -r * 0.62, zc + r * 0.42], [h - r * 0.8, -r * 0.4, zc + r * 0.22], [h - r * 0.8, r * 0.4, zc + r * 0.22], [h - r * 1.75, r * 0.62, zc + r * 0.42]],
           [[h - r * 1.95, -r * 0.5, zc + r * 0.86], [h - r * 1.3, -r * 0.32, zc + r * 0.68], [h - r * 1.3, r * 0.32, zc + r * 0.68], [h - r * 1.95, r * 0.5, zc + r * 0.86]], trim, trim, 0.25);

    /* a chord of a flying surface: leading edge x, length c, at height z */
    var edge = function (y, x, c, z, t) {
      return [[x, y, z - t / 2], [x - c, y, z - t / 2], [x, y, z + t / 2], [x - c, y, z + t / 2]];
    };
    var surface = function (a, b) { m.hexa([a[0], a[1], b[1], b[0]], [a[2], a[3], b[3], b[2]], C.wall2, pale); };

    [-1, 1].forEach(function (q) {
      if (s.freight) m.box(h - r * 5.6, q * r * 0.9, zc - r * 0.3, h - r * 3.4, q * r * 1.01, zc + r * 0.55, C.wall2);
      else for (var x = -h * 0.42; x < h - r * 3.1; x += 0.52)
        m.box(x, q * r * 0.955, zc + r * 0.16, x + 0.25, q * r * 1.005, zc + r * 0.4, trim, trim, 0.8);
      m.box(h - r * 2.9, q * r * 0.93, zc - r * 0.35, h - r * 2.55, q * r * 1.01, zc + r * 0.42, C.steel);

      /* wing */
      var y1 = q * s.span / 2, root = L * (s.sweep ? 0.25 : 0.15), tip = root * (s.sweep ? 0.34 : 0.62), bk = s.sweep ? L * 0.17 : root * 0.1;
      var wx = s.high ? L * 0.10 : L * 0.13, wz = s.high ? zc + r * 0.82 : zc - r * 0.52, dz = s.high ? 0 : s.span * 0.035, th = r * 0.2, tz = wz + dz, tx = wx - bk;
      surface(edge(q * r * 0.3, wx, root, wz, th), edge(y1, tx, tip, tz, th * 0.45));
      if (s.sweep) m.hexa(                                                            // winglet
        [[tx - tip * 0.2, y1 - 0.06, tz], [tx - tip, y1 - 0.06, tz], [tx - tip, y1 + 0.06, tz], [tx - tip * 0.2, y1 + 0.06, tz]],
        [[tx - tip * 0.75, y1 + q * 0.1, tz + r * 0.85], [tx - tip * 1.15, y1 + q * 0.1, tz + r * 0.85], [tx - tip * 1.15, y1 + q * 0.18, tz + r * 0.85], [tx - tip * 0.75, y1 + q * 0.18, tz + r * 0.85]], col);
      m.box(tx - tip * 0.6, y1 - 0.1, tz - 0.05, tx - tip * 0.3, y1 + 0.1, tz + 0.14, q > 0 ? 0xff4a36 : 0x41e07e, null, 2);

      /* engine */
      var ey = q * s.span * (s.prop ? 0.21 : 0.185), er = r * (s.prop ? 0.3 : 0.5), el = L * (s.prop ? 0.17 : 0.15);
      var ex = wx - bk * 0.37 + L * (s.prop ? 0.04 : 0.035), ez = wz - er * (s.prop ? 0.5 : 0.95);
      m.tube([
        { p: ex + 0.01,       r: 0.05,      y: ey, z: ez, c: trim },
        { p: ex,              r: er * 0.82, y: ey, z: ez, c: s.prop ? body : C.steel },
        { p: ex - el * 0.25,  r: er,        y: ey, z: ez },
        { p: ex - el * 0.7,   r: er * 0.92, y: ey, z: ez, c: C.steel },
        { p: ex - el,         r: er * 0.4,  y: ey, z: ez, c: trim },
        { p: ex - el - 0.01,  r: 0.02,      y: ey, z: ez }
      ], 10, body, true);
      if (s.prop) for (var i = 0; i < 4; i++) {
        var an = i * Math.PI / 2 + 0.5, pr = r * 1.35, cc = Math.cos(an), ss = Math.sin(an);
        var blade = function (bx) {
          return [[bx, ey - ss * 0.07, ez + cc * 0.07], [bx, ey + ss * 0.07, ez - cc * 0.07],
                  [bx, ey + cc * pr + ss * 0.07, ez + ss * pr - cc * 0.07], [bx, ey + cc * pr - ss * 0.07, ez + ss * pr + cc * 0.07]];
        };
        m.hexa(blade(ex + 0.06), blade(ex + 0.12), trim);
      }

      /* tailplane: on top of the fin for the T-tails */
      var pz = s.tee ? zc + r * 0.45 + L * 0.185 : zc + r * 0.42, px = s.tee ? -h * 0.80 : -h * 0.70, pc = L * 0.085;
      surface(edge(0, px, pc, pz, 0.16), edge(q * s.span * 0.19, px - pc * (s.sweep ? 0.75 : 0.25), pc * 0.55, pz + 0.1, 0.1));

      /* main gear */
      var gx = wx - root * 0.6;
      m.cyl(gx, q * r * 0.85, 0, 0.5, 0.24, 8, trim);
      m.box(gx - 0.07, q * r * 0.78, 0.2, gx + 0.07, q * r * 0.92, zc, C.steel);
    });

    /* fin and nose gear */
    var fz = zc + r * 0.45, fh = L * 0.185, fx = -h * 0.62, fc = L * 0.16, o = L * (s.sweep ? 0.11 : 0.08), nx = h - r * 2.1;
    m.hexa([[fx, -0.11, fz], [fx - fc, -0.11, fz], [fx - fc, 0.11, fz], [fx, 0.11, fz]],
           [[fx - o, -0.06, fz + fh], [fx - o - fc * 0.52, -0.06, fz + fh], [fx - o - fc * 0.52, 0.06, fz + fh], [fx - o, 0.06, fz + fh]], col);
    m.cyl(nx, 0, 0, 0.42, 0.18, 8, trim);
    m.box(nx - 0.06, -0.06, 0.2, nx + 0.06, 0.06, zc - r * 0.5, C.steel);
    /* panels that were replaced but never painted, and soot */
    if (worn) [-1, 1].forEach(function (q) {
      [[0.30, 0.10, 0.42, 0xa9a18a], [-0.16, 0.13, -0.35, 0x8f897a], [-0.40, 0.09, 0.3, 0xe6dfcc]].forEach(function (w, n) {
        if (n === 1 || q === (n ? 1 : -1)) m.box(h * w[0], q * r * 0.88, zc - r * 0.42, h * (w[0] + w[1]), q * r * 0.985, zc - r * 0.02, w[3]);
      });
    });
    return upload(m);
  }
  function plane(type, tail, worn) { var k = type + tail + (worn ? 'w' : ''); return planeMesh[k] || (planeMesh[k] = buildPlane(type, tail, worn)); }
  function shabby(cond) { return cond != null && cond < BANDS[0].from; }

  /* ---------------- props ---------------- */
  function pole(m, x, y, h, n) {
    var keep = m.part; m.part = 0;
    m.cyl(x, y, 0, h, 0.14, 6, C.dark);
    m.box(x - 0.5 * n, y - 0.4, h - 0.1, x + 0.5 * n, y + 0.1, h + 0.25, 0xffe2a8, C.dark, 2);
    m.part = keep;
  }
  function fence(m, x0, y0, x1, y1, h) {
    var t = 0.07;
    [[x0, y0, x1, y0], [x0, y1, x1, y1], [x0, y0, x0, y1], [x1, y0, x1, y1]].forEach(function (e) {
      m.box(e[0] - t, e[1] - t, h - 0.14, e[2] + t, e[3] + t, h, C.steel);
      var n = Math.round(Math.hypot(e[2] - e[0], e[3] - e[1]) / 4);
      for (var i = 0; i <= n; i++) {
        var x = e[0] + (e[2] - e[0]) * i / n, y = e[1] + (e[3] - e[1]) * i / n;
        m.box(x - t, y - t, 0, x + t, y + t, h, C.steel);
      }
    });
  }
  function tree(m, x, y, s, seed) {
    var col = C.leaf[seed % 4];
    m.cyl(x, y, 0, 1.6 * s, 0.22 * s, 5, C.wood);
    if (seed % 3) m.blob(x, y, 3.1 * s, 1.9 * s, 1.9 * s, col, seed * 13);
    else m.blob(x, y, 4 * s, 1.15 * s, 3 * s, col, seed * 13);
  }
  function car(m, x, y, rot, col) {
    var keep = m.m; m.sub(x, y, rot);
    m.box(-1.5, -0.65, 0.25, 1.5, 0.65, 0.85, col);
    m.box(-0.9, -0.55, 0.85, 0.6, 0.55, 1.35, C.dark, col);
    m.m = keep;
  }
  function bowser(m, x, y) {
    m.box(x - 2.4, y - 0.8, 0.35, x + 2.4, y + 0.8, 0.7, C.dark);
    m.box(x + 1.2, y - 0.75, 0.5, x + 2.5, y + 0.75, 2, C.yellow, C.wall);
    m.tube([{ p: x + 0.91, r: 0.02, y: y, z: 1.5 }, { p: x + 0.9, r: 0.8, y: y, z: 1.5 },
            { p: x - 2.39, r: 0.8, y: y, z: 1.5 }, { p: x - 2.4, r: 0.02, y: y, z: 1.5 }], 10, 0xf0ece0, true);
  }

  function truck(m, x, y, rot, col) {
    var keep = m.m; m.sub(x, y, rot);
    m.box(-3, -0.85, 0.5, 1.4, 0.85, 2.7, col, C.wall);
    m.box(1.6, -0.8, 0.4, 2.9, 0.8, 2.1, C.wall, C.roof);
    m.box(2.88, -0.7, 1.2, 2.93, 0.7, 1.9, C.dark);
    m.box(-2.8, -0.75, 0, -1.6, 0.75, 0.5, C.dark); m.box(1.7, -0.75, 0, 2.6, 0.75, 0.5, C.dark);
    m.m = keep;
  }
  /* A city bus or regional coach: ten long, nose along +x. */
  function bus(m, x, y, rot, col) {
    var keep = m.m; m.sub(x, y, rot);
    m.box(-5, -1.15, 0.45, 5, 1.15, 3.2, col, C.wall);
    m.box(-4.6, -1.19, 1.85, 4.3, 1.19, 2.75, C.dark, null, 0.9);          // side windows
    m.box(4.96, -1.05, 1.85, 5.04, 1.05, 2.85, C.dark, null, 0.9);         // windscreen
    m.box(-5.04, -1.05, 1.9, -4.96, 1.05, 2.75, C.dark, null, 0.9);
    m.box(-5, -1.19, 1.1, 5, 1.19, 1.5, C.paint);                          // a stripe down the flank
    m.box(-3.9, -1.25, 0, -2.3, 1.25, 0.55, C.dark); m.box(2.3, -1.25, 0, 3.9, 1.25, 0.55, C.dark);
    m.m = keep;
  }
  /* A block with rows of windows all round. Returns the height of its roof. */
  function block(m, x0, y0, x1, y1, z, floors, fh, seed, wall, full) {
    var top = z + floors * fh + 0.6, R = Sim.rnd2, i, j, w = full ? 0.9 : 0.72, hz = full ? 0.82 : 0.6;
    m.box(x0, y0, z, x1, y1, top, wall || C.wall, C.roof);
    var nx = Math.max(2, Math.round((x1 - x0) / 2.2)), ny = Math.max(2, Math.round((y1 - y0) / 2.2)), sx = (x1 - x0) / nx, sy = (y1 - y0) / ny;
    for (i = 0; i < floors; i++) {
      var z0 = z + i * fh + fh * (1 - hz) / 2 + 0.35, z1 = z0 + fh * hz;
      for (j = 0; j < nx; j++) {
        var a = x0 + sx * (j + (1 - w) / 2);
        m.box(a, y0 - 0.08, z0, a + sx * w, y0 + 0.1, z1, C.glass, null, R(i * 9 + seed, j) < 0.7 ? 1 : 0.12);
        m.box(a, y1 - 0.1, z0, a + sx * w, y1 + 0.08, z1, C.glass, null, R(i * 7 + seed, j + 40) < 0.6 ? 1 : 0.12);
      }
      for (j = 0; j < ny; j++) {
        var b = y0 + sy * (j + (1 - w) / 2);
        [x0, x1].forEach(function (x, q) { m.box(x - 0.08, b, z0, x + 0.08, b + sy * w, z1, C.glass, null, R(i * 5 + seed + q, j + 80) < 0.65 ? 1 : 0.12); });
      }
    }
    m.box(x0 - 0.25, y0 - 0.25, top - 0.1, x1 + 0.25, y1 + 0.25, top + 0.35, C.brand, C.roof);
    return top + 0.35;
  }
  function ball(m, x, y, z, r, col, band) {
    var st = [], j;
    for (j = 0; j <= 10; j++) st.push({ p: z - Math.cos(j / 10 * Math.PI) * r, r: Math.max(0.02, Math.sin(j / 10 * Math.PI) * r), x: x, y: y, c: band && j === 5 ? band : col });
    m.tube(st, 18, col);
  }
  function parasol(m, x, y, col) {
    m.cyl(x, y, 0, 2.1, 0.07, 5, C.wood); m.cyl(x, y, 1.9, 2.6, 1.4, 8, col, col, 0.1); m.cyl(x, y, 0.7, 0.8, 0.6, 8, C.wall);
  }
  function awning(m, x0, x1, y, z, col) {
    var n = Math.max(2, Math.round((x1 - x0) / 0.9)), w = (x1 - x0) / n;
    for (var i = 0; i < n; i++) {
      var a = x0 + i * w, b = a + w;
      m.hexa([[a, y - 1.7, z - 0.75], [b, y - 1.7, z - 0.75], [b, y, z], [a, y, z]],
             [[a, y - 1.7, z - 0.65], [b, y - 1.7, z - 0.65], [b, y, z + 0.1], [a, y, z + 0.1]], i % 2 ? C.paint : col);
    }
  }

  /* ---------------- what stands on the lots ----------------
     Drawn round the middle of the lot, 26 by 26, its front at y = -13.
     Each returns its height, and every level shows plainly more of it. */
  var LOT = {
    solar: function (m, l) {
      var rows = [3, 5, 6][l - 1], half = [7, 10, 12][l - 1], i, x;
      m.flat(-13, -13, 13, 13, 0.06, 0x9aa877);
      for (i = 0; i < rows; i++) for (x = -half; x < half - 1; x += 4) {
        var y = -10.5 + i * 3.7;
        m.hexa([[x, y, 0.7], [x + 3.7, y, 0.7], [x + 3.7, y + 2.5, 2.5], [x, y + 2.5, 2.5]],
               [[x, y - 0.1, 0.85], [x + 3.7, y - 0.1, 0.85], [x + 3.7, y + 2.4, 2.65], [x, y + 2.4, 2.65]], C.steel, 0x1f3f74);
        [0, 1.2, 2.4, 3.62].forEach(function (o) {         // frames, so the panels read as panels
          m.face([[x + o, y - 0.1, 0.88], [x + o + 0.1, y - 0.1, 0.88], [x + o + 0.1, y + 2.4, 2.68], [x + o, y + 2.4, 2.68]], 0xc9d3dc);
        });
        [0, 1.2, 2.4].forEach(function (o) { m.face([[x, y - 0.1 + o, 0.89 + o * 0.72], [x + 3.7, y - 0.1 + o, 0.89 + o * 0.72], [x + 3.7, y + 0.02 + o, 0.97 + o * 0.72], [x, y + 0.02 + o, 0.97 + o * 0.72]], 0xc9d3dc); });
        m.box(x + 0.4, y + 1.9, 0, x + 0.6, y + 2.1, 2, C.steel); m.box(x + 3.1, y + 1.9, 0, x + 3.3, y + 2.1, 2, C.steel);
      }
      if (l < 3) m.box(9.5, 9.6, 0, 12.5, 12.4, 2.4, C.wall, C.brand);
      if (l === 2) m.box(5.6, 9.8, 0, 8.6, 12.4, 2, C.wall2, C.roof);
      if (l > 2) for (i = 0; i < 4; i++) {               // batteries for the night
        x = -12 + i * 6.2;
        m.box(x, 11, 0, x + 5.4, 12.9, 2.9, C.wall, C.roof); m.box(x, 10.9, 2.1, x + 5.4, 11, 2.5, C.brand, null, 1);
        m.box(x + 0.5, 11.2, 2.9, x + 2.2, 12.7, 3.5, C.steel); m.box(x + 3, 11.2, 2.9, x + 4.7, 12.7, 3.5, C.steel);
      }
      return 3.5;
    },
    mail: function (m, l) {
      var w = [6.5, 9, 12][l - 1], h = [4.4, 5.4, 6][l - 1], i;
      m.flat(-13, -13, 13, 13, 0.06, C.slab2);
      m.box(-w, 0, 0, w, 11, h, C.wall, C.roof); m.box(-w - 0.1, -0.1, h - 1.1, w + 0.1, 11.1, h - 0.4, C.yellow);
      for (i = -w + 1.4; i < w - 2; i += 3.6) { m.box(i, -0.12, 0.4, i + 2.5, 0, 3, C.yellow); m.box(i, -0.14, 3.1, i + 2.5, 0, 3.4, 0xffe1a6, null, 0.9); }
      for (i = 0; i < [2, 3, 4][l - 1]; i++) truck(m, (l > 2 ? -3 : -8) + i * 4.2, -5, Math.PI / 2, C.yellow);
      if (l > 1) {                                       // sorting tower
        m.box(w - 5, 4, h, w - 0.6, 10, h + 5, C.wall2, C.roof); m.box(w - 4.6, 3.9, h + 1, w - 1, 4, h + 4, C.glass, null, 1);
        m.box(w - 5.1, 3.85, h + 4.3, w - 0.5, 10.1, h + 4.8, C.yellow);
      }
      if (l > 2) {                                       // conveyor over the yard to a second shed
        m.box(-12, -12, 0, -5, -8.6, 4, C.wall, C.roof); m.box(-12.1, -12.1, 3, -4.9, -8.5, 3.5, C.yellow);
        m.hexa([[-9.6, -9, 3.6], [-7.6, -9, 3.6], [-7.6, 1, 5.4], [-9.6, 1, 5.4]], [[-9.6, -9, 5], [-7.6, -9, 5], [-7.6, 1, 6.8], [-9.6, 1, 6.8]], C.glass, C.roof, 0.8);
      }
      letters(m, 'AIR MAIL', l > 1 ? -2.5 : 0, 0, h, 2.2, l > 1 ? w * 1.2 : w * 1.6, C.dark, 1);
      return l > 1 ? h + 5 : h + 2;
    },
    shops: function (m, l) {
      var col = [C.red, C.brand, C.orange, C.blue], i, h, n = [4, 6, 8][l - 1];
      m.flat(-13, -13, 13, 13, 0.06, 0xc9bfa8);
      for (i = -9; i < 13; i += 4) m.flat(i - 0.06, -13, i + 0.06, 13, 0.075, 0xb6ab93);
      if (l === 1) {
        h = 3.6;
        for (i = 0; i < 3; i++) {
          m.box(-11 + i * 8, 2, 0, -5 + i * 8, 9, h, C.wall, C.roof); m.box(-10.6 + i * 8, 1.9, 0.5, -5.4 + i * 8, 2, 2.6, C.glass, null, 1);
          awning(m, -11 + i * 8, -5 + i * 8, 2, 3.4, col[i]);
        }
      } else {
        var fl = l + 1, w = l > 2 ? 12 : 10; h = fl * 3.2;
        m.box(-w, 1, 0, w, 11, h, C.glass, C.roof, 1);
        for (i = 0; i <= w; i++) m.box(-w - 0.1 + i * 2, 0.8, 0, -w + 0.1 + i * 2, 11.2, h, C.wall);
        for (i = 1; i <= fl; i++) m.box(-w - 0.3, 0.6, i * 3.2 - 0.3, w + 0.3, 11.4, i * 3.2 + 0.1, C.wall, C.roof);
        for (i = 0; i < 4; i++) if (l < 3 || i === 0 || i === 3) awning(m, -w + 0.4 + i * w / 2, -w - 0.4 + (i + 1) * w / 2, 0.7, 3, col[i]);
        if (l > 2) {                                     // a round glass hall, and a fountain in front
          m.tube([{ p: 0, r: 4.6, x: 0, y: 1.4 }, { p: h + 1.6, r: 4.6, x: 0, y: 1.4 }], 18, C.glass, false, 1);
          for (i = 1; i <= fl; i++) m.cyl(0, 1.4, i * 3.2 - 0.3, i * 3.2 + 0.1, 4.8, 18, C.wall);
          m.cyl(0, 1.4, h + 1.6, h + 2, 5, 18, C.brand, C.wall); m.cyl(0, 1.4, h + 2, h + 4.6, 4.4, 18, C.glass, C.wall, 0.4);
          m.cyl(0, -8, 0, 0.7, 2.6, 16, C.wall, 0x6fb7cf); m.cyl(0, -8, 0.7, 1.9, 0.5, 8, C.wall, 0x9fd6e6, 0.3); h += 4.6;
        } else letters(m, 'SHOPS', 0, 1, h, 2.6, 16, C.red, 1);
      }
      for (i = 0; i < n; i++) if (l < 3 || Math.abs(i - 3.5) > 1) parasol(m, -10.5 + i * (21 / (n - 1)), -5 - (i % 2) * 3.4, col[i % 4]);
      tree(m, -11.5, -11.5, 0.6, 2); tree(m, 11.5, -11.5, 0.6, 5);
      return h;
    },
    school: function (m, l) {
      var i, sim = function (x, y) {                     // a simulator hall with its dome
        m.box(x - 4.2, y - 4, 0, x + 4.2, y + 4, 3.4, C.wall2, C.roof); m.cyl(x, y, 3.4, 3.8, 3.8, 18, C.brand);
        ball(m, x, y, 3.8, 3.5, 0xf4f1e8); m.box(x - 1.4, y - 3.6, 4.6, x + 1.4, y - 2.6, 5.6, C.glass, null, 1);
      };
      m.flat(-13, -13, 13, 13, 0.06, C.grass2); m.flat(-2, -13, 1, 2, 0.07, C.slab);
      var h = block(m, -11, 2, l > 1 ? 1 : 5, 11, 0, l + 1, 2.6, 7);
      m.box(-6.5, 0, 2.6, -2.5, 2, 2.9, C.brand);
      for (i = 0; i < l; i++) { m.cyl(-11 + i * 2.4, -5.4, 0, 6.4, 0.08, 5, C.steel); m.box(-11 + i * 2.4, -5.44, 5, -9.2 + i * 2.4, -5.36, 6.2, [C.brand, C.yellow, C.blue][i]); }
      if (l > 1) sim(8, 7);
      if (l > 2) {
        sim(8, -3);
        m.cyl(-5, -9, 0, 3.4, 0.25, 8, C.steel);         // a trainer on a pole by the gate
        m.tube([{ p: -8.6, r: 0.1, y: -9, z: 4.3 }, { p: -7, r: 0.4, y: -9, z: 4 }, { p: -4.4, r: 0.62, y: -9, z: 3.9 }, { p: -2.6, r: 0.5, y: -9, z: 3.8 }, { p: -1.9, r: 0.05, y: -9, z: 3.8 }], 10, C.paint, true);
        m.box(-5.4, -13, 3.6, -4, -5, 3.8, C.brand); m.box(-8.6, -10.5, 4.4, -7.8, -7.5, 4.5, C.brand); m.box(-8.7, -9.08, 4.3, -7.7, -8.92, 5.7, C.brand);
      }
      return Math.max(h, 7);
    },
    weather: function (m, l) {
      var i;
      m.flat(-13, -13, 13, 13, 0.06, C.grass2); m.flat(-9, -7, 9, 9, 0.07, C.slab2);
      block(m, -8, 2, 1, 8, 0, l > 1 ? 2 : 1, 2.8, 6);
      for (i = 0; i < 12; i++) {                         // red and white mast
        [-11.7, -10.5].forEach(function (x) { m.box(x, -9.7, i, x + 0.2, -9.5, i + 1, i % 2 ? C.red : C.paint); });
        m.box(-11.7, -9.65, i + 0.9, -10.3, -9.55, i + 1, C.steel);
      }
      m.box(-11.3, -9.9, 12, -10.7, -9.3, 12.5, 0xff4433, null, 2);
      m.cyl(8, -10, 0, 5, 0.1, 5, C.steel);              // windsock
      m.tube([{ p: 8.1, r: 0.6, y: -10, z: 4.8, c: C.orange }, { p: 9, r: 0.52, y: -10, z: 4.75, c: C.paint }, { p: 9.9, r: 0.44, y: -10, z: 4.7, c: C.orange }, { p: 10.8, r: 0.34, y: -10, z: 4.6 }], 8, C.orange, true);
      for (i = 0; i < 3; i++) { m.box(-5 + i * 2.6, -7, 0, -4.8 + i * 2.6, -6.8, 1.2, C.paint); m.box(-5.6 + i * 2.6, -7.4, 1.2, -4.2 + i * 2.6, -6.4, 2.2, C.paint); }
      if (l > 1) { m.cyl(7, 7, 0, 9, 1.5, 10, C.wall, C.wall, 1.2); m.cyl(7, 7, 9, 9.5, 3, 14, C.brand, C.roof); ball(m, 7, 7, 12, 3.2, 0xf6f4ee); }
      if (l > 2) m.cyl(5, -5, 0, 7, 1.7, 10, C.wall, C.roof, 1.2);             // the dish on top turns, see moves()
      return l > 1 ? 15 : 12.5;
    },
    hotel: function (m, l) {
      var fl = [3, 6, 10][l - 1], w = [7, 8, 8.5][l - 1], x1 = l > 1 ? w - 2 : w, i, h, cream = 0xe7dcc6;
      m.flat(-13, -13, 13, 13, 0.06, 0xbfb49a);
      h = block(m, -w, 2, x1, 11, 0, fl, 2.5, 11, cream);
      for (i = 1; i < fl; i++) m.box(-w - 0.1, 1.1, i * 2.5 + 0.1, x1 + 0.1, 2, i * 2.5 + 0.3, C.wall);      // balconies
      m.box(-3, -2.4, 3, 2, 2, 3.35, C.brand, C.roof); [-2.7, 1.5].forEach(function (x) { m.box(x, -2.2, 0, x + 0.25, -1.95, 3, C.yellow); });
      m.box(-2, 1.85, 0.2, 1, 2.05, 2.6, 0xffd9a0, null, 1);
      if (l > 1) {                                       // a lower wing, and a pool beside it
        block(m, w - 2, 4, 12.6, 11, 0, l > 2 ? 5 : 2, 2.5, 4, cream);
        m.box(5, -10.6, 0, 12, -4, 0.35, C.wall, C.wall); m.box(5.6, -10, 0.3, 11.4, -4.6, 0.42, 0x3fb3d4, 0x55c3e0, 0.25);
        for (i = 0; i < 3; i++) parasol(m, 6 + i * 2.4, -2.2, [C.red, C.yellow, C.brand][i]);
      }
      if (l > 2) { m.box(-w + 1.5, 4, h, w - 4, 9.5, h + 2.6, C.glass, C.roof, 1); m.box(-w + 1.2, 3.6, h + 2.6, w - 3.6, 9.9, h + 3, C.brand, C.roof); h += 3; }
      letters(m, 'HOTEL', l > 1 ? -1 : 0, l > 2 ? 4.4 : 2.6, h, 2.6, 13, 0xffd27a, 2);
      car(m, -8, -6, 0.1, C.paint); car(m, -8, -9, 0.1, C.blue); if (l > 1) car(m, -3.4, -6, 0.1, C.red);
      tree(m, -11.5, -1, 0.7, 4); tree(m, 3.4, -11.6, 0.6, 7);
      return h + 2.6;
    },
    cold: function (m, l) {
      var w = [7, 10, 12][l - 1], i, ice = 0xf1f6f7, pale = 0xdde6e8, blue = 0x3d8fc4;
      m.flat(-13, -13, 13, 13, 0.06, C.slab2);
      m.box(-w, 0, 0, w, 11, 6, ice, pale); m.box(-w - 0.1, -0.1, 4.4, w + 0.1, 11.1, 5.2, blue); m.box(-w - 0.1, -0.1, 3.8, w + 0.1, 11.1, 4.1, blue);
      for (i = -w + 1.2; i < w - 2.4; i += 4) { m.box(i, -0.5, 0.7, i + 2.8, 0, 3.4, C.dark); m.box(i + 0.3, -0.55, 1, i + 2.5, -0.4, 3.1, C.steel); }
      for (i = 0; i < l + 1; i++) truck(m, -w + 2.6 + i * 4, -3.8, -Math.PI / 2, ice);
      for (i = -w + 2; i < w - 2; i += 4) if (l < 3 || i > 1) { m.box(i, 4, 6, i + 2.6, 8, 7.2, C.steel); m.cyl(i + 1.3, 6, 7.2, 7.5, 1.1, 10, C.dark, C.tar2); }
      if (l > 1) for (i = 0; i < 2; i++) m.cyl(8 + i * 2.8, -9.6, 0, 5.5, 1.1, 12, ice, blue);
      if (l > 2) {                                       // the deep-freeze store, with a snowflake on it
        m.box(-12, 3, 6, 0, 11, 14, ice, pale); m.box(-12.1, 2.9, 12.2, 0.1, 11.1, 13.2, blue);
        for (i = 0; i < 3; i++) {
          var a = i * Math.PI / 3 + Math.PI / 6, c = Math.cos(a) * 2, s = Math.sin(a) * 2, nx = -Math.sin(a) * 0.16, nz = Math.cos(a) * 0.16;
          var ring = function (y) { return [[-6 - c - nx, y, 9.2 - s - nz], [-6 + c - nx, y, 9.2 + s - nz], [-6 + c + nx, y, 9.2 + s + nz], [-6 - c + nx, y, 9.2 - s + nz]]; };
          m.hexa(ring(2.8), ring(3), blue, blue, 1);
        }
      }
      letters(m, 'COLD STORE', l > 2 ? 6 : 0, 0, 6, 1.9, l > 2 ? 11 : w * 1.7, blue, 1);
      return l > 2 ? 14 : 8;
    },
    bus: function (m, l) {
      var bays = [3, 4, 6][l - 1], w = [6, 8, 10][l - 1], i, h, px, step = 22 / bays;
      m.flat(-13, -13, 13, 13, 0.06, C.tar);
      m.flat(-12, -12.4, 12, 2.4, 0.07, C.tar2);                           // the stands themselves
      h = block(m, -w, 4, w, 11, 0, l > 1 ? 2 : 1, 2.9, 23);
      m.box(-w - 0.2, 3.7, 0, w + 0.2, 4.1, 0.45, C.yellow);               // kerb at the doors
      m.box(-w + 1.2, 3.75, 0.45, w - 1.2, 3.95, 2.9, C.glass, null, 1);
      letters(m, 'BUSES', 0, 3.6, h, 1.9, w * 1.5, C.paint, 1.2);
      for (i = 0; i < bays; i++) {                                         // numbered bays, buses in some of them
        px = -11 + (i + 0.5) * step;
        m.box(px - 1.4, -11.4, 0.075, px - 1.3, 3.2, 0.085, C.paint);
        m.box(px + 1.3, -11.4, 0.075, px + 1.4, 3.2, 0.085, C.paint);
        if (i < l + 1) bus(m, px, -4.2 + (i % 2) * 1.6, -Math.PI / 2, [C.brand, C.blue, C.red, C.orange, 0x9aa3a5, C.yellow][i % 6]);
      }
      if (l > 1) for (i = 0; i < bays; i++) {                              // a canopy over each bay, gaps between
        px = -11 + (i + 0.5) * step;
        m.box(px - step / 2 + 0.5, -9.8, 5.4, px + step / 2 - 0.5, 3.2, 5.8, C.wall, C.roof);
        m.box(px - step / 2 + 0.5, -9.9, 5.8, px + step / 2 - 0.5, -9.6, 6.2, C.brand);
        m.box(px - 0.2, -9.4, 0, px + 0.2, -9, 5.4, C.steel);
      }
      if (l > 2) {                                                         // shelters out front, and a timetable clock
        for (i = 0; i < 3; i++) {
          px = -8 + i * 8;
          m.box(px - 2.6, -12.2, 0, px + 2.6, -11.4, 2.9, C.glass, null, 0.9);
          m.box(px - 2.8, -12.4, 2.9, px + 2.8, -9.6, 3.2, C.brand, C.roof);
          m.box(px - 1.6, -11.3, 0.45, px + 1.6, -11.1, 1, C.wood);
        }
        m.cyl(11, -9.4, 0, 7, 0.22, 8, C.steel);
        m.cyl(11, -9.4, 7, 8.4, 1.1, 10, C.wall, C.roof); m.box(11.2, -9.5, 7.4, 11.3, -9.3, 8, C.dark);
      }
      tree(m, -12, -8, 0.6, 3); tree(m, 12, 1, 0.6, 9);
      return l > 2 ? 9.2 : l > 1 ? 6.1 : Math.max(h, 4.5);
    },
    rail: function (m, l) {
      var w = [6, 9, 12][l - 1], i, j, two = l > 2, far = two ? 26 : 22, brick = 0xc98d6b, slate = 0x54676b;
      m.flat(-13, -13, 13, 13, 0.06, 0xbfb49a);
      m.box(-13, 13.4, 0, 13, 17, 1, C.slab, C.wall2); m.box(-13, 16.7, 1, 13, 17, 1.04, C.yellow);
      m.box(-w, 2, 0, w, 10, 5, brick, C.roof); m.box(-w - 0.2, 1.8, 4.6, w + 0.2, 10.2, 5.1, C.wall);
      for (i = -w + 1; i < w - 1; i += 2.4) { m.box(i, 1.9, 0.6, i + 1.5, 2, 3.8, C.glass, null, 1); m.box(i, 10, 0.6, i + 1.5, 10.1, 3.8, C.glass, null, 1); }
      m.hexa([[-w, 2, 5.1], [w, 2, 5.1], [w, 10, 5.1], [-w, 10, 5.1]], [[-w + 1.6, 5.6, 7.4], [w - 1.6, 5.6, 7.4], [w - 1.6, 6.4, 7.4], [-w + 1.6, 6.4, 7.4]], slate, slate);
      if (l < 2) { for (i = -11; i < 12; i += 5.5) m.box(i - 0.1, 14.4, 1, i + 0.1, 14.6, 4, C.steel); m.box(-12.6, 12.4, 4, 12.6, 16.2, 4.3, C.brand, C.roof); }
      else for (j = 0; j < 12; j++) {                    // a glass roof over the tracks
        var c = (12 + far) / 2, ry = (far - 12) / 2, at = function (a) { return [c - Math.cos(a) * ry, 1 + Math.sin(a) * 9]; };
        var A = at(Math.PI * j / 12), B = at(Math.PI * (j + 1) / 12);
        for (i = 0; i < 5; i++) {
          var x = -13 + i * 6.4, ends = function (z) { return [[x, A[0], A[1] + z], [x + 0.4, A[0], A[1] + z], [x + 0.4, B[0], B[1] + z], [x, B[0], B[1] + z]]; };
          m.hexa(ends(0), ends(0.35), C.wall);
          if (i < 4 && j > 3 && j < 8) m.face([[x + 0.4, A[0], A[1]], [x + 6.4, A[0], A[1]], [x + 6.4, B[0], B[1]], [x + 0.4, B[0], B[1]]], 0x8fb3bb, 0.7, [0, c, 0]);
        }
      }
      if (two) {                                         // clock tower
        m.box(-2.2, 0.6, 0, 2.2, 5, 13, brick, C.roof); m.cyl(0, 2.8, 13, 16.4, 3.2, 4, slate, null, 0.05);
        m.box(-1.3, 0.5, 9.6, 1.3, 0.6, 12.2, 0xfff4d8, null, 1); m.box(-0.1, 0.42, 10.8, 0.1, 0.5, 12, C.dark); m.box(-0.1, 0.42, 10.8, 0.9, 0.5, 11, C.dark);
      }
      for (i = 0; i < l * 2; i++) tree(m, -11 + (i % 3) * 5, -10.5 + Math.floor(i / 3) * 5, 0.65, i + 2);
      car(m, 9, -7, 0.2, C.yellow); car(m, 9, -10, 0.2, C.yellow);
      return two ? 16 : l > 1 ? 10 : 7.4;
    }
  };

  /* Not yours yet, yours and empty, or built on. */
  function plot(m, l, i) {
    var R = Sim.rnd2, j;
    if (l && l.b) return LOT[l.b](m, l.lv);
    m.flat(-13, -13, 13, 13, 0.06, l ? C.sand : 0x93a765);
    var sign = function (text, w, col) {
      [-w * 0.35, w * 0.35].forEach(function (x) { m.box(x - 0.14, -12.4, 0, x + 0.14, -12.2, 3.4, C.wood); });
      m.box(-w / 2, -12.6, 1.5, w / 2, -12.4, 4.1, col); letters(m, text, 0, -12.6, 2.2, 1.6, w * 0.84, C.paint, 0.5);
    };
    if (!l) {
      for (j = 0; j < 9; j++) m.blob(-11 + R(j, i + 40) * 22, -7 + R(j, i + 50) * 18, 0.5, 0.8 + R(j, i + 60), 0.9, C.leaf[j % 4], j + i);
      [[-12.6, -12.6], [12.6, -12.6], [12.6, 12.6], [-12.6, 12.6]].forEach(function (c) {
        m.box(c[0] - 0.12, c[1] - 0.12, 0, c[0] + 0.12, c[1] + 0.12, 1.5, C.paint); m.box(c[0] - 0.14, c[1] - 0.14, 1.1, c[0] + 0.14, c[1] + 0.14, 1.55, C.red);
      });
      sign('FOR SALE', 9, C.red);
      return 3;
    }
    fence(m, -12.8, -12, 12.8, 12.8, 1.3);
    m.box(-9, -7, 0, 9, 7, 0.14, C.slab2, C.slab);
    for (j = 0; j < 4; j++) m.box(-9 + j * 6 - 0.2, -7, 0.14, -8.6 + j * 6, 7, 0.4, C.soil);
    m.cyl(9.6, 10, 0, 2, 2.6, 7, C.soil, null, 0); m.cyl(6.4, 10.4, 0, 1.4, 2, 7, C.soil, null, 0);
    m.box(-11.6, 8.6, 0, -5.6, 11.4, 2.5, C.orange, C.wall2); m.box(-10, 8.5, 1, -8, 8.6, 1.9, C.glass, null, 1);
    m.box(4, -2, 0.5, 7, 0, 1.9, C.yellow); m.box(3.8, -2.2, 0, 7.2, 0.2, 0.6, C.dark); m.box(4.2, -1.8, 1.9, 5.6, -0.2, 3.1, C.glass, C.yellow);      // digger
    m.hexa([[6.6, -1.2, 1.4], [7.2, -1.2, 1.4], [7.2, -0.8, 1.4], [6.6, -0.8, 1.4]], [[8.6, -1.2, 4.2], [9.2, -1.2, 4], [9.2, -0.8, 4], [8.6, -0.8, 4.2]], C.yellow);
    m.box(8.4, -1.5, 1, 9.6, -0.5, 2, C.dark); m.box(8.8, -1.15, 1.8, 9.1, -0.85, 4.1, C.yellow);
    sign('LOT ' + (i + 1), 6, C.brand);
    return 4;
  }

  /* ---------------- small things that move ----------------
     Road traffic, the radar, the dish and the trains. Where each one is
     comes from the clock, like everything else. */
  function prop(name, make) {
    if (!planeMesh[name]) { var m = new Mesh(); make(m); planeMesh[name] = upload(m); }
    return planeMesh[name];
  }
  function carMesh(col, big) {
    return prop((big ? 'truck' : 'car') + col, function (m) {
      (big ? truck : car)(m, 0, 0, 0, col);
      var x = big ? 2.9 : 1.5; m.box(x, -0.5, 0.5, x + 0.06, 0.5, 0.75, 0xfff1c9, null, 2); m.box(big ? -3.05 : -1.55, -0.5, 0.6, big ? -3 : -1.5, 0.5, 0.75, 0xff4433, null, 2);
    });
  }
  function radarMesh() {
    return prop('radar', function (m) { m.box(-2.2, -0.2, 0, 2.2, 0.2, 0.9, C.steel, C.wall); m.box(-0.15, -0.15, -0.8, 0.15, 0.15, 0, C.dark); });
  }
  function dishMesh() {
    return prop('dish', function (m) {
      m.tube([{ p: 0.3, r: 0.2, z: 2.8 }, { p: 0.7, r: 2.4, z: 2.8 }, { p: 1.5, r: 3.6, z: 2.8 }], 16, 0xf6f4ee, true);
      m.tube([{ p: 1.5, r: 3.6, z: 2.8 }, { p: 0.75, r: 2.4, z: 2.8 }, { p: 0.4, r: 0.1, z: 2.8 }], 16, C.roof, true);
      m.box(-0.8, -0.6, 0, 0.5, 0.6, 3.2, C.steel); m.box(0.5, -0.08, 2.7, 3, 0.08, 2.9, C.dark); m.box(2.8, -0.3, 2.5, 3.2, 0.3, 3.1, C.red);
    });
  }
  function coachMesh(end) {
    return prop((end ? 'loco' : 'coach') + C.brand, function (m) {
      var x1 = end ? 2.6 : 4;
      m.box(-4, -1.1, 0.5, x1, 1.1, 3.4, C.paint, C.wall2); m.box(-4, -1.14, 0.9, x1, 1.14, 1.4, C.brand);
      m.box(-3.6, -1.15, 1.9, x1 - 0.4, 1.15, 2.8, C.dark, null, 0.9);
      if (end) {
        m.hexa([[2.6, -1.1, 0.5], [4.1, -0.8, 0.5], [4.1, 0.8, 0.5], [2.6, 1.1, 0.5]], [[2.6, -1.1, 3.4], [2.9, -0.8, 3.3], [2.9, 0.8, 3.3], [2.6, 1.1, 3.4]], C.brand);
        m.box(3.9, -0.5, 0.9, 4.15, 0.5, 1.2, 0xfff1c9, null, 2);
      }
      m.box(-3.4, -0.9, 0, -1.8, 0.9, 0.5, C.dark); m.box(1.2, -0.9, 0, 2.8, 0.9, 0.5, C.dark);
    });
  }
  function roadBusMesh(col) {
    return prop('roadbus' + col, function (m) {
      bus(m, 0, 0, 0, col);
      m.box(5, -0.9, 0.9, 5.06, 0.9, 1.2, 0xfff1c9, null, 2); m.box(-5.06, -0.9, 0.9, -5, 0.9, 1.2, 0xff4433, null, 2);
    });
  }
  function moves(list, crew) {
    var p = site.plan, X = p.X, sec = Date.now() / 1000, out = [], R = Sim.rnd2, i, paint = [0xe8e6de, C.red, C.blue, 0x39464a, C.orange, 0x9aa3a5];
    var add = function (mesh, x, y, z, yaw, size) {
      if (size > 0.01) out.push({ mesh: mesh, m: model({ x: x, y: y, z: z, yaw: yaw, pitch: 0, size: size }) });
    };
    crew.length = 0;
    list.forEach(function (q) { if (q.serve != null) serve(q, add, crew); if (q.care != null) mend(q, add, crew, sec); });
    kerb(p, sec, add, paint); strollers(p, sec, crew);
    var edge = function (x) { return 1 - smooth(X - 9, X - 3, Math.abs(x)); };          // nothing drives off the slab
    for (i = 0; i < 3 + site.gates * 2; i++) {
      var way = i % 2 ? 1 : -1, v = 9 + (i % 2);                  // one speed a lane, so nobody drives through anybody
      var x = (((i * 2 * X / (3 + site.gates * 2) + R(i, 902) * 5 + sec * v) % (2 * X)) - X) * way;
      add(carMesh(paint[i % 6], R(i, 905) < 0.25), x, way > 0 ? 72.2 : 76.8, 0.06, way > 0 ? 0 : Math.PI, edge(x));
    }
    add(radarMesh(), site.tower[0], site.tower[1], 26.4, sec * 1.6, 1);
    site.lots.forEach(function (l, n) {
      if (!l || !l.b || growth() < 1) return;
      var sx = (n - 2.5) * p.pitch;
      if (l.b === 'weather' && l.lv > 2) add(dishMesh(), sx + 5, LOT_Y - 5, 7, sec * 0.5, 1);
      if (l.b === 'bus') for (var q = 0; q < l.lv + 1; q++) {              // services running the airport road
        var bw = q % 2 ? 1 : -1, bv = 7 + (q % 2) * 1.5;
        var bx = (((q * 2 * X / (l.lv + 1) + R(q, 911) * 7 + sec * bv) % (2 * X)) - X) * bw;
        add(roadBusMesh([C.brand, C.blue, C.red, C.orange][q % 4]), bx, bw > 0 ? 72.2 : 76.8, 0.06, bw > 0 ? 0 : Math.PI, edge(bx));
      }
      if (l.b === 'rail') for (var k = 0; k < (l.lv > 2 ? 2 : 1); k++) {
        /* in, a stop at the platform, and out again */
        var u = (sec + k * 23) % 46, dir = k ? -1 : 1, run = 2 * X + 60, cars = 2 + l.lv;
        var at = u < 12 ? -run * Math.pow(1 - u / 12, 2) : u < 20 ? 0 : run * Math.pow(Math.min(1, (u - 20) / 12), 2);
        for (var c = 0; c < cars; c++) {
          var cx = sx + dir * (at + (cars / 2 - c - 0.5) * 8.3);
          add(coachMesh(c === 0 || c === cars - 1), cx, RAIL_Y - 1.2 + k * 4, 0.32, (c === cars - 1) === (dir > 0) ? Math.PI : 0, edge(cx));
        }
      }
    });
    return out;
  }

  /* ---------------- the turnaround ----------------
     What happens round an aircraft between its landing and its next flight.
     `u` runs from 0 to 1 over that time, so a reload picks it up where it
     was and a better hangar makes everybody walk faster. */
  var STEPS = [[0.10, 'Steps on the way', 'Loader on the way'], [0.40, 'Passengers are getting off', 'Unloading the freight'],
               [0.50, 'Cleaning and fuelling', 'Fuelling'], [0.86, 'Passengers are boarding', 'Loading the freight'], [1, 'Ready in a moment', 'Ready in a moment']];
  function stepOf(u, freight) { for (var i = 0; i < 4 && u >= STEPS[i][0]; i++); return STEPS[i][freight ? 2 : 1]; }

  /* A route walked by distance, with the corners cut a little. */
  function route(pts) {
    var at = [0]; for (var i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    var spot = function (d) {
      for (var i = 1; i < pts.length; i++) if (d <= at[i] || i === pts.length - 1) {
        var u = Math.max(0, Math.min(1, (d - at[i - 1]) / ((at[i] - at[i - 1]) || 1)));
        return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * u, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * u];
      }
    };
    return { len: at[at.length - 1], to: at, at: function (d) {
      var a = spot(d - 0.7), b = spot(d + 0.7), c = spot(d);
      return { x: (a[0] + b[0] + c[0] * 2) / 4, y: (a[1] + b[1] + c[1] * 2) / 4, yaw: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    } };
  }
  function tugMesh() { return prop('tug' + C.brand, function (m) { m.box(-0.9, -0.5, 0.2, 0.9, 0.5, 0.75, C.yellow); m.box(-0.5, -0.45, 0.75, 0.35, 0.45, 1.3, C.dark, C.wall); }); }
  function trolleyMesh(full) {
    return prop('trolley' + full + C.brand, function (m) {
      m.box(-0.85, -0.5, 0.2, 0.85, 0.5, 0.42, C.dark, C.steel);
      if (full) { m.box(-0.75, -0.42, 0.42, -0.1, 0.42, 0.95, 0x8a5a3c); m.box(-0.05, -0.42, 0.42, 0.4, 0.3, 0.85, C.blue); m.box(0.42, -0.3, 0.42, 0.78, 0.42, 1.05, 0x39464a); }
      m.box(-0.85, -0.5, 1.2, 0.85, 0.5, 1.28, C.brand); [-0.8, 0.8].forEach(function (x) { m.box(x - 0.04, -0.46, 0.4, x + 0.04, 0.46, 1.2, C.steel); });
    });
  }
  function bowserMesh() { return prop('bowser', function (m) { bowser(m, 0, 0); m.box(-0.2, -1, 0.5, 0.3, -0.78, 1.1, C.red); }); }
  /* steps up to the door, or a lift for freight; the door is at 0, 0 */
  function stepsMesh(type, z) {
    return prop('steps' + type + C.brand, function (m) {
      if (SHAPE[type].freight) {
        m.box(-2.7, -0.9, 0.15, -0.2, 0.9, 0.5, C.yellow, C.dark); m.box(-2.6, -0.85, z - 0.16, -0.05, 0.85, z, C.steel, C.roof);
        [-0.7, 0.7].forEach(function (y) { m.hexa([[-2.5, y - 0.06, 0.5], [-2.3, y - 0.06, 0.5], [-2.3, y + 0.06, 0.5], [-2.5, y + 0.06, 0.5]], [[-0.5, y - 0.06, z - 0.16], [-0.3, y - 0.06, z - 0.16], [-0.3, y + 0.06, z - 0.16], [-0.5, y + 0.06, z - 0.16]], C.yellow); });
        return;
      }
      for (var i = 0; i < 6; i++) m.box(-2.5 + i * 0.36, -0.5, 0.1, -2.12 + i * 0.36, 0.5, 0.15 + (z - 0.15) * (i + 1) / 6, C.wall2, C.roof);
      m.box(-0.36, -0.5, z - 0.12, 0, 0.5, z, C.wall2, C.roof); m.box(-0.3, -0.45, 0.1, -0.1, 0.45, z - 0.1, C.steel);
      [-0.56, 0.5].forEach(function (y) { m.hexa([[-2.5, y, 0.55], [-0.35, y, z + 0.35], [-0.35, y + 0.06, z + 0.35], [-2.5, y + 0.06, 0.55]], [[-2.5, y, 0.68], [-0.35, y, z + 0.48], [-0.35, y + 0.06, z + 0.48], [-2.5, y + 0.06, 0.68]], C.brand); });
    });
  }

  function serve(q, add, crew) {
    var s = SHAPE[q.type], u = q.serve, L = s.len, r = s.r, x = q.x, y = q.y, near = q.row === 'a', hw = near ? 8.2 : 6.1, side, k;
    var out = near ? 12.2 : -19.4, road = near ? 8.2 : -21.7, doorY = y + L / 2 - r * 2.8, doorX = x - r * 0.93, z = r + (s.high ? 0.5 : 0.95) - r * 0.35;
    var fade = function (py) { return near ? 1 : 1 - smooth(-21.6, -19.9, py); };          // the far row has no building to come out of
    var along = function (a, b, c, d) { return u < c ? smooth(a, b, u) : 1 - smooth(c, d, u); };

    /* steps, straight out to the door and back */
    k = out + (doorY - out) * along(0.01, 0.10, 0.88, 0.96);
    if (u > 0.01 && u < 0.96) add(stepsMesh(q.type, z), doorX, k, 0, 0, fade(k));

    /* luggage: a tug and two trolleys, round the wing tip to the hold and out again */
    var yb = y - L * 0.24, back = x + r + 1.8, R = route([[x + hw, out], [x + hw, yb], [back, yb], [back, yb - 2.8], [x + hw, yb - 2.8], [x + hw, out]]);
    var stop = R.to[2] - 0.4, d = u < 0.5 ? stop * smooth(0.05, 0.16, u) : stop + (R.len + 4.6 - stop) * smooth(0.58, 0.74, u);
    if (u > 0.05 && u < 0.74) for (k = 0; k < 3; k++) {
      side = d - k * 2.05; if (side < 0 || side > R.len) continue;
      var c = R.at(side); add(k ? trolleyMesh(u > 0.24 ? 1 : 0) : tugMesh(), c.x, c.y, 0, c.yaw, fade(c.y));
    }

    /* fuel: in front of the wing, then back the way it came */
    var fx = x + Math.min(4.1, Math.max(r + 1.6, s.span * 0.3)), fy = y + (s.sweep ? 0.03 : 0.10) * L + 2.7, F = route([[fx + 1.5, out], [fx + 0.2, road - 0.6], [fx, Math.min(fy, road - 1.4)]]);
    if (u > 0.26 && u < 0.72) { c = F.at(F.len * along(0.26, 0.36, 0.62, 0.72)); add(bowserMesh(), c.x, c.y, 0, c.yaw, 0.8 * fade(c.y)); }

    /* and the people, one behind the other */
    var foot = doorX - 2.6, go = [[doorX + 0.2, doorY, z], [doorX - 0.3, doorY, z], [foot, doorY, 0.1], [foot - 0.5, doorY + 0.5, 0.1], [foot - 0.4, out - 1, 0.1]];
    var n = s.freight ? 4 : Math.min(13, 4 + Math.round(AC_BY_ID[q.type].seats / 12));
    line(crew, go, n, (u - 0.11) / 0.29, q.seed, s.freight, near); line(crew, go.slice().reverse(), n, (u - 0.5) / 0.36, q.seed + 50, s.freight, near);
  }
  /* ---- in for a service: platforms against it, a van, cones and lamps ---- */
  function dockMesh(z) {
    return prop('dock' + z.toFixed(1), function (m) {
      [-1.3, 1.2].forEach(function (x) { [-0.5, 0.4].forEach(function (y) { m.box(x, y, 0, x + 0.1, y + 0.1, z + 0.75, C.yellow); }); });
      m.box(-1.35, -0.55, z - 0.1, 1.35, 0.55, z, C.steel, C.roof);
      m.box(-1.35, -0.55, z + 0.68, 1.35, -0.47, z + 0.76, C.yellow);
      for (var i = 1; i < 5; i++) m.box(1.32, -0.3, z * i / 5, 1.4, 0.3, z * i / 5 + 0.07, C.steel);
    });
  }
  function kitMesh() {
    return prop('kit' + C.brand, function (m) {               // everything that stands on the ground, the van at 0, 0
      m.box(-1.5, -0.62, 0.3, 0.55, 0.62, 1.55, C.wall, C.roof); m.box(0.55, -0.6, 0.3, 1.35, 0.6, 0.95, C.wall, C.brand); m.box(0.5, -0.56, 0.95, 0.95, 0.56, 1.4, C.glass, C.roof);
      m.box(-1.52, -0.64, 0.62, 0.56, 0.64, 0.86, C.brand); m.box(0.6, -0.2, 1.4, 0.8, 0.2, 1.54, 0xffa726, null, 2);
      [-0.95, 0.85].forEach(function (x) { m.box(x - 0.25, -0.68, 0, x + 0.25, 0.68, 0.46, C.dark); });
    });
  }
  function lampMesh() {
    return prop('lamp', function (m) {
      m.box(-0.35, -0.35, 0, 0.35, 0.35, 0.3, C.yellow, C.dark); m.box(-0.05, -0.05, 0.3, 0.05, 0.05, 2.5, C.steel); m.box(-0.45, -0.1, 2.5, 0.45, 0.12, 2.95, 0xfff1c9, null, 2);
    });
  }
  function coneMesh() { return prop('cone', function (m) { m.box(-0.22, -0.22, 0, 0.22, 0.22, 0.06, C.dark); m.cyl(0, 0, 0.06, 0.62, 0.15, 6, C.orange, C.paint, 0.04); }); }
  function mend(q, add, crew, sec) {
    var s = SHAPE[q.type], L = s.len, r = s.r, zc = r + (s.high ? 0.5 : 0.95), near = q.row === 'a', x = q.x, y = q.y, i;
    var ey = s.span * (s.prop ? 0.21 : 0.185), wing = y + L * (s.high ? 0.10 : 0.13), z = Math.max(0.9, zc - r * 0.4), side = q.seed % 2 ? 1 : -1;
    add(dockMesh(z), x + side * ey, wing + 1.5, 0, 0, 1);
    add(dockMesh(z), x - side * (r + 0.75), y + L * 0.28, 0, Math.PI / 2, 1);
    add(kitMesh(), x - side * (r + 2.6), y - L * 0.14, 0, side > 0 ? 1.1 : 2.0, 0.95);
    add(lampMesh(), x + side * (ey + 2.2), wing + 2.6, 0, side * 0.8, 1); add(lampMesh(), x - side * (r + 1.9), y + L * 0.42, 0, -side * 0.7, 1);
    for (i = 0; i < 4; i++) add(coneMesh(), x + (i < 2 ? -1 : 1) * Math.min(s.span / 2, near ? 7.6 : 5.6), y + (i % 2 ? 0.2 : -0.16) * L, 0, 0, 1);
    /* three mechanics: one at the engine, one at the door, one fetching things */
    var w = 0.5 - 0.5 * Math.cos(sec * 0.35 + q.seed), bob = Math.sin(sec * 0.9 + q.seed) * 0.8;
    crew.push([x + side * ey + bob, wing + 1.35, z, 5], [x - side * (r + 0.75), y + L * 0.28 + bob * 0.8, z, 0],
              [x - side * (r + 2.2 - w * 0.9), y - L * 0.06 + w * L * 0.24, 0.1, 5]);
  }
  function line(crew, pts, n, u, seed, freight, near) {
    if (u <= 0 || u >= 1) return;
    var at = [0], i, j; for (i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    for (i = 0; i < n; i++) {
      var d = (u - i / n * 0.62) / 0.38 * at[at.length - 1]; if (d <= 0 || d >= at[at.length - 1]) continue;
      j = 1; while (d > at[j]) j++;
      var a = pts[j - 1], b = pts[j], w = (d - at[j - 1]) / (at[j] - at[j - 1]), o = freight ? 0 : (Sim.rnd2(seed, i) - 0.5) * 0.5, py = a[1] + (b[1] - a[1]) * w;
      if (!near && py > -21.2) continue;
      crew.push([a[0] + (b[0] - a[0]) * w + (j > 2 ? o : 0), py + (j < 3 ? o * 0.6 : 0), a[2] + (b[2] - a[2]) * w, freight ? 6 : Math.floor(Sim.rnd2(seed + 9, i) * 6)]);
    }
  }

  /* Small figures, all in one buffer: there can be a hundred. */
  var figures = null, crowd = null;
  function crowdMesh(crew) {
    if (!figures) figures = [0x2f5f8a, 0xb9573f, 0xe9e3d3, 0x2b3335, 0x7b6a9a, 0xd09a3a, 0].map(function (col, i) {
      var m = new Mesh();
      if (i === 6) { m.box(-0.6, -0.6, 0, 0.6, 0.6, 0.22, C.dark, C.steel); m.box(-0.52, -0.52, 0.22, 0.52, 0.52, 1.05, 0xb08a5a, 0xc7a273); }
      else { m.box(-0.12, -0.09, 0, 0.12, 0.09, 0.32, 0x39464a); m.box(-0.15, -0.11, 0.32, 0.15, 0.11, 0.72, col); m.box(-0.09, -0.09, 0.72, 0.09, 0.09, 0.94, [0xe3b591, 0xa8714d, 0x6f4a35][i % 3], [0x3a2b22, 0x6b5138, 0x1f1a18][i % 3]); }
      return new Float32Array(m.d);
    });
    var size = 0, at = 0; crew.forEach(function (c) { size += figures[c[3]].length; });
    if (!crowd) { crowd = upload({ d: [] }); crowd.room = 0; }
    if (size > crowd.room) { crowd.room = size * 2; crowd.d = new Float32Array(crowd.room); }
    if (size) crew.forEach(function (c) {
      var f = figures[c[3]]; crowd.d.set(f, at);
      for (var i = at, end = at + f.length; i < end; i += 11) { crowd.d[i] += c[0]; crowd.d[i + 1] += c[1]; crowd.d[i + 2] += c[2]; }
      at += f.length;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, crowd.b); if (size) gl.bufferData(gl.ARRAY_BUFFER, crowd.d.subarray(0, size), gl.DYNAMIC_DRAW);
    crowd.n = size / 11; return crowd;
  }

  /* ---------------- in front of the terminal ---------------- */
  function busMesh() {
    return prop('bus' + C.brand, function (m) {
      m.box(-3.3, -0.9, 0.35, 3.3, 0.9, 2.4, C.paint, C.wall2); m.box(-3.32, -0.93, 0.6, 3.32, 0.93, 1.05, C.brand); m.box(-2.9, -0.94, 1.3, 2.9, 0.94, 2.05, C.dark, null, 0.8);
      m.box(3.28, -0.75, 1.2, 3.34, 0.75, 2.1, C.dark); m.box(3.28, -0.7, 0.55, 3.36, 0.7, 0.75, 0xfff1c9, null, 2); m.box(-3.36, -0.7, 0.55, -3.28, 0.7, 0.75, 0xff4433, null, 2);
      [-2.1, 2.1].forEach(function (x) { m.box(x - 0.45, -0.95, 0, x + 0.45, 0.95, 0.5, C.dark); });
    });
  }
  /* off the main road, a stop at the doors, and back onto it */
  function kerb(p, sec, add, paint) {
    var n = 1 + site.gates, h = p.half - 3, loop = 46;
    for (var i = 0; i < n; i++) {
      var u = (sec + i * loop / n) % loop, round = Math.floor((sec + i * loop / n) / loop), sx = -h * 0.55 + i * h * 1.1 / Math.max(1, n - 1) * 0.8;
      var go = glide([[-p.X, 72.2, 0, 0], [-h, 72.2, 0, 9], [-h, 32, 0, 14], [sx - 7, 32, 0, 17], [sx, 29.7, 0, 19, -1], [sx, 29.7, 0, 27], [sx + 7, 32, 0, 29, 1], [h, 32, 0, 32], [h, 72.2, 0, 37], [p.X, 72.2, 0, 46]], u);
      if (u > 18.6 && u < 27.4) go.yaw = 0;
      add(i ? carMesh(paint[Math.floor(Sim.rnd2(round, i + 40) * 6)], false) : busMesh(), go.x, go.y, 0.06, go.yaw, (1 - smooth(p.X - 9, p.X - 3, Math.abs(go.x))));
    }
  }
  function strollers(p, sec, crew) {
    for (var i = 0, n = 5 + site.gates * 3; i < n; i++) {
      var v = 0.7 + Sim.rnd2(i, 61) * 0.5, w = i % 3 ? p.X * 2 - 16 : p.half * 2 - 12, q = (Sim.rnd2(i, 62) * w + sec * v) % w - w / 2;
      crew.push([i % 2 ? q : -q, i % 3 ? (i % 2 ? 69.5 : 79.5) : 27.9 + Sim.rnd2(i, 63) * 0.4, 0.07, Math.floor(Sim.rnd2(i, 64) * 6)]);
    }
  }

  /* ---------------- the weather ----------------
     Only to look at. It follows from where the airport lies, the date and
     the hour, so everybody at one airport sees the same sky. */
  var DRY = 'AE QA KW SA OM EG IQ IR JO DZ NA PE'.split(' ');
  var HARSH = 'CA RU KZ MN CN KR UA BY US'.split(' ');                                        // far from the sea: hotter summers, colder winters
  function weather(t) {
    var home = AIRPORT_BY_CODE[S.home], lat = Math.abs(home.lat), hour = hourAt(t, home), dry = DRY.indexOf(home.cc) >= 0 ? 0.3 : 0;
    var year = Math.cos((t - Date.UTC(2031, 6, 22)) / 86400000 / 365.25 * TAU) * (home.lat < 0 ? -1 : 1);
    var far = HARSH.indexOf(home.cc) >= 0 ? 1 : 0, warm = 28 - 0.46 * Math.max(0, lat - 10) - far * 1.5 + year * lat * (0.2 + far * 0.09) + (dry ? 5 : 0) - Math.cos((hour - 3) / 24 * TAU) * 3.5;
    var sky = function (at) {                                             // a new sky every six hours, one running into the next
      var q = at / 21600000, n = Math.floor(q), f = q - n; f = f * f * (3 - 2 * f);
      return Sim.rnd2(home.idx + 5077, n) * (1 - f) + Sim.rnd2(home.idx + 5077, n + 1) * f;
    };
    var v = sky(t), fall = smooth(0.66 + dry, 0.90 + dry * 0.5, v), cold = 1 - smooth(-0.5, 1.5, warm), lie = 0, i;
    for (i = 0; i < 5; i++) lie += smooth(0.66 + dry, 0.90, sky(t - i * 9000000)) / 5;
    var mist = warm < 15 && !dry ? (1 - smooth(1.5, 3.5, Math.abs(hour - 6.5))) * smooth(0.28, 0.36, v) * (1 - smooth(0.50, 0.58, v)) : 0;
    var w = { cloud: smooth(0.36, 0.68, v) * (dry ? 0.45 : 1), rain: fall * (1 - cold), snow: fall * cold, lie: Math.min(1, lie * 2.6) * (1 - smooth(0, 2.5, warm)), mist: mist, temp: Math.round(warm) };
    w.wet = Math.max(w.rain > 0.02 ? Math.min(1, w.rain * 2) : 0, smooth(0.66 + dry, 0.90, sky(t - 3600000)) * (1 - cold) * 0.7);
    w.name = w.snow > 0.05 ? (w.snow > 0.5 ? 'Snow' : 'Light snow') : w.rain > 0.05 ? (w.rain > 0.5 ? 'Rain' : 'Light rain') : mist > 0.3 ? 'Mist' : w.cloud > 0.75 ? 'Overcast' : w.cloud > 0.25 ? 'Some clouds' : 'Clear';
    return w;
  }
  var CALM = { cloud: 0, rain: 0, snow: 0, lie: 0, mist: 0, wet: 0 };
  /* drops and flakes, on the canvas that carries the labels */
  function falling(w, night) {
    var sec = Date.now() / 1000, i, x, y, a = W * H / 520000, n;
    if (w.rain > 0.03) {
      n = Math.min(420, Math.round(a * (90 + 260 * w.rain))); lx.beginPath();
      for (i = 0; i < n; i++) {
        var v = 620 + Sim.rnd2(i, 71) * 380, len = 9 + v * 0.011; y = (Sim.rnd2(i, 72) * H + sec * v) % (H + 40) - 20; x = ((Sim.rnd2(i, 73) * W - y * 0.16) % W + W) % W;
        lx.moveTo(x, y); lx.lineTo(x - len * 0.16, y + len);
      }
      lx.lineWidth = 1; lx.strokeStyle = night > 0.5 ? 'rgba(190,212,235,.34)' : 'rgba(240,248,255,.55)'; lx.stroke();
    }
    if (w.snow > 0.03) {
      n = Math.min(380, Math.round(a * (80 + 240 * w.snow))); lx.beginPath();
      for (i = 0; i < n; i++) {
        var f = 34 + Sim.rnd2(i, 74) * 46, r = 0.9 + Sim.rnd2(i, 75) * 1.5; y = (Sim.rnd2(i, 76) * H + sec * f) % (H + 20) - 10;
        x = ((Sim.rnd2(i, 77) * W + Math.sin(sec * 0.7 + i) * 14 - sec * 9) % W + W) % W; lx.moveTo(x + r, y); lx.arc(x, y, r, 0, TAU);
      }
      lx.fillStyle = night > 0.5 ? 'rgba(225,235,248,.7)' : 'rgba(255,255,255,.95)'; lx.fill();
    }
  }

  /* ---------------- the site ---------------- */
  var PART = { office: 1, gates: 2, hangar: 3, fuel: 4, cargo: 5, lot1: 6, lot2: 7, lot3: 8, lot4: 9, lot5: 10, lot6: 11 };
  var Y0 = -82, Y1 = 126, LOT_Y = 99, RAIL_Y = 119.5;
  var AP = 17, BP = 12.8;                                      // stand pitch, near and far rows

  function plan(lv) {
    var stands = [2, 4, 7, 12, 20, 32][lv.gates - 1], nA = Math.min(10, stands), nB = stands - nA;
    var half = Math.max(27, nA * AP / 2 + 4, nB * BP / 2 + 4), X = half + 68, st = [], i;
    for (i = 0; i < nA; i++) st.push({ x: (i - (nA - 1) / 2) * AP, row: 'a' });
    for (i = 0; i < nB; i++) st.push({ x: (i - (nB - 1) / 2) * BP, row: 'b' });
    return { half: half, X: X, nB: nB, stands: st, hx: -half - 34, cx: half + 33, link: X - 13,
             ox: Math.max(-half * 0.5, -half + 17), pitch: Math.min(38, (2 * X - 28) / 5) };
  }

  function buildSite(lv, lots, home, carrier) {
    var m = new Mesh(), p = plan(lv), X = p.X, R = Sim.rnd2, lamps = [], i, j;
    var part = function (n) { m.part = PART[n] || 0; };

    /* a slab of earth, cut like an architect's model */
    m.box(-X, Y0, -7, X, Y1, -2.2, C.soil2);
    m.box(-X, Y0, -2.2, X, Y1, -0.5, C.soil);
    m.box(-X, Y0, -0.5, X, Y1, 0, C.grass);
    for (i = -Math.ceil(X / 24) * 2; i * 12 < X; i += 2) {        // mown stripes
      var s0 = Math.max(-X, i * 12), s1 = Math.min(X, i * 12 + 12);
      if (s1 > s0) m.flat(s0, Y0, s1, Y1, 0.02, C.grass2);
    }

    /* ---- runway and taxiways ---- */
    m.flat(-X, -73, X, -55, 0.05, C.tar2);
    m.flat(-X, -71.5, X, -56.5, 0.08, C.tar);
    for (i = -X + 34; i < X - 34; i += 9) m.flat(i, -64.25, i + 5, -63.75, 0.11, C.paint);
    [-1, 1].forEach(function (s) {
      for (j = 0; j < 8; j++) { var y = -70.6 + j * 1.6 + (j > 3 ? 0.9 : 0); m.flat(s * (X - 4), y, s * (X - 12), y + 0.9, 0.11, C.paint); }
      numbers(m, s < 0 ? '09' : '27', s * (X - 20), -64, 7, 0.11, -s);
      m.flat(s * (X - 36), -67.4, s * (X - 44), -66.2, 0.11, C.paint);
      m.flat(s * (X - 36), -61.8, s * (X - 44), -60.6, 0.11, C.paint);
      m.flat(s * p.link - 4, -56, s * p.link + 4, -12.5, 0.06, C.tar);
      m.flat(s * p.link - 0.15, -56, s * p.link + 0.15, -17, 0.1, C.yellow);
      m.flat(s * p.link - 4, -53.6, s * p.link + 4, -53.1, 0.11, C.yellow);
    });
    m.flat(-p.link - 4, -48, p.link + 4, -40, 0.065, C.tar);
    m.flat(-p.link, -44.15, p.link, -43.85, 0.1, C.yellow);
    m.flat(-p.link - 4, -21, p.link + 4, -12.5, 0.065, C.tar);
    m.flat(-p.link, -17.15, p.link, -16.85, 0.1, C.yellow);
    for (i = -X + 4; i < X; i += 8) [-73.6, -54.4].forEach(function (y) { m.box(i - 0.16, y - 0.16, 0, i + 0.16, y + 0.16, 0.4, 0xfff1c9, null, 2); });
    for (i = -p.link + 8; i < p.link - 6; i += 8) [-48.5, -39.5].forEach(function (y) { m.box(i - 0.13, y - 0.13, 0, i + 0.13, y + 0.13, 0.3, 0x5aa9ff, null, 2); });
    for (i = 0; i < 4; i++) m.box(-X + 46 + i * 1.6, -53, 0, -X + 47 + i * 1.6, -52.4, 0.7, i < 2 ? 0xffffff : 0xff4433, null, 2);

    /* ---- gates: apron, stands, terminal ---- */
    part('gates');
    m.flat(-p.half, -12.6, p.half, 10.6, 0.07, C.slab);
    for (i = -p.half + 8.5; i < p.half; i += 8.5) m.flat(i - 0.06, -12.6, i + 0.06, 10.6, 0.085, C.slab2);
    var bh = p.nB * BP / 2 + 3;
    if (p.nB) m.flat(-bh, -40, bh, -21, 0.07, C.slab);
    p.stands.forEach(function (s) {
      var a = s.row === 'a', y1 = a ? 6.5 : -22.5, y0 = a ? -16.9 : -43.9, w = (a ? AP : BP) / 2;
      m.flat(s.x - 0.13, y0, s.x + 0.13, y1, 0.1, C.yellow);
      m.flat(s.x - 1, y1 - 0.2, s.x + 1, y1 + 0.1, 0.1, C.yellow);
      [-w, w].forEach(function (o) { m.flat(s.x + o - 0.09, y1 - (a ? 19 : 17), s.x + o + 0.09, y1, 0.1, C.paint); });
    });
    var tl = p.half - 2, g = lv.gates, th = 4.6 + g * 0.6, base = 10.6, cols = Math.round(tl / 2.6);
    m.box(-tl, base + 1.2, 0, tl, 27, th, C.wall, C.roof);
    m.box(-tl + 0.6, base, 0.9, tl - 0.6, base + 1.2, th - 0.9, C.glass, C.glass, 1);
    for (i = 0; i <= cols; i++) { var px = -tl + i * 2 * tl / cols; m.box(px - 0.14, base - 0.14, 0, px + 0.14, base + 1.3, th - 0.6, C.wall); }
    for (i = -tl + 2; i < tl - 4; i += 5) m.box(i, 26.95, 1.2, i + 3.4, 27.12, th - 1.4, C.glass, null, 0.8);     // windows on the road side
    m.box(-tl - 1, base - 1.8, th - 0.5, tl + 1, 28, th + 0.35, C.wall, C.roof);
    m.box(-tl - 1.05, base - 1.95, th - 0.4, tl + 1.05, base - 1.8, th + 0.25, C.brand);
    /* level 3 puts a lounge on the roof, which then spreads along it */
    var lw = g < 3 ? 0 : tl * [0.42, 0.6, 0.8, 0.86][g - 3], lh = g > 4 ? 5 : 3.4, lt = th + 0.35 + lh;
    if (lw) {
      var bays = Math.round(lw / 1.6);
      m.box(-lw, 15.6, th + 0.35, lw, 24.4, lt, C.glass, C.roof, 0.95);
      for (i = 0; i <= bays; i++) { var qx = -lw + i * 2 * lw / bays; m.box(qx - 0.1, 15.4, th + 0.35, qx + 0.1, 24.6, lt, C.wall); }
      if (g > 4) m.box(-lw - 0.1, 15.3, th + lh / 2 + 0.2, lw + 0.1, 24.7, th + lh / 2 + 0.55, C.wall);
      m.box(-lw - 1.4, 14.2, lt, lw + 1.4, 25.8, lt + 0.45, C.wall, C.roof);
      m.box(-lw - 1.45, 14.05, lt + 0.05, lw + 1.45, 14.2, lt + 0.4, C.brand);
    }
    if (g > 5) for (i = -lw + 5; i < lw - 9; i += 11) {            // the top level wears a row of sails
      m.hexa([[i, 15, lt + 0.45], [i + 9, 15, lt + 0.45], [i + 9, 25, lt + 0.45], [i, 25, lt + 0.45]],
             [[i, 15, lt + 0.7], [i + 9, 15, lt + 4.6], [i + 9, 25, lt + 4.6], [i, 25, lt + 0.7]], C.wall, 0xf4f1e8);
      m.box(i + 9, 15.5, lt + 0.7, i + 9.1, 24.5, lt + 4.2, C.glass, null, 1);
    }
    if (g > 3) [-1, 1].forEach(function (q) {                      // glass rotundas at both ends
      var rx = q * (tl - 2);
      m.tube([{ p: 0, r: 6, x: rx, y: 12 }, { p: th + 1.2, r: 6, x: rx, y: 12 }], 20, C.glass, false, 0.95);
      for (j = 0; j < 20; j++) m.cyl(rx + Math.cos(j / 20 * TAU) * 6.05, 12 + Math.sin(j / 20 * TAU) * 6.05, 0, th + 1.2, 0.13, 4, C.wall);
      m.cyl(rx, 12, th + 1.2, th + 1.8, 6.9, 24, C.brand, C.roof);
      m.cyl(rx, 12, th + 1.8, th + 3.2, 5.6, 24, C.wall2, C.roof, 1.5);
    });
    for (i = -tl + 6; i < tl - 4; i += 8.5) {                     // a saw of skylights where the roof is free
      if (Math.abs(i) < lw + 5.5 || (g > 3 && Math.abs(i) > tl - 11)) continue;
      m.hexa([[i - 3, 15, th + 0.3], [i + 3, 15, th + 0.3], [i + 3, 23, th + 0.3], [i - 3, 23, th + 0.3]],
             [[i - 3, 15, th + 0.5], [i + 3, 15, th + 2], [i + 3, 23, th + 2], [i - 3, 23, th + 0.5]], C.wall2, C.roof);
      m.box(i + 3, 15.4, th + 0.6, i + 3.08, 22.6, th + 1.8, C.glass, null, 1);
    }
    letters(m, home.city.toUpperCase(), 0, base - 0.4, th + 0.35, 4.4, tl * 1.7, 0x1f3b36, 1);
    p.stands.forEach(function (s) {
      if (s.row !== 'a') return;                                  // jet bridge, baggage tugs
      if (g < 2) {                                                // level 1 still walks to the aircraft
        for (var z = 0; z < 4; z++) m.flat(s.x - 4.2, 6.4 + z * 1.1, s.x - 2.6, 6.9 + z * 1.1, 0.1, C.paint);
        return;
      }
      m.box(s.x + 4.6, 4.2, 2.1, s.x + 6, base, 3.6, C.wall2, C.roof);
      m.box(s.x + 1.5, 3.4, 2.1, s.x + 6, 4.8, 3.6, C.wall2, C.roof);
      m.box(s.x + 4.58, 5, 2.6, s.x + 6.02, base - 0.6, 3.2, C.glass, C.glass, 0.7);
      m.cyl(s.x + 5.3, 5, 0, 2.1, 0.28, 8, C.steel);
      m.box(s.x - 7.9, 9.3, 0, s.x - 6.1, 10.3, 0.9, C.steel, C.brand);                    // spare trolleys against the wall
    });
    for (i = -p.half + 10; i < p.half; i += 30) { lamps.push([i, -1, 11, 30]); pole(m, i + 8.5, 9.4, 11.4, 3); }
    if (p.nB) for (i = -bh + 12; i < bh; i += 40) lamps.push([i, -31, 11, 32]);

    /* ---- hangar: one vault, a wider one, then two, then a hall behind them ---- */
    part('hangar');
    var hx = p.hx, hl = lv.hangar, hy = 14, two = hl > 2, vw = [11, 15, 9.8, 10.2, 10.2][hl - 1], hd = [18, 24, 24, 31, 31][hl - 1], hh = [4.8, 6, 6, 7, 7][hl - 1];
    var hw = two ? 10.2 + vw : vw, rise = two ? vw * 0.62 : vw * 0.48, hEnd = hy + hd;
    m.flat(hx - hw, -13, hx + hw, hy + 6, 0.072, C.slab);
    (two ? [hx - 10.2, hx + 10.2] : [hx]).forEach(function (cx) {
      var N = 12, prev = null, mid = [cx, hy + hd / 2, 0];
      var rib = function (a) { return [cx - Math.cos(a) * (vw + 0.07), hh + Math.sin(a) * (rise + 0.07)]; };
      m.flat(cx - 0.14, -12.5, cx + 0.14, hy, 0.1, C.yellow);
      for (i = 0; i <= N; i++) {
        var an = Math.PI * i / N, q = [cx - Math.cos(an) * vw, hh + Math.sin(an) * rise];
        if (prev) {
          var ridge = hl > 3 && (i === 6 || i === 7);               // a glass ridge from level 4
          m.face([[prev[0], hy, prev[1]], [q[0], hy, q[1]], [q[0], hEnd, q[1]], [prev[0], hEnd, prev[1]]], ridge ? C.glass : i % 2 ? C.roof : C.steel, ridge ? 0.8 : 0, mid);
          [hy + 0.6, hEnd - 0.3].forEach(function (y) {
            m.face([[prev[0], y, hh], [q[0], y, hh], [q[0], y, q[1]], [prev[0], y, prev[1]]], C.wall, 0, mid);
          });
        }
        prev = q;
      }
      for (i = 0; i < 5; i++) for (j = 0; j < N; j++) {              // ribs over the roof
        var A = rib(Math.PI * j / N), B = rib(Math.PI * (j + 1) / N), ry = hy + i * hd / 4;
        m.face([[A[0], ry - 0.3, A[1]], [B[0], ry - 0.3, B[1]], [B[0], ry + 0.3, B[1]], [A[0], ry + 0.3, A[1]]], i ? C.wall2 : C.brand, 0, mid);
      }
      m.box(cx - vw, hy, 0, cx - vw + 1.2, hEnd, hh, C.wall);
      m.box(cx + vw - 1.2, hy, 0, cx + vw, hEnd, hh, C.wall);
      m.box(cx - vw, hEnd - 1, 0, cx + vw, hEnd, hh, C.wall);
      m.box(cx - vw + 1.2, hy + 0.3, hh - 0.7, cx + vw - 1.2, hy + 0.9, hh + 0.2, C.brand);
      m.box(cx - vw + 1.2, hy + 6, 0, cx + vw - 1.2, hy + 6.3, hh - 0.7, 0xc9a66a, null, 0.75);
      for (j = 0; j < 4; j++) m.box(cx - 5 + j * 3, hy + 4.6, 0, cx - 3.4 + j * 3, hy + 5.4, 1.4 + j % 2 * 1.1, C.yellow, C.steel);      // staging inside
      m.box(cx - vw + 1.2, hy + 0.5, 0, cx - vw * 0.55, hy + 0.8, hh - 0.7, C.steel);
      m.box(cx + vw * 0.55, hy + 0.5, 0, cx + vw - 1.2, hy + 0.8, hh - 0.7, C.steel);
      lamps.push([cx, 6, 10, two ? 22 : 30]);
    });
    if (hl === 2) {                                                // workshops down one side
      m.box(hx - hw - 4.4, hy + 2, 0, hx - hw, hy + 20, 3.4, C.wall2, C.roof);
      for (i = 0; i < 4; i++) m.box(hx - hw - 4.5, hy + 3.4 + i * 4.2, 1, hx - hw - 4.4, hy + 5.8 + i * 4.2, 2.4, C.glass, null, 0.9);
    }
    if (hl > 4) {                                                  // heavy maintenance, with your name on it
      hEnd = 62;
      m.box(hx - hw + 0.5, 46, 0, hx + hw - 0.5, hEnd, 17, C.wall, C.roof);
      m.box(hx - hw + 0.3, 45.8, 15.6, hx + hw - 0.3, hEnd + 0.2, 16.4, C.brand);
      m.box(hx - hw + 3, 45.85, 13.4, hx + hw - 3, 46, 14.8, C.glass, null, 0.9);
      for (i = 0; i < 6; i++) m.box(hx - hw + 4 + i * 6, 49, 17, hx - hw + 7 + i * 6, 59, 17.5, C.glass, C.glass, 0.6);
      letters(m, carrier.toUpperCase(), hx, 45.9, 17, 4, hw * 1.7, C.brand, 1);
    }
    for (i = 0; i < 2 + hl; i++) m.box(hx + hw - 3.5 - i * 1.7, 9 + (i % 2), 0, hx + hw - 2.4 - i * 1.7, 10 + (i % 2), 0.9, i % 2 ? C.red : C.yellow);

    /* ---- cargo: a bare plot until the shed goes up ---- */
    part('cargo');
    var kx0 = p.cx, kl = lv.cargo, cw = [17, 12, 16, 18, 18][kl - 1], cd = [10, 13, 17, 19, 21][kl - 1], ch = [4, 5.6, 6.6, 7.4, 8.4][kl - 1], kTop = ch + 0.6;
    if (lv.cargo < 2) {
      m.flat(kx0 - 17, -4, kx0 + 17, 22, 0.05, C.sand);
      fence(m, kx0 - 17, -4, kx0 + 17, 22, 1.3);
      for (i = 0; i < 3; i++) m.cyl(kx0 - 9 + i * 7, 13 + R(i, 4) * 4, 0, 1.5 + R(i, 9) * 1.2, 3, 7, C.soil, null, 0);
      m.box(kx0 - 3, 4, 0, kx0 + 4, 6.6, 2.6, C.orange, C.wall2);
      m.box(kx0 - 7, -3.8, 1.3, kx0 + 7, -3.6, 3.9, C.paint);
      letters(m, 'CARGO PLOT', kx0, -3.8, 2.1, 1.2, 12.4, C.dark, 0);
    } else {
      m.flat(kx0 - cw - 2, -13, kx0 + cw + 2, 12, 0.072, C.slab);
      m.box(kx0 - cw, 12, 0, kx0 + cw, 12 + cd, ch, C.wall2, C.roof);
      m.box(kx0 - cw - 0.1, 11.9, ch - 0.6, kx0 + cw + 0.1, 12.1 + cd, ch - 0.1, C.brand);
      m.box(kx0 - cw - 0.4, 10, 4.7, kx0 + cw + 0.4, 12, 5, C.wall, C.roof);
      for (i = -cw + 3; i < cw - 2; i += 5) {
        m.box(kx0 + i - 1.5, 11.8, 0.6, kx0 + i + 1.5, 12, 4, C.blue);
        m.box(kx0 + i - 1.5, 11.75, 4.1, kx0 + i + 1.5, 12, 4.5, 0xffe1a6, null, 0.9);
        if (kl > 2 && R(i + 60, 8) < 0.7) truck(m, kx0 + i, 8, -Math.PI / 2, [C.red, C.blue, C.wall, C.brand][Math.floor(R(i + 60, 9) * 4)]);
      }
      for (i = kl > 4 ? 5 : -cw + 4; i < cw - 3; i += 7) m.box(kx0 + i, 14, ch, kx0 + i + 2.4, 10 + cd, ch + 0.4, C.glass, C.glass, 0.6);
      if (kl > 4) {                                                // a high store that fills itself
        kTop = 19; m.box(kx0 - cw, 19, 0, kx0 + 3, 12 + cd, 19, 0xdfe4e2, C.roof);
        for (i = -cw + 1.6; i < 2; i += 2.4) m.box(kx0 + i, 18.86, ch + 1, kx0 + i + 1, 19, 16.6, C.blue);
        m.box(kx0 - cw - 0.1, 18.8, 17.4, kx0 + 3.1, 12.1 + cd, 18.4, C.brand);
        letters(m, 'CARGO', kx0 - 7.5, 19.2, 19, 3, 18, C.brand, 1);
      }
      for (i = 0; i < [0, 10, 18, 32, 40][kl - 1]; i++) {
        var gx = kx0 - cw + 1 + (i % 8) * 4.1, gy = -11 + Math.floor(i / 16) * 3.2, gz = (Math.floor(i / 8) % 2) * 1.7;
        if (gx < kx0 + cw - 2) m.box(gx, gy, gz, gx + 3.6, gy + 1.7, gz + 1.65, [C.red, C.blue, C.orange, C.brand, C.steel][Math.floor(R(i, 77) * 5)]);
      }
      for (j = 0; j < kl - 3; j++) {                               // gantry cranes over the containers
        var kx = kx0 + (j ? 9 : -6);
        [-12.6, -2.6].forEach(function (y) {
          [-2.6, 2.6].forEach(function (o) { m.box(kx + o - 0.25, y - 0.25, 0, kx + o + 0.25, y + 0.25, 8.4, C.yellow); });
          m.box(kx - 2.9, y - 0.3, 7.8, kx + 2.9, y + 0.3, 8.4, C.yellow);
        });
        m.box(kx - 0.9, -14, 8.4, kx + 0.9, -1.6, 9.3, C.yellow, C.orange);
        m.box(kx - 1.2, -8, 7, kx + 1.2, -6, 8.4, C.dark);
        m.box(kx - 0.05, -7.1, 5.6, kx + 0.05, -6.9, 7, C.dark);
        m.box(kx - 1.8, -7.9, 4, kx + 1.8, -6.2, 5.6, j ? C.blue : C.red);
      }
      lamps.push([kx0, 4, 10, 30]);
    }

    /* ---- fuel farm: one tank a level ---- */
    part('fuel');
    var fx = p.cx - 14, fy = 46;
    m.flat(fx - 5, fy - 6, fx + 35, fy + 16, 0.05, C.slab2);
    m.box(fx - 4.4, fy - 5.4, 0, fx + 34.4, fy - 5, 1.1, C.wall2);
    m.box(fx - 4.4, fy + 15, 0, fx + 34.4, fy + 15.4, 1.1, C.wall2);
    var fl = lv.fuel, tr = [3, 3.6, 4, 4, 4.4][fl - 1], tz = [4, 5.6, 7, 8, 10][fl - 1];
    for (i = 0; i < [1, 2, 3, 5, 4][fl - 1]; i++) {
      var tx = fx + 1.5 + (i % 3) * 11 + (i > 2 ? 5.5 : 0), ty = fy + (i > 2 ? 10 : 1);
      if (fl > 4) { tx = fx + 1.5 + (i % 2) * 11; ty = fy + (i > 1 ? 10.4 : 1); }
      m.cyl(tx, ty, 0, tz, tr, 20, 0xf0ece0, C.roof);
      m.cyl(tx, ty, tz, tz + 1, tr, 20, C.wall2, C.roof, 0.6);
      m.cyl(tx, ty, tz * 0.7, tz * 0.7 + 0.8, tr + 0.06, 20, fl > 3 ? C.brand : C.yellow);
      for (j = 0; j < 9; j++) {                                    // stairs winding up the side
        var sa = j * 0.22 - 2.4, ax = tx + (tr + 0.2) * Math.cos(sa), ay = ty + (tr + 0.2) * Math.sin(sa);
        m.box(ax - 0.35, ay - 0.35, tz * (j + 1) / 9 - 0.15, ax + 0.35, ay + 0.35, tz * (j + 1) / 9, C.steel);
      }
      m.box(tx - 0.2, fy - 4, 0.4, tx + 0.2, ty - tr, 0.8, C.red);
    }
    if (fl > 4) for (i = 0; i < 2; i++) {                         // pressure spheres on legs
      var sx = fx + 26, sy = fy + (i ? 10.4 : 1);
      ball(m, sx, sy, 6.4, 4.4, 0xf4f1e8, C.brand);
      for (j = 0; j < 6; j++) m.cyl(sx + Math.cos(j / 6 * TAU) * 3.9, sy + Math.sin(j / 6 * TAU) * 3.9, 0, 6.4, 0.2, 5, C.steel);
    }
    m.box(fx, fy - 4.2, 0.4, fx + 30, fy - 3.8, 0.8, C.red);
    if (fl > 1) {                                                  // filling point under a canopy
      for (i = 0; i < 2 + fl; i++) m.box(fx + 1 + i * 4, fy - 8, 0, fx + 1.3 + i * 4, fy - 7.7, 4, C.steel);
      m.box(fx - 1, fy - 12.4, 4, fx + 6.5 + fl * 4, fy - 7, 4.5, C.wall, C.roof); m.box(fx - 1.1, fy - 12.6, 4.05, fx + 6.6 + fl * 4, fy - 12.4, 4.45, C.yellow);
    }
    if (fl > 2) {                                                  // pipe bridge, and a pump house
      for (i = 0; i < 6; i++) m.box(fx + i * 6.4, fy - 3.4, 0, fx + 0.3 + i * 6.4, fy - 2.6, 5, C.steel);
      [C.red, C.yellow, C.steel].forEach(function (c, n) { m.tube([{ p: fx - 1, r: 0.2, y: fy - 3.5 + n * 0.5, z: 5.2 }, { p: fx + 33, r: 0.2, y: fy - 3.5 + n * 0.5, z: 5.2 }], 6, c, true); });
      if (fl < 5) { m.box(fx + 29, fy + 9, 0, fx + 33.6, fy + 14, 3.4, C.wall2, C.roof); m.box(fx + 30, fy + 8.9, 1.2, fx + 32.6, fy + 9, 2.4, C.glass, null, 1); }
    }
    for (i = 0; i < Math.min(3, fl); i++) bowser(m, fx + 4 + i * 8, fy - 10);

    /* ---- office: from a small block to headquarters ---- */
    part('office');
    var ox = p.ox, oy = 42, ol = lv.office, oh, posts = function (w, y, z) {
      [-w, w - 0.2].forEach(function (x) { m.box(ox + x, y, 0, ox + x + 0.2, y + 0.2, z, C.steel); });
    };
    if (ol < 5) {
      var of = [2, 3, 4, 6][ol - 1], oW = ol < 2 ? 6 : 9;
      oh = block(m, ox - oW, oy, ox + oW, oy + 10, 0, of, 2.5, 3);
      m.box(ox - 2, oy - 2.6, 2.7, ox + 2, oy, 3, C.brand); posts(1.8, oy - 2.4, 2.7);
      if (ol > 1) m.box(ox + 2, oy + 3, oh, ox + 6, oy + 7, oh + 1.4, C.steel);
      if (ol > 2) {                                                // a glass hall at the corner
        m.box(ox - 11, oy - 2.2, 0, ox - 4.6, oy + 5, of * 1.7, C.glass, C.roof, 0.95);
        for (i = 0; i < 5; i++) { m.box(ox - 11.1 + i * 1.6, oy - 2.35, 0, ox - 10.9 + i * 1.6, oy - 2.2, of * 1.7, C.wall); m.box(ox - 11.15, oy - 2.2 + i * 1.7, 0, ox - 11, oy - 2 + i * 1.7, of * 1.7, C.wall); }
        m.box(ox - 11.3, oy - 2.5, of * 1.7, ox - 4.3, oy + 5, of * 1.7 + 0.4, C.brand, C.roof);
      }
      if (ol > 3) {                                                // roof garden
        m.box(ox - 8, oy + 1, oh, ox + 1, oy + 9, oh + 0.3, C.grass2);
        for (i = 0; i < 5; i++) m.blob(ox - 7 + i * 1.8, oy + 3 + (i % 2) * 4, oh + 1.2, 0.9, 0.9, C.leaf[i % 4], i);
      }
    } else {                                                       // a podium, with one tower and then two
      block(m, ox - 10.5, oy - 2, ox + 9, oy + 11, 0, 2, 2.8, 5);
      m.box(ox - 3, oy - 5, 3, ox + 3, oy - 2, 3.35, C.brand); posts(2.8, oy - 4.8, 3);
      oh = block(m, ox - 9, oy + 0.6, ox + 1, oy + 10, 6.1, ol > 5 ? 11 : 7, 2.5, 9, 0x6c8d96, true);
      if (ol > 5) {
        var o2 = block(m, ox + 2.2, oy + 1.6, ox + 8.4, oy + 10, 6.1, 6, 2.5, 4, 0x6c8d96, true);
        m.cyl(ox + 5.3, oy + 5.8, o2, o2 + 0.4, 3.1, 18, C.dark, C.tar2);                                             // helipad
        [[4.3, 4.3, 4.8, 7.3], [5.8, 4.3, 6.3, 7.3], [4.8, 5.55, 5.8, 6.05]].forEach(function (h) { m.flat(ox + h[0], oy + h[1], ox + h[2], oy + h[3], o2 + 0.43, C.paint); });
        m.cyl(ox - 4, oy + 7, oh, oh + 8, 0.22, 6, C.steel, null, 0.06); m.box(ox - 4.2, oy + 6.8, oh + 8, ox - 3.8, oy + 7.2, oh + 8.4, 0xff4433, null, 2);
      }
      letters(m, carrier.toUpperCase(), ox - 4, oy + 0.7, oh, 2.6, 9.6, C.brand, 1);
    }

    /* ---- control tower ---- */
    part('');
    var wx = Math.max(p.half * 0.45, ox + 19), wy = 40;
    m.box(wx - 6, wy - 3, 0, wx + 6, wy + 5, 4, C.wall2, C.roof);
    m.cyl(wx, wy, 0, 21, 2.1, 12, C.wall, C.wall, 1.7);
    m.cyl(wx, wy, 20, 22, 1.8, 10, C.wall, C.roof, 3.8);
    m.tube([{ p: 22, r: 3.5, x: wx, y: wy }, { p: 24.6, r: 4.1, x: wx, y: wy }], 10, C.glass, false, 0.9);
    m.cyl(wx, wy, 24.6, 25.4, 4.5, 10, C.brand, C.roof);
    m.cyl(wx, wy, 25.4, 30, 0.12, 5, C.steel);
    m.box(wx - 0.3, wy - 0.3, 30, wx + 0.3, wy + 0.3, 30.6, 0xff4433, null, 2);

    /* ---- landside: road, approach, car park ---- */
    m.flat(-X, 70, X, 79, 0.05, C.tar); m.flat(-X, 69.2, X, 70, 0.07, C.slab); m.flat(-X, 79, X, 79.8, 0.07, C.slab);
    for (i = -X + 3; i < X - 4; i += 7) m.flat(i, 74.35, i + 3.5, 74.65, 0.08, C.paint);
    m.flat(-p.half, 28.5, p.half, 33.5, 0.055, C.tar);
    [-p.half + 3, p.half - 3].forEach(function (x) { m.flat(x - 3, 28.5, x + 3, 70, 0.056, C.tar); });
    var px0 = ox + 12, kw = Math.max(14, p.half - 8 - px0);
    m.flat(px0, 50, px0 + kw, 66, 0.06, C.tar2);
    for (j = 0; j < 2; j++) for (i = 0; i < kw / 2.6 - 1; i++) {
      var bx = px0 + 1 + i * 2.6, by = 51 + j * 9;
      m.flat(bx - 0.06, by, bx + 0.06, by + 5, 0.09, C.paint);
      if (R(i + 40, j + lv.gates) < 0.42 + lv.gates * 0.08)
        car(m, bx + 1.3, by + 2.5, Math.PI / 2, [0xe8e6de, 0x9aa3a5, 0x39464a, C.red, C.blue, 0xe8e6de][Math.floor(R(i, j + 5) * 6)]);
    }
    for (i = -X + 16; i < X; i += 40) { pole(m, i, 69, 7, 1); lamps.push([i, 72, 7, 20]); }

    /* ---- six lots across the road, and a railway behind them once there is a station ---- */
    var boxes = {}, rail = 0;
    for (i = 0; i < 6; i++) {
      var L = lots[i], lx0 = (i - 2.5) * p.pitch;
      part('lot' + (i + 1));
      m.flat(lx0 - 2, 79.8, lx0 + 2, LOT_Y - 13, 0.055, L ? C.tar2 : C.soil);
      m.at(lx0, LOT_Y); var top = plot(m, L, i); m.at(0, 0);
      if (L && L.b === 'rail') rail = L.lv;
      boxes['lot' + (i + 1)] = [lx0 - 13, LOT_Y - 13, 0, lx0 + 13, LOT_Y + 13, top];
      if (i % 2 === 0) { pole(m, lx0 + p.pitch / 2, 81.4, 7, 1); lamps.push([lx0 + p.pitch / 2, 80, 7, 24]); }
      if (L && L.b) lamps.push([lx0, LOT_Y - 12, 9, 22]);
    }
    part('');
    if (rail) for (j = 0; j < (rail > 2 ? 2 : 1); j++) {
      var rz = RAIL_Y - 1.2 + j * 4;
      m.flat(-X, rz - 1.7, X, rz + 1.7, 0.06, 0x8b8272);
      for (i = -X + 1; i < X - 1; i += 1.5) m.box(i, rz - 1.2, 0.06, i + 0.5, rz + 1.2, 0.16, C.wood);
      [-0.75, 0.75].forEach(function (o) { m.box(-X, rz + o - 0.08, 0.16, X, rz + o + 0.08, 0.32, C.steel); });
    }

    /* ---- trees, wherever nothing else stands ---- */
    var keep = [[-p.half - 2, 8, p.half + 2, 35], [hx - hw - 8, -14, hx + hw + 3, hEnd + 3], [kx0 - cw - 4, -14, kx0 + cw + 4, 35],
                [fx - 8, 33, fx + 38, 64], [ox - 12, 36, ox + 12, 55], [wx - 9, 33, wx + 9, 48], [px0 - 2, 48, px0 + kw + 2, 68],
                [-p.half - 3, 28, -p.half + 8, 72], [p.half - 8, 28, p.half + 3, 72]];
    for (i = 0; i < X * 1.7; i++) {
      var edgeRow = i % 5 < 2, tX = (R(i, 301) * 2 - 1) * (X - 3), tY = i % 5 === 0 ? Y1 - 4 - R(i, 305) * 5 : i % 5 === 1 ? 67.6 : 16 + R(i, 302) * 50;
      if (i % 5 === 0 && rail) continue;                            // the trains run there
      if (edgeRow ? tY < 70 && Math.abs(Math.abs(tX) - p.half + 3) < 5
                  : keep.some(function (k) { return tX > k[0] && tX < k[2] && tY > k[1] && tY < k[3]; })) continue;
      tree(m, tX, tY, 0.8 + R(i, 303) * 0.6, i);
    }
    fence(m, -X + 0.8, Y0 + 0.8, X - 0.8, Y1 - 0.8, 0.9);

    return { mesh: upload(m), plan: p, lamps: lamps.slice(0, 30), lots: lots, gates: g, tower: [wx, wy], parts: Object.assign(boxes, {       // x0 y0 z0 x1 y1 z1
      office: [ox - 10, oy, 0, ox + 9, oy + 10, oh],
      gates:  [-tl, 10, 0, tl, 27, lw ? lt : th + 2],
      hangar: [hx - hw, hy, 0, hx + hw, hEnd, hl > 4 ? 17 : hh + rise],
      fuel:   [fx - 4, fy - 6, 0, fx + 34, fy + 15, tz + 1],
      cargo:  lv.cargo < 2 ? [kx0 - 17, -4, 0, kx0 + 17, 22, 4] : [kx0 - cw, 12, 0, kx0 + cw, 12 + cd, kTop]
    }) };
  }

  /* ---------------- movements ----------------
     A path is a list of [x, y, z, seconds, ease]; ease 1 gathers speed
     into that point, -1 sheds it. */
  function smooth(a, b, x) { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); }
  function walk(pts, s) {
    for (var i = 1; i < pts.length; i++) if (s <= pts[i][3]) {
      var a = pts[i - 1], b = pts[i], u = (s - a[3]) / (b[3] - a[3]);
      if (b[4]) u = b[4] > 0 ? u * u : 1 - (1 - u) * (1 - u);
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
    }
    return pts[pts.length - 1].slice(0, 3);
  }
  function glide(pts, s) {                             // rounds the corners, faces along the way
    var q = [0, 0, 0], end = pts[pts.length - 1][3], n = 8, z = 0.5;
    s = Math.max(0, Math.min(end, s));
    for (var i = 0; i < n; i++) {
      var w = walk(pts, Math.max(0, Math.min(end, s + (i / (n - 1) - 0.5) * z)));
      q[0] += w[0] / n; q[1] += w[1] / n; q[2] += w[2] / n;
    }
    var a = walk(pts, Math.max(0, s - z)), b = walk(pts, Math.min(end, s + z));
    var run = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { x: q[0], y: q[1], z: q[2], size: 1, yaw: Math.atan2(b[1] - a[1], b[0] - a[0]),
             pitch: Math.max(-0.1, Math.min(0.24, (b[2] - a[2]) / (run + 0.01))) };
  }
  var IN = 11;                                         // seconds from short final to the stand
  function depart(p, st, y, s) {
    var L = p.link, near = st.row === 'a', t0 = 1.6, t1 = t0 + 2 + Math.abs(st.x + L) / 55;
    var r = glide([[st.x, y, 0, 0], [st.x, -17, 0, t0], [-L, -17, 0, t1], [-L, -64, 0, t1 + 2], [-L + 10, -64, 0, t1 + 2.6],
                   [L * 0.35, -64, 0, t1 + 5.2, 1], [p.X + 120, -64, 46, t1 + 7.6]], s);
    if (near && s < t0 + 0.7) r.yaw = Math.PI / 2 * (1 + smooth(t0 - 0.2, t0 + 0.7, s));       // pushed back, then swings round
    r.size = 1 - smooth(t1 + 6.6, t1 + 7.5, s);
    r.end = t1 + 7.6;
    return r;
  }
  function arrive(p, st, y, s) {
    var L = p.link, lane = st.row === 'a' ? -17 : -44;
    var r = glide([[-p.X - 120, -64, 46, 0], [-L * 0.6, -64, 0, 2.6], [L, -64, 0, 5.6, -1], [L, lane, 0, 7], [st.x, lane, 0, 9.4], [st.x, y, 0, IN]], s);
    r.size = smooth(0, 0.9, s);
    return r;
  }
  function pass(p, n, u) {                             // another carrier using the runway
    var r = Sim.rnd2, L = p.X, g;
    if (r(n, 7) < 0.5) {
      g = glide([[-L + 8, -64, 0, 0], [-L + 9, -64, 0, 1.4], [L * 0.35, -64, 0, 4.8, 1], [L + 120, -64, 46, 8.2]], u);
      g.size = smooth(0, 0.7, u) * (1 - smooth(7.2, 8.1, u));
    } else {
      g = glide([[-L - 120, -64, 46, 0], [-L * 0.55, -64, 0, 2.8], [L - 12, -64, 0, 7.4, -1], [L - 10, -64, 0, 8.2]], u);
      g.size = smooth(0, 0.9, u) * (1 - smooth(7.5, 8.1, u));
    }
    g.type = ['at72', 'e190', 'a20n', 'a20n', 'b75f', 'a333'][Math.floor(r(n, 5) * 6)];
    g.tail = [0x4c7fa8, 0xb9573f, 0x8a6fa8, 0xd09a3a, 0x4b5a60][Math.floor(r(n, 6) * 5)];
    return g;
  }

  /* Other airlines calling at stands you do not use. The runway has one
     movement every half minute: a visitor lands, or the one that has been
     here longest leaves. It waits when one of yours has just started. */
  var SLOT = 30;
  function visitors(p, own, used) {
    var out = [], free = p.stands.slice(used), V = Math.min(6, Math.ceil(free.length / 2)), now = Date.now() / 1000, n = Math.floor(now / SLOT), stay = Math.max(1, 2 * V - 3);
    var start = function (slot) { var t0 = slot * SLOT, o = 0; own.forEach(function (s) { if (s <= t0 && s > t0 - 13) o = Math.max(o, s + 13 - t0); }); return t0 + o; };
    for (var j = 0; j < V; j++) {
      var a = n - (((n - 2 * j) % (2 * V)) + 2 * V) % (2 * V), seed = a * 7 + j, st = free[Math.floor(j * free.length / V)], land = start(a), off = start(a + stay), m;
      var small = st.row === 'b' ? 12.2 : site.gates < 3 ? 11.9 : 17, can = AIRCRAFT.filter(function (t) { return SHAPE[t.id].span <= small; }), type = can[Math.floor(Sim.rnd2(seed, 31) * can.length)].id;
      var y = (st.row === 'a' ? 6 : -23) - SHAPE[type].len / 2;
      if (now < land) continue;
      if (now < land + IN) m = arrive(p, st, y, now - land);
      else if (now < off) { m = { x: st.x, y: y, z: 0, yaw: Math.PI / 2, pitch: 0, size: 1, serve: (now - land - IN) / Math.max(8, off - land - IN - 1) }; if (m.serve >= 1) m.serve = null; }
      else { m = depart(p, st, y, now - off); if (now - off >= m.end) continue; }
      m.type = type; m.tail = VISIT[Math.floor(Sim.rnd2(seed, 32) * VISIT.length)]; m.row = st.row; m.seed = seed % 9973; out.push(m);
    }
    return out;
  }
  var VISIT = [0x4c7fa8, 0xb9573f, 0x8a6fa8, 0xd09a3a, 0x4b5a60, 0x2f7f7a];

  function traffic(t) {
    var p = site.plan, out = [], busy = false, own = [], real = Date.now() / 1000, turn = Sim.effect(S, 'turnaround');
    var sec = function (ms) { return ms / Sim.TIME_SCALE / 1000; };
    /* biggest aircraft get the terminal gates; a stand stays yours while you fly */
    var order = S.fleet.slice().sort(function (a, b) {
      return SHAPE[b.type].span - SHAPE[a.type].span || (String(a.id) < String(b.id) ? -1 : 1);
    });
    order.forEach(function (a, i) {
      var st = p.stands[i]; if (!st) return;
      var y = (st.row === 'a' ? 6 : -23) - SHAPE[a.type].len / 2, f = Sim.onFlight(S, a.id), m;
      if ((f ? f.ferryFrom || f.from : a.at) !== S.home) return;       // it is somewhere else
      if (f) {
        var s = sec(t - f.departAt); own.push(real - s);
        m = depart(p, st, y, Math.max(0, s));
        if (s >= m.end) return;
        busy = true;
      } else {
        /* freeAt is landing plus turnaround, so the landing can be read off it */
        var since = sec(t - (a.freeAt - turn)), span = Math.min(IN, sec(turn));
        if (Sim.inCare(a)) { m = { x: st.x, y: y, z: 0, yaw: Math.PI / 2, pitch: 0, size: 1, care: (t - a.careAt) / (a.freeAt - a.careAt) }; since = 1e6; }
        else if (a.freeAt > t && since >= 0 && since < span) { m = arrive(p, st, y, since / span * IN); busy = true; }
        else {
          m = { x: st.x, y: y, z: 0, yaw: Math.PI / 2, pitch: 0, size: 1 };
          if (a.freeAt > t && since >= span) m.serve = (since - span) / Math.max(1, sec(turn) - span);
        }
        own.push(real - since);
      }
      m.type = a.type; m.tail = C.brand; m.worn = shabby(a.cond); m.reg = a.reg || a.id; m.row = st.row; m.seed = +String(a.id).replace(/\D/g, '') || 1;
      out.push(m);
    });
    var now = Date.now() / 1000, n = Math.floor(now / 26), u = now - n * 26;
    if (p.stands.length > S.fleet.length) out = out.concat(visitors(p, own, S.fleet.length));
    else if (!busy && u < 8.2) out.push(pass(p, n, u));
    return out;
  }

  /* ---------------- WebGL ---------------- */
  var VS = '#version 300 es\n' +
    'in vec3 p,n,c; in float e,q; uniform mat4 V,M,L; uniform vec2 up; out vec3 N,K,P; out float E,Q; out vec4 T;\n' +
    'void main(){ vec4 w=M*vec4(p,1.); if(abs(q-up.x)<.5) w.z*=up.y; P=w.xyz; N=mat3(M)*n; K=c; E=e; Q=q; T=L*(w+vec4(normalize(N)*.16,0.)); gl_Position=V*w; }';
  var FS = '#version 300 es\n' +
    'precision highp float; precision highp sampler2DShadow;\n' +
    'in vec3 N,K,P; in float E,Q; in vec4 T; out vec4 o;\n' +
    'uniform vec3 sun,sunC,sky,gnd,eye; uniform float night,sel; uniform sampler2DShadow S; uniform vec4 lp[30]; uniform int ln; uniform vec4 wx; uniform vec4 cl; uniform vec3 fog;\n' +
    'float h2(vec2 v){ return fract(sin(dot(v,vec2(127.1,311.7)))*43758.5); }\n' +
    'float ns(vec2 v){ vec2 i=floor(v),f=fract(v); f*=f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }\n' +
    'void main(){\n' +
    ' vec3 n=normalize(N), s=T.xyz*.5+.5; float sh=0.;\n' +
    ' for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) sh+=texture(S,vec3(s.xy+vec2(x,y)/1900.,s.z-.0006));\n' +
    ' sh/=9.; if(s.x<0.||s.x>1.||s.y<0.||s.y>1.) sh=1.;\n' +
    /* cl: how broken the cloud is, and how far it has drifted. wx: wet, lying snow, mist, own light */
    ' if(cl.x>.01){ float c=ns(P.xy*.017+cl.yz)*.65+ns(P.xy*.05+cl.yz*2.3)*.35; sh*=1.-cl.x*.75*smoothstep(.42,.60,c); }\n' +
    ' vec3 l=mix(gnd,sky,n.z*.5+.5)+sunC*max(dot(n,sun),0.)*sh;\n' +
    ' for(int i=0;i<ln;i++){ vec3 d=lp[i].xyz-P; float a=max(0.,1.-length(d)/lp[i].w);\n' +
    '  l+=vec3(1.,.74,.42)*a*a*(.35+.65*max(dot(n,normalize(d)),0.))*night*1.9; }\n' +
    ' vec3 k=K*l;\n' +
    /* worn ground, and walls that darken towards it */
    ' bool low=n.z>.95&&P.z<.15&&P.z>-.1;\n' +
    ' if(low) k*=.86+.2*ns(P.xy*.22)+.08*ns(P.xy*1.7);\n' +
    ' if(wx.x>0.&&n.z>.6&&P.z>-.1){ bool pav=low&&max(K.r,max(K.g,K.b))-min(K.r,min(K.g,K.b))<.06; float pud=pav?smoothstep(.60,.72,ns(P.xy*.21)*.7+ns(P.xy*.9)*.3):0.; k*=1.-wx.x*(pav?.34:.2); k=mix(k,sky*1.1,wx.x*pud*.3); }\n' +
    /* snow lies on what is flat; the tarmac is kept clear, more or less */
    ' if(wx.y>0.&&n.z>.45&&P.z>-.6&&E<1.1){ float tar=low&&max(K.r,max(K.g,K.b))<.12?.22:1.; float lay=wx.y*tar*smoothstep(1.02-wx.y,1.25-wx.y*.75,.35+.65*ns(P.xy*.6)); k=mix(k,vec3(1.16,1.20,1.27)*l,clamp(lay,0.,.94)); }\n' +
    ' if(abs(n.z)<.5&&P.z>-.1) k*=mix(.72,1.,smoothstep(0.,3.,P.z));\n' +
    /* glass shows the sky by day, and a different lamp behind every pane by night */
    ' float lamp=1.; if(E>0.&&E<1.1){ vec3 r=reflect(eye,n); k=mix(k,sky*1.9+sunC*pow(max(dot(r,sun),0.),40.)*2.,(1.-night)*(.18+.5*smoothstep(-.2,.9,r.z)));\n' +
    '  lamp=.72+.28*h2(floor(vec2(P.x+P.y,P.z*.9)*.45)); }\n' +
    ' if(E>1.5) k=mix(k,K*1.5,.25+.75*night); else if(E>0.) k=mix(k,vec3(1.,.63,.27)*1.25*lamp,min(E,1.)*night*.92);\n' +
    ' if(sel>.5&&abs(Q-sel)<.5) k=mix(k,vec3(1.,.93,.75),.10+.06*night);\n' +
    ' if(wx.z>0.) k=mix(k,fog,wx.z*clamp(.46-P.z*.02,.06,.46)*(.45+.85*ns(P.xy*.024+cl.yz*3.)));\n' +
    ' k/=1.+max(max(k.r,k.g),k.b)*.16; o=vec4(pow(k,vec3(1./2.2)),1.);\n' +
    '}';
  var DV = '#version 300 es\nin vec3 p; in float q; uniform mat4 L,M; uniform vec2 up; void main(){ vec4 w=M*vec4(p,1.); if(abs(q-up.x)<.5) w.z*=up.y; gl_Position=L*w; }';
  var DF = '#version 300 es\nprecision mediump float; void main(){}';

  function link(v, f) {
    var g = gl.createProgram();
    [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].forEach(function (x) {
      var s = gl.createShader(x[0]); gl.shaderSource(s, x[1]); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(g, s);
    });
    ['p', 'n', 'c', 'e', 'q'].forEach(function (a, i) { gl.bindAttribLocation(g, i, a); });
    gl.linkProgram(g);
    if (!gl.getProgramParameter(g, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(g));
    var u = {}, n = gl.getProgramParameter(g, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var nm = gl.getActiveUniform(g, i).name; u[nm.replace('[0]', '')] = gl.getUniformLocation(g, nm); }
    return { p: g, u: u };
  }
  function upload(m) {
    var a = gl.createVertexArray(), b = gl.createBuffer();
    gl.bindVertexArray(a); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.d), gl.STATIC_DRAW);
    [[3, 0], [3, 12], [3, 24], [1, 36], [1, 40]].forEach(function (x, i) {
      gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, x[0], gl.FLOAT, false, 44, x[1]);
    });
    gl.bindVertexArray(null);
    return { a: a, b: b, n: m.d.length / 11 };
  }
  /* an orthographic view: three axes, a centre, and a half-extent on each */
  function ortho(r, u, f, c, a, b, d) {
    var dot = function (v) { return v[0] * c[0] + v[1] * c[1] + v[2] * c[2]; };
    return new Float32Array([r[0] / a, u[0] / b, f[0] / d, 0, r[1] / a, u[1] / b, f[1] / d, 0,
                             r[2] / a, u[2] / b, f[2] / d, 0, -dot(r) / a, -dot(u) / b, -dot(f) / d, 1]);
  }
  function axes() {
    var cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    return { r: [cy, -sy, 0], u: [sy * sp, cy * sp, cp], f: [sy * cp, cy * cp, -sp] };
  }
  function model(q) {
    var c = Math.cos(q.yaw), s = Math.sin(q.yaw), cp = Math.cos(q.pitch), sp = Math.sin(q.pitch), k = Math.max(0.001, q.size);
    return new Float32Array([c * cp * k, s * cp * k, sp * k, 0, -s * k, c * k, 0, 0, -c * sp * k, -s * sp * k, cp * k, 0, q.x, q.y, q.z, 1]);
  }
  var ID = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  /* centre of the part of the canvas no panel covers */
  function mid() { return [inset.l + (W - inset.l - inset.r) / 2, inset.t + (H - inset.t - inset.b) / 2]; }
  function project(x, y, z) {
    var a = axes(), m = mid(), d = [x - cam.x, y - cam.y, z];
    var dot = function (v) { return v[0] * d[0] + v[1] * d[1] + v[2] * d[2]; };
    return [m[0] + dot(a.r) * cam.k, m[1] - dot(a.u) * cam.k];
  }

  /* local solar time, from the clock and the airport's longitude */
  function hourAt(t, home) { return ((t / 3600000 + home.lon / 15) % 24 + 24) % 24; }
  function daylight(t) {
    var home = AIRPORT_BY_CODE[S.home], h = hourAt(t, home), el = World.sunAlt(t, home.lat, home.lon);
    var night = 1 - smooth(-0.12, 0.12, el), day = smooth(0.02, 0.24, el), warm = 1 - smooth(0.1, 0.6, el), dir, col;
    if (el > 0.02) {
      var az = (h - 12) / 6 * 1.25;
      dir = [-Math.sin(az), -Math.cos(az) * 0.75, Math.max(0.3, el)];
      col = [1.5 * day, (1.4 - warm * 0.5) * day, (1.2 - warm * 0.75) * day];
    } else {
      var mn = (1 - smooth(-0.25, 0.02, el)) * 0.34;                     // moonlight
      dir = [-0.45, -0.5, 0.8]; col = [mn * 0.6, mn * 0.8, mn * 1.15];
    }
    var L = Math.hypot(dir[0], dir[1], dir[2]);
    var mix = function (a, b) { return a.map(function (v, i) { return v + (b[i] - v) * night; }); };
    return { night: night, dir: dir.map(function (v) { return v / L; }), col: col,
             sky: mix([0.40, 0.47, 0.55], [0.085, 0.125, 0.16]), gnd: mix([0.24, 0.23, 0.19], [0.05, 0.065, 0.075]) };
  }

  function draw(t) {
    if (!gl || !S || W < 20) return;
    wear();
    var now = wanted(), key = S.home + S.carrier + S.color + JSON.stringify(now);
    if (key !== siteKey) {
      if (site) { gl.deleteBuffer(site.mesh.b); gl.deleteVertexArray(site.mesh.a); rise = calm ? null : changed(site.is, now); }
      site = buildSite(now.b, now.l, AIRPORT_BY_CODE[S.home], S.carrier); site.is = now;
      siteKey = key;
      if (framed !== site.plan.half && !idea) { if (!framed || !glide2) frame(); framed = site.plan.half; }     // refit when the terminal grows
    }
    if (glide2) {
      var gp = Math.min(1, (performance.now() - glide2.t0) / 650), ge = gp * gp * (3 - 2 * gp);
      ['x', 'y', 'k'].forEach(function (a) { cam[a] = glide2.a[a] + (glide2.b[a] - glide2.a[a]) * ge; });
      if (gp === 1) glide2 = null;
    }
    var d = daylight(t), list = traffic(t), crew = [], m = mid(), a = axes(), size = Math.hypot(site.plan.X, 104) + 4, live = moves(list, crew), w = Prefs.p.weather ? weather(t) : CALM;
    var dim = 1 - 0.82 * smooth(0.5, 1, w.cloud) * w.cloud, grey = function (c, to, k) { return c.map(function (v, i) { return v + (to[i] - v) * k; }); };
    d.col = d.col.map(function (v) { return v * dim; });
    d.sky = grey(d.sky, [0.50, 0.53, 0.56].map(function (v) { return v * (1 - d.night * 0.8); }), w.cloud * 0.7);
    if (crew.length) live.push({ mesh: crowdMesh(crew), m: ID });
    list.forEach(function (q) { q.mesh = plane(q.type, q.tail, q.worn); q.m = model(q); });
    var all = function (u, own) {
      gl.uniformMatrix4fv(u, false, ID); gl.bindVertexArray(site.mesh.a); gl.drawArrays(gl.TRIANGLES, 0, site.mesh.n);
      if (own) own();
      list.concat(live).forEach(function (q) { gl.uniformMatrix4fv(u, false, q.m); gl.bindVertexArray(q.mesh.a); gl.drawArrays(gl.TRIANGLES, 0, q.mesh.n); });
    };

    /* first the scene as the sun sees it, for the shadows */
    var sf = d.dir.map(function (v) { return -v; }), sl = Math.hypot(sf[0], sf[1]), sr = [sf[1] / sl, -sf[0] / sl, 0];
    var su = [sr[1] * sf[2], -sr[0] * sf[2], sr[0] * sf[1] - sr[1] * sf[0]];
    var Lm = ortho(sr, su, sf, [0, (Y0 + Y1) / 2, 0], size, size, 420), up = [rise ? rise.part : -9, growth()];
    gl.bindFramebuffer(gl.FRAMEBUFFER, shFbo); gl.viewport(0, 0, SH, SH); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(shProg.p); gl.uniformMatrix4fv(shProg.u.L, false, Lm); gl.uniform2fv(shProg.u.up, up); all(shProg.u.M);

    /* then the scene itself */
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cv.width, cv.height);
    /* the canvas stays clear round the model; the sky is a plain gradient behind it */
    var tint = function (a, b) { return 'rgb(' + a.map(function (v, i) { return Math.round(v + (b[i] - v) * d.night); }).join() + ')'; };
    var back = 'linear-gradient(' + tint(grey([126, 178, 214], [142, 156, 168], w.cloud), grey([13, 24, 44], [24, 29, 38], w.cloud)) + ',' + tint(grey([206, 230, 236], [196, 204, 209], w.cloud), grey([34, 54, 86], [40, 47, 60], w.cloud)) + ')';
    if (back !== sky0) cv.style.background = sky0 = back;
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    var V = ortho(a.r, a.u, a.f, [cam.x, cam.y, 0], W / 2 / cam.k, H / 2 / cam.k, 900), u = prog.u;
    V[12] += (m[0] - W / 2) / (W / 2); V[13] -= (m[1] - H / 2) / (H / 2);
    gl.useProgram(prog.p);
    gl.uniformMatrix4fv(u.V, false, V); gl.uniformMatrix4fv(u.L, false, Lm);
    gl.uniform3fv(u.sun, d.dir); gl.uniform3fv(u.sunC, d.col); gl.uniform3fv(u.sky, d.sky); gl.uniform3fv(u.gnd, d.gnd);
    gl.uniform1f(u.night, d.night); gl.uniform1f(u.sel, PART[selected] || 0); gl.uniform3fv(u.eye, a.f); gl.uniform2fv(u.up, up);
    gl.uniform4fv(u.lp, new Float32Array([].concat.apply([], site.lamps))); gl.uniform1i(u.ln, site.lamps.length);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shTex); gl.uniform1i(u.S, 0);
    var drift = Date.now() / 1000 % 1e5 * 0.006;
    gl.uniform4f(u.cl, 4 * w.cloud * (1 - w.cloud) * (1 - d.night), drift, drift * 0.4, 0); gl.uniform4f(u.wx, w.wet, w.lie, w.mist, 0);
    gl.uniform3fv(u.fog, grey([0.62, 0.67, 0.71], [0.06, 0.075, 0.10], d.night));
    all(u.M, w.lie ? function () { gl.uniform4f(u.wx, w.wet, 0, w.mist, 0); } : null); gl.bindVertexArray(null);

    /* labels, on a plain canvas laid over the top */
    lx.setTransform(dpr, 0, 0, dpr, 0, 0); lx.clearRect(0, 0, W, H); lx.textAlign = 'center';
    if (!calm && (w.rain || w.snow)) falling(w, d.night);
    there = list.filter(function (q) { return q.reg && q.size > 0.9; });
    if (cam.k > 3) there.forEach(function (q) {
      if (selected === 'ac:' + q.reg) return;
      var s = project(q.x, q.y, q.z + 5.5); if (s[0] < 130 && s[1] < 150) return;       // the clock and the weather stand there
      lx.font = '800 11px Figtree, sans-serif'; lx.lineWidth = 3; lx.strokeStyle = 'rgba(13,22,23,.75)';
      lx.strokeText(q.reg, s[0], s[1]); lx.fillStyle = '#fff'; lx.fillText(q.reg, s[0], s[1]);
    });
    /* what an empty lot or a full safe is waiting for */
    site.lots.forEach(function (l, n) {
      var id = 'lot' + (n + 1), due = l && l.b === 'hotel' ? Sim.rent(S) : 0;
      if (!l || id === selected || (l.b && due < Sim.lotFx(S, 'hotel'))) return;
      var b = site.parts[id]; tag(b, l.b ? '€' + Math.round(due / 1000) + 'K' : '+', l.b ? '#1f7a4d' : '#14283c');
    });
    var one = there.filter(function (q) { return selected === 'ac:' + q.reg; })[0];
    if (one) { if (chase && !glide2) { cam.x += (one.x - cam.x) * 0.08; cam.y += (one.y - cam.y) * 0.08; } tag([one.x, one.y, 0, one.x, one.y, 3.4], one.reg, '#14283c'); }
    if (site.parts[selected]) tag(site.parts[selected], idea ? idea.text : title(selected), idea ? '#1f7a4d' : '#14283c');
  }
  function title(id) {
    if (BLD_BY_ID[id]) return BLD_BY_ID[id].name;
    var l = S.lots[+id.slice(3) - 1];
    return l && l.b ? LOT_BY_ID[l.b].name : 'Lot ' + id.slice(3);
  }
  function tag(b, text, col) {
    var top = project((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, b[5] + 5);
    lx.font = '800 12px Figtree, sans-serif';
    var w = Math.max(26, lx.measureText(text).width + 20);
    lx.fillStyle = col; lx.beginPath(); lx.roundRect(top[0] - w / 2, top[1] - 26, w, 26, 13); lx.fill();
    lx.beginPath(); lx.moveTo(top[0] - 5, top[1]); lx.lineTo(top[0] + 5, top[1]); lx.lineTo(top[0], top[1] + 6); lx.fill();
    lx.fillStyle = '#fff'; lx.fillText(text, top[0], top[1] - 9);
  }

  /* The buildings to draw: yours, with the one being considered put in. */
  function wanted() {
    var b = Object.assign({}, S.buildings), l = [0, 1, 2, 3, 4, 5].map(function (i) { var x = S.lots[i]; return !x ? null : x.b ? { b: x.b, lv: x.lv } : {}; });
    if (idea) { if (idea.kind) l[+idea.id.slice(3) - 1] = { b: idea.kind, lv: idea.lv }; else b[idea.id] = idea.lv; }
    return { b: b, l: l };
  }
  /* Which one went up since last time: it rises out of the ground. */
  function changed(a, b) {
    var id = Object.keys(b.b).filter(function (k) { return b.b[k] > a.b[k]; })[0];
    b.l.forEach(function (l, i) { if (l && l.b && !(a.l[i] && a.l[i].b === l.b && a.l[i].lv >= l.lv)) id = 'lot' + (i + 1); });
    return id ? { part: PART[id], t0: performance.now() } : null;
  }
  function growth() {
    if (!rise) return 1;
    var u = (performance.now() - rise.t0) / 900;
    if (u >= 1) { rise = null; return 1; }
    u = 1 - u; return Math.max(0.02, 1 - u * u * u * Math.cos(u * 4.2));                   // overshoots a touch, then settles
  }

  /* One aircraft on its own, as a picture for the fleet list. Same model,
     same light as the one on the apron. */
  var shots = {};
  function wear() { C.brand = parseInt(paintOf(S && S.color).hex.slice(1), 16); }
  function portrait(type, cond) {
    wear();
    var worn = shabby(cond), key = type + C.brand + worn;
    if (!gl || shots[key]) return shots[key];
    var s = SHAPE[type], w = 420, h = 300, half = Math.max(s.len, s.span) * 0.50, f, r, up, dir = [-0.35, -0.55, 0.76];
    cv.width = w; cv.height = h;
    var q = { x: 0, y: 0, z: 0, yaw: -2.25, pitch: 0, size: 1 }, mesh = plane(type, C.brand, worn), keep = [cam.yaw, cam.pitch];
    cam.yaw = 0; cam.pitch = 0.5; var a = axes(); cam.yaw = keep[0]; cam.pitch = keep[1];
    f = dir.map(function (v) { return -v; }); var l = Math.hypot(f[0], f[1]); r = [f[1] / l, -f[0] / l, 0];
    up = [r[1] * f[2], -r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    var L = ortho(r, up, f, [0, 0, 0], 14, 14, 420), V = ortho(a.r, a.u, a.f, [0, 0, s.r * 1.5], half, half * h / w, 200);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shFbo); gl.viewport(0, 0, SH, SH); gl.clear(gl.DEPTH_BUFFER_BIT); gl.bindVertexArray(mesh.a);
    gl.useProgram(shProg.p); gl.uniform2fv(shProg.u.up, [-9, 1]); gl.uniformMatrix4fv(shProg.u.L, false, L); gl.uniformMatrix4fv(shProg.u.M, false, model(q)); gl.drawArrays(gl.TRIANGLES, 0, mesh.n);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    var u = prog.u; gl.useProgram(prog.p);
    gl.uniformMatrix4fv(u.V, false, V); gl.uniformMatrix4fv(u.L, false, L); gl.uniformMatrix4fv(u.M, false, model(q));
    gl.uniform3fv(u.sun, dir); gl.uniform3fv(u.sunC, [1.25, 1.2, 1.1]); gl.uniform3fv(u.sky, [0.5, 0.56, 0.62]); gl.uniform3fv(u.gnd, [0.36, 0.37, 0.38]);
    gl.uniform4f(u.wx, 0, 0, 0, 0); gl.uniform4f(u.cl, 0, 0, 0, 0);
    gl.uniform1f(u.night, 0); gl.uniform1f(u.sel, 0); gl.uniform1i(u.ln, 0); gl.uniform3fv(u.eye, a.f); gl.uniform2fv(u.up, [-9, 1]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shTex); gl.uniform1i(u.S, 0);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.n); gl.bindVertexArray(null);
    shots[key] = cv.toDataURL();
    cv.width = W * dpr; cv.height = H * dpr;
    return shots[key];
  }

  /* ---------------- camera ---------------- */
  function room() { return [W - inset.l - inset.r, H - inset.t - inset.b]; }
  /* `all` fits the whole slab in view; otherwise the buildings fill the screen */
  function whole(all) {
    var r = room(), c = Math.abs(Math.cos(cam.yaw)), n = Math.abs(Math.sin(cam.yaw)), w = site.plan.X * 2, d = Y1 - Y0;
    var fit = Math.min(r[0] / (w * c + d * n), r[1] / ((w * n + d * c) * Math.sin(cam.pitch) + 14));
    return { x: 0, y: all ? (Y0 + Y1) / 2 : 14, k: Math.max(1.2, Math.min(7, all ? fit : Math.max(fit * 1.25, r[0] / (site.plan.half * 2 + 84)))) };
  }
  function frame() { Object.assign(cam, whole()); cam.yaw = -0.62; glide2 = null; }
  /* Travel to a building, the row of lots, or back out to everything. */
  function goTo(id) {
    if (!site) return;
    var r = room(), to, b = site.parts[id], ac = there.filter(function (q) { return id === 'ac:' + q.reg; })[0];
    if (ac) to = { x: ac.x, y: ac.y, k: Math.max(cam.k, Math.min(15, Math.min(r[0], r[1]) / 34)) };
    else if (id === 'lots') to = { x: 0, y: LOT_Y - 8, k: Math.max(1.5, r[0] / (site.plan.pitch * 6)) };
    else if (!b) to = whole(true);
    else {
      var w = b[3] - b[0], d = b[4] - b[1], z = b[5] / 2 / Math.tan(cam.pitch);        // look at its middle, not its feet
      to = { x: (b[0] + b[3]) / 2 + z * Math.sin(cam.yaw), y: (b[1] + b[4]) / 2 + z * Math.cos(cam.yaw), k: Math.max(1.5, Math.min(9, Math.min(r[0] / (w + d * 0.7 + 22), r[1] / (d * 0.6 + w * 0.35 + b[5] + 20)))) };
    }
    if (calm) { Object.assign(cam, to); return; }
    glide2 = { a: { x: cam.x, y: cam.y, k: cam.k }, b: to, t0: performance.now() };
  }
  function clampCam() {
    var X = site ? site.plan.X : 100;
    cam.x = Math.max(-X, Math.min(X, cam.x)); cam.y = Math.max(Y0, Math.min(Y1, cam.y)); cam.k = Math.max(1.2, Math.min(26, cam.k));
  }
  function pan(dx, dy) {
    glide2 = null; chase = false;
    var c = Math.cos(cam.yaw), s = Math.sin(cam.yaw), u = -dx / cam.k, v = dy / cam.k / Math.sin(cam.pitch);
    cam.x += u * c + v * s; cam.y += -u * s + v * c; clampCam();
  }
  /* a ray straight down the view, against each building's box */
  function hit(mx, my) {
    var near = null, nd = 1;                                               // an aircraft goes before the building behind it
    there.forEach(function (q) {
      var s = project(q.x, q.y, q.z + 1), d = Math.hypot(s[0] - mx, (s[1] - my) * 1.3) / Math.max(14, SHAPE[q.type].len * 0.42 * cam.k);
      if (d < nd) { nd = d; near = 'ac:' + q.reg; }
    });
    if (near) return near;
    var a = axes(), m = mid(), u = (mx - m[0]) / cam.k, v = (m[1] - my) / cam.k, best = null, bt = 1e9;
    var o = [cam.x, cam.y, 0].map(function (c, i) { return c + a.r[i] * u + a.u[i] * v - a.f[i] * 500; });
    Object.keys(site.parts).forEach(function (k) {
      var b = site.parts[k], t0 = -1e9, t1 = 1e9;
      for (var i = 0; i < 3; i++) {
        var f = Math.abs(a.f[i]) < 1e-6 ? 1e-6 : a.f[i], p = (b[i] - o[i]) / f, q = (b[i + 3] - o[i]) / f;
        t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
      }
      if (t0 <= t1 && t0 < bt) { bt = t0; best = k; }
    });
    return best;
  }
  function wire() {
    var ps = {}, moved = 0;
    var xy = function (e) { var r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    cv.addEventListener('pointerdown', function (e) {
      if (!Object.keys(ps).length) moved = 0;
      ps[e.pointerId] = xy(e);
      try { cv.setPointerCapture(e.pointerId); } catch (x) { /* already released */ }
    });
    cv.addEventListener('pointermove', function (e) {
      var o = ps[e.pointerId], n = xy(e);
      if (!o) { cv.style.cursor = site && hit(n[0], n[1]) ? 'pointer' : 'grab'; return; }
      var ids = Object.keys(ps), dx = n[0] - o[0], dy = n[1] - o[1];
      moved += Math.abs(dx) + Math.abs(dy);
      if (ids.length === 2) {
        var z = ps[ids[0] === String(e.pointerId) ? ids[1] : ids[0]];
        cam.k *= Math.hypot(n[0] - z[0], n[1] - z[1]) / (Math.hypot(o[0] - z[0], o[1] - z[1]) || 1);
        pan(dx / 2, dy / 2);
      } else if (e.buttons & 2 || e.shiftKey) cam.yaw += dx * 0.006;
      else pan(dx, dy);
      ps[e.pointerId] = n;
    });
    var up = function (e) {
      if (ps[e.pointerId] && moved < 6 && e.type === 'pointerup' && e.button === 0 && site) {
        var n = xy(e), k = hit(n[0], n[1]); if (k) onPick(k);
      }
      delete ps[e.pointerId];
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', function (e) { e.preventDefault(); glide2 = null; cam.k *= Math.exp(-e.deltaY * 0.0012); clampCam(); }, { passive: false });
  }

  /* Everything on the graphics card, so it can be made again if the
     browser takes the context away (sleep, driver reset, too many tabs). */
  function setup() {
    prog = link(VS, FS); shProg = link(DV, DF); gl.enable(gl.DEPTH_TEST);
    planeMesh = {}; site = null; siteKey = ''; crowd = null;
    shTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SH, SH, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
     [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE]]
      .forEach(function (x) { gl.texParameteri(gl.TEXTURE_2D, x[0], x[1]); });
    shFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shTex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  }

  return {
    /* false when the browser has no WebGL 2; the caller keeps its flat plan */
    init: function (canvas, labels, pick) {
      cv = canvas; lab = labels; lx = lab.getContext('2d'); onPick = pick;
      var g = cv.getContext('webgl2', { antialias: true, alpha: true });
      if (!g) return false;
      gl = g;
      try { setup(); } catch (e) { console.error(e); gl = null; return false; }
      cv.addEventListener('webglcontextlost', function (e) { e.preventDefault(); gl = null; });
      cv.addEventListener('webglcontextrestored', function () { gl = g; setup(); });
      wire();
      if (document.fonts) document.fonts.load('800 14px Figtree').then(function () { siteKey = ''; }, function () {});
      return true;
    },
    resize: function (pad) {
      var r = cv.parentElement.getBoundingClientRect();
      W = Math.round(r.width); H = Math.round(r.height); dpr = Math.min(2, window.devicePixelRatio || 1);
      [cv, lab].forEach(function (c) { c.width = W * dpr; c.height = H * dpr; });
      if (pad) inset = pad;
    },
    draw: draw, portrait: portrait,
    use: function (save) { S = save; },
    /* what is going on round one of your aircraft at home, if anything */
    doing: function (id) {
      var q = there.filter(function (x) { return x.reg === id; })[0];
      return q && q.serve != null ? { text: stepOf(q.serve, SHAPE[q.type].freight), part: q.serve } : null;
    },
    weather: function (t) { return weather(t); },
    select: function (id, go) { selected = id; idea = null; chase = !!go && /^ac:/.test(id); if (go) goTo(id); },
    overview: function () { goTo(''); },
    /* show a level, or a building on a lot, that is not there yet */
    preview: function (p) { idea = p; },
    hourAt: hourAt
  };
})();
