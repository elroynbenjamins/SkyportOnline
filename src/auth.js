/* ======================================================================
   auth.js — who you are.

   Three ways in, and the guest path is not a lesser one: a guest gets a
   real account immediately, just an anonymous one. Supabase gives it a
   normal user id, so `found_airline` ties the airline to it exactly as
   it would to an email account. Claiming the airline later adds an email
   or an OAuth identity to that SAME user, so nothing is migrated and no
   progress can be lost in the process.

   This module owns the overlay and nothing else. It calls Store.auth.*
   for every operation and never touches Supabase directly.
   ==================================================================== */
var Auth = (function () {
  'use strict';

  var onReady = null;          // called once we have a session AND an airline
  var busy = false;
  var cfg = {};                // what the project has switched on
  var warnConfirm = false;     // does creating an account send an email?

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
    });
  }
  function show() { el('authWrap').hidden = false; }
  function hide() { el('authWrap').hidden = true; }

  function say(msg, kind) {
    var n = el('authMsg');
    n.className = 'authmsg' + (kind ? ' ' + kind : '');
    n.innerHTML = msg ? esc(msg) : '';
    n.hidden = !msg;
  }

  function lock(on) {
    busy = on;
    var b = el('authWrap').querySelectorAll('button, input');
    for (var i = 0; i < b.length; i++) b[i].disabled = on;
  }

  /* A Supabase auth error, in words a player can act on. */
  function human(e) {
    var m = String((e && e.message) || e || 'Something went wrong.');
    if (/Invalid login credentials/i.test(m))
      return 'That email and password do not match an account.';
    if (/User already registered/i.test(m))
      return 'There is already an account with that email. Sign in instead.';
    if (/Password should be at least/i.test(m))
      return 'Password needs to be at least 6 characters.';
    if (/provider is not enabled|Unsupported provider/i.test(m))
      return 'That sign-in method is not switched on for this project yet.';
    if (/Anonymous sign-ins are disabled/i.test(m))
      return 'Guest play is switched off for this project.';
    if (/Email rate limit|over_email_send_rate_limit/i.test(m))
      return 'Too many emails sent just now. Try again in a few minutes.';
    if (/manual linking|identity_already_exists/i.test(m))
      return 'That account is already linked to another airline.';
    return m;
  }

  /* ---- panels -------------------------------------------------- */

  function setPanel(which) {
    ['gate', 'name', 'claim'].forEach(function (p) {
      el('auth-' + p).hidden = (p !== which);
    });
    say('');
  }

  /* Sign in / create account share one form; this flips the verb. */
  var mode = 'in';
  function setMode(m) {
    mode = m;
    el('authGo').textContent    = m === 'in' ? 'Sign in' : 'Create account';
    el('authSwap').textContent  = m === 'in' ? 'Create one' : 'Sign in instead';
    el('authSwapQ').textContent = m === 'in' ? 'No account?' : 'Already have one?';
    el('authPass').setAttribute('autocomplete',
      m === 'in' ? 'current-password' : 'new-password');
    /* Only warn about the confirmation email on the step that sends one. */
    el('authConfirmNote').hidden = !(warnConfirm && m === 'up');
    say('');
  }

  /* ---- actions -------------------------------------------------- */

  function afterSession() {
    /* A session exists. Either the airline is already there and we start,
       or this is a first run and we ask what to call it. */
    return Store.auth.state().then(function (j) {
      lock(false);                       // whatever got us here locked the form
      if (j && j.airline) { hide(); onReady(); return; }
      setPanel('name');
      el('authName').focus();
    });
  }

  function withEmail() {
    var email = el('authEmail').value.trim();
    var pass  = el('authPass').value;
    if (!email || !pass) { say('Email and password, please.', 'bad'); return; }
    lock(true); say(mode === 'in' ? 'Signing in…' : 'Creating your account…');
    var p = mode === 'in' ? Store.auth.signIn(email, pass)
                          : Store.auth.signUp(email, pass);
    p.then(function (r) {
      /* With email confirmation switched on, signUp returns no session. */
      if (!r || !r.session) {
        lock(false);
        say('Check your email to confirm the address, then sign in.', 'good');
        setMode('in');
        return;
      }
      return afterSession();
    }).catch(function (e) { lock(false); say(human(e), 'bad'); });
  }

  function withProvider(name) {
    lock(true); say('Opening ' + name + '…');
    /* Redirects away; the browser comes back to this page with a session,
       which boot() picks up. */
    Store.auth.oauth(name).catch(function (e) { lock(false); say(human(e), 'bad'); });
  }

  function asGuest() {
    lock(true); say('Setting you up…');
    Store.auth.guest()
      .then(afterSession)
      .catch(function (e) { lock(false); say(human(e), 'bad'); });
  }

  function foundAirline() {
    var nm = el('authName').value.trim();
    var home = el('authHome').value.trim().toUpperCase() || 'AMS';
    if (nm.length < 2) { say('Give your airline a name.', 'bad'); return; }
    if (nm.length > 40) { say('That name is a bit long — 40 characters max.', 'bad'); return; }
    lock(true); say('Filing the paperwork…');
    Store.auth.found(nm, home)
      .then(function () { lock(false); hide(); onReady(); })
      .catch(function (e) { lock(false); say(human(e), 'bad'); });
  }

  /* ---- claiming a guest airline ---------------------------------- */

  function openClaim() {
    setPanel('claim');
    show();
    el('claimEmail').focus();
  }

  function claimWithEmail() {
    var email = el('claimEmail').value.trim();
    var pass  = el('claimPass').value;
    if (!email || !pass) { say('Email and password, please.', 'bad'); return; }
    lock(true); say('Saving your airline…');
    Store.auth.claimEmail(email, pass).then(function (r) {
      lock(false);
      if (r && r.needsConfirm) {
        say('Almost there — confirm the address from the email we sent.', 'good');
      } else {
        say('Saved. You can sign in with that email from any browser.', 'good');
        setTimeout(function () { hide(); onReady(); }, 1400);
      }
    }).catch(function (e) { lock(false); say(human(e), 'bad'); });
  }

  function claimWithProvider(name) {
    lock(true); say('Opening ' + name + '…');
    Store.auth.claimProvider(name)
      .catch(function (e) { lock(false); say(human(e), 'bad'); });
  }

  /* ---- wiring ---------------------------------------------------- */

  function wire() {
    el('authGo').onclick    = withEmail;
    el('authSwap').onclick  = function () { setMode(mode === 'in' ? 'up' : 'in'); };
    el('authGuest').onclick = asGuest;
    el('authGoogle').onclick  = function () { withProvider('google'); };
    el('authDiscord').onclick = function () { withProvider('discord'); };
    el('authFound').onclick = foundAirline;

    el('claimGo').onclick      = claimWithEmail;
    el('claimGoogle').onclick  = function () { claimWithProvider('google'); };
    el('claimDiscord').onclick = function () { claimWithProvider('discord'); };
    el('claimLater').onclick   = function () { hide(); };

    /* Enter submits whichever panel is open. */
    el('authWrap').addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' || busy) return;
      if (!el('auth-gate').hidden)  withEmail();
      else if (!el('auth-name').hidden)  foundAirline();
      else if (!el('auth-claim').hidden) claimWithEmail();
    });
  }

  /* An OAuth round trip that fails comes back to this page with the
     reason in the hash or the query, not as a thrown error -- the
     browser has navigated away and back, so there is nobody left to
     catch it. Read it, show it, and tidy the URL so a refresh is clean. */
  function oauthError() {
    var out = null;
    [window.location.hash.slice(1), window.location.search.slice(1)].forEach(function (raw) {
      if (out || !raw) return;
      var q = new URLSearchParams(raw);
      if (q.get('error') || q.get('error_description')) {
        out = q.get('error_description') || q.get('error');
      }
    });
    if (out) {
      history.replaceState(null, '', window.location.pathname);
      out = out.replace(/\+/g, ' ');
    }
    return out;
  }

  /* Offer only the ways in that this project actually has switched on,
     and say plainly when creating an account will need an email. */
  function applySettings(j) {
    cfg = j || {};
    var ext = cfg.external || {};
    var providers = 0;
    [['google', 'authGoogle', 'claimGoogle'],
     ['discord', 'authDiscord', 'claimDiscord']].forEach(function (row) {
      var on = !!ext[row[0]];
      if (on) providers++;
      el(row[1]).hidden = !on;
      el(row[2]).hidden = !on;
    });

    var email = ext.email !== false;
    var guest = !!ext.anonymous_users;
    el('authGuest').hidden = !guest;
    el('authGuestNote').hidden = !guest;

    /* The dividers only earn their space when something sits either side. */
    el('authRule1').hidden = !(email && providers);
    el('authRule2').hidden = !(guest && (email || providers));
    el('claimRule').hidden = !providers;

    /* Confirmations on means signUp sends mail, and a free project's
       built-in sender allows only a couple an hour. Better to say so
       than to let someone wait for an email that was never sent. */
    warnConfirm = !!(email && cfg.mailer_autoconfirm === false);
    setMode(mode);                       // re-applies the confirmation note

    if (!email && !providers && !guest) {
      say('No way to sign in is switched on for this project yet.', 'bad');
    }
  }

  /* Entry point. `done` runs once there is a session and an airline. */
  function start(done) {
    onReady = done;
    wire();
    setMode('in');
    var oerr = oauthError();
    Store.auth.settings().then(applySettings);
    Store.auth.session().then(function (s) {
      if (!s) {
        setPanel('gate'); show();
        if (oerr) say(human(oerr), 'bad'); else el('authEmail').focus();
        return;
      }
      show(); setPanel('gate'); say('Signing you in…');
      /* A session can exist with no airline: an OAuth round trip, or a
         player who closed the tab at the naming step. */
      return afterSession();
    }).catch(function (e) { setPanel('gate'); show(); say(human(e), 'bad'); });
  }

  return { start: start, openClaim: openClaim };
})();
