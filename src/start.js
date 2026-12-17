/* ========================================================================
   start.js — founding an airline: a name, and a city picked off the map.

   Used by both builds. Start.open() resolves with nothing until the caller's
   `found(name, code)` has succeeded, so a refused name or airport leaves the
   player on this screen with the reason in front of them.
   ===================================================================== */

var Start = (function () {
  'use strict';
  var map, list, chosen = null, hover = null, live = false, busy = false;
  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function fold(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

  var names = null;
  try { names = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { /* codes will do */ }
  function country(cc) {
    try { return (names && names.of(cc === 'UK' ? 'GB' : cc)) || cc; } catch (e) { return cc; }
  }
  function size(a) { return a.w >= 8 ? 'Major hub' : a.w >= 5 ? 'Large city' : a.w >= 3 ? 'Regional city' : 'Outpost'; }

  function say(msg) { var m = el('startMsg'); m.hidden = !msg; m.textContent = msg || ''; }

  function choose(a, fly) {
    chosen = a; say('');
    if (fly) map.fit([{ lat: a.lat + 7, lon: a.lon - 12 }, { lat: a.lat - 7, lon: a.lon + 12 }], 14);
    el('startCity').innerHTML = '<b>' + esc(a.city) + '</b><span>' + size(a) + ' in ' + esc(country(a.cc)) + ' · ' + Sim.firstHops(a) + ' destinations in range</span>';
    el('startGo').disabled = busy;
    el('startGo').textContent = 'Open ' + a.city + ' airport';
    Array.prototype.forEach.call(document.querySelectorAll('#startList button'), function (b) {
      var on = b.getAttribute('data-c') === a.code;
      b.setAttribute('aria-pressed', on);
      if (on && !fly) b.scrollIntoView({ block: 'nearest' });
    });
  }

  function fill() {
    var q = fold(el('startFind').value.trim());
    var hit = list.filter(function (a) {
      return !q || fold(a.city).indexOf(q) >= 0 || a.code.toLowerCase() === q || fold(country(a.cc)).indexOf(q) >= 0;
    });
    el('startList').innerHTML = hit.map(function (a) {
      return '<button type="button" data-c="' + a.code + '" aria-pressed="' + (a === chosen) + '"><i>' + a.code + '</i><span>' +
             esc(a.city) + '</span><small>' + esc(country(a.cc)) + '</small></button>';
    }).join('') || '<p>No airport matches. Try a country or a bigger city nearby.</p>';
  }

  function nearest(mx, my) {
    var best = null, bd = 18 * 18;
    list.forEach(function (a) {
      var dx = map.sx(a.lon) - mx, dy = map.sy(a.lat) - my, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = a; }
    });
    return best;
  }

  function draw() {
    if (!live) return;
    var order = list.slice().sort(function (a, b) { return (b === chosen) - (a === chosen) || (b === hover) - (a === hover) || b.w - a.w; });
    var g = map.draw(true, Sim.now()), t = Sim.now(), k = map.k, floor = k < 5 ? 9 : k < 8 ? 7 : k < 14 ? 5 : 0;
    g.textAlign = 'left';
    order.forEach(function (a) {
      var x = map.sx(a.lon), y = map.sy(a.lat), hot = a === chosen || a === hover;
      if (x < -60 || y < -20 || x > map.W + 60 || y > map.H + 20) return;
      var r = (k < 6 ? 1.6 : 2.4) + a.w * 0.16;
      var ink = World.dark(t, a.lat, a.lon) ? '#eef4fa' : '#14283c';
      g.fillStyle = a === chosen ? '#ffc629' : ink;
      g.beginPath(); g.arc(x, y, hot ? r + 1.5 : r, 0, 6.2832); g.fill();
      if (a === chosen) {
        g.strokeStyle = '#ffc629'; g.lineWidth = 3;
        g.beginPath(); g.arc(x, y, 11 + Math.sin(Date.now() / 320) * 2, 0, 6.2832); g.stroke();
      }
      if (hot || a.w >= floor) {
        g.font = (hot ? '800 15px' : '600 13px') + ' Figtree, sans-serif';
        var tx = x + (a === chosen ? 17 : 8);
        if (!map.room(tx, y, g.measureText(a.city).width + 6, hot)) return;
        g.fillStyle = ink; g.fillText(a.city, tx, y + 4.5);
      }
    });
    requestAnimationFrame(draw);
  }

  function open(opt) {
    list = AIRPORTS.filter(function (a) { return (!opt.codes || opt.codes[a.code]) && Sim.firstHops(a) > 1; })   // nowhere to fly from the rest, at first
                   .sort(function (a, b) { return a.city.localeCompare(b.city); });
    return new Promise(function (done) {
      el('start').hidden = false; live = true;
      map = World.create(el('startMap'), function (mx, my) { var a = nearest(mx, my); if (a) choose(a); });
      var size = function () { map.resize(); map.pad = window.innerWidth > 860 ? { l: 430, r: 30, t: 30, b: 30 } : { l: 10, r: 10, t: 10, b: 30 }; };
      size(); map.whole(window.innerWidth > 860 ? -30 : 10); fill();
      var onResize = size;
      window.addEventListener('resize', onResize);
      el('startMap').addEventListener('pointermove', function (e) {
        if (e.buttons) return;
        var r = e.target.getBoundingClientRect(); hover = nearest(e.clientX - r.left, e.clientY - r.top);
        e.target.style.cursor = hover ? 'pointer' : 'grab';
      });
      el('startFind').oninput = fill;
      el('startList').onclick = function (e) {
        var b = e.target.closest('button'); if (b) choose(AIRPORT_BY_CODE[b.getAttribute('data-c')], true);
      };
      el('startForm').onsubmit = function (e) {
        e.preventDefault();
        var name = el('startName').value.trim();
        if (busy) return;
        if (name.length < 2) { say('Give your airline a name first.'); el('startName').focus(); return; }
        if (!chosen) { say('Pick a city on the map or in the list.'); return; }
        busy = true; el('startGo').disabled = true; say('');
        opt.found(name, chosen.code).then(function () {
          live = busy = false; el('start').hidden = true;
          window.removeEventListener('resize', onResize);
          done();
        }).catch(function (err) {
          busy = false; el('startGo').disabled = false; say((err && err.message) || 'That did not work. Try again.');
        });
      };
      /* Enter in the search box picks the first match instead of submitting */
      el('startFind').onkeydown = function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault(); var b = document.querySelector('#startList button'); if (b) b.click();
      };
      draw();
    });
  }

  return { open: open };
})();
