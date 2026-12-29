/* ========================================================================
   levels.js — the card for a new level: what it opened, and one way there.

   What opens is read from the same tables the game checks. The browser
   only remembers the last level it spoke about, per airline, so a night
   away ends in one card and not in five.
   ===================================================================== */

var Levels = (function () {
  'use strict';
  var KEY = 'aerovia.level', box, ui, go, act = null;

  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function write(id, n) { try { localStorage.setItem(KEY, JSON.stringify({ id: id, n: n })); } catch (e) { /* private window */ } }

  /* [what it is, a word about it, where to find it], the best first */
  function opened(S, from, to) {
    var out = [], now = function (g) { return g > from && g <= to; };
    AIRCRAFT.forEach(function (a) { if (now(a.minLevel)) out.unshift([a.name, (a.seats ? a.seats + ' seats' : a.cargoT + ' t of freight') + ', ' + Prefs.dist(a.range) + ' range', 'shop', 'See the aircraft']); });
    if (now(USED_GATE) && Care.on(S)) out.push(['Second-hand aircraft', 'Far cheaper than new, with some hours behind them', 'used', 'See what is for sale']);
    if (now(CONTRACT_GATE)) out.unshift(['Contracts', 'Regular clients who pay a bonus', 'contracts', 'See the contracts']);
    if (now(CREW_GATE)) out.push(['Hiring crew', 'Take on people looking for work at your airport', 'crew', 'Go to your crew']);
    if (now(FOCUS_GATE)) out.push(['Airline focus', 'Say what your airline is known for', 'focus', 'Choose a focus']);
    LOT_BUILDINGS.forEach(function (b) { if (now(b.levels[0].gate) && !Sim.lotOf(S, b.id)) out.push([b.name, b.levels[0].label, 'lots', 'Go to my land']); });
    if (LAND_PRICES[Sim.landOwned(S)] && now(LAND_PRICES[Sim.landOwned(S)].gate)) out.push(['Another lot', 'For ' + ui.money(LAND_PRICES[Sim.landOwned(S)].cost), 'lots', 'Go to my land']);
    BUILDINGS.forEach(function (b) { var n = S.buildings[b.id], L = b.levels[n]; if (L && now(L.gate)) out.push([b.name + ', level ' + (n + 1), L.label, b.id, 'Go to the ' + b.name.toLowerCase()]); });
    return out;
  }

  function hide() { box.hidden = true; box.innerHTML = ''; document.body.removeAttribute('data-levelup'); }
  function check(S, wait) {
    var id = String(S.airlineId || S.bookSince || 'me'), n = Sim.levelOf(S.xp), was = read();
    if (was.id !== id || n < was.n) { write(id, n); if (!box.hidden) hide(); return; }       // a new face, or a save put back
    if (n === was.n || wait) return;
    var list = opened(S, was.n, n), rest = list.length - 4;
    write(id, n); Prefs.play('sndBuy');
    if (!list.length) { ui.toast('You reached level ' + n, 'good'); return; }
    act = list[0];
    box.innerHTML = '<button class="icon x" data-lv="" aria-label="Close" title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
      '<div class="rank-up"><b>' + n + '</b><h3>You reached level ' + n + '</h3></div><p>Now open to you:</p><ul>' + list.slice(0, rest === 1 ? 5 : 4).map(function (x) { return '<li><b>' + ui.esc(x[0]) + '</b>' + ui.esc(x[1]) + '</li>'; }).join('') + '</ul>' +
      (rest > 1 ? '<p>And ' + rest + ' more.</p>' : '') + '<button class="btn" data-lv="go">' + act[3] + '</button>';
    box.hidden = false; document.body.setAttribute('data-levelup', '');
  }
  function wire(node, helpers, doIt) {
    box = node; ui = helpers; go = doIt;
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-lv]'); if (!b) return; var on = b.getAttribute('data-lv'); hide(); if (on) go(on === 'go' ? act[2] : on); });
  }
  return { wire: wire, check: check };
})();
