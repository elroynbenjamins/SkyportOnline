/* ========================================================================
   care.js — looking after an aircraft: how it is doing, what a service
   costs here and at home, the empty flight back, selling it, and the
   second-hand aircraft for sale.

   Every amount comes from sim.js. A server without 0014 knows nothing about
   condition, and then on() is false and none of this is shown.
   ===================================================================== */

var Care = (function () {
  'use strict';
  var KEY = 'aerovia.told', box, ui, state, go;

  function on(S) { return S.fleet.length > 0 && S.fleet[0].cond != null; }
  function low(a) { var b = Sim.band(a); return !!b && b.id !== 'good'; }
  function city(code) { return AIRPORT_BY_CODE[code].city; }

  /* a bar with a word and a number; the notches are where the word changes */
  function meter(a) {
    var b = Sim.band(a); if (!b) return '';
    var n = Math.floor(a.cond);
    return '<div class="cond is-' + b.id + '"><span><b>' + b.name + '</b><em>' + n + '%</em></span><i class="bar"><i style="width:' + n + '%"></i></i></div>';
  }
  function means(a) {
    var b = Sim.band(a);
    return b.id === 'good' ? 'Flies at its normal cost.' : b.id === 'grounded' ? 'It needs a service before it can take a job.' : 'Burns ' + Math.round(b.fuel * 100) + '% more fuel until it is serviced.';
  }

  /* everything you can do with one aircraft besides flying it */
  function panel(S, a) {
    if (!Sim.band(a)) return '';
    var no = Sim.busy(S, a), home = a.at === S.home, f = Sim.onFlight(S, a.id), h = '', q, b, way, act;
    if (Sim.inCare(a)) return '<div class="care"><p><b>In for a service.</b> The mechanics in ' + city(a.at) + ' hand it back as good as new. You can plan its next flight already.</p></div>';
    h = '<div class="care">' + meter(a) + '<p>' + means(a) + ' ' + ui.num(a.hours) + ' flying hours so far.</p>';
    if (f) h += '<p>You can have it serviced, or sell it, once it lands in ' + city(f.to) + '.</p>';
    else if (no) h += '<p>It has a next flight. Cancel that first to service or sell it.</p>';
    else {
      q = Sim.careQuote(S, a, a.at); act = '';
      if (a.cond <= 95) {
        var poor = S.cash < q.cost, credit = poor && Sim.grounded(a);
        act = '<button class="btn" data-care="service" data-id="' + a.id + '"' + (poor && !credit ? ' disabled' : '') + '>Service for ' + ui.money(q.cost) + '</button>';
        h += '<p>A service in ' + city(a.at) + ' takes ' + ui.wait(q.dur) + ' and makes it as good as new.' + (poor ? credit ? ' You can pay for it later.' : ' You need ' + ui.money(q.cost - S.cash) + ' more.' : '') + '</p>';
        if (!home) { b = Sim.careQuote(S, a, S.home); h += '<p>At home it would cost <b>' + ui.money(b.cost) + '</b> and take ' + ui.wait(b.dur) + '.</p>'; }
      } else h += '<p>It does not need a service yet.</p>';
      if (!home) {
        way = Sim.homeQuote(S, a);
        if (way.reach) act += '<button class="quiet" data-care="home" data-id="' + a.id + '"' + (S.cash < way.cost ? ' disabled' : '') + '>Fly home empty for ' + ui.money(way.cost) + '</button>';
        else h += '<p>Home is too far to fly in one go. Take a job in that direction first.</p>';
      }
      if (S.fleet.length > 1) act += '<button class="quiet" data-care="sell" data-id="' + a.id + '">Sell for ' + ui.money(Sim.salePrice(a)) + '</button>';
      if (act) h += '<div class="acts">' + act + '</div>';
    }
    return h + '</div>';
  }

  /* ---- for sale ---- */
  function market(S, photo, carries) {
    var lvl = Sim.levelOf(S.xp), cap = Sim.effect(S, 'stands');
    if (lvl < USED_GATE) return '<div class="none"><h3>Opens at level ' + USED_GATE + '</h3><p>Airlines in ' + city(S.home) + ' will then offer you aircraft they no longer need, for a good deal less than new.</p></div>';
    var left = ((Sim.usedWin() + 1) * Sim.USED_WINDOW - Sim.now()) / Sim.TIME_SCALE / 60000;
    return '<p class="note">Cheaper than new, but they wear faster the more hours they have. Other ones arrive in <b>' + (left < 1.5 ? 'a minute' : Math.ceil(left) + ' minutes') + '</b>.</p>' + Sim.usedBoard(S).map(function (o) {
      var ty = AC_BY_ID[o.type], fix = Sim.careQuote(S, { type: o.type, cond: o.cond }, S.home);
      var why = o.sold ? 'You bought this one' : lvl < ty.minLevel ? 'Unlocks at level ' + ty.minLevel : S.fleet.length >= cap ? 'No free stand. Upgrade your gates' : S.cash < o.price ? 'You need ' + ui.money(o.price - S.cash) + ' more' : '';
      return '<article class="plane' + (why ? ' no' : '') + '">' + photo(ty.id, o.cond) + '<div><h3>' + ty.name + '</h3><p>' + carries(ty) + ', ' + Prefs.dist(ty.range) + ' range, ' + ui.num(o.hours) + ' flying hours</p>' +
        meter(o) + '<p class="state">' + (why || Math.round((1 - o.price / ty.price) * 100) + '% off the new price. A service costs ' + ui.money(fix.cost)) + '</p>' +
        '<button class="btn" data-used="' + o.id + '"' + (why ? ' disabled' : '') + '>Buy for ' + ui.money(o.price) + '</button></div></article>';
    }).join('');
  }

  /* ---- told once: the first time one of yours is worn ---- */
  function seen() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function check(S, wait) {
    var id = String(S.airlineId || S.bookSince || 'me'), a;
    if (wait || !box.hidden || !on(S) || seen() === id) return;
    a = S.fleet.filter(low)[0]; if (!a) return;
    try { localStorage.setItem(KEY, id); } catch (e) { on = function () { return false; }; return; }       // private window: better never than every second
    box.innerHTML = '<button class="icon x" data-lv="" aria-label="Close" title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
      '<h3>' + a.id + ' is getting worn</h3>' + meter(a) + '<p>Flying wears an aircraft, and a worn one burns more fuel. A service puts it right again. Your own hangar in ' + city(S.home) +
      ' does it for the lowest price, so try to bring it home now and then.</p><button class="btn" data-lv="care:' + a.id + '">Look after ' + a.id + '</button>';
    box.hidden = false; document.body.setAttribute('data-levelup', '');
  }

  /* a click on one of the buttons above; true when it was ours */
  function click(e, done) {
    var b = e.target.closest('[data-care],[data-used]'); if (!b) return false;
    var S = state(), id = b.getAttribute('data-id'), what = b.getAttribute('data-care'), used = b.getAttribute('data-used'), a = id && Sim.findAc(S, id), at = a && a.at, got = a && what === 'sell' ? Sim.salePrice(a) : 0;
    if (!ui.sure(b, used ? 'Click again to buy' : { service: 'Click again to service', home: 'Click again to fly home', sell: 'Click again to sell' }[what], what === 'sell')) return true;
    b.disabled = true; delete b.dataset.armed;
    (used ? Store.buyUsed(used) : what === 'service' ? Store.service(id) : what === 'home' ? Store.flyHome(id) : Store.sell(id)).then(function () {
      Prefs.play(what === 'home' ? 'sndFly' : 'sndBuy');
      ui.toast(used ? 'Your second-hand aircraft is in ' + city(S.home) : what === 'service' ? 'The mechanics in ' + city(at) + ' are on it' : what === 'home' ? id + ' is flying home' : id + ' sold for ' + ui.money(got), 'good');
      done(used ? 'used' : what);
    }).catch(function (x) { ui.toast(x.message, 'bad'); b.disabled = false; done(''); });
    return true;
  }

  function wire(node, helpers, getState) { box = node; ui = helpers; state = getState; }
  return { wire: wire, on: function (S) { return on(S); }, low: low, meter: meter, panel: panel, market: market, check: check, click: click };
})();
