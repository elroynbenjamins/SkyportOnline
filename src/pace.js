/* ========================================================================
   pace.js — what this airline usually earns, read from its own books, and
   what that says about the choice in front of you.

   It only speaks when there is something to compare with: five flights in
   the last day. Where the books cannot tell, it says nothing.
   ===================================================================== */

var Pace = (function () {
  'use strict';
  var H = 3600000, data = null, asked = 0, busy = false, memo = null;

  function refresh() {
    if (busy || Date.now() - asked < (Store.isRemote ? 60000 : 4000)) return;
    asked = Date.now(); busy = true;
    Store.accounts(Date.now() - 24 * H, H).then(function (d) { data = d; memo = null; busy = false; }).catch(function () { busy = false; });
  }
  /* the last day of flying, added up once per answer from the books */
  function day(S) {
    refresh();
    if (!data) return null;
    if (memo) return memo;
    var from = Date.now() - 24 * H, kind = {}, t = { n: 0, net: 0, min: 0, fuel: 0, fees: 0, seats: 0, seatPay: 0, freightPay: 0, ac: {} };
    S.fleet.forEach(function (a) { kind[a.id] = AC_BY_ID[a.type]; });
    data.rows.forEach(function (x) {
      if (x.kind !== 'flight' || x.at < from) return;
      var ty = kind[x.ac], net = x.pay - x.cost - (x.fee || 0), a = t.ac[x.ac] = t.ac[x.ac] || { n: 0, net: 0 };
      a.n += x.n; a.net += net; t.n += x.n; t.net += net; t.min += x.dur / 60000;
      if (ty) { t.fuel += (x.dist + (x.ferry || 0)) * ty.burnPerKm; t.fees += x.n * ty.fee; }
      if (x.cargo) t.freightPay += x.pay; else { t.seats += x.n; t.seatPay += x.pay; }
    });
    t.hours = Math.max(1, Math.min(24, (Date.now() - data.since) / H));
    return memo = t;
  }

  /* how a job compares with a usual minute in the air: 1.2 is 20% better */
  function ratio(S, net, gameMs) {
    var t = day(S);
    return !t || t.n < 5 || t.net <= 0 || t.min <= 0 ? 0 : net / (gameMs / Sim.TIME_SCALE / 60000) / (t.net / t.min);
  }

  /* what one more level would have brought in over that day */
  function extra(S, id, lv) {
    var t = day(S), l = LOT_BY_ID[id], step = function (fx) { return (fx[lv] || 0) - (lv ? fx[lv - 1] : 0); };
    if (!t || t.n < 5) return 0;
    if (id === 'fuel') return t.fuel * step([0, .04, .08, .13, .18]);
    if (id === 'cargo') { var c = [0, .05, .11, .18, .26]; return t.freightPay * step(c) / (1 + (lv ? c[lv - 1] : 0)); }
    if (id === 'solar') return t.fees * step(l.fx);
    if (id === 'mail') return t.seats * step(l.fx);
    if (id === 'bus' || id === 'rail') {          // the two share a cap, so only what gets under it counts
      var now = Sim.surfaceFx(S), raw = Sim.SURFACE_LOTS.reduce(function (n, k) { return n + Sim.lotFx(S, k); }, 0);
      var more = Math.min(Sim.SURFACE_CAP, raw + step(l.fx)) - now;
      return (t.seatPay - t.seats * Sim.lotFx(S, 'mail')) / (1 + now + Sim.lotFx(S, 'shops')) * more;
    }
    return 0;
  }
  function span(hours) {
    return hours < 1.5 ? 'about an hour' : hours < 36 ? 'about ' + Math.round(hours) + ' hours' : 'about ' + Math.round(hours / 24) + ' days';
  }
  /* id, the level you have (0 for none yet) and what the next one costs */
  function worth(S, id, lv, cost, money) {
    if (id === 'hotel') {
      var fx = LOT_BY_ID.hotel.fx, more = fx[lv] - (lv ? fx[lv - 1] : 0);
      return 'Pays for itself in ' + span(cost / more) + ', as long as you empty the safe in time.';
    }
    var got = extra(S, id, lv), t = day(S);
    if (got < 1) return '';
    var hours = cost / (got / t.hours);
    return 'Over your last ' + (t.hours < 1.5 ? 'hour' : Math.round(t.hours) + ' hours') + ' of flying this would have brought in <b class="good">' + money(got) + '</b> more. At that pace it pays for itself in ' +
      (hours > 24 * 60 ? 'more than two months' : span(hours)) + '.';
  }
  /* one aircraft, over the last day */
  function of(S, acId) { var t = day(S); return t ? t.ac[acId] || { n: 0, net: 0 } : null; }

  return { ratio: ratio, worth: worth, of: of, again: function () { asked = 0; } };
})();
