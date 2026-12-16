/* ========================================================================
   drop.js — our own menu in place of the browser's.

   The <select> stays in the page as the value and still sends "change", so
   the rest of the game does not know the difference. Only what you see and
   press is ours: a browser draws its own list its own way, and that list
   does not follow the light and dark colours.
   ===================================================================== */

var Drop = (function () {
  'use strict';
  var list = null, open = null, at = 0, n = 0;

  function label(sel) { var o = sel.options[sel.selectedIndex]; return o ? o.textContent : ''; }
  function sync(sel) { if (sel._btn) sel._btn.firstChild.textContent = label(sel); }

  function make(sel) {
    if (sel._btn) return sync(sel);
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'drop ' + sel.className; b.id = 'drop' + (++n);
    b.innerHTML = '<span></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    b.setAttribute('role', 'combobox'); b.setAttribute('aria-haspopup', 'listbox'); b.setAttribute('aria-expanded', 'false');
    var lab = sel.id && document.querySelector('label[for="' + sel.id + '"]');
    if (lab) { lab.htmlFor = b.id; if (!lab.id) lab.id = b.id + 'L'; b.setAttribute('aria-labelledby', lab.id + ' ' + b.id); }
    else { b.firstChild.id = b.id + 'V'; b.setAttribute('aria-label', sel.getAttribute('aria-label') || ''); b.setAttribute('aria-describedby', b.id + 'V'); }
    sel._btn = b; sel.hidden = true; sel.parentNode.insertBefore(b, sel.nextSibling); sync(sel);
    b.onclick = function () { if (open === sel) close(); else show(sel); };
    b.onkeydown = function (e) { key(e, sel); };
    b.onblur = function () { if (open === sel) close(); };
  }

  function show(sel) {
    close(); open = sel; at = Math.max(0, sel.selectedIndex);
    var b = sel._btn, r = b.getBoundingClientRect();
    list = document.createElement('ul');
    list.className = 'droplist'; list.id = b.id + 'M'; list.setAttribute('role', 'listbox');
    Array.prototype.forEach.call(sel.options, function (o, i) {
      var li = document.createElement('li');
      li.id = list.id + i; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', i === sel.selectedIndex);
      li.innerHTML = '<span></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
      li.firstChild.textContent = o.textContent;
      li.onpointermove = function () { if (at !== i) { at = i; mark(); } };
      li.onclick = function () { take(i); };
      list.appendChild(li);
    });
    list.onpointerdown = function (e) { e.preventDefault(); };          // keep the button focused
    document.body.appendChild(list);
    list.style.minWidth = r.width + 'px';
    var w = list.offsetWidth, h = list.offsetHeight, below = window.innerHeight - r.bottom - 12;
    list.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    list.style.top = (below < h && r.top > h + 12 ? r.top - h - 6 : r.bottom + 6) + 'px';
    b.setAttribute('aria-expanded', 'true'); b.setAttribute('aria-controls', list.id); mark();
  }
  function mark() {
    Array.prototype.forEach.call(list.children, function (li, i) { li.classList.toggle('at', i === at); });
    open._btn.setAttribute('aria-activedescendant', list.id + at);
  }
  function close() {
    if (!open) return;
    var b = open._btn; b.setAttribute('aria-expanded', 'false'); b.removeAttribute('aria-activedescendant'); b.removeAttribute('aria-controls');
    list.remove(); list = open = null;
  }
  function take(i) {
    var sel = open, same = sel.selectedIndex === i;
    close(); if (same) return;
    sel.selectedIndex = i; sync(sel);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function key(e, sel) {
    var k = e.key, last = sel.options.length - 1;
    if (open !== sel) { if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); show(sel); } return; }
    if (k === 'ArrowDown') at = Math.min(last, at + 1);
    else if (k === 'ArrowUp') at = Math.max(0, at - 1);
    else if (k === 'Home') at = 0;
    else if (k === 'End') at = last;
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); take(at); return; }
    else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    else return;
    e.preventDefault(); mark();
  }
  window.addEventListener('resize', close);
  window.addEventListener('scroll', function (e) { if (e.target !== list) close(); }, true);

  return { wire: function (root) { Array.prototype.forEach.call(root.querySelectorAll('select'), make); }, sync: sync };
})();
