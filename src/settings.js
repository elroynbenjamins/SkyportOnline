/* ========================================================================
   settings.js — the settings screen. Every choice applies at once; there
   is no Save button to forget.
   ===================================================================== */

var Settings = (function () {
  'use strict';
  var root, ui, state, hooks;

  /* [key, label, explanation, options]; no options means an on/off switch */
  var GROUPS = [
    ['Look', [
      ['theme', 'Colours', '', [['system', 'Like my device'], ['light', 'Light'], ['dark', 'Dark']]],
      ['units', 'Distances', '', [['km', 'Kilometres'], ['mi', 'Miles']]],
      ['open', 'Start on', 'The screen you see first.', [['map', 'Map'], ['jobs', 'Jobs'], ['airport', 'Airport'], ['fleet', 'Fleet'], ['accounts', 'Accounts']]],
      ['wide', 'Large job list on desktop', 'A table with more details, sorting and filters. The map gets smaller.'],
      ['mobileWide', 'Full-screen jobs on phones', 'Show more jobs with the Map tab available separately.'],
      ['saver', 'Save battery', 'Draws less often, so movement looks less smooth.']
    ]],
    ['Map', [
      ['weather', 'Weather at your airport', 'Rain, snow and mist to look at. It does not change your flights.'],
      ['sky', 'Day and night', '', [['real', 'Moves with the clock'], ['day', 'Always day'], ['night', 'Always night']]],
      ['others', 'Other aircraft', '', [['all', 'Everyone'], ['players', 'Airlines only'], ['none', 'Nobody']]],
      ['lights', 'City lights', ''], ['routes', 'Routes of other aircraft', 'Shown once you zoom in.'], ['labels', 'City names', ''], ['visited', 'Places you have flown', 'Marks every airport in your stamp book.']
    ]],
    ['Playing', [
      ['confirm', 'Ask before I spend', 'Buying and upgrading take a second click.'],
      ['msgFly', 'Flight messages', 'A short note when an aircraft leaves or lands.'],
      ['notify', 'Tell me when I’m in another tab', 'Your browser shows a message when an aircraft lands.']
    ]],
    ['Sound', [
      ['sound', 'Sounds', ''], ['volume', 'Volume', '', 'range'],
      ['sndLand', 'When an aircraft lands', ''], ['sndFly', 'When an aircraft leaves', ''], ['sndBuy', 'When I buy or upgrade', '']
    ]]
  ];

  function row(d) {
    var k = d[0], v = Prefs.p[k], id = 'set-' + k, ctl;
    if (d[3] === 'range') ctl = '<input type="range" id="' + id + '" data-k="' + k + '" min="0.1" max="1" step="0.1" value="' + v + '">';
    else if (d[3] && d[3].length < 4) ctl = '<div class="seg" role="group" aria-label="' + d[1] + '">' + d[3].map(function (o) {
      return '<button data-k="' + k + '" data-v="' + o[0] + '" aria-pressed="' + (v === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>';
    else if (d[3]) ctl = '<select id="' + id + '" data-k="' + k + '">' + d[3].map(function (o) {
      return '<option value="' + o[0] + '"' + (v === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
    else ctl = '<input type="checkbox" role="switch" class="switch" id="' + id + '" data-k="' + k + '"' + (v ? ' checked' : '') + '>';
    var off = (k === 'volume' || /^snd/.test(k)) && !Prefs.p.sound;
    var label = '<b>' + d[1] + '</b>' + (d[2] ? '<small>' + d[2] + '</small>' : '');
    return '<div class="set' + (off ? ' off' : '') + (d[3] && d[3] !== 'range' ? ' tall' : '') + '">' + (d[3] && d[3].length < 4 ? '<div>' + label + '</div>' : '<label for="' + id + '">' + label + '</label>') + ctl + '</div>';
  }

  function render() {
    var groups = GROUPS.map(function (g) { return '<section><h2>' + g[0] + '</h2>' + g[1].map(row).join('') + '</section>'; });
    var S = state(), remote = Store.isRemote;
    groups.push('<section><h2>Getting started</h2><div class="set"><div><b>First flight walkthrough</b><small>Resume or replay the guided tour. Your airline stays as it is.</small></div><button class="quiet" data-do="guide">Open guide</button></div>' +
      (typeof News === 'undefined' ? '' : '<div class="set"><div><b>What\'s new</b><small>See what changed in ' + News.VERSION + '.</small></div><button class="quiet" data-do="news">Read</button></div>') + '</section>');
    groups.push('<section><h2>Your airline</h2>' +
      '<form class="set tall" id="setName"><label for="setNameIn"><b>Name</b></label><div class="line"><input id="setNameIn" maxlength="32" autocomplete="off" value="' + ui.esc(S.carrier) + '"><button class="btn">Rename</button></div></form>' +
      (S.color ? '<div class="set tall"><div><b id="setPaintL">Colour</b><small>On your aircraft, your airport and the ranking.</small></div><div class="paints" id="setPaint" role="radiogroup" aria-labelledby="setPaintL">' + Start.paints(S.color) + '</div></div>' : '') +
      (remote ? '<div class="set"><div><b>Account</b><small id="setWho">Checking…</small></div></div><div class="line"><button class="btn" data-do="claim" hidden>Save this airline</button><button class="quiet" data-do="out">Sign out</button></div>'
        : '<div class="set"><div><b>Backup</b><small>This airline is kept in this browser only. A backup file lets you move it or bring it back.</small></div></div>' +
          '<div class="line"><button class="quiet" data-do="save">Download backup</button><button class="quiet" data-do="load">Restore backup</button><input type="file" id="setFile" accept="application/json,.json" hidden></div>' +
          '<div class="set"><div><b>Start over</b><small>Deletes ' + ui.esc(S.carrier) + ' and founds a new airline.</small></div><button class="quiet danger" data-do="reset">Start over</button></div>') + '</section>');
    root.querySelector('#setBody').innerHTML = '<div class="sets">' + groups.join('') + '</div>';
    Drop.wire(root);
    var paint = root.querySelector('#setPaint');
    if (paint) Start.wirePaints(paint, function (id) {
      Store.paint(id).then(function () { hooks.changed('color'); }).catch(function (x) { ui.toast(x.message, 'bad'); render(); });
    });
    if (remote) Store.auth.user().then(function (u) {
      var who = root.querySelector('#setWho'); if (!u || !who) return;
      who.textContent = u.is_anonymous ? 'You are playing as a guest. Only this browser can open this airline.' : u.email || 'Signed in';
      root.querySelector('[data-do=claim]').hidden = !u.is_anonymous;
    });
  }

  function change(k, v) {
    if (k === 'notify' && v) {
      if (!Prefs.canNotify()) { ui.toast('This browser can’t show messages', 'bad'); render(); return; }
      Notification.requestPermission().then(function (a) {
        var ok = a === 'granted'; Prefs.set('notify', ok);
        if (!ok) ui.toast('Your browser blocks messages from this site. Allow them in its site settings.', 'bad');
        render();
      });
      return;
    }
    Prefs.set(k, v); hooks.changed(k);
    if (k === 'sound' && v) Prefs.play('sndLand', true);
    if (k === 'volume') Prefs.play('sndLand', true); else if (/^snd/.test(k) && v) Prefs.play(k, true);
  }

  /* A backup comes from a file, so nothing in it is trusted: each part has
     to be the kind of thing the game itself would have written. */
  function readBackup(text) {
    var s = JSON.parse(text), num = function (n) { return typeof n === 'number' && isFinite(n); };
    var reg = function (x) { return typeof x === 'string' && /^WE\d{1,6}$/.test(x); }, port = function (c) { return typeof c === 'string' && !!AIRPORT_BY_CODE[c]; };
    var entry = function (e) {
      return e && num(e.at) && num(e.n) && (e.kind === 'flight'
        ? reg(e.ac) && [e.pay, e.cost, e.dist, e.dur].every(num) && (e.from === undefined || (port(e.from) && port(e.to)))
        : ['purchase', 'upgrade', 'grant', 'lot', 'rent', 'refund', 'contract', 'service', 'sale', 'crew', 'focus'].indexOf(e.kind) >= 0 && num(e.amount));
    };
    var own = function (map, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(map, k); };
    var unset = function (x) { return x === undefined || x === null; };
    /* crew ids end up in the page's markup, so only the game's own shape passes */
    var person = function (c) {
      return c && /^p\d+$/.test(c.id) && own(CREW_BY_ROLE, c.role) && typeof c.name === 'string' && c.name.length >= 1 && c.name.length <= 60 &&
        num(c.age) && num(c.xp) && c.xp >= 0 && (unset(c.ac) || reg(c.ac)) && (unset(c.until) || num(c.until)) && (unset(c.course) || own(CREW_COURSE_BY_ID, c.course)) &&
        (c.done === undefined || (Array.isArray(c.done) && c.done.every(function (k) { return own(CREW_COURSE_BY_ID, k); }))) &&
        (c.legs === undefined || num(c.legs)) && (c.hired === undefined || num(c.hired));
    };
    var ok = s && s.v === 1 && typeof s.carrier === 'string' && s.carrier.length >= 1 && s.carrier.length <= 40 && port(s.home) && num(s.cash) && num(s.xp) && num(s.seenAt) && num(s.nextReg) &&
      s.buildings && BUILDINGS.every(function (b) { var l = s.buildings[b.id]; return l >= 1 && l <= b.levels.length && l % 1 === 0; }) &&
      (!s.lots || (Array.isArray(s.lots) && s.lots.length <= Sim.LOTS && s.lots.every(function (l, i) {
        return !l || (l.b === undefined ? !Object.keys(l).length : Object.prototype.hasOwnProperty.call(LOT_BY_ID, l.b) && (l.lv === 1 || l.lv === 2 || l.lv === 3) && num(l.at) &&
          !s.lots.some(function (m, j) { return j < i && m && m.b === l.b; })); }))) &&
      Array.isArray(s.fleet) && s.fleet.length && s.fleet.every(function (a) { return a && reg(a.id) && AC_BY_ID[a.type] && num(a.freeAt) && port(a.at) && (a.cond === undefined || (num(a.cond) && a.cond >= 0 && a.cond <= 100 && num(a.hours) && a.hours >= 0)) && (a.careAt === undefined || num(a.careAt)); }) &&
      (s.used === undefined || (Array.isArray(s.used) && s.used.every(function (x) { return /^\d+:\d+$/.test(x); }))) &&
      Array.isArray(s.flights) && s.flights.every(function (f) {
        return f && /^(\d+:\d+|k\d+:\d+:\d+|h[A-Z0-9]+:\d+|p\d+)$/.test(f.id) && (f.contract === undefined || /^\d+:\d+$/.test(f.contract)) && reg(f.acId) && port(f.from) && port(f.to) && (!f.ferryFrom || port(f.ferryFrom)) && [f.dist, f.departAt, f.arriveAt, f.pay, f.cost].every(num); }) &&
      (!s.contracts || (Array.isArray(s.contracts) && s.contracts.length <= CONTRACT_MAX && s.contracts.every(function (c) {
        return c && /^\d+:\d+$/.test(c.id) && port(c.from) && port(c.to) && CONTRACT_TIERS[c.tier] && CLIENTS[c.client] && num(c.tier) && num(c.client) && typeof c.cargo === 'boolean' &&
          Object.prototype.hasOwnProperty.call(AC_BY_ID, c.want) && [c.dist, c.done, c.n, c.until, c.bonus].every(num); }) &&
        s.reps && typeof s.reps === 'object' && Object.keys(s.reps).every(function (k) { return CLIENTS[k] && num(s.reps[k]); }) &&
        Array.isArray(s.signed) && s.signed.every(function (x) { return typeof x === 'string'; }) && [s.kept, s.broken].every(function (x) { return x === undefined || num(x); }))) &&
      (s.crew === undefined || (Array.isArray(s.crew) && s.crew.every(person))) &&
      (s.hired === undefined || (Array.isArray(s.hired) && s.hired.every(function (x) { return /^\d+:\d+$/.test(x); }))) &&
      (s.nextCrew === undefined || (num(s.nextCrew) && s.nextCrew >= 1 && s.nextCrew % 1 === 0)) &&
      (unset(s.focus) || own(FOCUS_BY_ID, s.focus)) && (s.focusAt === undefined || num(s.focusAt)) &&
      (s.flown === undefined || num(s.flown)) && (s.color === undefined || PAINTS.some(function (p) { return p.id === s.color; })) &&
      (s.seen === undefined || (s.seen && typeof s.seen === 'object' && Object.keys(s.seen).every(function (c) { return port(c) && s.seen[c] && num(s.seen[c].n) && num(s.seen[c].at); }))) &&
      s.claims && typeof s.claims === 'object' && (!s.book || (Array.isArray(s.book) && s.book.every(entry) && Array.isArray(s.log) && s.log.every(entry) && num(s.bookSince)));
    if (!ok) throw new Error('bad');
    return s;
  }

  function arm(b, text) {                                    // destructive things take two clicks
    if (b.dataset.armed) return true;
    var was = b.textContent; b.dataset.armed = 1; b.textContent = text;
    setTimeout(function () { delete b.dataset.armed; b.textContent = was; }, 3500);
    return false;
  }

  function wire(el, helpers, getState, h) {
    root = el; ui = helpers; state = getState; hooks = h;
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.k) {
        change(b.dataset.k, b.dataset.v);
        Array.prototype.forEach.call(b.parentNode.children, function (x) { x.setAttribute('aria-pressed', x === b); });
      }
      var act = b.dataset.do;
      if (act === 'guide') hooks.guide();
      if (act === 'news') News.show();
      if (act === 'out') Store.auth.signOut().then(function () { location.reload(); });
      if (act === 'claim') Auth.openClaim();
      if (act === 'save') {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(state())], { type: 'application/json' }));
        a.download = 'aerovia-' + state().carrier.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.json'; a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      }
      if (act === 'load' && arm(b, 'Replaces ' + state().carrier + '. Click to choose')) root.querySelector('#setFile').click();
      if (act === 'reset' && arm(b, 'Click again to delete')) hooks.replace(null);
    });
    root.addEventListener('change', function (e) {
      var k = e.target.dataset.k;
      if (e.target.id === 'setFile') {
        var f = e.target.files[0]; e.target.value = ''; if (!f) return;
        f.text().then(function (t) { hooks.replace(readBackup(t)); }).catch(function () { ui.toast('That is not an Aerovia backup file', 'bad'); });
        return;
      }
      if (!k) return;
      change(k, e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' ? +e.target.value : e.target.value);
      if (k === 'sound') Array.prototype.forEach.call(root.querySelectorAll('[data-k=volume],[data-k^=snd]'), function (x) { x.closest('.set').classList.toggle('off', !Prefs.p.sound); });
    });
    root.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = root.querySelector('#setNameIn').value.trim();
      if (name.length < 2) { ui.toast('Use at least 2 characters', 'bad'); return; }
      if (name === state().carrier) return;
      Store.rename(name).then(function () { ui.toast('Your airline is now ' + name, 'good'); hooks.changed('name'); render(); })
        .catch(function (x) { ui.toast(x.message, 'bad'); });
    });
  }
  return { wire: wire, render: render, readBackup: readBackup };
})();
