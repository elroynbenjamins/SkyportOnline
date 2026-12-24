/* ========================================================================
   news.js — the "What's New" modal, shown once per version.
   ===================================================================== */

var News = (function () {
  'use strict';
  var KEY = 'aerovia.news', VERSION = '2.0.7';

  var HIGHLIGHTS = [
    { icon: '👥', title: 'Crew',
      text: 'Hire pilots, cabin crew and mechanics from the recruitment market. Train them on courses, assign them to aircraft and watch them earn stars.' },
    { icon: '🎯', title: 'Airline focus',
      text: 'From level 5, choose what your airline does best — regional network, freight division, long haul, charter or training. Each focus boosts some jobs and costs you on others.' },
    { icon: '📅', title: 'Events',
      text: 'Pop-up charters, world events and seasonal shifts are coming to the slot board. The calendar and generator are in; the first live events follow soon.' },
    { icon: '🚌', title: 'Bus & coach station',
      text: 'Build a bus and coach station on your land to bring passengers from surrounding towns. It caps surface access so bigger airports need it earlier.' },
    { icon: '🤖', title: 'Schedulers',
      text: 'Upgrade your office and your aircraft fly while you are away. Schedulers pick jobs, plan routes and even send aircraft for a service.' },
    { icon: '🏅', title: 'Airport bonuses',
      text: 'One place to see every bonus your airport adds — from buildings, lots and your airline focus — and what each one does to your earnings.' },
    { icon: '✈️', title: 'Aircraft condition',
      text: 'Aircraft wear down with flying hours. Condition affects fuel burn, and a grounded aircraft needs a service before its next job.' }
  ];

  var DETAILED = [
    { section: 'Crew & personnel',
      items: [
        'New Crew tab in the main navigation with a full roster of your people.',
        'Three roles: pilot, cabin crew and mechanic, each with their own rank ladder and star progression.',
        'Recruitment market at your home airport — candidates appear over time and leave if nobody hires them.',
        'Training courses that cost money and time but accelerate experience.',
        'Assign crew to aircraft; a flying aircraft locks its crew until it lands.',
        'Each person has a generated name, age, hometown and backstory.'
      ] },
    { section: 'Airline focus',
      items: [
        'Five specialisations unlocked at level 5: Regional network, Freight division, Long haul, Charter & tours, and Training airline.',
        'Each focus gives a meaningful bonus to matching jobs and a smaller penalty elsewhere.',
        'Switching costs a fee that scales with your level.',
        'Focus bonuses appear in the airport bonus summary and affect every quote.'
      ] },
    { section: 'Events system',
      items: [
        'Versioned event calendar shared between browser and server, with parity checks.',
        'Pop-up event generator: short-lived one-off jobs (late charters, positioning deals, diverted cargo, survey flights) offered to individual airlines.',
        'World events that shift demand and prices for a region or the whole map.',
        'Five draft events seeded (summer coast, parcel peak, airport opening, air show, relief airlift) ready to go live.',
        'Events shown near your aircraft in the jobs panel header.'
      ] },
    { section: 'Surface access & land',
      items: [
        'Bus and coach station: a new lot building that feeds passengers into your airport.',
        'Surface access is now capped — bigger airports need transport links to keep growing.',
        'The bonus panel shows exactly how surface access affects your earnings.'
      ] },
    { section: 'Schedulers (online)',
      items: [
        'Office upgrades now unlock scheduler seats (1 at level 1, up to 12 at level 6).',
        'While you are away, schedulers pick jobs from the board, plan routes and fly your aircraft.',
        'Schedulers also send aircraft for a service when condition is low.',
        'Scheduler flights earn revenue minus a commission shown in your accounts.',
        'The "Welcome back" catch-up screen now reports what your schedulers did.'
      ] },
    { section: 'Airport bonuses',
      items: [
        'New bonus summary accessible from your airport view.',
        'Shows every modifier in one place: building effects, lot effects, focus bonus and their combined result.',
        'Each bonus line explains what it does in plain language.'
      ] },
    { section: 'Aircraft condition & care',
      items: [
        'Aircraft now have a condition percentage that drops with flying hours.',
        'Four condition bands: good, fair, worn and grounded, each with different fuel burn penalties.',
        'Service your aircraft at any airport — cost depends on the aircraft and location.',
        'A grounded aircraft cannot take jobs until serviced.',
        'Second-hand aircraft available at a lower price with some hours behind them.',
        'The fleet panel shows condition meters and service options.'
      ] },
    { section: 'Multiplayer & accounts',
      items: [
        'Sign-in required: the game now closes its functions to visitors who are not signed in.',
        'Computer airlines fly real routes with schedulers, filling the world while there are few players.',
        'Online airlines are served by the same scheduler logic, so the world is always busy.'
      ] },
    { section: 'Quality of life',
      items: [
        'Polished flight planning with guided arrivals and better phone layouts.',
        'Mobile layout improvements and ordered first-flight onboarding.',
        'The first-flight walkthrough can be resumed or replayed from Settings.'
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
    h += '<details class="wn-detail"><summary>Full changelog</summary><div class="wn-sections">';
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
