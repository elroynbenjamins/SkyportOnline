/* ========================================================================
   stamps.js — the stamp book: every airport this airline has landed at.

   A country is a stamp in the passport, with a shape and an ink that follow
   from its code. Nothing is stored for it: the places come from the flights
   that landed, and a stamp earns no money. It is there to be wanted.
   ===================================================================== */

var Stamps = (function () {
  'use strict';
  var seen = null, root, ui, state, open = '', part = '', drawn = '', busy = false, stale = true, retry = 0;

  var PARTS = { EU: 'Europe', NA: 'North America', SA: 'South America', AF: 'Africa', AS: 'Asia', OC: 'Oceania' };
  var WHERE = {
    EU: 'UK FR NL DE ES IT AT CH DK SE NO FI IE PT GR PL CZ HU RO UA RU LV LT EE BE LU IS BG RS HR SI BY AL MK BA XK MT SK',
    NA: 'US CA MX GT CR PA CU DO PR JM CW', SA: 'SR CO VE EC PE BO CL AR UY PY BR',
    AF: 'MA DZ TN EG SN GH CI NG ET KE UG RW TZ CD AO ZM ZW ZA NA MG MU', OC: 'AU NZ FJ PG PF'
  }, partOf = {};
  Object.keys(WHERE).forEach(function (p) { WHERE[p].split(' ').forEach(function (c) { partOf[c] = p; }); });
  var SHORT = { HK: 'Hong Kong', CD: 'DR Congo', CI: 'Ivory Coast', MM: 'Myanmar', BA: 'Bosnia', TR: 'Turkey', AE: 'Emirates', CZ: 'Czechia', MK: 'N. Macedonia', PG: 'Papua N. Guinea', DO: 'Dominican Rep.', PF: 'Polynesia', UK: 'United Kingdom' };
  function name(cc) { return SHORT[cc] || Start.country(cc); }

  var GOALS = [5, 10, 25, 50, 100, 150, 200, AIRPORTS.length];
  var INKS = ['#1f63c6', '#8a3fa6', '#b0392b', '#0b6f7c', '#0a7a50', '#8a5413', '#5a4fcf', '#a82a5c'];

  /* every country with its airports, biggest first */
  var LANDS = {};
  AIRPORTS.forEach(function (a) { (LANDS[a.cc] = LANDS[a.cc] || []).push(a); });
  Object.keys(LANDS).forEach(function (c) { LANDS[c].sort(function (a, b) { return b.w - a.w || (a.city < b.city ? -1 : 1); }); });

  function been(code) { return !!(seen && seen[code]) || code === state().home; }
  function count() { return AIRPORTS.reduce(function (n, a) { return n + been(a.code); }, 0); }

  /* Ask for the places again; says which ones are new since last time. */
  function refresh() {
    if (busy || !stale || Date.now() < retry) return Promise.resolve([]);
    busy = true; stale = false;
    return Store.places().then(function (p) {
      var old = seen, fresh = old ? Object.keys(p).filter(function (c) { return !old[c] && c !== state().home && AIRPORT_BY_CODE[c]; }) : [];
      seen = Object.assign({}, p); busy = false;
      return fresh;
    }).catch(function () { busy = false; stale = true; retry = Date.now() + 20000; return []; });
  }
  function words(fresh) {
    var a = AIRPORT_BY_CODE[fresh[0]], n = count(), first = LANDS[a.cc].filter(function (x) { return been(x.code); }).length === 1;
    return (fresh.length > 1 ? fresh.length + ' new stamps in your book' : first ? 'Your first landing in ' + name(a.cc) + ', in ' + a.city : 'A new stamp: ' + a.city) +
      (GOALS.indexOf(n) >= 0 && fresh.length === 1 ? '. That makes ' + n + ' airports' : '');
  }

  /* ---- drawing a stamp ---- */
  function lines(text) {
    if (text.length < 11 || text.indexOf(' ') < 0) return [text];
    var w = text.split(' '), best = 1, bd = 99;
    for (var i = 1; i < w.length; i++) { var d = Math.abs(w.slice(0, i).join(' ').length - w.slice(i).join(' ').length); if (d < bd) { bd = d; best = i; } }
    return [w.slice(0, best).join(' '), w.slice(best).join(' ')];
  }
  var FRAMES = [
    '<circle cx="70" cy="50" r="45"/><circle cx="70" cy="50" r="40" class="thin"/>',
    '<rect x="8" y="10" width="124" height="80" rx="9"/><rect x="13" y="15" width="114" height="70" rx="5" class="thin"/>',
    '<ellipse cx="70" cy="50" rx="65" ry="42"/><ellipse cx="70" cy="50" rx="59.5" ry="36.5" class="thin"/>',
    '<path d="M34 8h72l28 42-28 42H34L6 50z"/><path d="M37 13.5h66L127.5 50 103 86.5H37L12.5 50z" class="thin"/>',
    '<path d="M22 10h96l14 14v52l-14 14H22L8 76V24z"/><path d="M8 30h124M8 70h124" class="thin"/>',
    '<rect x="6" y="18" width="128" height="64" rx="32"/><rect x="11" y="23" width="118" height="54" rx="27" class="thin"/>'
  ];
  function stamp(cc, when, got, all) {
    var h = Sim.hash2(cc.charCodeAt(0) * 31 + cc.charCodeAt(1), 77) >>> 0, t = lines(name(cc)), big = Math.max.apply(null, t.map(function (x) { return x.length; }));
    var fs = Math.min(t.length > 1 ? 14.5 : 17, 150 / big), y = t.length > 1 ? 41 : 51, tilt = when ? (h >>> 8) % 13 - 6 : 0;
    return '<svg viewBox="0 0 140 100" aria-hidden="true" style="--ink-c:' + INKS[h % INKS.length] + ';--tilt:' + tilt + 'deg">' + FRAMES[(h >>> 4) % FRAMES.length] +
      t.map(function (x, i) { return '<text x="70" y="' + (y + i * (fs + 1)).toFixed(1) + '" font-size="' + fs.toFixed(1) + '">' + ui.esc(x) + '</text>'; }).join('') +
      '<text x="70" y="' + (t.length > 1 ? 73 : 67) + '" class="small">' + (when ? when : got + ' of ' + all) + '</text>' +
      '<path class="jet" transform="translate(70 ' + (t.length > 1 ? 20 : 27) + ') scale(' + (t.length > 1 ? .5 : .62) + ')" d="M0-9c.95 0 1.6 1.6 1.6 3.6v2.4l6.4 3.7v2L1.6.8v3.6l2.1 1.6v1.6L0 6.8l-3.7 1.2V6l2.1-1.6V.8L-8 2.7v-2L-1.6-3v-2.4C-1.6-7.4-.95-9 0-9z"/></svg>';
  }
  function date(t) { return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }

  function detail(cc) {
    return '<div class="visa" id="visa"><h3>' + ui.esc(name(cc)) + '</h3><ul>' + LANDS[cc].map(function (a) {
      var x = seen && seen[a.code], home = a.code === state().home;
      return '<li class="' + (been(a.code) ? 'on' : '') + '"><b>' + ui.esc(a.city) + '</b><span>' + (home ? 'Your home' : x ? date(x.at) : 'Not yet') + (x ? ', ' + ui.num(x.n) + (x.n === 1 ? ' landing' : ' landings') : '') + '</span>' +
        '<button class="quiet" data-place="' + a.code + '" aria-label="Show ' + ui.esc(a.city) + ' on the map">Map</button></li>';
    }).join('') + '</ul></div>';
  }

  function page() {
    if (!seen) return '<p class="empty">Opening your stamp book…</p>';
    var n = count(), all = Object.keys(LANDS), won = {}, next = GOALS.filter(function (g) { return g > n; })[0], last = GOALS.filter(function (g) { return g <= n; }).pop() || 0;
    all.forEach(function (c) {
      var got = LANDS[c].filter(function (a) { return been(a.code); });
      if (got.length) won[c] = { n: got.length, at: Math.min.apply(null, got.map(function (a) { return seen[a.code] ? seen[a.code].at : Infinity; })) };
    });
    var pick = all.filter(function (c) { return !part || (partOf[c] || 'AS') === part; });
    var mine = pick.filter(function (c) { return won[c]; }).sort(function (a, b) { return (won[a].at === Infinity ? -1 : won[b].at === Infinity ? 1 : won[a].at - won[b].at) || (a < b ? -1 : 1); });
    var rest = pick.filter(function (c) { return !won[c]; }).sort(function (a, b) { return name(a).localeCompare(name(b)); });
    var grid = function (list) {
      return '<div class="stamps">' + list.map(function (c) {
        var w = won[c], size = LANDS[c].length, txt = w ? (w.at === Infinity ? 'Home' : date(w.at)) : '';
        return '<button class="stamp' + (w ? ' won' : '') + '" data-land="' + c + '" aria-expanded="' + (open === c) + '" aria-label="' + ui.esc(name(c)) + ', ' + (w ? w.n + ' of ' + size + ' airports' : 'not visited yet') + '">' +
          stamp(c, txt, w ? w.n : 0, size) + (w && size > 1 ? '<small>' + w.n + ' of ' + size + '</small>' : '') + '</button>' + (open === c ? detail(c) : '');
      }).join('') + '</div>';
    };
    return '<div class="figs book"><div><h3>Airports</h3><b class="fig big">' + n + '</b><p>of ' + AIRPORTS.length + '</p></div><div><h3>Countries</h3><b class="fig">' + Object.keys(won).length + '</b><p>of ' + all.length + '</p></div>' +
      '<div class="goal"><h3>' + (next ? (next === AIRPORTS.length ? 'The whole world' : 'Next: ' + next + ' airports') : 'You have been everywhere') + '</h3><i class="bar"><i style="width:' + (next ? (n - last) / (next - last) * 100 : 100).toFixed(0) + '%"></i></i><p>' +
      (next ? next - n + ' to go' : 'Every airport in the game') + '</p></div></div>' +
      '<div class="seg parts" role="group" aria-label="Part of the world">' + [''].concat(Object.keys(PARTS)).map(function (p) {
        return '<button data-part="' + p + '" aria-pressed="' + (p === part) + '">' + (p ? PARTS[p] : 'Everywhere') + '</button>'; }).join('') + '</div>' +
      (mine.length ? grid(mine) : '<p class="empty">No stamps here yet. The first landing puts one in your book.</p>') +
      (rest.length ? '<section class="block"><h2>Still to visit</h2>' + grid(rest) + '</section>' : '') +
      '<p class="dim">A place gets its stamp when one of your aircraft lands there. On the map you can switch on Places you have flown.</p>';
  }

  function render(box, helpers, getState) {
    root = box; ui = helpers; state = getState;
    var h = page(); if (h === drawn && box.querySelector('.figs,.empty')) return;
    drawn = h; box.innerHTML = h;
  }
  /* true when the press was meant for the stamp book */
  function press(b, show) {
    var d = b.dataset, keep;
    if (d.part !== undefined) { part = d.part; open = ''; keep = '[data-part="' + part + '"]'; }
    else if (d.land) { open = open === d.land ? '' : d.land; keep = '[data-land=' + d.land + ']'; }
    else if (d.place) { show(d.place); return true; }
    else return false;
    drawn = ''; render(root, ui, state);
    var f = root.querySelector(keep); if (f) f.focus({ preventScroll: true });
    var v = root.querySelector('#visa'); if (v) v.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return true;
  }
  return { init: function (helpers, getState) { ui = helpers; state = getState; return refresh(); },
           landed: function () { stale = true; }, refresh: refresh, words: words, been: been, ready: function () { return !!seen; },
           render: render, press: press, forget: function () { drawn = ''; } };
})();
