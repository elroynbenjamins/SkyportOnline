/* ========================================================================
   contracts.js — the contracts screen: what you signed, what is on offer
   at your home airport, and how well each client knows you. The rules are
   in sim.js (and 0011_contracts.sql online); this only shows them.
   ===================================================================== */

var Contracts = (function () {
  'use strict';
  var root, ui, state, again, drawn = '', busy = false;

  function left(ms) {
    var m = Math.max(0, Math.ceil(ms / 60000));
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 ? m % 60 + ' min' : '');
  }
  function city(code) { return AIRPORT_BY_CODE[code].city; }
  function tier(n) { return '<span class="tier t' + n + '">' + CONTRACT_TIERS[n].name + '</span>'; }
  function load(c) { return c.cargo ? 'freight' : 'passengers'; }

  function signed(S, c) {
    var T = CONTRACT_TIERS[c.tier], out = Sim.contractOut(S, c), pips = '', i;
    for (i = 0; i < T.legs; i++) pips += '<i class="' + (i < c.done ? 'done' : i < c.done + out ? 'out' : '') + '"></i>';
    var all = S.fleet.map(function (a) { return Sim.contractQuote(S, c, a); });
    var can = all.filter(function (q) { return !q.no; }).sort(function (a, b) { return b.net / b.dur - a.net / a.dur; });
    var why = { grounded: 'Your aircraft needs a service first.', booked: 'Your aircraft all have a next flight already.', far: 'None of your aircraft is close enough. They can fly up to ' + Prefs.dist(Sim.MAX_FERRY) + ' empty to get there.',
      range: 'None of your free aircraft can fly this far.', shed: 'Freight needs a cargo shed. Upgrade it at your airport.', hold: 'None of your free aircraft can carry freight.', seats: 'None of your free aircraft has seats.',
      part: 'None of your free aircraft can lift at least a quarter of this load.',
      deadline: 'There is not enough time left for another flight.', full: 'Every flight is booked. They only have to land.' };
    var no = all.length ? all[0].no : 'range';
    return '<article class="deal"><div class="top"><div><h3>' + city(c.from) + ' and ' + city(c.to) + '</h3><p>' + CLIENTS[c.client].name + ', ' + load(c) + ', ' + Prefs.dist(c.dist) + ' in either direction</p></div>' + tier(c.tier) + '</div>' +
      '<div class="pips" role="img" aria-label="' + c.done + ' of ' + T.legs + ' flights landed">' + pips + '</div>' +
      '<p><b>' + c.done + ' of ' + T.legs + '</b> landed' + (out ? ', ' + out + ' on the way' : '') + '. ' + left(c.until - Date.now()) + ' left. Bonus at the end: <b class="good">' + ui.money(c.bonus) + '</b></p>' +
      (can.length ? '<div class="crews">' + can.slice(0, 6).map(function (q) {
        return '<div><span><b>' + q.ac.id + ' <span class="' + (q.net < 0 ? 'bad">' : 'good">+') + ui.money(q.net) + '</span></b><small>' + q.offer.A.city + ' to ' + q.offer.B.city + (q.ferry ? ', first ' + Prefs.dist(q.ferry) + ' empty' : '') + '</small></span>' +
          '<button class="btn" data-fly="' + c.id + '" data-ac="' + q.ac.id + '">' + (Sim.isFree(S, q.ac) ? 'Fly' : 'Fly next') + '</button></div>';
      }).join('') + '</div>' : '<p>' + why[no] + '</p>') +
      '<button class="give" data-drop="' + c.id + '">Give up this contract</button></article>';
  }

  function offer(S, c) {
    var T = CONTRACT_TIERS[c.tier], rep = Sim.repOf(S, c.client), name = CLIENTS[c.client].name, why = '';
    var fits = S.fleet.some(function (a) { var t = AC_BY_ID[a.type]; return t.range >= c.dist && (c.cargo ? t.cargoT >= 2 : t.seats > 0); });
    if (S.signed.indexOf(c.id) >= 0) why = 'Signed';
    else if (rep < T.need) why = 'Needs ' + T.need + ' reputation, you have ' + rep;
    else if (Sim.levelOf(S.xp) < CONTRACT_GATE) why = 'From level ' + CONTRACT_GATE;
    else if (S.contracts.length >= CONTRACT_MAX) why = 'Finish one of yours first';
    else if (c.cargo && S.buildings.cargo < 2) why = 'Needs a cargo shed, level 2';
    return '<article class="offer"><div class="top"><h3>' + city(c.from) + ' and ' + city(c.to) + '</h3>' + tier(c.tier) + '</div>' +
      '<p>' + name + ' wants ' + T.legs + ' flights with ' + load(c) + ' within ' + T.hours + ' hours. ' + Prefs.dist(c.dist) + ', in either direction.' + (fits ? '' : ' You have no aircraft for this yet.') + '</p>' +
      '<p>Flights pay <b>' + Math.round(T.extra * 100) + '% more</b>, then a bonus of <span class="good">' + ui.money(c.bonus) + '</span></p>' +
      '<footer>' + (why ? '<p>' + why + '</p>' : '<span></span><button class="btn" data-sign="' + c.id + '">Sign</button>') + '</footer></article>';
  }

  function trust(S) {
    return '<div class="trust">' + CLIENTS.map(function (p, i) {
      var r = Sim.repOf(S, i), now = 0, next;
      CONTRACT_TIERS.forEach(function (T, n) { if (r >= T.need) now = n; });
      next = CONTRACT_TIERS[now + 1];
      var from = CONTRACT_TIERS[now].need, w = next ? (r - from) / (next.need - from) * 100 : 100;
      return '<div><b>' + p.name + '</b><small>' + p.what + '</small><i class="bar"><i style="width:' + w.toFixed(0) + '%"></i></i>' + tier(now) + '<small>' + (next ? r + ' of ' + next.need + ' for ' + next.name : r + ' reputation') + '</small></div>';
    }).join('') + '</div>';
  }

  function render(S) {
    var h, lvl = Sim.levelOf(S.xp), end = (Sim.contractWin() + 1) * Sim.CONTRACT_WINDOW - Sim.now();
    h = lvl < CONTRACT_GATE ? '<p class="dim">You can sign your first contract at level ' + CONTRACT_GATE + '. You are level ' + lvl + ', so keep flying. This is what is on offer at your airport now.</p>'
      : S.contracts.length ? '<h2>Yours</h2><div class="deals block" style="margin-top:14px">' + S.contracts.map(function (c) { return signed(S, c); }).join('') + '</div>'
      : '<p class="dim">Sign a contract and fly its route the agreed number of times before the deadline. You can have ' + CONTRACT_MAX + ' at once. If you miss one you keep what the flights earned, but the client trusts you less.</p>';
    h += '<section class="block"><div class="head"><h2>On offer in ' + city(S.home) + '</h2><p class="dim">New ones in ' + left(end / Sim.TIME_SCALE) + '</p></div><div class="offers">' +
      Sim.contractBoard(S).map(function (c) { return offer(S, c); }).join('') + '</div></section>' +
      '<section class="block"><h2>Your reputation</h2>' + trust(S) + '<p class="dim">' + (S.kept || 0) + (S.kept === 1 ? ' contract' : ' contracts') + ' finished' + (S.broken ? ', ' + S.broken + ' missed or given up' : '') + '.</p></section>';
    if (h === drawn || root.querySelector('[data-armed]')) return;
    drawn = h; root.innerHTML = h;
  }

  function wire(el, helpers, get, done) {
    root = el; ui = helpers; state = get; again = done;
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button'), d = b && b.dataset, go; if (!b || busy) return;
      if (d.sign) go = Store.sign(d.sign).then(function () { return 'Contract signed'; });
      else if (d.fly) go = Store.fly(d.fly, d.ac).then(function () { return d.ac + (b.textContent === 'Fly' ? ' is off' : ' flies it next'); });
      else if (d.drop) {
        if (!d.armed) {
          d.armed = 1; b.textContent = 'Click again. This client will trust you less';
          setTimeout(function () { delete d.armed; drawn = ''; if (!root.closest('[hidden]')) render(state()); }, 3500); return;
        }
        delete d.armed; go = Store.drop(d.drop).then(function () { return 'You gave up the contract'; });
      } else return;
      busy = true; b.disabled = true;
      go.then(function (t) { ui.toast(t, d.drop ? '' : 'good'); Prefs.play('sndBuy'); })
        .catch(function (x) { ui.toast(x.message, 'bad'); })
        .then(function () { busy = false; drawn = ''; again(); });
    });
  }
  return { wire: wire, render: render };
})();
