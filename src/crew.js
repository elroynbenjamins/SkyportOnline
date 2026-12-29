/* ========================================================================
   crew.js — the people screen: who works for you, what rank they have
   reached, which aircraft they are on, who is away on a course, and who is
   looking for work at your airport right now. The rules are in sim.js (and
   0018_personnel.sql online); this only shows them.

   Nobody here changes a fare, a cost, a flight time or an XP number. That
   is deliberate for this pass; docs/PERSONNEL.md says what they may affect
   later and how much.
   ===================================================================== */

var Crew = (function () {
  'use strict';
  var root, ui, state, again, drawn = '', busy = false, tab = 'roster';

  /* Game milliseconds, shown as the real minutes you will wait. */
  function left(gameMs) {
    var m = Math.max(0, Math.ceil(gameMs / Sim.TIME_SCALE / 60000));
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 ? m % 60 + ' min' : '');
  }
  function since(ms) {
    var d = Math.floor((Date.now() - (ms || Date.now())) / 86400000);
    return d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
  }
  function stars(n) {
    var s = '', i;
    for (i = 1; i <= 5; i++) s += '<i' + (i <= n ? ' class="on"' : '') + '></i>';
    return '<span class="stars" role="img" aria-label="' + n + ' of 5 stars">' + s + '</span>';
  }
  function bar(c) {
    var st = Sim.crewStars(c.xp), to = Sim.crewNext(c.xp);
    if (!to) return '<small>Nothing left to learn here, after ' + c.xp + ' experience.</small>';
    var from = CREW_STARS[st - 1], w = (c.xp - from) / (CREW_STARS[st] - from) * 100;
    return '<i class="bar"><i style="width:' + w.toFixed(0) + '%"></i></i><small>' + to + ' more to make ' +
      Sim.crewRank(c.role, st + 1).toLowerCase() + '</small>';
  }
  /* Rank first, then what they do — unless the two are the same word, as
     they are for somebody at the bottom of the ladder. */
  function title(c) {
    var rank = Sim.crewRank(c.role, Sim.crewStars(c.xp)), job = CREW_BY_ROLE[c.role].name;
    return rank + (rank.toLowerCase().indexOf(job.toLowerCase()) >= 0 ? '' : ' · ' + job.toLowerCase()) + ', ' + c.age;
  }
  function where(S, c) {
    if (c.until) return 'Away on the ' + Sim.courseName(CREW_COURSE_BY_ID[c.course] || CREW_COURSES[0], c.role).toLowerCase() +
      ', back in ' + left(c.until - Sim.now());
    if (c.role === 'mech') return 'In the hangar at ' + AIRPORT_BY_CODE[S.home].city;
    if (!c.ac) return 'Not on an aircraft';
    return 'On ' + c.ac + (Sim.crewBusy(S, c.ac) ? ', rostered until it lands' : '');
  }

  function seats(S, c) {
    var here = c.ac || '';
    return '<label class="pick"><span class="vh">Aircraft for ' + ui.esc(c.name) + '</span><select data-seat="' + ui.esc(c.id) + '"' +
      (c.until || (c.ac && Sim.crewBusy(S, c.ac)) ? ' disabled' : '') + '>' +
      '<option value=""' + (here ? '' : ' selected') + '>No aircraft</option>' +
      S.fleet.map(function (a) {
        var held = Sim.crewOn(S, a.id)[c.role], busyAc = Sim.crewBusy(S, a.id) && a.id !== here;
        return '<option value="' + a.id + '"' + (a.id === here ? ' selected' : '') + (busyAc ? ' disabled' : '') + '>' +
          a.id + (busyAc ? ' — flying' : held && held !== c ? ' — swaps with ' + ui.esc(held.name.split(' ')[0]) : '') + '</option>';
      }).join('') + '</select></label>';
  }

  function courses(S, c) {
    var st = Sim.crewStars(c.xp);
    if (c.until || !Sim.crewNext(c.xp)) return '';        // away, or nothing left to learn
    return '<div class="courses">' + CREW_COURSES.map(function (k) {
      var done = Sim.courseDone(c, k.id);
      var why = done ? 'Taken' : st < k.star ? 'From ' + Sim.crewRank(c.role, k.star).toLowerCase()
        : S.cash < k.cost ? 'Need ' + ui.money(k.cost - S.cash) + ' more'
        : c.ac && Sim.crewBusy(S, c.ac) ? c.ac + ' is flying' : '';
      return '<button class="course' + (done ? ' done' : '') + '" data-train="' + ui.esc(c.id) + '" data-course="' + k.id + '"' +
        (why ? ' disabled' : '') + '><b>' + Sim.courseName(k, c.role) + '</b><small>' + k.hours + ' h, ' + ui.money(k.cost) +
        '</small><small>' + (why || '+' + k.xp + ' experience') + '</small></button>';
    }).join('') + '</div>';
  }

  /* The depth is here, a click away, so the roster itself stays readable. */
  function more(S, c) {
    var taken = (c.done || []).map(function (id) { return Sim.courseName(CREW_COURSE_BY_ID[id], c.role); });
    return '<details class="about"><summary>More about ' + ui.esc(c.name.split(' ')[0]) + '</summary>' +
      '<dl><div><dt>From</dt><dd>' + ui.esc(Sim.crewFrom(c)) + '</dd></div>' +
      '<div><dt>Before this</dt><dd>' + ui.esc(Sim.crewPast(c)) + '</dd></div>' +
      '<div><dt>Joined</dt><dd>' + since(c.hired) + '</dd></div>' +
      '<div><dt>Flights</dt><dd>' + (c.legs || 0) + '</dd></div>' +
      '<div><dt>Experience</dt><dd>' + c.xp + '</dd></div>' +
      '<div><dt>Courses</dt><dd>' + (taken.length ? ui.esc(taken.join(', ')) : 'None yet') + '</dd></div></dl></details>';
  }

  function person(S, c) {
    return '<article class="person' + (c.until ? ' away' : '') + '">' +
      '<div class="who"><h3>' + ui.esc(c.name) + '</h3><p>' + title(c) + '</p>' + stars(Sim.crewStars(c.xp)) + bar(c) + '</div>' +
      '<div class="duty"><p class="state">' + ui.esc(where(S, c)) + '</p>' +
        (c.role === 'mech' ? '' : seats(S, c)) + courses(S, c) + more(S, c) +
        '<button class="give" data-let="' + ui.esc(c.id) + '">Let ' + ui.esc(c.name.split(' ')[0]) + ' go</button></div></article>';
  }

  /* Aircraft with an empty seat, so the roster says what is missing. */
  function gaps(S) {
    var out = [];
    S.fleet.forEach(function (a) {
      var on = Sim.crewOn(S, a.id);
      ['pilot', 'cabin'].forEach(function (r) { if (!on[r]) out.push(a.id + ' has no ' + CREW_BY_ROLE[r].name.toLowerCase()); });
    });
    return out;
  }

  /* Seniors first: the roster reads like a seniority list, as it should. */
  function order(a, b) {
    return Sim.crewStars(b.xp) - Sim.crewStars(a.xp) || b.xp - a.xp || a.name.localeCompare(b.name);
  }
  function roster(S) {
    return CREW_ROLES.map(function (r) {
      var mine = Sim.crewOfRole(S, r.id).slice().sort(order), cap = Sim.crewCap(S, r.id);
      return '<section class="block"><div class="head"><h2>' + r.many + '</h2><p class="dim">' + mine.length + ' of ' + cap + '. ' + r.what + '</p></div>' +
        (mine.length ? '<div class="people">' + mine.map(function (c) { return person(S, c); }).join('') + '</div>'
                     : '<p class="dim">None yet. Look in <b>Looking for work</b>.</p>') + '</section>';
    }).join('');
  }

  function recruit(S) {
    var lvl = Sim.levelOf(S.xp), board = Sim.crewBoard(S);
    var ends = (Sim.crewWin() + 1) * Sim.CREW_WINDOW_MS - Sim.now();
    var h = '<section class="block"><div class="head"><h2>Looking for work in ' + AIRPORT_BY_CODE[S.home].city + '</h2>' +
      '<p class="dim">Others arrive in ' + left(ends) + '</p></div>';
    if (lvl < CREW_GATE) return h + '<p class="dim">You can take somebody on from level ' + CREW_GATE + '. You are level ' + lvl +
      ', and the people already with you keep flying in the meantime.</p></section>';
    h += '<div class="people hiring">' + board.map(function (c) {
      var full = Sim.crewOfRole(S, c.role).length >= Sim.crewCap(S, c.role);
      return '<article class="person">' +
        '<div class="who"><h3>' + ui.esc(c.name) + '</h3><p>' + title(c) + '</p>' + stars(Sim.crewStars(c.xp)) +
        '<small>From ' + ui.esc(Sim.crewFrom(c)) + '. ' + ui.esc(Sim.crewPast(c)) + '</small></div>' +
        '<div class="duty">' + (full ? '<p class="state">' + ui.esc(Sim.crewFull(S, c.role)) + '</p>'
          : '<p class="state">No fee, no salary. They join today.</p><button class="btn" data-hire="' + ui.esc(c.id) + '">Take them on</button>') +
        '</div></article>';
    }).join('') + '</div>';
    if (!board.length) h += '<p class="dim">You took all six on. More arrive in ' + left(ends) + '.</p>';
    return h + '<p class="dim">Nobody walks in with more than three stars. Four and five are earned here: flying, and the ' +
      'three courses a person may each take once.</p></section>';
  }

  function render(S) {
    var all = Sim.crewList(S);
    var away = all.filter(function (c) { return c.until; }).length;
    var flying = all.filter(function (c) { return c.ac && Sim.crewBusy(S, c.ac); }).length;
    var short = tab === 'roster' ? gaps(S) : [];
    var h = '<div class="seg crewtabs"><button data-tab="roster" aria-pressed="' + (tab === 'roster') + '">Your people</button>' +
      '<button data-tab="hire" aria-pressed="' + (tab === 'hire') + '">Looking for work</button></div>' +
      '<p class="dim pulse">' + all.length + ' on the books · ' + flying + ' on a flight · ' + away + ' on a course' +
      (short.length ? ' · <span class="gap">' + ui.esc(short.slice(0, 3).join(', ')) +
        (short.length > 3 ? ' and ' + (short.length - 3) + ' more' : '') + '</span>' : '') + '</p>' +
      (tab === 'roster' ? roster(S) : recruit(S));
    if (h === drawn || root.querySelector('[data-armed]') || root.querySelector('select:focus')) return;
    drawn = h;
    var open = {};                 // a detail panel you opened stays open across a redraw
    Array.prototype.forEach.call(root.querySelectorAll('details.about[open]'), function (d) {
      open[d.querySelector('summary').textContent] = 1;
    });
    root.innerHTML = h;
    Array.prototype.forEach.call(root.querySelectorAll('details.about'), function (d) {
      if (open[d.querySelector('summary').textContent]) d.open = true;
    });
  }

  function wire(el, helpers, get, done) {
    root = el; ui = helpers; state = get; again = done;
    root.addEventListener('change', function (e) {
      var sel = e.target.closest('select[data-seat]'); if (!sel || busy) return;
      run(Store.crewAssign(sel.getAttribute('data-seat'), sel.value), sel.value ? 'Roster changed' : 'Taken off the aircraft', sel);
    });
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button'), d = b && b.dataset; if (!b || busy) return;
      if (d.tab) { tab = d.tab === 'hire' ? 'hire' : 'roster'; drawn = ''; render(state()); return; }
      if (d.hire) return run(Store.crewHire(d.hire), 'Welcome aboard', b);
      if (d.train) {
        var c = Sim.findCrew(state(), d.train);
        return run(Store.crewTrain(d.train, d.course),
          'Off to the ' + Sim.courseName(CREW_COURSE_BY_ID[d.course], c ? c.role : 'pilot').toLowerCase(), b);
      }
      if (d.let) {
        if (!d.armed) {
          d.armed = 1; b.textContent = 'Click again to let them go';
          setTimeout(function () { delete d.armed; drawn = ''; if (!root.closest('[hidden]')) render(state()); }, 3500);
          return;
        }
        delete d.armed; return run(Store.crewLet(d.let), 'They have left the airline', b);
      }
    });
  }
  function run(go, said, b) {
    busy = true; b.disabled = true;
    go.then(function () { ui.toast(said, 'good'); Prefs.play('sndBuy'); })
      .catch(function (x) { ui.toast(x.message, 'bad'); })
      .then(function () { busy = false; drawn = ''; again(); });
  }
  return { wire: wire, render: render };
})();
