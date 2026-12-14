/* ========================================================================
   net.js — the data layer.

   Two backends behind one interface:

     LocalStore     everything in localStorage, single player. This is what
                    runs when no Supabase config is present, so the game is
                    always playable by opening index.html.

     SupabaseStore  airline, fleet, money and the slot board live on the
                    server. Other players appear on your map.

   What does NOT change between them: background traffic. Those ~1,800
   aircraft are derived from the clock by sim.js on every client, so they
   cost the database nothing in either mode.
   ===================================================================== */

var Store = (function () {
  var cfg = (typeof window !== 'undefined' && window.AEROVIA_CONFIG) || {};
  var useRemote = !!(cfg.url && cfg.anonKey && window.supabase);
  var sb = null;
  var S = null;              // the live client-side state object
  var boardCache = { at: 0, rows: [] };
  var trafficCache = { at: 0, rows: [] };

  function money(n) { return Math.round(n); }

  /* ---------------- shared shape ----------------
     Both backends produce the same object so ui.js never branches:
     { carrier, home, cash, xp, buildings{}, fleet[], flights[], log[] }
     cash is in whole euros on the client; the server stores cents.      */

  /* =================== LOCAL =================== */
  var Local = {
    mode: 'local',
    init: function () { S = Sim.load(); return Promise.resolve(S); },
    settle: function () {
      var ev = Sim.resolve(S); Sim.save(S); return Promise.resolve(ev);
    },
    board: function () { return Sim.board(Sim.now(), S.claims, S.fleet); },
    accept: function (offerId) {
      var offers = Sim.board(Sim.now(), S.claims, S.fleet);
      var o = offers.filter(function (x) { return x.id === offerId; })[0];
      if (!o) return Promise.reject(new Error('That slot has gone.'));
      var elig = Sim.availableAircraft(S, o).sort(function (a, b) {
        return AC_BY_ID[b.type].ratePerKm - AC_BY_ID[a.type].ratePerKm;
      });
      if (!elig.length) return Promise.reject(new Error('No free aircraft can reach ' + o.B.code + '.'));
      var r = Sim.accept(S, o, elig[0].id);
      if (typeof r === 'string') return Promise.reject(new Error(r));
      return Promise.resolve({ flight: r, aircraft: elig[0] });
    },
    buy: function (typeId) {
      var err = Sim.buy(S, typeId);
      return err ? Promise.reject(new Error(err)) : Promise.resolve();
    },
    upgrade: function (bid) {
      var err = Sim.upgrade(S, bid);
      return err ? Promise.reject(new Error(err)) : Promise.resolve();
    },
    traffic: function () { return []; },        // no other players offline
    state: function () { return S; }
  };

  /* =================== SUPABASE =================== */
  function rpc(fn, args) {
    return sb.rpc(fn, args || {}).then(function (r) {
      if (r.error) throw new Error(cleanError(r.error.message));
      return r.data;
    });
  }
  /* Postgres raises exceptions with a readable message; strip the noise. */
  function cleanError(m) {
    return String(m || 'Something went wrong.')
      .replace(/^.*?(?:ERROR:|error:)\s*/i, '')
      .replace(/\s*CONTEXT:[\s\S]*$/i, '')
      .trim();
  }

  /* The server works in real time; sim.js works in game time. Map one
     into the other here, once, so every renderer downstream stays
     scale-agnostic and needs no special case for remote data. */
  function shapeFromServer(j) {
    var a = j.airline;
    var realNow = Date.parse(j.server_now), scale = j.time_scale || 120;
    var gameNow = Sim.now();
    var toGame = function (ts) { return gameNow + (Date.parse(ts) - realNow) * scale; };
    return {
      remote: true,
      airlineId: a.id,
      carrier: a.name,
      home: a.home,
      cash: a.cash / 100,                       // cents -> euros
      xp: a.xp,
      buildings: j.buildings,
      fleet: (j.fleet || []).map(function (f) {
        return { id: f.reg, uuid: f.id, type: f.type_id,
                 at: f.at_code, freeAt: toGame(f.free_at) };
      }),
      flights: (j.flights || []).map(function (f) {
        return { id: f.id, acId: regOf(j, f.aircraft_id), acUuid: f.aircraft_id,
                 from: f.from_code, to: f.to_code, dist: f.dist_km,
                 departAt: toGame(f.depart_at), arriveAt: toGame(f.arrive_at),
                 pay: f.pay / 100, cost: f.cost / 100, by: f.flown_by };
      }),
      log: (j.recent || []).map(function (l) {
        return { at: Date.parse(l.at), kind: l.kind,
                 amount: l.amount / 100, text: l.note, by: 'you' };
      }),
      claims: {},
      serverSkew: Date.parse(j.server_now) - Date.now()
    };
  }
  function regOf(j, uuid) {
    var m = (j.fleet || []).filter(function (f) { return f.id === uuid; })[0];
    return m ? m.reg : '??';
  }

  /* Where Supabase should send a player back to after an OAuth round
     trip. The page's own URL without query or hash, so it works the same
     on GitHub Pages, a custom domain and localhost. This exact value must
     be in the project's Auth -> URL Configuration -> Redirect URLs. */
  function returnTo() {
    return window.location.origin + window.location.pathname;
  }

  function unwrap(r) {
    if (r && r.error) throw r.error;
    return r && r.data;
  }

  var Remote = {
    mode: 'supabase',

    /* Everything about identity lives here so auth.js never has to know
       Supabase exists. No call in this object founds an airline or reads
       game state as a side effect -- the caller decides what happens
       next, because the gate, the naming step and the claim panel each
       need something different. */
    auth: {
      session: function () {
        if (!sb) sb = window.supabase.createClient(cfg.url, cfg.anonKey);
        return sb.auth.getSession().then(function (r) {
          return unwrap(r) && r.data.session;
        });
      },
      user: function () {
        if (!sb) return Promise.resolve(null);
        return sb.auth.getUser()
          .then(function (r) { return (r && r.data && r.data.user) || null; })
          .catch(function () { return null; });
      },
      signIn: function (email, pass) {
        return sb.auth.signInWithPassword({ email: email, password: pass }).then(unwrap);
      },
      signUp: function (email, pass) {
        return sb.auth.signUp({
          email: email, password: pass,
          options: { emailRedirectTo: returnTo() }
        }).then(unwrap);
      },
      oauth: function (provider) {
        return sb.auth.signInWithOAuth({
          provider: provider, options: { redirectTo: returnTo() }
        }).then(unwrap);
      },
      guest: function () {
        return sb.auth.signInAnonymously().then(unwrap);
      },
      signOut: function () {
        return sb.auth.signOut().then(function () { S = null; });
      },

      /* Claiming a guest airline. updateUser adds the email and password
         to the SAME user row, so auth.uid() does not change and the
         airline, fleet and ledger carry over untouched. */
      claimEmail: function (email, pass) {
        return sb.auth.updateUser({ email: email, password: pass })
          .then(unwrap)
          .then(function (d) {
            /* With confirmations on, the email is pending until clicked. */
            var u = d && d.user;
            return { needsConfirm: !!(u && u.new_email) };
          });
      },
      claimProvider: function (provider) {
        return sb.auth.linkIdentity({
          provider: provider, options: { redirectTo: returnTo() }
        }).then(unwrap);
      },

      /* What this project actually has switched on. Public, needs only
         the publishable key, and it is how the gate decides which ways
         in to offer -- rather than showing a Google button that walks
         the player into a raw JSON error page. Enable a provider in the
         dashboard and the button appears; no code change. */
      settings: function () {
        return fetch(cfg.url + '/auth/v1/settings', { headers: { apikey: cfg.anonKey } })
          .then(function (r) { return r.ok ? r.json() : {}; })
          .catch(function () { return {}; });
      },

      state: function () { return rpc('aerovia_state'); },
      found: function (name, home) {
        return rpc('aerovia_found_airline', { p_name: name, p_home: home || cfg.home || 'AMS' });
      }
    },

    /* Loads game state for whoever is signed in. Returns null when there
       is no session or no airline yet; the caller shows the auth gate. */
    init: function () {
      if (!sb) sb = window.supabase.createClient(cfg.url, cfg.anonKey);
      return sb.auth.getSession()
        .then(function (r) {
          if (!(r.data && r.data.session)) return null;
          return rpc('aerovia_state').then(function (j) {
            if (!j || !j.airline) return null;
            S = shapeFromServer(j);
            return S;
          });
        });
    },
    settle: function () {
      return rpc('aerovia_settle').then(function (res) {
        return rpc('aerovia_state').then(function (j) {
          var before = S ? S.flights.length : 0;
          S = Object.assign(S || {}, shapeFromServer(j));
          var n = (res && res.landed) || 0;
          return n ? [{ kind: 'landed', text: n + ' flight' + (n > 1 ? 's' : '') + ' landed',
                        amount: (res.earned || 0) / 100, by: 'you', at: Date.now() }] : [];
        });
      });
    },
    board: function () {
      /* served from a short cache; the RPC is called on a timer by ui.js */
      if (Date.now() - boardCache.at > 4000) {
        boardCache.at = Date.now();
        rpc('aerovia_board').then(function (rows) {
          boardCache.rows = (rows || []).map(function (r) {
            return {
              id: r.offer_id,
              A: AIRPORT_BY_CODE[r.from_code], B: AIRPORT_BY_CODE[r.to_code],
              dist: r.dist_km, cargo: r.cargo,
              want: AC_BY_ID[r.want_type], pay: r.pay / 100,
              state: r.mine ? 'mine' : (r.taken_by ? 'gone' : 'open'),
              rival: r.taken_by || '', cong: 0, congDrop: 0, urgent: false,
              pricedFor: r.priced_for, pricedReg: r.priced_reg,
              /* the server has no congestion model and prices load and
                 urgency into `pay`; neutral values here keep grossFor()
                 from seeing undefined if anything calls it on a server row */
              load: 1, urgency: 1, mult: 1
            };
          }).filter(function (r) { return r.A && r.B && r.want; });
        }).catch(function () {});
      }
      return boardCache.rows;
    },
    accept: function (offerId) {
      var o = boardCache.rows.filter(function (r) { return r.id === offerId; })[0];
      var elig = (S.fleet || []).filter(function (a) {
        var ty = AC_BY_ID[a.type];
        if (!ty || a.freeAt > Sim.now()) return false;
        if (S.flights.some(function (f) { return f.acUuid === a.uuid; })) return false;
        return !o || ty.range >= o.dist;
      }).sort(function (a, b) { return AC_BY_ID[b.type].ratePerKm - AC_BY_ID[a.type].ratePerKm; });
      if (!elig.length) return Promise.reject(new Error('No free aircraft can reach it.'));
      return rpc('aerovia_accept_slot', { p_offer_id: offerId, p_aircraft: elig[0].uuid })
        .then(function () { boardCache.at = 0; return Remote.refresh(); })
        .then(function () { return { aircraft: elig[0] }; });
    },
    buy: function (typeId) {
      return rpc('aerovia_buy_aircraft', { p_type: typeId }).then(Remote.refresh);
    },
    upgrade: function (bid) {
      return rpc('aerovia_upgrade_building', { p_building: bid }).then(Remote.refresh);
    },
    refresh: function () {
      return rpc('aerovia_state').then(function (j) {
        Object.assign(S, shapeFromServer(j)); return S;
      });
    },
    /* Real carriers in the air. Same two timestamps as everything else,
       so the renderer interpolates them with no special case. */
    traffic: function () {
      if (Date.now() - trafficCache.at > 5000) {
        trafficCache.at = Date.now();
        sb.from('aerovia_live_traffic').select('*').limit(400).then(function (r) {
          if (!r.error) {
            trafficCache.rows = (r.data || []).filter(function (f) { return !f.is_mine; })
              .map(function (f) {
                var rn = Date.now(), gn = Sim.now(), sc = 120;
                return { carrier: f.carrier, A: AIRPORT_BY_CODE[f.from_code],
                         B: AIRPORT_BY_CODE[f.to_code], type: AC_BY_ID[f.type_id],
                         departAt: gn + (Date.parse(f.depart_at) - rn) * sc,
                         arriveAt: gn + (Date.parse(f.arrive_at) - rn) * sc };
              }).filter(function (f) { return f.A && f.B; });
          }
        });
      }
      return trafficCache.rows;
    },
    state: function () { return S; }
  };

  var active = useRemote ? Remote : Local;
  active.isRemote = useRemote;
  return active;
})();
