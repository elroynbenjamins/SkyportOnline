/* ========================================================================
   news.js — the "What's New" modal, shown once per version.
   ===================================================================== */

var News = (function () {
  'use strict';
  var KEY = 'aerovia.news', VERSION = '1.0.0';

  var HIGHLIGHTS = [
    { icon: '🌍', title: 'A living world',
      text: 'Over 2,000 computer aircraft fly great-circle legs between real airports across a live world map, all worked out from the clock.' },
    { icon: '✈️', title: 'Build your fleet',
      text: 'Start with a Dornier 228 and grow into widebodies. Buy new or second-hand, watch condition wear down with flying hours, and send aircraft for a service before they ground.' },
    { icon: '🏗️', title: 'Your airport',
      text: 'Upgrade your office, gates, hangar, fuel farm and cargo shed. Build a bus and coach station on your land to bring in passengers. See what your buildings add to your flights in one list, under Accounts > Statistics.' },
    { icon: '👥', title: 'Crew',
      text: 'Hire pilots, cabin crew and mechanics, send them on courses, put pilots and cabin crew on aircraft, and watch everyone earn stars and climb the ranks.' },
    { icon: '📋', title: 'Contracts & clients',
      text: 'Sign contracts with regular clients who pay a bonus for repeated service. Build a reputation and unlock better tiers.' },
    { icon: '🎯', title: 'Airline focus',
      text: 'From level 5, give your airline a focus: regional network, freight division, long haul, charter and tours, or training. Each trades a strength for a weakness.' },
    { icon: '🤖', title: 'Schedulers',
      text: 'Upgrade your office and schedulers keep your aircraft flying for up to 48 minutes after you leave. They take jobs where each aircraft stands and even send aircraft for a service.' },
    { icon: '🗺️', title: 'Stamp book',
      text: 'Collect every airport you land at. Fill continents, track your coverage and see where you have never been.' }
  ];

  var DETAILED = [
    { section: 'The world',
      items: [
        'A live world map with day/night and city lights, and a 3D view of your home airport with its own weather.',
        'Over 2,000 computer aircraft fill the sky, flying between real airports.',
        'All 289 airports in the game post jobs on a shared slot board that refreshes every four minutes.',
        'Jobs have a time window — rivals take them if you are slow.',
        'Map layers: routes, city lights, city names and places you have flown.'
      ] },
    { section: 'Fleet & aircraft',
      items: [
        'Aircraft ranging from small turboprops to long-haul widebodies, unlocked as you level up.',
        'Second-hand aircraft: cheaper with some hours behind them.',
        'Aircraft condition drops with flying hours across four bands: Good, Worn, Poor and Grounded.',
        'Worn and Poor aircraft burn more fuel; a grounded one needs a service before it can take a job.',
        'Service at any airport — cost depends on the aircraft type and location.'
      ] },
    { section: 'Your airport',
      items: [
        '3D airport view with your buildings and visiting aircraft.',
        'Five core buildings to upgrade: Office, Gates, Hangar, Fuel farm and Cargo shed.',
        'Six land lots for extra buildings, such as the bus and coach station, Flight academy and Air mail office.',
        'Surface access: the bus and coach station and train station together add at most 15% to passenger pay.',
        'A summary under Accounts > Statistics lists what your buildings and land lots add, and where a shared cap applies.'
      ] },
    { section: 'Crew & personnel',
      items: [
        'Crew tab with a full roster of your people.',
        'Three roles: pilot, cabin crew and mechanic, each with their own rank ladder and star progression.',
        'Recruitment market at your home airport — candidates appear over time and leave if nobody hires them.',
        'Training courses that cost money and time but accelerate experience.',
        'Each person has a generated name, age, hometown and backstory.'
      ] },
    { section: 'Contracts',
      items: [
        'Regular clients who offer repeated jobs on the same route.',
        'Multiple contract tiers with increasing bonuses.',
        'Reputation with each client grows as you complete contracts on time.',
        'Break a contract and your reputation drops.'
      ] },
    { section: 'Airline focus',
      items: [
        'Five specialisations unlocked at level 5: Regional network, Freight division, Long haul, Charter & tours, and Training airline.',
        'Four focuses pay more for matching jobs and less for some others; Training airline earns 13% more XP for 5% less pay on every job.',
        'Switching costs a fee that scales with your level.'
      ] },
    { section: 'Schedulers',
      items: [
        'Office upgrades unlock scheduler seats: 1 at Office level 2, up to 12 at level 6.',
        'While you are away, schedulers take the best-earning job where each aircraft stands and fly it, covering up to 48 minutes of absence.',
        'Schedulers also send aircraft for a service when condition is low.',
        'Scheduler flights earn revenue minus a commission shown in your accounts.',
        'The "Welcome back" catch-up screen reports what your schedulers did while you were away.'
      ] },
    { section: 'Events',
      items: [
        'World events are live now and already change what jobs pay.',
        'Twelve world events run at any time, raising or lowering what jobs pay around one airport.',
        'Still to come: dated seasonal events.',
        'Still to come: short-lived pop-up jobs such as late charters, positioning deals, diverted cargo and survey flights.'
      ] },
    { section: 'Multiplayer',
      items: [
        'Sign in with email, Google or Discord, or play as a guest and claim your airline later.',
        'Every player shares one slot board and one world.',
        'Computer airlines fill the world; one of the 60 named ones leaves for each active player until 12 remain.',
        'Accounts track your earnings and spending over time, and the balance menu shows your company value.'
      ] },
    { section: 'More',
      items: [
        'Stamp book: collect every airport across six continents.',
        'Guided first-flight walkthrough, resumable from Settings.',
        'Airline customisation: name and livery colour.',
        'Mobile-first layout with full-screen job views on phones.',
        'Light and dark themes, distance units, sound controls and battery saver mode.'
      ] }
  ];

  function show() {
    var el = document.getElementById('whatsnew');
    var body = document.getElementById('wnBody');
    var h = '<div class="wn-highlights">';
    HIGHLIGHTS.forEach(function (hi) {
      h += '<div class="wn-hi"><span class="wn-icon">' + hi.icon + '</span><div><b>' + hi.title + '</b><p>' + hi.text + '</p></div></div>';
    });
    h += '</div>';
    h += '<details class="wn-detail"><summary>Everything in 1.0.0</summary><div class="wn-sections">';
    DETAILED.forEach(function (d) {
      h += '<section><h3>' + d.section + '</h3><ul>' + d.items.map(function (i) { return '<li>' + i + '</li>'; }).join('') + '</ul></section>';
    });
    h += '</div></details>';
    body.innerHTML = h;
    el.hidden = false;
    document.getElementById('wnClose').onclick = function () { el.hidden = true; };
  }

  /* Opens by itself once per version, for an airline that already exists, and
     never over the first-flight walkthrough. Somebody who starts on this version
     has nothing new to catch up on, so their first walkthrough counts as seen.
     guiding() says whether the walkthrough is showing; newcomer, whether this
     airline has yet to fly. */
  function check(guiding, newcomer) {
    try {
      if (localStorage.getItem(KEY) === VERSION) return;
      if (newcomer && guiding()) { localStorage.setItem(KEY, VERSION); return; }
    } catch (e) { return; }
    setTimeout(function () {
      if (guiding()) return;                  // not seen, so it is offered next visit
      try { localStorage.setItem(KEY, VERSION); } catch (e) { return; }
      show();
    }, 1200);
  }

  return { check: check, show: show, VERSION: VERSION };
})();
