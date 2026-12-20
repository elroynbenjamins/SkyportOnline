/* ========================================================================
   guide.js — the first steps, as a card beside the running game.

   It never stops the player or clicks for them. Each step looks at the
   airline itself to see whether it is done, so it makes no difference in
   what order things happen, on which device, or whether the page reloads.
   body[data-guide] names the current step; app.css uses it to point at the
   button that matters.
   ===================================================================== */

var Guide = (function () {
  'use strict';
  var KEY = 'aerovia.guide', box, ui, state, go, booked = false, shown = '';
  try { booked = localStorage.getItem(KEY) === 'booked'; } catch (e) { /* private window */ }

  function level(S) { return Sim.levelOf(S.xp); }
  function flying(S) { var t = Sim.now(); return S.flights.filter(function (f) { return f.departAt <= t; })[0]; }
  function cheapest() { return AIRCRAFT.reduce(function (a, b) { return b.price < a.price ? b : a; }); }
  function bar(part, words) {
    return '<div class="far" role="img" aria-label="' + words + '"><span><i style="width:' + (Math.max(0, Math.min(1, part)) * 100).toFixed(0) + '%"></i></span><small>' + words + '</small></div>';
  }

  var STEPS = [
    { id: 'fly', done: function (S) { return S.flights.length > 0 || S.xp > 0; },
      title: 'Fly your first job',
      text: function () { return 'Every job is a flight someone will pay for. Pick one and press Fly. The profit in green is what you keep after fuel and fees.'; },
      act: ['jobs', 'See the jobs'] },
    { id: 'next', done: function (S) { return booked || level(S) > 1 || S.fleet.length > 1; },
      title: 'Line up the next flight',
      text: function (S) {
        return flying(S) ? 'Don’t wait for the landing. Pick a job now with Fly next, and your aircraft leaves again as soon as it is ready.'
                         : 'Send your aircraft off on another job. While it is in the air you can already choose the one after that.';
      },
      act: ['jobs', 'See the jobs'] },
    { id: 'watch', done: function (S) { return S.xp > 0; },
      title: 'Watch it arrive',
      text: function () { return 'Your aircraft is the green one. An hour in the air takes one minute here, and you are paid when it lands. Flights carry on while the game is closed.'; },
      act: ['flight', 'Show my aircraft'] },
    { id: 'plane', done: function (S) { return S.fleet.length > 1; },
      title: 'Save for a second aircraft',
      text: function (S) {
        return S.cash >= cheapest().price ? 'You have the money. Two aircraft earn twice as much, and your airport has room for both.'
          : 'Two aircraft earn twice as much. Longer flights bring in more each time: look further away, or sort the jobs by Earns most.';
      },
      more: function (S) { var p = cheapest().price; return S.cash >= p ? '' : bar(S.cash / p, ui.money(Math.min(S.cash, p)) + ' of ' + ui.money(p)); },
      act: function (S) { return S.cash >= cheapest().price ? ['shop', 'Buy an aircraft'] : ['jobs', 'See the jobs']; } },
    { id: 'build', done: function (S) {
        return S.lots.some(function (l) { return l; }) || BUILDINGS.some(function (b) { return S.buildings[b.id] > 1; });
      },
      title: 'Expand your airport',
      text: function (S) {
        return level(S) < 2 ? 'From level 2 you can upgrade buildings and buy land. Every flight brings you closer, and longer ones count for more.'
          : 'Buy the lot across the road and build something that helps every flight, or upgrade a building you already have.';
      },
      more: function (S) { var to = Sim.xpForLevel(2); return level(S) < 2 ? bar(S.xp / to, ui.num(S.xp) + ' of ' + ui.num(to) + ' XP to level 2') : ''; },
      act: function (S) { return level(S) < 2 ? ['jobs', 'See the jobs'] : ['airport', 'Go to my airport']; } }
  ];

  function current(S) { return STEPS.filter(function (s) { return !s.done(S); })[0]; }

  var X = '<button class="icon x" data-guide-do="off" aria-label="Hide the first steps" title="Hide"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
  function card(S, s, mode, shop) {
    var act = typeof s.act === 'function' ? s.act(S) : s.act, f = flying(S);
    /* no button for the screen you are already on */
    if (act[0] === mode || (act[0] === 'shop' && mode === 'fleet' && shop) || (act[0] === 'flight' && !f)) act = null;
    return X + '<ol class="marks" aria-label="First steps">' + STEPS.map(function (q) {
        var d = q.done(S); return '<li class="' + (d ? 'on' : q === s ? 'at' : '') + '"><span>' + q.title + (d ? ', done' : q === s ? ', now' : '') + '</span></li>';
      }).join('') + '</ol><h3>' + s.title + '</h3><p>' + s.text(S) + '</p>' + (s.more ? s.more(S) : '') +
      (act ? '<button class="btn" data-guide-do="' + act[0] + '">' + act[1] + '</button>' : '');
  }
  function last() {
    return X + '<h3>You know the basics</h3><p>This is what comes next:</p><ul>' +
      '<li><b>Level ' + AC_BY_ID.at72.minLevel + '</b>The ' + AC_BY_ID.at72.name + ', with ' + AC_BY_ID.at72.seats + ' seats</li>' +
      '<li><b>Level ' + CONTRACT_GATE + '</b>Contracts with regular clients</li>' +
      '<li><b>Level ' + BLD_BY_ID.office.levels[1].gate + '</b>A scheduler who finds flights for you, even while you are away</li></ul>' +
      '<button class="btn" data-guide-do="off">Got it</button>';
  }

  function render(mode, shop) {
    var S = state();
    if (!booked && S.fleet.some(function (a) { return Sim.nextUp(S, a.id); })) {
      booked = true; try { localStorage.setItem(KEY, 'booked'); } catch (e) { /* private window */ }
    }
    var off = !Prefs.p.guide || ['jobs', 'map', 'fleet', 'airport'].indexOf(mode) < 0, s = off ? null : current(S);
    var id = off ? '' : s ? s.id : 'done';
    document.body.setAttribute('data-guide', id);
    box.hidden = off; if (off) return;
    var h = s ? card(S, s, mode, shop) : last();
    if (h !== shown) { shown = h; box.innerHTML = h; }
  }

  function wire(node, helpers, getState, doIt) {
    box = node; ui = helpers; state = getState; go = doIt;
    if (Prefs.p.guide && !current(state())) Prefs.set('guide', false);        // nothing left to explain to this player
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-guide-do]'); if (!b) return;
      var act = b.getAttribute('data-guide-do');
      if (act === 'off') {
        if (current(state())) ui.toast('You can turn the first steps back on in Settings');
        Prefs.set('guide', false); go('');
      } else go(act, flying(state()));
    });
  }
  /* a new airline starts from the first step */
  function again() { booked = false; try { localStorage.removeItem(KEY); } catch (e) { /* private window */ } Prefs.set('guide', true); }

  return { wire: wire, render: render, again: again };
})();
