/* ========================================================================
   accounts.js — what the airline earned, what it cost, and which aircraft
   did it. Everything is summed from the books; nothing is kept here.
   ===================================================================== */

var Accounts = (function () {
  'use strict';
  var H = 3600000, D = 24 * H;
  var RANGES = {
    hour:  { name: 'Last hour', step: 300000, n: 12, every: 3 },
    day:   { name: '24 hours', step: H, n: 24, every: 4 },
    week:  { name: '7 days', step: D, n: 7, every: 1 },
    month: { name: '30 days', step: D, n: 30, every: 5 }
  };
  var range = 'hour', tab = 'stats', data = null, ranks = null, dataFor = '', asked = 0, ui, root, drawn = '', failed = false;

  /* Edges of the chart's steps, on the player's own clock. */
  function edges(r) {
    var out = [], i, now = new Date();
    if (r.step < D) {
      var off = now.getTimezoneOffset() * 60000, end = (Math.floor((now - off) / r.step) + 1) * r.step + off;
      for (i = r.n; i >= 0; i--) out.push(end - i * r.step);
    } else for (i = r.n - 1; i >= -1; i--) out.push(+new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
    return out;
  }
  function time(t) { return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function date(t) { return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  function stepName(r, a, b) {
    return r.step < D ? time(a) + ' to ' + time(b) : new Date(a).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
  }
  function tickName(r, t) {
    return r.step < D ? time(t) : r.n === 7 ? new Date(t).toLocaleDateString('en-GB', { weekday: 'short' }) : date(t);
  }
  function span(ms) {
    var m = Math.floor(ms / 60000);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + m % 60 + ' min';
  }

  function add(d, r) {
    var e = edges(r), from = e[0], now = Date.now();
    var t = { from: from, e: e, steps: [], n: 0, income: 0, costs: 0, invested: 0, ac: {}, cat: {} };
    for (var i = 0; i < r.n; i++) t.steps.push({ up: 0, down: 0, n: 0 });
    var cat = function (k, n, v) { var c = t.cat[k] = t.cat[k] || { n: 0, v: 0 }; c.n += n; c.v += v; };
    d.rows.forEach(function (x) {
      if (x.at < from) return;
      if (x.kind !== 'flight') {
        cat(x.kind, x.n, Math.abs(x.amount));
        if (x.kind === 'service') { var k = 0; while (k < r.n - 1 && x.at >= e[k + 1]) k++; t.steps[k].down -= x.amount; t.costs -= x.amount; }
        else if (x.amount < 0) t.invested -= x.amount;
        return;
      }
      var fee = x.fee || 0, s = 0; while (s < r.n - 1 && x.at >= e[s + 1]) s++;
      t.steps[s].up += x.pay; t.steps[s].down += x.cost + fee; t.steps[s].n += x.n;
      t.n += x.n; t.income += x.pay; t.costs += x.cost + fee;
      cat(x.cargo ? 'freight' : 'passengers', x.n, x.pay); cat('running', x.n, x.cost); if (fee) cat('fee', x.n, fee);
      var a = t.ac[x.ac] = t.ac[x.ac] || { n: 0, pay: 0, cost: 0, dist: 0, ferry: 0, dur: 0 };
      a.n += x.n; a.pay += x.pay; a.cost += x.cost + fee; a.dist += x.dist; a.ferry += x.ferry || 0; a.dur += x.dur;
    });
    t.hours = Math.max(1 / 12, (now - Math.max(from, d.since)) / H);
    return t;
  }

  /* ---- the chart: income up, running costs down, profit across ---- */
  function nice(v) { var p = Math.pow(10, Math.floor(Math.log10(v))), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
  function axis(v) {
    var a = Math.abs(v), s = v < 0 ? '−€' : '€';
    return a >= 1e6 ? s + +(a / 1e6).toFixed(1) + 'M' : a >= 1e4 ? s + +(a / 1e3).toFixed(1) + 'K' : s + Math.round(a).toLocaleString('en-GB');
  }
  function chart(t, r, W) {
    var Ht = 232, l = 58, b = 24, w = W - l - 6, hi = 0, lo = 0;
    t.steps.forEach(function (s) { hi = Math.max(hi, s.up); lo = Math.max(lo, s.down); });
    var step = nice(Math.max(1, (hi + lo) / 4)), top = Math.max(1, Math.ceil(hi / step)) * step, bot = Math.ceil(lo / step) * step;
    var y = function (v) { return 8 + (top - v) / (top + bot) * (Ht - b - 16); }, sw = w / r.n, bw = Math.min(24, sw * 0.62);
    var h = '', i, v;
    for (v = -bot; v <= top + 1e-6; v += step)
      h += '<line class="' + (Math.abs(v) < 1e-6 ? 'zero' : 'grid') + '" x1="' + l + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text x="' + (l - 10) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + axis(Math.abs(v) < 1e-6 ? 0 : v) + '</text>';
    var bar = function (x, v, cls) {                         // square on the line, rounded at the far end
      var y0 = y(0), y1 = y(v), up = v > 0 ? 1 : -1, q = Math.min(4, Math.abs(y0 - y1), bw / 2);
      return '<path class="' + cls + '" d="M' + x + ' ' + y0 + 'V' + (y1 + up * q) + 'Q' + x + ' ' + y1 + ' ' + (x + q) + ' ' + y1 + 'H' + (x + bw - q) + 'Q' + (x + bw) + ' ' + y1 + ' ' + (x + bw) + ' ' + (y1 + up * q) + 'V' + y0 + 'Z"/>';
    };
    var pts = [], now = Date.now(), dots = '';
    t.steps.forEach(function (s, i) {
      var x = l + sw * i + (sw - bw) / 2, c = x + bw / 2;
      if (s.up) h += bar(x, s.up, 'up'); if (s.down) h += bar(x, -s.down, 'down');
      if (t.e[i] <= now && t.e[i + 1] > Math.min(now, data.since)) {
        pts.push(c + ' ' + y(s.up - s.down)); if (s.n) dots += '<circle cx="' + c + '" cy="' + y(s.up - s.down) + '" r="4"/>';
      }
      if (i % r.every === 0) h += '<text x="' + c + '" y="' + (Ht - 4) + '" text-anchor="middle">' + tickName(r, t.e[i]) + '</text>';
    });
    if (pts.length > 1) h += '<polyline class="net" points="' + pts.join(' ') + '"/>';
    h += dots;
    for (i = 0; i < r.n; i++) h += '<rect class="hit" data-i="' + i + '" x="' + (l + sw * i) + '" y="0" width="' + sw + '" height="' + (Ht - b) + '"/>';
    return '<svg width="' + W + '" height="' + Ht + '" viewBox="0 0 ' + W + ' ' + Ht + '" role="img" aria-label="Income, running costs and profit from flying. The same numbers are in the table below.">' + h + '</svg>';
  }

  var IN = { passengers: ['Passenger flights', 'flight'], freight: ['Freight flights', 'flight'], contract: ['Contract bonuses', 'contract'], rent: ['Hotel', 'collection'], sale: ['Aircraft sold', 'aircraft'], refund: ['Buildings torn down', ''], grant: ['Starting money', ''] };
  var OUT = { running: ['Fuel and fees', 'flight'], fee: ['Scheduler commission', 'flight'], service: ['Looking after aircraft', 'service'],
              purchase: ['Aircraft bought', 'aircraft'], upgrade: ['Building upgrades', 'upgrade'], lot: ['Land and what stands on it', 'payment'],
              crew: ['Crew training', 'course'], focus: ['Changed what the airline does', 'change'] };
  function book(title, names, cats) {
    var sum = 0, keys = Object.keys(names).filter(function (k) { if (cats[k]) sum += cats[k].v; return cats[k]; });
    keys.sort(function (a, b) { return cats[b].v - cats[a].v; });
    return '<section><h3>' + title + '</h3>' + (keys.length ? keys.map(function (k) {
      var c = cats[k], w = names[k][1], pc = c.v / sum * 100;
      return '<div class="cat"><b>' + names[k][0] + '</b><span>' + ui.money(c.v) + '</span><i class="bar"><i style="width:' + pc.toFixed(1) + '%"></i></i><small>' +
        (pc > 0 && pc < 1 ? 'under 1' : Math.round(pc)) + '%' + (w ? ' from ' + ui.num(c.n) + ' ' + w + (c.n === 1 || w === 'aircraft' ? '' : 's') : '') + '</small></div>';
    }).join('') : '<p class="dim">Nothing in this period.</p>') + '<div class="total"><b>Total</b><span>' + ui.money(sum) + '</span></div></section>';
  }

  function fleet(t, S) {
    var rows = S.fleet.map(function (a) {
      var x = t.ac[a.id] || { n: 0, pay: 0, cost: 0, dist: 0, ferry: 0, dur: 0 }, from = Math.max(t.from, data.ages[a.id] || data.since);
      return { a: a, x: x, net: x.pay - x.cost, air: Math.min(100, x.dur / Math.max(60000, Date.now() - from) * 100) };
    }).sort(function (p, q) { return q.net - p.net || (p.a.id < q.a.id ? -1 : 1); });
    var max = Math.max(1, Math.abs(rows[0].net)), u = Prefs.p.units;
    return '<div class="wide"><table><thead><tr><th>Aircraft</th><th>Profit</th><th>Flights</th><th>Income</th><th>Costs</th><th>Profit per ' + u +
      '</th><th title="Share of the distance flown without passengers or freight">Flown empty</th><th title="Share of the time spent flying">In the air</th></tr></thead><tbody>' + rows.map(function (r) {
        var x = r.x, km = Prefs.p.units === 'mi' ? x.dist / 1.609344 : x.dist;
        return '<tr><th><b>' + ui.esc(r.a.id) + '</b><small>' + AC_BY_ID[r.a.type].name + '</small></th><td><b class="' + (r.net < 0 ? 'bad' : r.net ? 'good' : '') + '">' + ui.money(r.net) +
          '</b><i class="bar"><i style="width:' + Math.max(0, r.net / max * 100).toFixed(1) + '%"></i></i></td><td>' + ui.num(x.n) + '</td><td>' + ui.money(x.pay) + '</td><td>' + ui.money(x.cost) + '</td><td>' +
          (km ? (r.net < 0 ? '−' : '') + '€' + Math.abs(r.net / km).toFixed(2) : 'None yet') + '</td><td>' + (x.dist ? Math.round(x.ferry / (x.ferry + x.dist) * 100) + '%' : '0%') + '</td><td>' + Math.round(r.air) + '%</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* What your buildings and your land are worth to you, in one list, with
     the caps named where they bind. Sim.bonuses() decides what is in it. */
  function pct(n) { return (Math.round(n * 1000) / 10).toString() + '%'; }
  function worth(row) {
    if (row.kind === 'cash') return '+' + ui.money(row.value);
    if (row.kind === 'time') return Math.round(row.value / 60000) + ' min';
    if (row.kind === 'cut') return '−' + pct(row.value);
    if (row.kind === 'fee') return pct(row.value) + ' of the pay';
    return '+' + pct(row.value);
  }
  function adds(S) {
    var groups = Sim.bonuses(S);
    if (!groups.length) return '<p class="empty">Nothing yet. Upgrade a building or build on a lot, and what it adds shows up here.</p>';
    return '<div class="wide"><table class="adds"><thead><tr><th>What you own</th><th>What it changes</th><th>What it is worth</th></tr></thead><tbody>' +
      groups.map(function (g) {
        return '<tr class="head"><th colspan="3">' + ui.esc(g.title) + '</th></tr>' + g.rows.map(function (r) {
          return '<tr><th>' + ui.esc(r.name) + '</th><td>' + ui.esc(r.scope) + '</td><td>' + worth(r) + '</td></tr>';
        }).join('') + (g.cap ? '<tr class="sum"><th>Together</th><td>' + (g.capped ? 'Held at the +' + pct(g.cap) + ' cap, from +' + pct(g.raw) : 'Under the +' + pct(g.cap) + ' cap') +
          '</td><td>+' + pct(g.paid) + '</td></tr>' : '');
      }).join('') + '</tbody></table></div>' +
      '<p class="dim">Each one applies to its own part of a flight, never to another bonus. Where two buildings do the same job they share one capped total.</p>';
  }

  function played() {
    return '<div class="hours">' + [['Today', 1], ['7 days', 7], ['30 days', 30], ['All time', 1e4]].map(function (x) {
      var h = Prefs.hours(x[1]), sum = h[0] + h[1];
      return '<div><h3>' + x[0] + '</h3><b class="fig">' + span(sum) + '</b><i class="bar"><i style="width:' + (sum ? h[0] / sum * 100 : 0).toFixed(0) + '%"></i></i><p>' +
        span(h[0]) + ' active</p><p>' + span(h[1]) + ' just open</p></div>';
    }).join('') + '</div><p class="dim">Active means the game was in front of you and you used it in the last five minutes. Counted in this browser only, and nobody else can see it.</p>';
  }

  function stats(S, W) {
    var r = RANGES[range], t = add(data, r), net = t.income - t.costs;
    return '<div class="figs"><div><h3>Profit from flying</h3><b class="fig big ' + (net < 0 ? 'bad' : 'good') + '">' + ui.money(net) + '</b><p>' + ui.money(net / t.hours) + ' an hour</p></div>' +
      '<div><h3>Income</h3><b class="fig">' + ui.money(t.income) + '</b><p>' + ui.num(t.n) + (t.n === 1 ? ' flight' : ' flights') + '</p></div>' +
      '<div><h3>Running costs</h3><b class="fig">' + ui.money(t.costs) + '</b><p>' + (t.income ? Math.round(t.costs / t.income * 100) + '% of income' : 'None yet') + '</p></div>' +
      '<div><h3>Invested</h3><b class="fig">' + ui.money(t.invested) + '</b><p>Aircraft and buildings</p></div></div>' +
      '<section class="block"><div class="head"><h2>Flying over time</h2><p class="key"><span class="k up">Income</span><span class="k down">Running costs</span><span class="k net">Profit</span></p></div>' +
      (t.n ? '<div class="plot">' + chart(t, r, W) + '<div class="tip" hidden></div></div><details><summary>Show as a table</summary><div class="wide"><table><thead><tr><th>Time</th><th>Flights</th><th>Income</th><th>Running costs</th><th>Profit</th></tr></thead><tbody>' +
        t.steps.map(function (s, i) { return s.n ? '<tr><th>' + stepName(r, t.e[i], t.e[i + 1]) + '</th><td>' + s.n + '</td><td>' + ui.money(s.up) + '</td><td>' + ui.money(s.down) + '</td><td>' + ui.money(s.up - s.down) + '</td></tr>' : ''; }).join('') + '</tbody></table></div></details>'
        : '<p class="empty">No flights landed in this period. ' + (range === 'month' ? 'Send an aircraft out and it shows up here when it lands.' : 'Pick a longer one, or send an aircraft out.') + '</p>') + '</section>' +
      '<section class="block"><h2>Cash book</h2><div class="cols">' + book('Money in', IN, t.cat) + book('Money out', OUT, t.cat) + '</div></section>' +
      '<section class="block"><h2>What your airport adds</h2>' + adds(S) + '</section>' +
      '<section class="block"><h2>Your aircraft</h2>' + fleet(t, S) + '</section>' +
      '<section class="block"><h2>Your time in the game</h2>' + played() + '</section>' +
      '<p class="dim">Flights count when they land. Recorded since ' + date(data.since) + ', ' + time(data.since) + '.</p>';
  }

  function logbook() {
    if (!data.log.length) return '<p class="empty">Nothing has happened yet. Landings, purchases and upgrades appear here.</p>';
    var day = '', h = '';
    data.log.forEach(function (e) {
      var d = new Date(e.at).toDateString() === new Date().toDateString() ? 'Today' : new Date(e.at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
      if (d !== day) { h += (day ? '</ol>' : '') + '<h2>' + d + '</h2><ol class="log">'; day = d; }
      var fl = e.kind === 'flight', v = fl ? e.pay - e.cost - (e.fee || 0) : e.amount;
      var A = fl && AIRPORT_BY_CODE[e.from], B = fl && AIRPORT_BY_CODE[e.to];
      var what = fl ? e.ac + ' flew ' + (e.cargo ? 'freight' : 'passengers') + ' from ' + (A ? A.city : e.from) + ' to ' + (B ? B.city : e.to)
        : e.kind === 'lot' || e.kind === 'rent' || e.kind === 'refund' || e.kind === 'contract' || e.kind === 'crew' || e.kind === 'focus' ? e.what : e.kind === 'service' ? 'Serviced ' + e.what : e.kind === 'sale' ? 'Sold ' + e.what : e.kind === 'purchase' ? 'Bought ' + e.what : e.kind === 'upgrade' ? 'Upgraded ' + String(e.what).replace(' → ', ' to ') : 'Starting money';
      var more = fl ? Prefs.dist(e.dist) + (e.ferry ? ', after ' + Prefs.dist(e.ferry) + ' empty' : '') + (e.by === 'scheduler' ? ', planned by a scheduler' : '') : '';
      h += '<li class="' + e.kind + '"><time>' + time(e.at) + '</time><div><b>' + ui.esc(what) + '</b>' + (more ? '<small>' + more + '</small>' : '') + '</div><span class="' + (v < 0 ? 'bad' : 'good') + '">' + (v > 0 ? '+' : '') + ui.money(v) + '</span></li>';
    });
    return h + '</ol>';
  }

  /* Every airline, by experience. Balances stay private. */
  function ranking(S) {
    var me = S.airlineId || 'me';
    if (!ranks) return '<p class="empty">' + (failed ? 'The ranking could not be loaded. Trying again shortly.' : 'Looking up the other airlines…') + '</p>';
    if (!ranks.length) return '<p class="empty">No airlines yet.</p>';
    var mine = ranks.some(function (r) { return r.id === me; });
    return '<div class="wide"><table class="rank"><thead><tr><th>Airline</th><th>Level</th><th>Experience</th><th>Aircraft</th><th>Flights</th></tr></thead><tbody>' + ranks.map(function (r, i) {
      var home = AIRPORT_BY_CODE[r.home];
      return '<tr' + (r.id === me ? ' class="me"' : '') + '><th><i>' + (i + 1) + '</i><em class="dab" style="background:' + paintOf(r.color).hex + '"></em><b>' + ui.esc(r.name) + '</b><small>' + ui.esc(home ? home.city : r.home) + '</small></th><td>' + r.level + '</td><td>' + ui.num(r.xp) + '</td><td>' + ui.num(r.fleet_size) + '</td><td>' + ui.num(r.flights_flown) + '</td></tr>';
    }).join('') + '</tbody></table></div><p class="dim">' + (mine ? '' : 'You are not in the top 100 yet. ') + 'Nobody can see how much money another airline has.</p>';
  }

  function render(S) {
    var box = root.querySelector('#accBody'), W = Math.max(300, box.clientWidth - 2 * parseFloat(getComputedStyle(box).paddingLeft));
    root.querySelector('#accRange').hidden = tab !== 'stats';
    ['stats', 'stamps', 'log', 'rank'].forEach(function (k) { root.querySelector('[data-acc=' + k + ']').setAttribute('aria-pressed', tab === k); });
    Object.keys(RANGES).forEach(function (k) { root.querySelector('[data-range=' + k + ']').setAttribute('aria-pressed', range === k); });
    if (tab === 'stamps') { drawn = ''; Stamps.render(box, ui, function () { return S; }); return; }
    Stamps.forget();
    var h = tab === 'rank' ? ranking(S) : !data ? '<p class="empty">' + (failed ? 'Your accounts could not be loaded. Trying again shortly.' : 'Adding up your accounts…') + '</p>' : tab === 'stats' ? stats(S, W) : logbook();
    if (h === drawn) return;
    var open = box.querySelector('details[open]'), hov = box.querySelector('.hit.on');
    drawn = h; box.innerHTML = h;
    if (open) { var d = box.querySelector('details'); if (d) d.open = true; }
    if (hov) tip(hov.getAttribute('data-i'));
  }

  function tip(i) {
    var box = root.querySelector('.tip'); if (!box || !data) return;
    Array.prototype.forEach.call(root.querySelectorAll('.hit'), function (x) { x.classList.toggle('on', x.getAttribute('data-i') === String(i)); });
    if (i == null) { box.hidden = true; return; }
    var r = RANGES[range], t = add(data, r), s = t.steps[i], hit = root.querySelector('.hit[data-i="' + i + '"]');
    box.hidden = false;
    box.innerHTML = '<b>' + stepName(r, t.e[i], t.e[+i + 1]) + '</b><p><span class="k up">Income</span>' + ui.money(s.up) + '</p><p><span class="k down">Running costs</span>' + ui.money(s.down) +
      '</p><p><span class="k net">Profit</span>' + ui.money(s.up - s.down) + '</p><small>' + s.n + (s.n === 1 ? ' flight' : ' flights') + '</small>';
    var x = +hit.getAttribute('x') + hit.getAttribute('width') / 2, w = box.offsetWidth, W = box.parentNode.clientWidth;
    box.style.left = (x + 16 + w > W ? Math.max(0, x - 16 - w) : x + 16) + 'px';
  }

  function refresh(S, now) {
    var key = range + tab;
    if (!now && key === dataFor && Date.now() - asked < (Store.isRemote ? 15000 : 3000)) return;
    asked = Date.now(); if (RANGES[range].n && key !== dataFor && Store.isRemote) data = tab === 'log' ? data : null;
    dataFor = key;
    if (tab === 'stamps') { Stamps.refresh().then(function () { if (tab === 'stamps') render(S); }); render(S); return; }
    if (tab === 'rank') {
      Store.ranking().then(function (r) { ranks = r; failed = false; if (tab === 'rank') render(S); }).catch(function () { failed = true; render(S); });
      render(S); return;
    }
    Store.accounts(edges(RANGES[range])[0], RANGES[range].step).then(function (d) {
      if (dataFor !== key) return;
      data = d; failed = false; render(S);
    }).catch(function () { failed = true; if (!data) render(S); });
    render(S);
  }

  var onPlace;
  function wire(el, helpers, state, showPlace) {
    root = el; ui = helpers; onPlace = showPlace;
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || (tab === 'stamps' && Stamps.press(b, onPlace))) return;
      if (b.dataset.range) range = b.dataset.range; else if (b.dataset.acc) tab = b.dataset.acc; else return;
      root.querySelector('#accBody').scrollTop = 0; refresh(state(), true);
    });
    root.addEventListener('pointermove', function (e) { var h = e.target.closest('.hit'); if (h) { if (!h.classList.contains('on')) tip(h.getAttribute('data-i')); } else tip(null); });
    root.addEventListener('pointerleave', function () { tip(null); });
    root.querySelector('#accRange').innerHTML = Object.keys(RANGES).map(function (k) { return '<button data-range="' + k + '">' + RANGES[k].name + '</button>'; }).join('');
    window.addEventListener('resize', function () { if (!root.hidden) { drawn = ''; render(state()); } });
  }
  return { wire: wire, refresh: refresh, open: function (t) { tab = t; } };
})();
