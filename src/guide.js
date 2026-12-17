/* First flight walkthrough. Presentation-only: no grants, clock changes or
   server writes. The ordered steps are stored separately for each airline. */
var Guide = (function () {
  'use strict';
  var STEPS = [
    { title: 'Welcome, airline manager', body: 'Follow your aircraft from its home base to its first paying destination.', action: 'Start walkthrough', event: 'begin' },
    { title: 'Your world map', body: 'The green airport is your home; your aircraft is labelled on the map. Pinch or scroll to zoom, drag to move.', action: 'Open Jobs', view: 'jobs', target: '#tab-jobs' },
    { title: 'Dispatch your first flight', body: 'Tap a route to check costs. Fly books it immediately. A wider search can add an empty leg.', action: 'Open Jobs', view: 'jobs', target: '#jobList .recommended .fly:not([hidden]):not(:disabled)', wait: 'dispatch' },
    { title: 'Your aircraft is on its way', body: 'Flights run on the game clock. Open Fleet to see its destination, arrival time and next flight.', action: 'Open Fleet', view: 'fleet', target: '#tab-fleet' },
    { title: 'Grow your airline carefully', body: 'Fleet shows aircraft availability and the shop. New aircraft need money, a free stand and the required level.', action: 'Open Airport', view: 'airport', target: '#tab-airport' },
    { title: 'Get to know your airport', body: 'Select Gates in the building bar to inspect its capacity and upgrade requirements. No purchase is needed.', action: 'Open Airport', view: 'airport', target: '#bldList [data-b=gates]', wait: 'gates' },
    { title: 'Buildings and facilities', body: 'Gates provide stands; other buildings affect operations. Upgrade when you need them, not just because you can.', action: 'Open Contracts', view: 'contracts', target: '#tab-contracts' },
    { title: 'Contracts and reputation', body: 'Contracts are multi-flight commitments with deadlines, reputation and bonuses. Check their unlock requirements; do not sign until ready.', action: 'Open Accounts', view: 'accounts', target: '#tab-accounts' },
    { title: 'See your first earnings', body: 'Your payment posts on landing. Check the Logbook for individual flights. You can leave and return.', action: 'Open Accounts', view: 'accounts', wait: 'landing' },
    { title: 'Your airline is ready', body: 'Your next job starts near the arrival airport. During turnaround, Fly next queues a departure for when the aircraft is ready.', action: 'Find another job', event: 'finish' }
  ];
  function key(s) {
    return 'aerovia.guide.v1.' + (s.airlineId || 'local.' + (s.bookSince || (s.fleet[0] && s.fleet[0].since) || s.home));
  }
  function landed(s) {
    return s.xp > 0 || (s.log || []).some(function (l) { return l.kind === 'flight'; });
  }
  function dispatched(s) { return landed(s) || (s.flights || []).length > 0; }
  function fresh(s) { return !landed(s) && s.fleet.length === 1 && s.xp === 0; }
  function valid(p) {
    return p && Number.isInteger(p.step) && p.step >= 0 && p.step < STEPS.length &&
      ['active', 'paused', 'done'].indexOf(p.status) >= 0;
  }
  // An unrelated action can never jump ahead; no reward depends on this state.
  function advance(p, event, s) {
    if (p.status !== 'active') return p;
    var d = STEPS[p.step], ok = d.wait === 'dispatch' ? dispatched(s)
      : d.wait === 'landing' ? landed(s)
      : d.wait === 'gates' ? event === 'gates'
      : d.event ? event === d.event : event === 'view:' + d.view;
    if (!ok) return p;
    if (d.event === 'finish') return { step: p.step, status: 'done' };
    return { step: p.step + 1, status: 'active' };
  }
  function create(s, hooks) {
    var id = key(s), p, shown = '', highlighted = null, root = document.getElementById('flightGuide');
    var primary = document.getElementById('guideAction'), pause = document.getElementById('guidePause');
    try { p = JSON.parse(localStorage.getItem(id)); } catch (e) { /* private browsing */ }
    if (!valid(p)) p = { step: 0, status: fresh(s) ? 'active' : 'paused' };
    function save() { try { localStorage.setItem(id, JSON.stringify(p)); } catch (e) {} }
    function render() {
      var active = p.status === 'active', d = STEPS[p.step], view = hooks.mode();
      var token = p.status + ':' + p.step + ':' + view;
      if (shown !== token) {
        shown = token;
        root.hidden = !active;
        document.getElementById('guideCount').textContent = 'Getting started · ' + (p.step + 1) + ' / ' + STEPS.length;
        document.getElementById('guideTitle').textContent = d.title;
        document.getElementById('guideBody').textContent = d.body;
        primary.textContent = d.action;
        primary.hidden = !!(d.wait && d.view === view);
        document.getElementById('guideProgress').value = p.step + 1;
        if (highlighted) highlighted.classList.remove('guide-target');
        highlighted = null;
        hooks.layout();
      }
      // Job cards and building buttons are refreshed by the normal UI.
      // Reapply only to the current eligible target, after rendering.
      if (active && d.target) {
        var selector = hooks.preview && hooks.preview() && d.wait === 'dispatch' ? '#briefFly' : d.wait && d.view !== view ? '#tab-' + d.view : d.target;
        var target = document.querySelector(selector);
        if (target !== highlighted && highlighted) highlighted.classList.remove('guide-target');
        highlighted = target && !target.closest('[hidden]') ? target : null;
        if (highlighted) highlighted.classList.add('guide-target');
      }
    }
    function update(event) {
      var next = advance(p, event, hooks.state());
      if (next !== p) { p = next; save(); }
      render();
      if (hooks.live && p.status === 'active') hooks.live(p.step);
    }
    primary.onclick = function () {
      var d = STEPS[p.step];
      if (d.event === 'begin') { update('begin'); hooks.navigate('map'); }
      else if (d.event === 'finish') { update('finish'); hooks.navigate('jobs'); }
      else hooks.navigate(d.view);
    };
    pause.onclick = function () { p = { step: p.step, status: 'paused' }; save(); render(); };
    function resume() {
      // Resume where paused, or run the full tour again after completion.
      p = { step: p.status === 'done' ? 0 : p.step, status: 'active' };
      save(); render();
      if (p.step === 0 || p.step === 1) hooks.navigate('map');
      else if (STEPS[p.step].view) hooks.navigate(STEPS[p.step].view);
    }
    save(); render();
    return { update: update, resume: resume, active: function () { return p.status === 'active'; },
      initialView: function () {
        if (!this.active()) return null;
        return p.step < 2 ? 'map' : STEPS[p.step].view || 'map';
      } };
  }
  return { create: create, advance: advance, key: key, fresh: fresh, steps: STEPS };
})();
