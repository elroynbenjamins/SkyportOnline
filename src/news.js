/* ========================================================================
   news.js — the "What's New" modal, shown once per version.
   ===================================================================== */

var News = (function () {
  'use strict';
  var KEY = 'aerovia.news', VERSION = '1.0.0';

  var HIGHLIGHTS = [
    { icon: '🌍', title: 'A living world',
      text: 'Over 2,000 aircraft from rival airlines fly real great-circle routes across a 3D globe — all derived from the clock, never stored.' },
    { icon: '✈️', title: 'Build your fleet',
      text: 'Start with a Dornier 228 and grow into widebodies. Buy new or second-hand, watch condition wear down with flying hours, and send aircraft for a service before they ground.' },
    { icon: '🏗️', title: 'Your airport',
      text: 'Upgrade your terminal, office, gates and cargo hall. Build a bus station on your land to bring in passengers. Every building adds bonuses you can see in one place.' },
    { icon: '👥', title: 'Crew',
      text: 'Hire pilots, cabin crew and mechanics. Train them on courses, assign them to aircraft and watch them earn stars and climb the ranks.' },
    { icon: '📋', title: 'Contracts & clients',
      text: 'Sign contracts with regular clients who pay a bonus for repeated service. Build a reputation and unlock better tiers.' },
    { icon: '🎯', title: 'Airline focus',
      text: 'From level 5, specialise your airline — regional network, freight division, long haul, charter or training. Each focus boosts matching jobs.' },
    { icon: '🤖', title: 'Schedulers',
      text: 'Upgrade your office and your aircraft fly while you are away. Schedulers pick jobs, plan routes and even send aircraft for a service.' },
    { icon: '🗺️', title: 'Stamp book',
      text: 'Collect every airport you land at. Fill continents, track your coverage and see where you have never been.' }
  ];

  var DETAILED = [
    { section: 'The world',
      items: [
        'A 3D globe with day/night, city lights and weather at your home airport.',
        'Over 2,000 computer aircraft flying real routes, filling the sky while there are few players.',
        'Every airport in the world posts jobs on a shared slot board that updates every few minutes.',
        'Jobs have a time window — rivals take them if you are slow.',
        'Map layers: routes, city lights, city names and places you have flown.'
      ] },
    { section: 'Fleet & aircraft',
      items: [
        'Aircraft ranging from small turboprops to long-haul widebodies, unlocked as you level up.',
        'Second-hand aircraft: cheaper with some hours behind them.',
        'Aircraft condition drops with flying hours across four bands: good, fair, worn and grounded.',
        'Each band increases fuel burn; a grounded aircraft needs a service before it can fly.',
        'Service at any airport — cost depends on the aircraft type and location.'
      ] },
    { section: 'Your airport',
      items: [
        '3D airport view with your buildings and visiting aircraft.',
        'Five core buildings to upgrade: terminal, office, gates, cargo hall and fuel depot.',
        'Land lots for additional buildings: bus and coach station, flight school, mail room and more.',
        'Surface access cap — bigger airports need transport links to keep growing.',
        'Bonus summary shows every modifier in one place and what each does to your earnings.'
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
        'Each focus gives a meaningful bonus to matching jobs and a smaller penalty elsewhere.',
        'Switching costs a fee that scales with your level.'
      ] },
    { section: 'Schedulers',
      items: [
        'Office upgrades unlock scheduler seats (1 at level 1, up to 12 at level 6).',
        'While you are away, schedulers pick jobs from the board, plan routes and fly your aircraft.',
        'Schedulers also send aircraft for a service when condition is low.',
        'Scheduler flights earn revenue minus a commission shown in your accounts.',
        'The "Welcome back" catch-up screen reports what your schedulers did while you were away.'
      ] },
    { section: 'Events (coming soon)',
      items: [
        'Pop-up charters, world events and seasonal shifts on the slot board.',
        'Short-lived one-off jobs: late charters, positioning deals, diverted cargo and survey flights.',
        'World events that shift demand and prices for a region or the whole map.',
        'The calendar and generator are built — the first live events follow soon.'
      ] },
    { section: 'Multiplayer',
      items: [
        'Sign in with email, Google or Discord, or play as a guest and claim your airline later.',
        'Every player shares one slot board and one world.',
        'Computer airlines fill the world with traffic, one leaves for every real player who joins.',
        'Accounts track your earnings, spending and company value over time.'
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

  function check() {
    try {
      if (localStorage.getItem(KEY) === VERSION) return;
      localStorage.setItem(KEY, VERSION);
    } catch (e) { return; }
    setTimeout(show, 1200);
  }

  return { check: check, show: show, VERSION: VERSION };
})();
