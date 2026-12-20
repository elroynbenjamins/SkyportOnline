/* ========================================================================
   prefs.js — how this player likes the game: look, units, sounds, messages.
   Kept in this browser only; nothing here touches the airline.
   ===================================================================== */

var Prefs = (function () {
  'use strict';
  var KEY = 'aerovia.view', TIME = 'aerovia.time';
  var p = {
    radius: 300, sort: 'rate', flip: false, wide: false, mobileWide: true,                                  // the job list
    theme: 'system', units: 'km', open: 'jobs', saver: false,
    sky: 'real', weather: true, lights: true, routes: true, labels: true, visited: false, others: 'all',
    msgFly: true, confirm: false, notify: false,
    sound: false, volume: 0.5, sndLand: true, sndFly: true, sndBuy: true
  };
  var ALLOWED = { theme: ['system', 'light', 'dark'], units: ['km', 'mi'], sky: ['real', 'day', 'night'],
                  others: ['all', 'players', 'none'], open: ['map', 'jobs', 'airport', 'fleet', 'accounts'] };
  function read(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private window */ } }

  var kept = read(KEY);
  Object.keys(p).forEach(function (k) {
    if (typeof kept[k] === typeof p[k] && (!ALLOWED[k] || ALLOWED[k].indexOf(kept[k]) >= 0)) p[k] = kept[k];
  });

  function apply() {
    var dark = p.theme === 'dark' || (p.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    World.setSky(p.sky);
  }
  function set(k, v) { p[k] = v; write(KEY, p); apply(); }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);

  /* ---- distances ---- */
  function far(km) { return Math.round(p.units === 'mi' ? km / 1.609344 : km); }
  function dist(km) { return far(km).toLocaleString('en-GB') + ' ' + p.units; }
  function speed(kmh) { return far(kmh) + (p.units === 'mi' ? ' mph' : ' km/h'); }

  /* ---- sounds: a few soft notes, made here rather than loaded ---- */
  var ctx = null, NOTES = { sndLand: [784, 988, 1175], sndFly: [440, 587], sndBuy: [523, 659, 784, 1047] };
  function play(which, always) {
    if (!always && (!p.sound || !p[which])) return;
    var A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    ctx = ctx || new A(); if (ctx.state === 'suspended') ctx.resume();
    NOTES[which].forEach(function (f, i) {
      var o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * 0.11;
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22 * p.volume, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.55);
    });
  }

  /* ---- messages from the browser, while the game is in another tab ---- */
  function canNotify() { return 'Notification' in window; }
  function notify(text) {
    if (!p.notify || !document.hidden || !canNotify() || Notification.permission !== 'granted') return;
    try { var n = new Notification('Aerovia', { body: text, tag: 'aerovia' }); n.onclick = function () { window.focus(); n.close(); }; }
    catch (e) { /* phones only allow these from an installed app */ }
  }

  /* ---- time spent here ------------------------------------------------
     Active: the game is in front and you did something in the last five
     minutes. Open: it is merely running. Time between ticks is capped, so
     a sleeping laptop does not count, and the last tick is shared, so two
     tabs do not count twice. */
  var touched = Date.now(), began = Date.now();
  ['pointerdown', 'pointermove', 'keydown', 'wheel'].forEach(function (e) {
    window.addEventListener(e, function () { touched = Date.now(); }, { passive: true });
  });
  function dayKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function tick() {
    var now = Date.now(), s = read(TIME), d = dayKey(new Date());
    var ms = Math.max(0, Math.min(now - Math.max(began, s.last || 0), 90000));
    s.last = now; s.days = s.days || {}; s.since = s.since || d;
    var row = s.days[d] = s.days[d] || [0, 0];
    row[!document.hidden && now - touched < 300000 ? 0 : 1] += ms;
    write(TIME, s);
  }
  function hours(days) {                                      // [active, open] over the last so many days
    var s = read(TIME).days || {}, from = new Date(); from.setDate(from.getDate() - days + 1);
    var k0 = dayKey(from), sum = [0, 0];
    Object.keys(s).forEach(function (k) { if (k >= k0) { sum[0] += s[k][0]; sum[1] += s[k][1]; } });
    return sum;
  }

  apply();
  return { p: p, set: set, dist: dist, speed: speed, far: far, play: play, canNotify: canNotify, notify: notify,
           tick: tick, hours: hours, since: function () { return read(TIME).since; } };
})();
